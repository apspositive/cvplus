/**
 * Preview page-sheet styling.
 *
 * The preview iframe renders the converted document as real printable pages:
 * the pane shows a desk (the document's background, slightly darkened) with
 * centered page cards, each exactly one sheet of the selected paper size (A4
 * portrait by default) with the converter's print margin (12 mm). The
 * paginator (see `previewPager.ts`) splits the document's blocks across the
 * cards after the frame loads; until then the CSS keeps a single-sheet
 * fallback so there is no unstyled flash. The frame document is locked to the
 * viewport height and scrolls internally — it never expands the app layout.
 *
 * This is injected client-side into the iframe's document only — exported
 * files keep the converter's real `@page` print CSS untouched.
 */

import type { PageOrientation, PaperSize } from "@cvgood/shared";

/** Physical paper sizes in millimetres (portrait w×h) — matches the converter. */
export const PAPER_MM: Record<PaperSize, [number, number]> = {
  a4: [210, 297],
  a5: [148, 210],
  letter: [215.9, 279.4],
  legal: [215.9, 355.6],
};

/** Pixels per millimetre at 96 dpi. */
const PX_PER_MM = 96 / 25.4;

/** The converter's print margin (`@page{margin:12mm}`) in px at 96 dpi. */
export const PRINT_MARGIN_PX = Math.round(12 * PX_PER_MM);

export interface PageSizePx {
  w: number;
  h: number;
}

/** Page width/height in pixels at 96 dpi, honouring the orientation. */
export function pageSizePx(paper: PaperSize, orientation: PageOrientation): PageSizePx {
  const [w, h] = PAPER_MM[paper];
  if (orientation === "landscape") return { w: Math.round(h * PX_PER_MM), h: Math.round(w * PX_PER_MM) };
  return { w: Math.round(w * PX_PER_MM), h: Math.round(h * PX_PER_MM) };
}

/**
 * Background colors of the converter's document themes (the export view shows
 * the exported doc as-is, so its page background is the theme's `bg`).
 */
export const THEME_BG: Record<string, string> = {
  dark: "#0f1616",
  light: "#f4f8ee",
  paper: "#ffffff",
  sepia: "#f4ecd8",
  "color-paper": "#ffffff",
};

/** Desk padding around the page cards, px. */
const GAP_TOP = 16;
const GAP_BOTTOM = 24;
/** Desk gap between stacked pages, px. */
const PAGE_GAP = 28;

/**
 * Slightly darken a `#rrggbb` color — the "desk" the page cards sit on. Falls
 * back to the input for anything that isn't a plain hex color.
 */
export function deskColor(pageBg: string, amount = 0.1): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(pageBg);
  if (!m) return pageBg;
  const n = parseInt(m[1], 16);
  const ch = (shift: number) => Math.round(((n >> shift) & 0xff) * (1 - amount));
  return `rgb(${ch(16)}, ${ch(8)}, ${ch(0)})`;
}

/**
 * Page-sheet stylesheet for a paper size and the document's own background.
 *
 * `html` is locked to the viewport height and `body` grows from it, so the
 * frame's document scrolls instead of expanding the app layout. Before the
 * paginator runs, `.doc-main` is one sheet at least a printing page tall; the
 * paginator replaces it with stacked `.preview-sheet` cards, each exactly the
 * paper size with the print margin. Wrapped in `@media screen` so printing the
 * preview uses the converter's own `@page` print CSS instead of the sheet
 * layout.
 */
export function previewPageCss(paper: PaperSize, orientation: PageOrientation, pageBg: string): string {
  const { w, h } = pageSizePx(paper, orientation);
  return [
    "@media screen{",
    `:root{--doc-page-w:${w}px;--doc-page-h:${h}px;--doc-page-pad:${PRINT_MARGIN_PX}px;`,
    `--doc-page-bg:${pageBg};--doc-desk:${deskColor(pageBg)};`,
    `--doc-gap:${PAGE_GAP}px;--doc-gap-top:${GAP_TOP}px;--doc-gap-bottom:${GAP_BOTTOM}px}`,
    "html{height:100%}",
    "body{min-height:100%;background:var(--doc-desk)!important;display:flex;flex-direction:column;",
    "align-items:center;padding:var(--doc-gap-top) 0 var(--doc-gap-bottom)}",
    ".doc-header{width:100%}",
    // Fallback before the paginator runs: the document reads as one sheet.
    ".doc-main{width:100%;max-width:var(--doc-page-w);",
    "min-height:calc(var(--doc-page-h) - var(--doc-gap-top) - var(--doc-gap-bottom));",
    "background:var(--doc-page-bg)!important;box-shadow:0 1px 2px rgba(0,0,0,.07),0 10px 28px rgba(0,0,0,.12);border-radius:2px}",
    // Real printable pages created by previewPager.ts: each card is exactly
    // one sheet of the paper with the print margin, stacked on the desk.
    ".preview-sheet{width:var(--doc-page-w);max-width:100%;height:var(--doc-page-h);",
    "box-sizing:border-box;background:var(--doc-page-bg)!important;",
    "box-shadow:0 1px 2px rgba(0,0,0,.07),0 10px 28px rgba(0,0,0,.12);border-radius:2px;",
    "padding:var(--doc-page-pad);overflow:hidden;margin:0 auto var(--doc-gap)}",
    ".preview-sheet:last-child{margin-bottom:0}",
    "}",
  ].join("\n");
}

/**
 * Inject the page-sheet stylesheet into a preview document. Converted
 * documents carry `<main class="doc-main">`; raw HTML files (which keep their
 * own look) are left untouched. Full documents get the style in the head;
 * fragments get it prepended.
 */
export function applyPreviewPage(
  html: string,
  paper: PaperSize,
  orientation: PageOrientation,
  pageBg: string,
): string {
  if (!html || !/<main class="doc-main"/.test(html)) return html;
  const tag = `<style data-preview-page="sheet">\n${previewPageCss(paper, orientation, pageBg)}\n</style>`;
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, () => `${tag}\n</head>`);
  return `${tag}\n${html}`;
}
