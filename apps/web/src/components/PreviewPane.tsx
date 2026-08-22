import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SectionNode } from "@cvgood/shared";
import { useStore } from "../store/useStore";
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
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;line-height:1.6;color:#24301f}img{max-width:100%}pre{background:#f2f5ea;padding:1rem;border-radius:8px;overflow-x:auto}code{font-family:ui-monospace,Menlo,Consolas,monospace}table{border-collapse:collapse}td,th{border:1px solid #d3dec4;padding:.4rem .6rem}</style></head><body>${body}</body></html>`;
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
      [{ backgroundColor: "rgba(20,184,166,0.28)" }, { backgroundColor: "rgba(20,184,166,0)" }],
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
export default function PreviewPane() {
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

  /* Section → normalized heading-text index built from the preview HTML
     (works before the frame loads); the live scroll lookup happens against
     the frame's document at jump time. The sandbox keeps the frame
     same-origin, so the parent may read and scroll it directly. */
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const headingIndexRef = useRef<Map<string, string> | null>(null);
  const pendingScrollRef = useRef<string | null>(null);

  const currentSkin = PREVIEW_SKIN_OPTIONS.find((o) => o.value === skin) ?? PREVIEW_SKIN_OPTIONS[0];

  /* The skin is applied client-side, so switching it never re-converts.
     Export view skips the skin — it must show the exported document as-is. */
  const doc = useMemo(
    () => (previewHtml !== null ? (previewExport ? wrapHtml(previewHtml) : applyPreviewSkin(wrapHtml(previewHtml), skin)) : ""),
    [previewHtml, skin, previewExport],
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
    ? `${print.paperSize.toUpperCase()} · ${print.orientation} · ${print.pages} ${print.pages === 1 ? "page" : "pages"}`
    : "App theme · no print options";

  return (
    <div className="preview-pane">
      <header className="preview-toolbar">
        <span className="muted">
          Preview{currentFile ? ` — ${currentFile.name}` : ""}
          {previewExport && <span className="preview-export-badge">export view</span>}
        </span>
        <div className="preview-toolbar-actions">
          <div className="menu-wrap">
            <button
              className="btn btn-sm"
              onClick={() => setMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title="Preview style"
              aria-label="Preview style"
            >
              <span className="preview-skin-icon">{currentSkin.icon}</span>
              {currentSkin.label}
              <span className="preview-skin-caret">▾</span>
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
                      <span className="menu-option-icon">{opt.icon}</span>
                      {opt.label}
                      {skin === opt.value && <span className="menu-check">✓</span>}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <button
            className={`btn btn-sm ${previewExport ? "btn-active" : ""}`}
            onClick={() => setPreviewExport(!previewExport)}
            title="Show the document exactly as it will be exported (theme + print settings)"
            aria-pressed={previewExport}
          >
            Export view
          </button>
          {previewExport && <span className="preview-print-summary muted">{printLabel}</span>}
          <button className="btn btn-sm" onClick={() => void refreshPreview()} disabled={previewLoading}>
            {previewLoading ? "Converting…" : "Refresh"}
          </button>
        </div>
      </header>
      {previewLoading && (
        <div className="preview-center">
          <span className="spinner" aria-label="Loading preview" />
        </div>
      )}
      {!previewLoading && previewError && (
        <div className="preview-center">
          <p className="error-text">Preview failed: {previewError}</p>
          <p className="muted">
            Make sure the converter service is running (port 8000) — or check the document.
          </p>
        </div>
      )}
      {!previewLoading && !previewError && previewHtml !== null && (
        <iframe
          ref={iframeRef}
          className="preview-frame"
          title="Preview"
          sandbox="allow-same-origin"
          srcDoc={doc}
          onLoad={onFrameLoad}
          style={{ background: frameBg }}
        />
      )}
    </div>
  );
}
