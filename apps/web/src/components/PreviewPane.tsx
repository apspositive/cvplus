import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SectionNode } from "@cvgood/shared";
import { Icon } from "@cvgood/ui";
import { imageRawUrl } from "../api/client";
import { useStore } from "../store/useStore";
import { useI18n } from "../i18n";
import { useTheme } from "../theme";
import { useExportOptions } from "../exportOptions";
import {
  PREVIEW_SKIN_OPTIONS,
  applyPreviewSkin,
  previewSkinBg,
  setPreviewSkin,
  usePreviewSkin,
} from "../previewSkin";

/**
 * Wrap a preview fragment into a minimal document. The converter already
 * returns a full styled document for markdown/latex (options.standalone), so
 * this only catches raw HTML files that are fragments themselves.
 */
function wrapHtml(body: string): string {
  if (/<html/i.test(body)) return body;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;line-height:1.6;color:#10243d}img{max-width:100%}pre{background:#eef4fb;padding:1rem;border-radius:8px;overflow-x:auto}code{font-family:ui-monospace,Menlo,Consolas,monospace}table{border-collapse:collapse}td,th{border:1px solid #c9d9ee;padding:.4rem .6rem}</style></head><body>${body}</body></html>`;
}

/* -------------------- section → heading navigation -------------------- */

/** Section nodes that render as a heading (root + preamble have none). */
export function collectSectionNodes(nodes: SectionNode[]): SectionNode[] {
  const out: SectionNode[] = [];
  const walk = (node: SectionNode) => {
    if (node.kind !== "root" && node.kind !== "preamble") out.push(node);
    for (const child of node.children) walk(child);
  };
  for (const node of nodes) walk(node);
  return out;
}

/** Case/whitespace/punctuation-insensitive heading key for matching. */
export function normalizeHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Map section-node ids to their normalized heading text in the preview HTML.
 * Matching by normalized title (consuming matches) is robust across
 * markdown / latex / html: inline markup like `**Bold**` normalizes to the
 * same key as the rendered "Bold". Unmatched sections are simply left out
 * (no jump). Built from the HTML string, so it works before the frame loads.
 */
export function buildSectionHeadingIndex(html: string, nodes: SectionNode[]): Map<string, string> {
  const index = new Map<string, string>();
  const sections = collectSectionNodes(nodes);
  if (sections.length === 0 || !html) return index;
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(html, "text/html");
  } catch {
    return index;
  }
  const headings = Array.from(doc.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"));
  const used = new Set<HTMLElement>();
  for (const section of sections) {
    const key = normalizeHeading(section.title);
    const match = headings.find((h) => !used.has(h) && normalizeHeading(h.textContent ?? "") === key);
    if (match) {
      used.add(match);
      index.set(section.id, key);
    }
  }
  return index;
}

/**
 * Scroll the preview frame to the heading of a section. Returns true when the
 * heading was found and scrolled (false = frame not ready or no match — the
 * caller can retry on load).
 */
export function scrollToSectionHeading(
  container: Document | Element | null | undefined,
  sectionId: string,
  index: Map<string, string> | null,
): boolean {
  const key = index?.get(sectionId);
  if (!key || !container) return false;
  const el = Array.from(container.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")).find(
    (h) => normalizeHeading(h.textContent ?? "") === key,
  );
  if (!el) return false;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  try {
    el.animate(
      [{ backgroundColor: "rgba(108,182,255,0.28)" }, { backgroundColor: "rgba(108,182,255,0)" }],
      { duration: 1400, easing: "ease-out" },
    );
  } catch {
    // animation is a nicety — ignore
  }
  return true;
}

/**
 * Renders the converted document in a sandboxed iframe (srcdoc).
 *
 * Two modes, linked to the export:
 *  - normal preview — the app-themed document plus an optional preview skin
 *    (white "Paper" by default);
 *  - **Export view** — the document exactly as it will be exported: converted
 *    with the same options (theme + print paper/orientation/pages) and no
 *    skin override. The toggle lives in the toolbar, and the export menu can
 *    jump straight here ("Preview before exporting"). Changing the print
 *    settings in the export menu re-renders the preview live.
 */
