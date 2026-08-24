import { describe, it, expect } from "vitest";
import {
  PAPER_MM,
  THEME_BG,
  applyPreviewPage,
  deskColor,
  pageSizePx,
  previewPageCss,
} from "../previewPage";

describe("previewPage page sizes", () => {
  it("matches the physical paper sizes at 96 dpi", () => {
    // A4 210×297 mm → 794×1123 px.
    expect(pageSizePx("a4", "portrait")).toEqual({ w: 794, h: 1123 });
    // Letter 215.9×279.4 mm → 816×1056 px.
    expect(pageSizePx("letter", "portrait")).toEqual({ w: 816, h: 1056 });
    // Legal and A5 follow their mm dimensions.
    expect(pageSizePx("legal", "portrait").h).toBeGreaterThan(pageSizePx("a4", "portrait").h);
    expect(pageSizePx("a5", "portrait")).toEqual({ w: 559, h: 794 });
  });

  it("swaps width/height for landscape orientation", () => {
    const p = pageSizePx("a4", "portrait");
    const l = pageSizePx("a4", "landscape");
    expect(l).toEqual({ w: p.h, h: p.w });
    expect(l.w).toBeGreaterThan(l.h);
  });

  it("exposes the paper table for all supported sizes", () => {
    expect(Object.keys(PAPER_MM).sort()).toEqual(["a4", "a5", "legal", "letter"]);
  });
});

describe("previewPage desk color", () => {
  it("darkens a hex color", () => {
    expect(deskColor("#ffffff")).toBe("rgb(230, 230, 230)");
    expect(deskColor("#0f1616")).toBe("rgb(14, 20, 20)");
  });

  it("returns non-hex colors untouched", () => {
    expect(deskColor("rgb(1,2,3)")).toBe("rgb(1,2,3)");
    expect(deskColor("")).toBe("");
  });
});

describe("previewPageCss", () => {
  it("sizes the sheet from the paper and orientation", () => {
    const css = previewPageCss("a4", "portrait", "#ffffff");
    expect(css).toContain("--doc-page-w:794px");
    expect(css).toContain("--doc-page-h:1123px");
    expect(css).toContain("--doc-page-pad:45px");
    // Landscape letter swaps the dimensions.
    const letterLand = previewPageCss("letter", "landscape", "#ffffff");
    expect(letterLand).toContain("--doc-page-w:1056px");
    expect(letterLand).toContain("--doc-page-h:816px");
  });

  it("keeps the frame viewport-locked and scrollable, with a single-sheet fallback", () => {
    const css = previewPageCss("a4", "portrait", "#ffffff");
    // The frame document is exactly viewport height; the body grows from it…
    expect(css).toContain("html{height:100%}");
    expect(css).toContain("body{min-height:100%");
    // …and the pre-pagination fallback card is at least one printing page tall.
    expect(css).toContain(
      "min-height:calc(var(--doc-page-h) - var(--doc-gap-top) - var(--doc-gap-bottom))",
    );
    expect(css).toContain("max-width:var(--doc-page-w)");
  });

  it("styles each printable page card from the paper size and print margin", () => {
    const css = previewPageCss("a4", "portrait", "#ffffff");
    expect(css).toContain(
      ".preview-sheet{width:var(--doc-page-w);max-width:100%;height:var(--doc-page-h);",
    );
    expect(css).toContain("padding:var(--doc-page-pad);overflow:hidden;margin:0 auto var(--doc-gap)");
    expect(css).toContain(".preview-sheet:last-child{margin-bottom:0}");
  });

  it("shows the page card on a darkened desk", () => {
    const css = previewPageCss("a4", "portrait", "#ffffff");
    expect(css).toContain("--doc-page-bg:#ffffff");
    expect(css).toContain("--doc-desk:rgb(230, 230, 230)");
    expect(css).toContain("background:var(--doc-desk)!important");
    expect(css).toContain("background:var(--doc-page-bg)!important");
  });

  it("is scoped to screen media so printing keeps the converter's @page CSS", () => {
    const css = previewPageCss("a4", "portrait", "#ffffff");
    expect(css.startsWith("@media screen{")).toBe(true);
    expect(css.trimEnd().endsWith("}")).toBe(true);
  });
});

describe("applyPreviewPage", () => {
  it("injects the sheet stylesheet into the head of a converted document", () => {
    const doc =
      '<!doctype html><html><head><title>x</title></head><body><main class="doc-main"><h1>CV</h1></main></body></html>';
    const out = applyPreviewPage(doc, "a4", "portrait", "#ffffff");
    expect(out).toContain('<style data-preview-page="sheet">');
    expect(out.indexOf("<style data-preview-page")).toBeLessThan(out.indexOf("</head>"));
    expect(out).toContain("--doc-page-h:1123px");
  });

  it("leaves raw HTML files (no .doc-main) untouched", () => {
    const raw = '<!doctype html><html><body><p>my own look</p></body></html>';
    expect(applyPreviewPage(raw, "a4", "portrait", "#ffffff")).toBe(raw);
  });

  it("prepends the sheet for fragments that carry .doc-main", () => {
    const frag = '<main class="doc-main"><p>x</p></main>';
    const out = applyPreviewPage(frag, "a4", "portrait", "#ffffff");
    expect(out.startsWith('<style data-preview-page="sheet">')).toBe(true);
    expect(out).toContain('<main class="doc-main">');
  });

  it("maps every export theme to a document background", () => {
    for (const theme of ["dark", "light", "paper", "sepia", "color-paper"]) {
      expect(THEME_BG[theme]).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
});
