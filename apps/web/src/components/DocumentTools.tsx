import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@cvgood/ui";
import Modal from "./Modal";
import CvRevisionDialog from "./CvRevisionDialog";
import { useStore } from "../store/useStore";
import { formatOfPath, previewTemplate } from "../api/client";
import { useI18n } from "../i18n";

function formatLabel(format: string): string {
  return format === "html" ? "HTML" : format === "latex" ? "LaTeX" : "Markdown";
}

/**
 * Block-level editing: list the current document's content blocks, copy one
 * to the block clipboard, paste it here (or into another open document) with
 * the destination's style, plus move / duplicate / delete. Works for Markdown,
 * LaTeX and HTML sections.
 */
export function BlocksPanel({ onClose }: { onClose: () => void }) {
  const blocks = useStore((s) => s.blocks);
  const clipboardBlock = useStore((s) => s.clipboardBlock);
  const currentFile = useStore((s) => s.currentFile);
  const content = useStore((s) => s.content);
  const copyBlock = useStore((s) => s.copyBlock);
  const pasteBlock = useStore((s) => s.pasteBlock);
  const deleteBlock = useStore((s) => s.deleteBlock);
  const moveBlock = useStore((s) => s.moveBlock);
  const duplicateBlock = useStore((s) => s.duplicateBlock);
  const refreshBlocks = useStore((s) => s.refreshBlocks);
  const { t } = useI18n();

  const format = currentFile ? formatOfPath(currentFile.path) : "markdown";

  useEffect(() => {
    refreshBlocks();
  }, [content, refreshBlocks]);

  return (
    <Modal title={t("tools.content-blocks")} onClose={onClose} wide>
      <p className="muted blocks-hint">{t("tools.blocks-hint")}</p>
      {clipboardBlock && (
        <div className="blocks-clipboard" role="status">
          <Icon name="clipboard" size={14} />
          <span>
            {t("tools.block-clipboard", {
              title: clipboardBlock.title || t("tools.block", { doc: clipboardBlock.sourceDocName }),
              format: formatLabel(clipboardBlock.sourceFormat),
            })}
          </span>
          <button className="btn btn-sm btn-primary" onClick={() => pasteBlock("append")} disabled={!currentFile}>
            {t("tools.paste-as", { format: formatLabel(format) })}
          </button>
        </div>
      )}
      {blocks.length === 0 ? (
        <p className="empty-hint">{t("tools.no-blocks")}</p>
      ) : (
        <ol className="blocks-list">
          {blocks.map((block, i) => (
            <li key={`${block.index}-${block.title}`} className="blocks-item">
              <div className="blocks-item-main">
                <span className="blocks-item-title">
                  {block.title || (block.kind === "preamble" ? "(heading / preamble)" : "(block)")}
                </span>
                <span className="blocks-item-meta muted">
                  {block.kind === "preamble" ? "preamble" : "section"} ·{" "}
                  {block.text.split(/\r?\n/).filter((l) => l.trim()).length} lines
                </span>
              </div>
              <div className="blocks-item-actions">
                <button
                  className="btn btn-xs"
                  onClick={() => copyBlock(block.index)}
                  title={t("tools.copy-block")}
                >
                  <Icon name="copy" size={13} />
                  Copy
                </button>
                <button
                  className="btn btn-xs"
                  onClick={() => duplicateBlock(block.index)}
                  title={t("tools.duplicate-block")}
                >
                  Duplicate
                </button>
                <button
                  className="btn btn-xs"
                  onClick={() => moveBlock(block.index, -1)}
                  disabled={i === 0}
                  title={t("tools.move-up")}
                  aria-label={t("tools.move-block-up")}
                >
                  ↑
                </button>
                <button
                  className="btn btn-xs"
                  onClick={() => moveBlock(block.index, 1)}
                  disabled={i === blocks.length - 1}
                  title={t("tools.move-down")}
                  aria-label={t("tools.move-block-down")}
                >
                  ↓
                </button>
                <button
                  className="btn btn-xs btn-danger"
                  onClick={() => deleteBlock(block.index)}
                  title={t("tools.delete-block")}
                >
                  <Icon name="trash" size={13} />
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Modal>
  );
}

/** Pick a template and apply it to the current document non-destructively. */
export function TemplateApplyDialog({ onClose }: { onClose: () => void }) {
  const templates = useStore((s) => s.templates);
  const loadTemplates = useStore((s) => s.loadTemplates);
  const applyTemplateToCurrent = useStore((s) => s.applyTemplateToCurrent);
  const applyConflict = useStore((s) => s.templateApplyConflict);
  const current = useStore((s) => s.current);
  const { t } = useI18n();
  const [selected, setSelected] = useState("");
  const [query, setQuery] = useState("");
  const visibleTemplates = useMemo(() => templates.filter((tpl) =>
    `${tpl.name} ${tpl.style}`.toLowerCase().includes(query.trim().toLowerCase()),
  ), [templates, query]);
  const previewSequence = useRef(0);
  const activeTemplateId = visibleTemplates.find((tpl) => tpl.id === selected)?.id;
  const [busy, setBusy] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  /** Identifies exactly what the on-screen preview was rendered from. */
  const [reviewed, setReviewed] = useState<{ docId: string; templateId: string; sourceHash: string; buffer: string | undefined } | null>(
    null,
  );

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);
  useEffect(() => {
    if (!visibleTemplates.some((tpl) => tpl.id === selected)) {
      setSelected(visibleTemplates[0]?.id ?? "");
    }
  }, [visibleTemplates, selected]);

  /** Live buffer of the focused document when it is the main file (else undefined). */
  const liveMainBuffer = (): string | undefined => {
    const st = useStore.getState();
    const cur = st.current;
    if (!cur || st.currentFile?.path !== cur.meta.mainFile) return undefined;
    return st.content;
  };

  const loadPreview = async (templateId: string) => {
    if (!current || !templateId) return;
    const sequence = ++previewSequence.current;
    setPreviewBusy(true);
    setPreviewError(null);
    setPreviewHtml(null);
    setApplyError(null);
    setReviewed(null);
    useStore.setState({ templateApplyConflict: null });
    const docId = current.meta.id;
    // Preview the live buffer (not the last autosaved copy) so an immediate
    // preview after typing reflects the user's latest edits.
    const buffer = liveMainBuffer();
    try {
      const res = await previewTemplate(docId, templateId, buffer);
      if (sequence !== previewSequence.current) return;
      setPreviewHtml(res.content);
      setReviewed({ docId, templateId, sourceHash: res.sourceHash, buffer });
    } catch (err) {
      // Unsafe template/source structures are refused by the server with a reason.
      if (sequence === previewSequence.current) setPreviewError(err instanceof Error ? err.message : t("tools.preview-load-failed"));
    } finally {
      if (sequence === previewSequence.current) setPreviewBusy(false);
    }
  };

  // Preview automatically when the dialog opens or the selected template changes.
  useEffect(() => {
    if (activeTemplateId && current) void loadPreview(activeTemplateId);
    else {
      ++previewSequence.current;
      setPreviewBusy(false);
      setPreviewHtml(null);
      setPreviewError(null);
      setReviewed(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTemplateId, current?.meta.id]);

  const apply = async () => {
    if (!selected || !reviewed || !current) return;
    setBusy(true);
    setApplyError(null);
    // Apply only what was previewed: if the document (or its buffer) changed
    // since the preview was rendered, refuse and require a fresh preview.
    const st = useStore.getState();
    const nowBuffer = liveMainBuffer();
    const sourceChanged =
      st.current?.meta.id !== reviewed.docId ||
      reviewed.templateId !== selected ||
      nowBuffer !== reviewed.buffer ||
      (reviewed.buffer !== undefined && nowBuffer === undefined);
    if (sourceChanged) {
      setPreviewHtml(null);
      setReviewed(null);
      setApplyError(t("tools.apply-conflict-local"));
      setBusy(false);
      return;
    }
    const ok = await applyTemplateToCurrent(selected, {
      sourceHash: reviewed.sourceHash,
      ...(nowBuffer !== undefined ? { content: nowBuffer } : {}),
    });
    setBusy(false);
    if (ok) {
      onClose();
      return;
    }
    // A 409 from the server means the document changed elsewhere (e.g. another
    // tab) after the preview: drop the stale preview so it must be re-rendered.
    if (useStore.getState().templateApplyConflict) {
      setPreviewHtml(null);
      setReviewed(null);
      setApplyError(t("tools.apply-conflict-server"));
    } else {
      setApplyError(t("tools.apply-failed"));
    }
  };

  return (
    <Modal title={t("tools.apply-template-title")} onClose={onClose} wide>
      <p className="muted">{t("tools.apply-template-desc")}</p>
      {current && (
        <p className="muted">
          {t("tools.current-document", { name: current.meta.name, format: formatLabel(current.meta.format) })}
        </p>
      )}
      <label className="field">
        <span>{t("cv.find-template")}</span>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("cv.search-template")} />
      </label>
      <label className="field">
        <span>{t("tools.template")}</span>
        <select value={selected} onChange={(e) => setSelected(e.target.value)} aria-label={t("tools.template")}>
          {visibleTemplates.map((tpl) => (
            <option key={tpl.id} value={tpl.id}>
              {tpl.name} · {tpl.style}
            </option>
          ))}
        </select>
      </label>
      <div className="template-preview">
        {!previewBusy && activeTemplateId && (previewError || applyError) && (
          <button className="btn btn-sm" onClick={() => void loadPreview(activeTemplateId)}>{t("cv.refresh-template")}</button>
        )}
        {previewBusy && (
          <p className="muted" role="status">
            <span className="spinner" aria-hidden="true" /> {t("tools.rendering-preview")}
          </p>
        )}
        {!previewBusy && previewError && (
          <p className="form-error" role="alert">
            <Icon name="alert" size={15} />
            <span>{previewError}</span>
          </p>
        )}
        {!previewBusy && !previewError && previewHtml && (
          <iframe
            className="template-preview-frame"
            title={t("tools.template-preview")}
            sandbox=""
            srcDoc={previewHtml}
          />
        )}
        {!previewBusy && !previewError && !previewHtml && (
          <p className="muted">{t(query.trim() && !visibleTemplates.length ? "cv.no-template" : "tools.pick-template")}</p>
        )}
      </div>
      {applyError && (
        <p className="form-error" role="alert">
          <Icon name="alert" size={15} />
          <span>{applyError}</span>
        </p>
      )}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button
          className="btn btn-primary"
          onClick={() => void apply()}
          disabled={!selected || !visibleTemplates.some((tpl) => tpl.id === selected) || busy || previewBusy || !previewHtml || reviewed?.templateId !== selected}
          title={previewError ? t("tools.fix-preview-first") : undefined}
        >
          {busy ? t("tools.applying") : t("tools.apply-template-btn")}
        </button>
      </div>
    </Modal>
  );
}

export function PageCountDialog({ onClose }: { onClose: () => void }) {
  return <CvRevisionDialog kind="fit" onClose={onClose} />;
}

/**
 * Topbar launcher: opens the Blocks, Apply-template and Target-pages tools for
 * the active editable document.
 */
export default function DocumentTools() {
  const currentFile = useStore((s) => s.currentFile);
  const [open, setOpen] = useState<null | "blocks" | "template" | "pages">(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const editable = Boolean(currentFile && !/\.pdf$/i.test(currentFile.path));
  const { t } = useI18n();

  if (!editable) return null;

  return (
    <div className="menu-wrap">
      <button
        className="btn btn-sm"
        onClick={() => setMenuOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title={t("tools.doc-tools")}
      >
        <Icon name="sliders" size={14} />
        Tools
        <Icon name="chevron-down" size={12} />
      </button>
      {menuOpen && (
        <>
          <div className="menu-backdrop" onClick={() => setMenuOpen(false)} />
          <div className="menu menu-right" role="menu" aria-label="Document tools">
            <button
              className="menu-item"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setOpen("blocks");
              }}
            >
              <Icon name="layout" size={15} />
              {t("tools.content-blocks")}
            </button>
            <button
              className="menu-item"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setOpen("template");
              }}
            >
              <Icon name="shuffle" size={15} />
              {t("tools.apply-template")}
            </button>
            <button
              className="menu-item"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setOpen("pages");
              }}
            >
              <Icon name="file-text" size={15} />
              {t("tools.target-pages")}
            </button>
          </div>
        </>
      )}
      {open === "blocks" && <BlocksPanel onClose={() => setOpen(null)} />}
      {open === "template" && <TemplateApplyDialog onClose={() => setOpen(null)} />}
      {open === "pages" && <PageCountDialog onClose={() => setOpen(null)} />}
    </div>
  );
}