function DocumentPreviewPane() {
  const previewHtml = useStore((s) => s.previewHtml);
  const previewLoading = useStore((s) => s.previewLoading);
  const previewError = useStore((s) => s.previewError);
  const previewExport = useStore((s) => s.previewExport);
  const setPreviewExport = useStore((s) => s.setPreviewExport);
  const currentFile = useStore((s) => s.currentFile);
  const refreshPreview = useStore((s) => s.refreshPreview);
  const selectedSectionId = useStore((s) => s.selectedSectionId);
  const sectionNodes = useStore((s) => s.current?.structure?.nodes ?? []);

  const { resolved } = useTheme();
  const skin = usePreviewSkin();
  const print = useExportOptions();
  const [menuOpen, setMenuOpen] = useState(false);
  const { t } = useI18n();

  /* Section → normalized heading-text index built from the preview HTML
     (works before the frame loads); the live scroll lookup happens against
     the frame's document at jump time. The sandbox keeps the frame
     same-origin, so the parent may read and scroll it directly. */
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const headingIndexRef = useRef<Map<string, string> | null>(null);
  const pendingScrollRef = useRef<string | null>(null);

  const currentSkin = PREVIEW_SKIN_OPTIONS.find((o) => o.value === skin) ?? PREVIEW_SKIN_OPTIONS[0];

  /* Styled HTML documents (CV templates) carry their own complete stylesheet —
     the default neutral "paper" skin must not flatten their colors/typography.
     Explicit skins (sepia/dark/color-paper) still override on request. */
  const htmlHasOwnStyle =
    Boolean(currentFile && /\.html?$/i.test(currentFile.path)) && /<style[\s>]/i.test(previewHtml ?? "");
  const effectiveSkin = htmlHasOwnStyle && skin === "paper" ? "auto" : skin;

  /* The skin is applied client-side, so switching it never re-converts.
     Export view skips the skin — it must show the exported document as-is. */
  const doc = useMemo(
    () =>
      previewHtml !== null
        ? previewExport
          ? wrapHtml(previewHtml)
          : applyPreviewSkin(wrapHtml(previewHtml), effectiveSkin)
        : "",
    [previewHtml, effectiveSkin, previewExport],
  );
  // In export view the frame matches the exported document's own background
  // (the app theme); otherwise it follows the skin so there are no edges.
  const frameBg = previewExport ? previewSkinBg("auto", resolved) : previewSkinBg(skin, resolved);

  /* The document changed — rebuild the section index from the HTML string
     (cheap, no frame dependency) and honor any selection that arrived while
     the previous document was showing. */
  const buildIndex = useCallback(() => {
    headingIndexRef.current = previewHtml !== null ? buildSectionHeadingIndex(doc, sectionNodes) : null;
    const pending = pendingScrollRef.current;
    if (pending && scrollToSectionHeading(iframeRef.current?.contentDocument, pending, headingIndexRef.current)) {
      pendingScrollRef.current = null;
    }
  }, [doc, sectionNodes, previewHtml]);

  useEffect(() => {
    headingIndexRef.current = null;
    buildIndex();
  }, [doc, buildIndex]);

  /* Jump to the section selected in the Explorer tree (also works while the
     preview is the active tab). If the frame isn't ready yet, remember the
     id and scroll when it loads. */
  useEffect(() => {
    if (!selectedSectionId) return;
    if (scrollToSectionHeading(iframeRef.current?.contentDocument, selectedSectionId, headingIndexRef.current)) {
      pendingScrollRef.current = null;
    } else {
      pendingScrollRef.current = selectedSectionId;
    }
  }, [selectedSectionId]);

  /* The frame finished loading: the document is scrollable now — honor any
     selection that arrived before it. */
  const onFrameLoad = () => {
    const pending = pendingScrollRef.current;
    if (pending && scrollToSectionHeading(iframeRef.current?.contentDocument, pending, headingIndexRef.current)) {
      pendingScrollRef.current = null;
    }
  };

  /* Convert lazily the first time the pane is shown. */
  useEffect(() => {
    if (previewHtml === null && !previewLoading && !previewError && currentFile) {
      void refreshPreview();
    }
  }, [previewHtml, previewLoading, previewError, currentFile, refreshPreview]);

  /*
   * Link preview to export: re-convert whenever the mode (normal / export
   * view) or the shared export/print settings change (paper / orientation /
   * pages), so the preview always shows the right document — the skinned one
   * in normal mode, and exactly the exported one in export view. The first
   * render is skipped (the lazy effect above handles the initial conversion).
   */
  const modeKey = useRef<string | null>(null);
  const currentKey = `${previewExport}:${print.enabled}:${print.paperSize}:${print.orientation}:${print.pages}`;
  useEffect(() => {
    if (modeKey.current === null) {
      modeKey.current = currentKey;
      return;
    }
    if (modeKey.current !== currentKey) {
      modeKey.current = currentKey;
      if (previewHtml !== null && currentFile) void refreshPreview();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentKey, previewHtml, currentFile, refreshPreview]);

  const printLabel = print.enabled
    ? t(print.pages === 1 ? "preview.print-summary-one" : "preview.print-summary-plural", {
        paper: print.paperSize.toUpperCase(),
        orientation: print.orientation,
        pages: print.pages,
      })
    : t("preview.app-theme-no-print");

  return (
    <div className="preview-pane">
      <header className="preview-toolbar">
        <span className="muted">
          {t("preview.preview")}{currentFile ? ` — ${currentFile.name}` : ""}
          {previewExport && <span className="preview-export-badge">{t("preview.export-badge")}</span>}
        </span>
        <div className="preview-toolbar-actions">
          <div className="menu-wrap">
            <button
              className="btn btn-sm"
              onClick={() => setMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title={t("preview.style")}
              aria-label={t("preview.style")}
            >
              <Icon name={currentSkin.icon} size={14} className="preview-skin-icon" />
              {t(currentSkin.labelKey)}
              <Icon name="chevron-down" size={12} className="preview-skin-caret" />
            </button>
            {menuOpen && (
              <>
                <div className="menu-backdrop" onClick={() => setMenuOpen(false)} />
                <div className="menu menu-right" role="menu" aria-label="Preview style">
                  {PREVIEW_SKIN_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      className={`menu-item ${skin === opt.value ? "menu-item-active" : ""}`}
                      role="menuitemradio"
                      aria-checked={skin === opt.value}
                      onClick={() => {
                        setPreviewSkin(opt.value);
                        setMenuOpen(false);
                      }}
                    >
                      <span className="menu-option-icon">
                        <Icon name={opt.icon} size={14} />
                      </span>
                      {t(opt.labelKey)}
                      {skin === opt.value && (
                        <span className="menu-check">
                          <Icon name="check" size={14} />
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <button
            className={`btn btn-sm ${previewExport ? "btn-active" : ""}`}
            onClick={() => setPreviewExport(!previewExport)}
            title={t("preview.export-view-title")}
            aria-pressed={previewExport}
          >
            {t("preview.export-view")}
          </button>
          {previewExport && <span className="preview-print-summary muted">{printLabel}</span>}
          <button className="btn btn-sm" onClick={() => void refreshPreview()} disabled={previewLoading}>
            {previewLoading ? t("preview.converting") : t("preview.refresh")}
          </button>
        </div>
      </header>
      {previewLoading && (
        <div className="preview-center">
          <span className="spinner" aria-label={t("preview.loading")} />
        </div>
      )}
      {!previewLoading && previewError && (
        <div className="preview-center">
          <p className="error-text">{t("preview.failed", { message: previewError })}</p>
          <p className="muted">{t("preview.failed-hint")}</p>
        </div>
      )}
      {!previewLoading && !previewError && previewHtml !== null && (
        <iframe
          ref={iframeRef}
          className="preview-frame"
          title={t("preview.preview")}
          sandbox="allow-same-origin"
          srcDoc={doc}
          onLoad={onFrameLoad}
          style={{ background: frameBg }}
        />
      )}
    </div>
  );
}

/** Read-only viewer for binary PDF files (original PDFs kept in the project). */
function PdfPreviewPane({
  file,
  projectId,
}: {
  file: { path: string; name: string };
  projectId: string;
}) {
  const { t } = useI18n();
  const url = imageRawUrl(projectId, file.path);
  return (
    <div className="preview-pane preview-pane-pdf">
      <header className="preview-toolbar">
        <span className="muted">
          {t("preview.preview")} — {file.name}
          <span className="preview-export-badge">PDF</span>
        </span>
      </header>
      <div className="pdf-preview-wrap">
        <iframe className="pdf-preview-frame" title={t("preview.pdf-preview", { name: file.name })} src={url} />
      </div>
    </div>
  );
}

/** Preview pane — renders HTML/PDF previews or the converted text document. */
export default function PreviewPane() {
  const current = useStore((s) => s.current);
  const currentFile = useStore((s) => s.currentFile);
  if (current && currentFile && /\.pdf$/i.test(currentFile.path)) {
    return <PdfPreviewPane file={currentFile} projectId={current.meta.id} />;
  }
  return <DocumentPreviewPane />;
}
