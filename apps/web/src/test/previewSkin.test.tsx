import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  applyPreviewSkin,
  getPreviewSkin,
  previewSkinBg,
  previewSkinCss,
  setPreviewSkin,
} from "../previewSkin";

const KEY = "cvgood.previewSkin";

describe("previewSkin module", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("defaults to 'paper' (white, print-like) and persists a chosen skin", () => {
    expect(getPreviewSkin()).toBe("paper");
    setPreviewSkin("sepia");
    expect(localStorage.getItem(KEY)).toBe("sepia");
    expect(getPreviewSkin()).toBe("sepia");
  });

  it("ignores invalid stored values (falls back to 'paper')", () => {
    localStorage.setItem(KEY, "neon");
    expect(getPreviewSkin()).toBe("paper");
  });

  it("supports the color-paper skin (white paper, keeps the document's colors)", () => {
    setPreviewSkin("color-paper");
    expect(getPreviewSkin()).toBe("color-paper");

    const css = previewSkinCss("color-paper");
    // Page = white paper, dark base ink, light scheme.
    expect(css).toContain("background:#ffffff !important");
    expect(css).toContain("color-scheme:light");
    // ...but headings, links, code and tables are NOT overridden — the
    // document keeps its own colors (that's the difference from "paper").
    expect(css).not.toContain("h1,h2,h3,h4,h5,h6{color:");
    expect(css).not.toContain("a{color:");
    expect(css).not.toContain("code{background:");
    expect(css).not.toContain("table{border-color:");
    // Compare: the neutral paper skin *does* force those colors.
    const paperCss = previewSkinCss("paper");
    expect(paperCss).toContain("h1,h2,h3,h4,h5,h6{color:");
    expect(paperCss).toContain("a{color:");

    expect(previewSkinBg("color-paper", "dark")).toBe("#ffffff");
    expect(applyPreviewSkin("<h1>x</h1>", "color-paper")).toMatch(/^<style data-preview-skin="color-paper">/);
  });

  it("builds an override stylesheet for fixed skins only", () => {
    expect(previewSkinCss("auto")).toBe("");
    expect(previewSkinCss("paper")).toContain("background:#ffffff !important");
    expect(previewSkinCss("sepia")).toContain("background:#f4ecd8 !important");
    expect(previewSkinCss("dark")).toContain("background:#0b1c33 !important");
    for (const skin of ["paper", "sepia", "dark"] as const) {
      const css = previewSkinCss(skin);
      expect(css).toContain("!important");
      expect(css).toContain(`color-scheme:${skin === "dark" ? "dark" : "light"}`);
    }
  });

  it("injects the skin stylesheet into a full document", () => {
    const html = "<!doctype html><html><head><style>body{}</style></head><body>x</body></html>";
    const out = applyPreviewSkin(html, "paper");
    expect(out).toContain('<style data-preview-skin="paper">');
    // injected inside <head>, not after it
    expect(out.indexOf("data-preview-skin")).toBeGreaterThan(-1);
    expect(out.indexOf("data-preview-skin")).toBeLessThan(out.indexOf("</head>"));
    expect(out).not.toContain('data-preview-skin="sepia"');
  });

  it("handles headless fragments and leaves 'auto' untouched", () => {
    expect(applyPreviewSkin("<p>hi</p>", "auto")).toBe("<p>hi</p>");
    expect(applyPreviewSkin("<p>hi</p>", "sepia")).toMatch(/^<style data-preview-skin="sepia">/);
    expect(applyPreviewSkin("", "dark")).toBe("");
  });

  it("resolves the iframe background per skin", () => {
    expect(previewSkinBg("auto", "dark")).toBe("#0b1c33");
    expect(previewSkinBg("auto", "light")).toBe("#f2f7fd");
    expect(previewSkinBg("paper", "dark")).toBe("#ffffff");
    expect(previewSkinBg("sepia", "dark")).toBe("#f4ecd8");
    expect(previewSkinBg("dark", "light")).toBe("#0b1c33");
  });
});
