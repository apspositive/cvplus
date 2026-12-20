/**
 * Styled HTML export helpers.
 *
 * HTML templates are complete, self-contained documents whose inline `<style>`
 * defines the exact look. When a user requests a print-optimized HTML/PDF
 * export we only need to add the paper size/orientation and the page-fit scale
 * — the template's own CSS (colors, typography, columns, margins) stays intact
 * so the PDF printed from this HTML matches the HTML export pixel-for-pixel.
 */

export type PaperSize = "a4" | "a5" | "letter" | "legal";

export interface PrintSettings {
  paperSize: PaperSize;
  orientation: "portrait" | "landscape";
  pages: number;
}

const PAPER_NAMES: Record<PaperSize, string> = {
  a4: "A4",
  a5: "A5",
  letter: "Letter",
  legal: "Legal",
};

const PAPER_SIZES: readonly PaperSize[] = ["a4", "a5", "letter", "legal"];

/** Same page-fit scale mapping the converter uses (fallback._print_scale). */
export function scaleForPages(pages: number): number {
  if (pages <= 1) return 0.78;
  if (pages === 2) return 0.9;
  if (pages === 3) return 1.0;
  return 1.05;
}

/** Validate + clamp the `?print=true&paper=…&orientation=…&pages=…` query. */
export function buildPrintSettings(query: Record<string, unknown>): PrintSettings | undefined {
  if (query.print !== "true") return undefined;
  const paper = PAPER_SIZES.includes(String(query.paper) as PaperSize)
    ? (String(query.paper) as PaperSize)
    : "a4";
  const orientation = query.orientation === "landscape" ? "landscape" : "portrait";
  const pages = Math.min(4, Math.max(1, Number(query.pages) || 1));
  return { paperSize: paper, orientation, pages };
}

/**
 * Inject a small print stylesheet into a full HTML document: `@page` sets the
 * paper size/orientation (template margins cascade untouched) and a print-only
 * `zoom` fits the requested page count. Without print options the document is
 * returned unchanged so its own CSS is the single source of truth.
 */
export function applyHtmlPrintOptions(html: string, print: PrintSettings | undefined): string {
  if (!print) return html;
  const paper = PAPER_NAMES[print.paperSize] ?? "A4";
  const scale = scaleForPages(print.pages);
  const style =
    `<style data-cvplus-print="true">\n` +
    `@page { size: ${paper} ${print.orientation}; }\n` +
    `@media print { html { -webkit-print-color-adjust: exact; print-color-adjust: exact; zoom: ${scale}; } }\n` +
    `</style>`;
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, () => `${style}\n</head>`);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (m) => `${m}\n<head>${style}</head>`);
  return `${style}\n${html}`;
}
