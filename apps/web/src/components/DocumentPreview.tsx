import { useEffect, useRef, useState } from "react";
import Modal from "./Modal";
import { useI18n } from "../i18n";

/**
 * Visual previews for templates and documents in the file-system catalogue.
 *
 * Every template is a self-contained HTML/CSS page and the API exposes a
 * styled HTML preview for each project (raw HTML/inlined images for HTML
 * documents; converted standalone HTML for Markdown/LaTeX with an offline
 * fallback). Thumbnails render that HTML in a sandboxed iframe scaled to an
 * A4 page ratio; clicking opens a full-size preview modal.
 */

const A4_WIDTH = 794; // px at 96dpi (A4 width)
const A4_HEIGHT = Math.round(A4_WIDTH * (297 / 210)); // 1123px (A4 height)
const PAGE_EPSILON = 2; // px tolerance for sub-pixel rounding at page edges
/** Padding inside `.preview-modal-viewport` (kept in sync with styles.css). */
const FRAME_PADDING = 10;

/**
 * Scale for the full preview modal: templates are laid out for an A4 page
 * (794px). On narrow viewports (e.g. 390px) the page is scaled down to fit
 * the modal width so the whole document is visible instead of being clipped.
 * Never scales above 1 — wider screens get the page at its natural size.
 */
export function previewScaleFor(containerWidth: number): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 1;
  return Math.min(1, containerWidth / A4_WIDTH);
}

/**
 * Number of A4 pages a rendered document of `height` design pixels spans
 * (at least 1). A height within the rounding tolerance of the page edge does
 * not count as an extra page.
 */
export function pageCountForHeight(height: number, pageHeight: number = A4_HEIGHT): number {
  if (!Number.isFinite(height) || height <= 0 || !Number.isFinite(pageHeight) || pageHeight <= 0) return 1;
  if (height <= pageHeight + PAGE_EPSILON) return 1;
  return Math.max(1, Math.ceil((height - PAGE_EPSILON) / pageHeight));
}

/**
 * Scale used to show the preview inside the modal frame.
 *
 * - Single page: fit the whole page in the frame (both width and height) —
 *   nothing overflows, so no scrollbar appears and there is nothing to flicker.
 * - Multiple pages: fit the page width and let the frame scroll vertically
 *   between pages (the scrollbar is the page-navigation affordance).
 */
export function previewFitFor(
  frameWidth: number,
  frameHeight: number,
  designWidth: number,
  designHeight: number,
  pages: number,
): number {
  if (!Number.isFinite(frameWidth) || frameWidth <= 0) return 1;
  const widthFit = frameWidth / Math.max(1, designWidth);
  if (pages > 1) return Math.min(1, widthFit);
  if (!Number.isFinite(frameHeight) || frameHeight <= 0) return Math.min(1, widthFit);
  return Math.min(1, widthFit, frameHeight / Math.max(1, designHeight));
}

/** Layout measurements of a rendered preview document (design pixels). */
export interface PreviewMetrics {
  /** A4 pages the content spans (>= 1). */
  pages: number;
  /** Design width of the rendered content. */
  width: number;
  /** Design height of the rendered content (everything to scroll/scale through). */
  height: number;
  /** Top offset (design px) of the first page box, for page-break markers. */
  pageTop: number;
  /** True when the document uses multiple `.page` boxes (already visually separated). */
  separatePages: boolean;
}

/** Minimal element/document surface needed to measure a preview (testable). */
export interface MeasurableRect {
  top: number;
  bottom: number;
  height: number;
  width: number;
}
export interface MeasurablePageElement {
  getBoundingClientRect(): MeasurableRect;
}
export interface MeasurableDocument {
  querySelectorAll(selector: string): ArrayLike<MeasurablePageElement>;
  documentElement: { scrollHeight: number; scrollWidth: number };
  body?: { scrollHeight: number; scrollWidth: number } | null;
}

/**
 * Measure a rendered preview document: how many A4 pages it spans and its
 * natural size. Uses `.page` boxes when the document has them (A4 template
 * documents), otherwise the whole scrollable document.
 */
