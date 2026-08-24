import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SectionNode } from "@cvgood/shared";
import { useStore } from "../store/useStore";
import { useTheme } from "../theme";
import { setExportOptions, useExportOptions } from "../exportOptions";
import PrintOptionsMenu from "./PrintOptionsMenu";
import { cycleRulerUnit, rulerTicks, useRulerUnit } from "../ruler";
import { applyPreviewPage, THEME_BG } from "../previewPage";
import {
  buildSectionHeadingIndex,
  scrollToSectionHeading,
} from "../previewNav";
import { paginatePreviewFrame } from "../previewPager";
import {
  CV_TEMPLATE_OPTIONS,
  setCvTemplate,
  templateOption,
  useCvTemplate,
} from "../cvTemplate";
import {
  PREVIEW_SKIN_OPTIONS,
  applyPreviewSkin,
  exportTheme,
  previewSkinBg,
  setPreviewSkin,
  usePreviewSkin,
} from "../previewSkin";
import { t } from "../i18n";

/**
 * Wrap a preview fragment into a minimal document. The converter already
 * returns a full styled document for markdown/latex (options.standalone), so
 * this only catches raw HTML files that are fragments themselves.
 */
function wrapHtml(body: string): string {
  if (/<html/i.test(body)) return body;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;line-height:1.6;color:#24301f}img{max-width:100%}pre{background:#f2f5ea;padding:1rem;border-radius:8px;overflow-x:auto}code{font-family:ui-monospace,Menlo,Consolas,monospace}table{border-collapse:collapse}td,th{border:1px solid #d3dec4;padding:.4rem .6rem}</style></head><body>${body}</body></html>`;
}

