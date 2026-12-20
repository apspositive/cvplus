import { useEffect, useMemo, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import { html } from "@codemirror/lang-html";
import { renderDocumentPreviewHtml, splitDocumentIntoBlocks } from "@cvgood/shared";
import { Icon } from "@cvgood/ui";
import { useStore } from "../store/useStore";
import { formatOfPath } from "../api/client";
import { useI18n } from "../i18n";
import { useTheme } from "../theme";

function formatLabel(format: string): string {
  return format === "html" ? "HTML" : format === "latex" ? "LaTeX" : "Markdown";
}

/**
 * One pane of the 2×2 simultaneous workspace: its own document identity,
 * editor/preview, save status and block copy/paste. Each pane edits its own
 * document independently and autosaves (serialized + revision-guarded).
 */
export default function DocPane({ docId, index }: { docId: string; index: number }) {
  const pane = useStore((s) => s.panes[docId]);
  const activeDocId = useStore((s) => s.activeDocId);
  const clipboardBlock = useStore((s) => s.clipboardBlock);
  const setPaneContent = useStore((s) => s.setPaneContent);
  const savePane = useStore((s) => s.savePane);
  const focusPane = useStore((s) => s.focusPane);
  const copyPaneBlock = useStore((s) => s.copyPaneBlock);
  const pastePaneBlock = useStore((s) => s.pastePaneBlock);
  const { resolved } = useTheme();
  const { t } = useI18n();
  const isDark = resolved === "dark";
  const [view, setView] = useState<"editor" | "preview">("editor");
  const [selectedBlock, setSelectedBlock] = useState("");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const content = pane?.content ?? "";
  const file = pane?.currentFile ?? null;
  const rawFmt = file ? formatOfPath(file.path) : "markdown";
  const fmt = rawFmt === "html" ? "html" : rawFmt === "latex" ? "latex" : "markdown";
  const isActive = activeDocId === docId;
  const dirty = Boolean(pane?.dirty);
  const saveStatus = pane?.saveStatus ?? "saved";

  const blocks = useMemo(() => splitDocumentIntoBlocks(content, fmt), [content, fmt]);

  // Debounced autosave per pane (1.2s of inactivity), serialized by savePane.
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => {
      void savePane(docId);
    }, 1200);
    saveTimer.current = t;
    return () => clearTimeout(t);
  }, [content, dirty, docId, savePane]);

  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, []);

  const extensions = useMemo(
    () => [
      EditorView.lineWrapping,
      fmt === "html" ? html() : markdown(),
      EditorView.theme({
        "&": { height: "100%", fontSize: "13px", backgroundColor: "var(--bg-panel)", color: "var(--text)" },
        ".cm-scroller": { fontFamily: "'SF Mono', 'Fira Code', Menlo, Consolas, monospace", lineHeight: "1.7" },
        ".cm-content": { padding: "10px 12px", caretColor: "var(--accent)" },
        ".cm-gutters": { backgroundColor: "transparent", color: "var(--muted)", border: "none" },
        "&.cm-focused": { outline: "none" },
        ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "var(--accent-dim) !important" },
      }),
      EditorView.theme({}, { dark: isDark }),
    ],
    [fmt, isDark],
  );

  const statusLabel = dirty
    ? t("pane.unsaved")
    : saveStatus === "saving"
      ? t("common.saving")
      : saveStatus === "error"
        ? t("ws.save-error")
        : t("common.saved");

  if (!pane) {
    return (
      <section className="doc-pane doc-pane-empty" aria-label={`Pane ${index + 1}`}>
        <p className="muted">Loading document…</p>
      </section>
    );
  }

  const previewHtml =
    fmt === "html" ? content : renderDocumentPreviewHtml(pane.detail.meta.name, fmt, content);

  return (
    <section
      className={`doc-pane ${isActive ? "doc-pane-active" : ""}`}
      aria-label={`${pane.detail.meta.name} — document pane ${index + 1}`}
      onMouseDownCapture={() => focusPane(docId)}
      onFocusCapture={() => focusPane(docId)}
    >
      <header className="doc-pane-header">
        <span className="doc-pane-title" title={pane.detail.meta.name}>
          {pane.detail.meta.name}
        </span>
        <span className="badge doc-pane-badge">{formatLabel(fmt)}</span>
        {pane.detail.meta.format !== fmt && <span className="badge badge-muted">{formatLabel(pane.detail.meta.format)}</span>}
        <span className={`save-indicator save-${saveStatus} doc-pane-status`}>{statusLabel}</span>
        <div className="doc-pane-actions">
          <button
            className={`btn btn-xs ${view === "editor" ? "btn-active" : ""}`}
            onClick={() => setView("editor")}
            title={t("pane.editor-title")}
          >
            Editor
          </button>
          <button
            className={`btn btn-xs ${view === "preview" ? "btn-active" : ""}`}
            onClick={() => setView("preview")}
            title={t("pane.preview-title")}
          >
            Preview
          </button>
          <button
            className="btn btn-xs"
            onClick={() => void savePane(docId)}
            disabled={!dirty && saveStatus !== "error"}
            title={t("pane.save-title")}
          >
            <Icon name="save" size={12} />
            Save
          </button>
        </div>
      </header>

      <div className="doc-pane-toolbar">
        <label className="doc-pane-block-select">
          <span className="muted">Block:</span>
          <select
            value={selectedBlock}
            onChange={(e) => {
              const value = e.target.value;
              setSelectedBlock("");
              if (value !== "") copyPaneBlock(docId, Number(value));
            }}
            disabled={blocks.length === 0}
            aria-label={t("pane.copy-block-aria", { name: pane.detail.meta.name })}
            title={t("pane.copy-block-title")}
          >
            <option value="">{t("pane.copy-block")}</option>
            {blocks.map((b) => (
              <option key={b.index} value={b.index}>
                {b.title || `(block ${b.index + 1})`}
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn btn-xs"
          onClick={() => pastePaneBlock(docId)}
          disabled={!clipboardBlock}
          title={clipboardBlock ? t("pane.paste-block-title", { title: clipboardBlock.title || t("tools.block", { doc: clipboardBlock.sourceDocName ?? "" }) }) : t("pane.copy-first")}
        >
          <Icon name="clipboard" size={12} />
          {t("pane.paste-block")}
        </button>
      </div>

      <div className="doc-pane-body">
        {view === "editor" ? (
          <CodeMirror
            value={content}
            height="100%"
            basicSetup={{ lineNumbers: true, foldGutter: false, highlightActiveLine: true }}
            theme={isDark ? "dark" : "light"}
            extensions={extensions}
            onChange={(value) => setPaneContent(docId, value)}
            aria-label={t("pane.edit-aria", { name: pane.detail.meta.name })}
          />
        ) : (
          <iframe
            className="doc-pane-preview"
            title={t("pane.preview-of", { name: pane.detail.meta.name })}
            sandbox=""
            srcDoc={previewHtml}
          />
        )}
      </div>
    </section>
  );
}