export function measurePreviewDocument(doc: MeasurableDocument): PreviewMetrics {
  const pageEls = Array.from(doc.querySelectorAll(".page"));
  const root = doc.documentElement;
  if (pageEls.length > 0) {
    let pages = 0;
    let top = Infinity;
    let bottom = -Infinity;
    let width = A4_WIDTH;
    for (const el of pageEls) {
      const rect = el.getBoundingClientRect();
      const h = Math.max(rect.height, rect.bottom - rect.top);
      pages += pageCountForHeight(h);
      top = Math.min(top, rect.top);
      bottom = Math.max(bottom, rect.bottom);
      width = Math.max(width, rect.width);
    }
    const pageTop = Number.isFinite(top) ? Math.max(0, top) : 0;
    const scrollH = root.scrollHeight || 0;
    const scrollW = root.scrollWidth || 0;
    const height = Math.max(bottom, scrollH, pages * A4_HEIGHT);
    return {
      pages: Math.max(1, pages),
      width: Math.max(A4_WIDTH, width, scrollW),
      height,
      pageTop,
      separatePages: pageEls.length > 1,
    };
  }
  const height = Math.max(root.scrollHeight || 0, doc.body?.scrollHeight || 0, A4_HEIGHT);
  const width = Math.max(A4_WIDTH, root.scrollWidth || 0, doc.body?.scrollWidth || 0);
  return { pages: pageCountForHeight(height), width, height, pageTop: 0, separatePages: false };
}

const previewCache = new Map<string, Promise<string>>();

/** Fetch a preview once per key (templates are static; documents key on updatedAt). */
export function loadPreview(cacheKey: string, loader: () => Promise<string>): Promise<string> {
  const existing = previewCache.get(cacheKey);
  if (existing) return existing;
  const promise = Promise.resolve()
    .then(loader)
    .catch((err) => {
      previewCache.delete(cacheKey);
      throw err;
    });
  previewCache.set(cacheKey, promise);
  return promise;
}

/** Drop a cached document preview (e.g. after edits). */
export function invalidatePreview(cacheKey: string): void {
  previewCache.delete(cacheKey);
}

interface PreviewFrameProps {
  html: string;
  title: string;
  /** "thumb" scales an A4 page into the container; "full" scrolls naturally. */
  mode?: "thumb" | "full";
}