/**
 * Renders the converted document in a sandboxed iframe (srcdoc).
 *
 * Two modes, linked to the export:
 *  - normal preview — the app-themed document plus an optional preview skin
 *    (white "Paper" by default);
 *  - **Export view** — the document exactly as it will be exported: converted
 *    with the same options (theme + print paper/orientation/pages) and no
 *    skin override. The toggle lives in the toolbar, and the **print options
 *    (paper / orientation / target pages) are edited right here on the preview
 *    page** — changing them re-renders the preview live and applies to
 *    exports.
 *
 * In both modes the document is presented as real printable pages (see
 * `applyPreviewPage` + `paginatePreviewFrame`): page cards, each exactly one
 * sheet of the print paper with the print margin, stacked on a desk and
 * scrolled inside the frame when the content spans several pages. The paper
 * follows the print settings (A4 portrait by default). The page CSS is
 * injected client-side, so exported files are never affected.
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
  const template = useCvTemplate();
  const print = useExportOptions();
  const [menuOpen, setMenuOpen] = useState(false);
  const [tplMenuOpen, setTplMenuOpen] = useState(false);
  const [printMenuOpen, setPrintMenuOpen] = useState(false);

  /* Rulers around the preview document: measure the ruler strips and draw
     ticks in the current unit (clicking cycles px → cm → in, persisted). */
  const unit = useRulerUnit();
  const hRulerRef = useRef<HTMLDivElement>(null);
  const vRulerRef = useRef<HTMLDivElement>(null);
  const [rulerSize, setRulerSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const showDoc = !previewLoading && !previewError && previewHtml !== null;

  useEffect(() => {
    if (!showDoc || typeof ResizeObserver === "undefined") return;
    const h = hRulerRef.current;
    const v = vRulerRef.current;
    if (!h || !v) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === h) setRulerSize((s) => ({ ...s, w: entry.contentRect.width }));
        if (entry.target === v) setRulerSize((s) => ({ ...s, h: entry.contentRect.height }));
      }
    });
    ro.observe(h);
    ro.observe(v);
    return () => ro.disconnect();
  }, [showDoc]);

  const hTicks = useMemo(() => rulerTicks(rulerSize.w, unit), [rulerSize.w, unit]);
  const vTicks = useMemo(() => rulerTicks(rulerSize.h, unit), [rulerSize.h, unit]);

  /* Section → normalized heading-text index built from the preview HTML
     (works before the frame loads); the live scroll lookup happens against
     the frame's document at jump time. The sandbox keeps the frame
     same-origin, so the parent may read and scroll it directly. */
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const headingIndexRef = useRef<Map<string, string> | null>(null);
  const pendingScrollRef = useRef<string | null>(null);

  const currentSkin = PREVIEW_SKIN_OPTIONS.find((o) => o.value === skin) ?? PREVIEW_SKIN_OPTIONS[0];

  /* The skin is applied client-side, so switching it never re-converts.
     Export view skips the skin — it must show the exported document as-is.
     The page sheet is always applied on top: its background mirrors the
     document's own (skin in normal view, the exported theme in export view)
     and its size follows the print paper (A4 portrait by default). */
  const pageBg = previewExport ? THEME_BG[exportTheme()] ?? previewSkinBg(skin, resolved) : previewSkinBg(skin, resolved);
  const doc = useMemo(() => {
    if (previewHtml === null) return "";
    let out = wrapHtml(previewHtml);
    if (!previewExport) out = applyPreviewSkin(out, skin);
    return applyPreviewPage(
      out,
      print.enabled ? print.paperSize : "a4",
      print.enabled ? print.orientation : "portrait",
      pageBg,
    );
  }, [previewHtml, skin, previewExport, print.enabled, print.paperSize, print.orientation, pageBg]);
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

  /* The frame finished loading: split the document into printable pages first
     (images are loaded, so the measurement is accurate), then honor any
     selection that arrived before the frame was ready. */
  const onFrameLoad = () => {
    paginatePreviewFrame(iframeRef.current);
    const pending = pendingScrollRef.current;
    if (pending && scrollToSectionHeading(iframeRef.current?.contentDocument, pending, headingIndexRef.current)) {
      pendingScrollRef.current = null;
    }
  };

  /* Re-paginate when the pane resizes: the page cards shrink with
     max-width:100%, so the flow must be re-measured at the current width. */
  useEffect(() => {
    const frame = iframeRef.current;
    if (!frame || typeof ResizeObserver === "undefined") return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => paginatePreviewFrame(iframeRef.current));
    });
    ro.observe(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [showDoc]);

  /* Convert lazily the first time the pane is shown. */
  useEffect(() => {
    if (previewHtml === null && !previewLoading && !previewError && currentFile) {
      void refreshPreview();
    }
  }, [previewHtml, previewLoading, previewError, currentFile, refreshPreview]);

  /*
   * Link preview to export: re-convert whenever the mode (normal / export
   * view), the shared export/print settings (paper / orientation / pages) or
   * the selected CV template change, so the preview always shows the right
   * document — the skinned one in normal mode, and exactly the exported one
   * in export view. The first render is skipped (the lazy effect above
   * handles the initial conversion).
   */
  const modeKey = useRef<string | null>(null);
  const currentKey = `${previewExport}:${print.enabled}:${print.paperSize}:${print.orientation}:${print.pages}:${template}`;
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
    ? `${print.paperSize.toUpperCase()} · ${print.orientation} · ${print.pages} ${print.pages === 1 ? t("page") : t("pages")}`
    : t("App theme · no print options");

  return (
    <div className="preview-pane">
      <header className="preview-toolbar">
        <span className="muted">
          {t("Preview")}{currentFile ? ` — ${currentFile.name}` : ""}
          {previewExport && <span className="preview-export-badge">export view</span>}
        </span>
        <div className="preview-toolbar-actions">
          <div className="menu-wrap">
            <button
              className="btn btn-sm"
              onClick={() => setTplMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={tplMenuOpen}
              title="CV template (applies to the preview and the export)"
              aria-label={t("CV template")}
            >
              <span className="preview-skin-icon">{templateOption(template)?.icon ?? "▦"}</span>
              {templateOption(template)?.label ?? t("Template")}
              <span className="preview-skin-caret">▾</span>
            </button>
            {tplMenuOpen && (
              <>
                <div className="menu-backdrop" onClick={() => setTplMenuOpen(false)} />
                <div className="menu menu-right" role="menu" aria-label={t("CV template")}>
                  <button
                    className={`menu-item ${template === "" ? "menu-item-active" : ""}`}
                    role="menuitemradio"
                    aria-checked={template === ""}
                    onClick={() => {
                      setCvTemplate("");
                      setTplMenuOpen(false);
                    }}
                  >
                    <span className="menu-option-icon">▢</span>
                    {t("None — app layout")}
                    {template === "" && <span className="menu-check">✓</span>}
                  </button>
                  {CV_TEMPLATE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      className={`menu-item ${template === opt.id ? "menu-item-active" : ""}`}
                      role="menuitemradio"
                      aria-checked={template === opt.id}
                      title={opt.blurb}
                      onClick={() => {
                        setCvTemplate(opt.id);
                        setTplMenuOpen(false);
                      }}
                    >
                      <span className="menu-option-icon">{opt.icon}</span>
                      {opt.label}
                      {template === opt.id && <span className="menu-check">✓</span>}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <div className="menu-wrap">
            <button
              className="btn btn-sm"
              onClick={() => setMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title={t("Preview style")}
              aria-label={t("Preview style")}
            >
              {currentSkin.label}
              <span className="preview-skin-caret">▾</span>
            </button>
            {menuOpen && (
              <>
                <div className="menu-backdrop" onClick={() => setMenuOpen(false)} />
                <div className="menu menu-right" role="menu" aria-label={t("Preview style")}>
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
                      {opt.label}
                      {skin === opt.value && <span className="menu-check">✓</span>}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <div className="menu-wrap">
            <button
              className={`btn btn-sm ${print.enabled ? "btn-active" : ""}`}
              onClick={() => setPrintMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={printMenuOpen}
              title="Print optimized options — paper, orientation and target pages (applied to the preview and the export)"
            >
              {t("Print")}
              <span className="preview-skin-caret">▾</span>
            </button>
            {printMenuOpen && (
              <>
                <div className="menu-backdrop" onClick={() => setPrintMenuOpen(false)} />
                <div className="menu menu-right print-menu" role="menu" aria-label="Print options">
                  <PrintOptionsMenu value={print} onChange={setExportOptions} />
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
            {t("Export view")}
          </button>
          {print.enabled && <span className="preview-print-summary muted">{printLabel}</span>}
          <button className="btn btn-sm" onClick={() => void refreshPreview()} disabled={previewLoading}>
            {previewLoading ? t("Converting…") : t("Refresh")}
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
          <p className="error-text">{t("Preview failed: {error}", { error: previewError })}</p>
          <p className="muted">
            {t("Make sure the converter service is running (port 8000) — or check the document.")}
          </p>
        </div>
      )}
      {showDoc && (
        <div className="preview-rulers">
          <div
            className="ruler-corner"
            onClick={() => void cycleRulerUnit()}
            title={t("Ruler units — click to change")}
            role="button"
            aria-label="Ruler units"
          >
            {unit}
          </div>
          <div
            className="ruler ruler-h"
            ref={hRulerRef}
            onClick={() => void cycleRulerUnit()}
            title={t("Ruler — click to change units")}
          >
            {hTicks.map((t) => (
              <div
                key={`t${t.pos}`}
                className={`ruler-tick ${t.major ? "ruler-tick-major" : "ruler-tick-minor"}`}
                style={{ left: t.pos }}
              />
            ))}
            {hTicks.filter((t) => t.major && t.label).map((t) => (
              <span key={`l${t.pos}`} className="ruler-label" style={{ left: t.pos }}>
                {t.label}
              </span>
            ))}
          </div>
          <div
            className="ruler ruler-v"
            ref={vRulerRef}
            onClick={() => void cycleRulerUnit()}
            title={t("Ruler — click to change units")}
          >
            {vTicks.map((t) => (
              <div
                key={`t${t.pos}`}
                className={`ruler-tick ${t.major ? "ruler-tick-major" : "ruler-tick-minor"}`}
                style={{ top: t.pos }}
              />
            ))}
            {vTicks.filter((t) => t.major && t.label).map((t) => (
              <span key={`l${t.pos}`} className="ruler-label" style={{ top: t.pos }}>
                {t.label}
              </span>
            ))}
          </div>
          <iframe
            ref={iframeRef}
            className="preview-frame"
            title={t("Preview")}
            sandbox="allow-same-origin"
            srcDoc={doc}
            onLoad={onFrameLoad}
            style={{ background: frameBg }}
          />
        </div>
      )}
    </div>
  );
}