export function PreviewFrame({ html, title, mode = "thumb" }: PreviewFrameProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(0.32);
  const [fullScale, setFullScale] = useState(1);
  const [metrics, setMetrics] = useState<PreviewMetrics | null>(null);
  const [frameSize, setFrameSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });

  /* A different document rendered in the same modal must be re-measured. */
  useEffect(() => {
    setMetrics(null);
  }, [html]);

  useEffect(() => {
    if (mode !== "thumb") return;
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const width = el.clientWidth;
      if (width > 0) setScale(width / A4_WIDTH);
    };
    update();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [mode]);

  /* Track the frame's inner size for the fit calculation. The fit is derived
     from the frame — never from the scaled content — so showing a scrollbar
     cannot feed back into the scale and make the preview flicker. */
  useEffect(() => {
    if (mode !== "full") return;
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (width > 0) setFrameSize({ width, height });
    };
    update();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [mode]);

  /* Measure the rendered document (page count / natural height) once loaded. */
  const onFullFrameLoad = () => {
    if (mode !== "full") return;
    const iframe = iframeRef.current;
    let doc: MeasurableDocument | null = null;
    try {
      doc = (iframe?.contentDocument as unknown as MeasurableDocument) ?? null;
    } catch {
      doc = null;
    }
    if (doc) {
      try {
        setMetrics(measurePreviewDocument(doc));
        return;
      } catch {
        // fall through to the single-page default
      }
    }
    setMetrics({ pages: 1, width: A4_WIDTH, height: A4_HEIGHT, pageTop: 0, separatePages: false });
  };

  if (mode === "full") {
    // The document is laid out for an A4 page (~794×1123px) and rendered at that
    // fixed design size inside the iframe, then scaled to the frame:
    //  - a single page is fitted entirely (width AND height) so the whole page
    //    is visible and no scrollbar appears;
    //  - a multi-page document is fitted to the width and the frame scrolls
    //    vertically between its pages (`scrollbar-gutter: stable` keeps the
    //    content width — and therefore the scale — constant while the
    //    scrollbar is shown or hidden).
    const m = metrics;
    const pages = m?.pages ?? 1;
    const designWidth = m?.width ?? A4_WIDTH;
    const designHeight = m?.height ?? A4_HEIGHT;
    const multipage = pages > 1;
    // The viewport around the page has 10px padding on every side (see CSS),
    // so the usable area is the frame size minus that padding.
    const usableWidth = Math.max(1, frameSize.width - FRAME_PADDING * 2);
    const usableHeight = Math.max(1, frameSize.height - FRAME_PADDING * 2);
    const fit =
      frameSize.width > 0 ? previewFitFor(usableWidth, usableHeight, designWidth, designHeight, pages) : fullScale;
    // Rounded down slightly so sub-pixel rounding can never create an overflow
    // scrollbar on a single-page preview.
    const safeFit = Math.floor(fit * 10000) / 10000;
    return (
      <div
        className={`preview-modal-frame ${multipage ? "preview-modal-frame-scroll" : "preview-modal-frame-fit"}`}
        ref={wrapRef}
        data-pages={pages}
      >
        <div className="preview-modal-viewport">
          <div
            className="preview-modal-scaler"
            data-testid="preview-modal-scaler"
            style={{ width: designWidth * safeFit, height: designHeight * safeFit }}
          >
            <iframe
              ref={iframeRef}
              title={title}
              srcDoc={html}
              sandbox="allow-same-origin"
              className={m ? "preview-modal-iframe-ready" : "preview-modal-iframe-measuring"}
              onLoad={onFullFrameLoad}
              style={{
                width: designWidth,
                height: designHeight,
                transform: `scale(${safeFit})`,
                transformOrigin: "top left",
              }}
            />
            {m && pages > 1 && !m.separatePages &&
              Array.from({ length: pages - 1 }, (_, i) => (
                <div
                  key={i}
                  className="preview-modal-page-break"
                  aria-hidden="true"
                  style={{ top: (m.pageTop + (i + 1) * A4_HEIGHT) * safeFit }}
                />
              ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="doc-thumb-frame" ref={wrapRef}>
      <iframe
        title={title}
        sandbox=""
        srcDoc={html}
        tabIndex={-1}
        aria-hidden="true"
        style={{
          width: A4_WIDTH,
          height: A4_HEIGHT,
          transform: `scale(${scale})`,
        }}
      />
    </div>
  );
}

interface PreviewThumbProps {
  /** Stable cache key, e.g. `template:jakes-resume` or `project:p1:updatedAt`. */
  cacheKey: string;
  title: string;
  load: () => Promise<string>;
  onPreview?: (html: string) => void;
  className?: string;
}

/** Clickable A4 thumbnail; loads its HTML lazily and opens the preview modal on click. */
export default function PreviewThumb({ cacheKey, title, load, onPreview, className = "" }: PreviewThumbProps) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [html, setHtml] = useState("");
  const loaderRef = useRef(load);
  loaderRef.current = load;

  useEffect(() => {
    let alive = true;
    setStatus("loading");
    setHtml("");
    loaderRef
      .current()
      .then((value) => {
        if (!alive) return;
        setHtml(value);
        setStatus("ready");
      })
      .catch(() => {
        if (!alive) return;
        setStatus("error");
      });
    return () => {
      alive = false;
    };
  }, [cacheKey]);

  const { t } = useI18n();
  if (status === "loading") {
    return (
      <div className={`doc-thumb doc-thumb-loading ${className}`} aria-label={t("preview.loading-of", { name: title })}>
        <span className="spinner" aria-hidden="true" />
      </div>
    );
  }
  if (status === "error") {
    return (
      <div className={`doc-thumb doc-thumb-error ${className}`} title={t("preview.unavailable-title", { name: title })}>
        <span>{t("preview.unavailable")}</span>
      </div>
    );
  }
  return (
    <button
      type="button"
      className={`doc-thumb doc-thumb-ready ${className}`}
      onClick={(e) => {
        e.stopPropagation();
        onPreview?.(html);
      }}
      title={t("preview.preview-title", { name: title })}
      aria-label={t("preview.preview-title", { name: title })}
    >
      <PreviewFrame html={html} title={`Preview of ${title}`} />
    </button>
  );
}

/** Full-size preview modal reused by templates, documents, trash and table rows. */
export function PreviewModal({
  title,
  html,
  onClose,
}: {
  title: string;
  html: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <Modal title={`${t("preview.preview")} — ${title}`} onClose={onClose} wide>
      <PreviewFrame html={html} title={`Preview of ${title}`} mode="full" />
    </Modal>
  );
}
