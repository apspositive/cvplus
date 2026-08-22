import { describe, expect, it } from "vitest";
import { dark, light, type Palette } from "@cvgood/design-tokens";
import { blend, contrastRatio, wcagAA } from "../contrast";

/**
 * Contrast contract for the CVgood design tokens.
 *
 * Text pairings must meet WCAG AA (≥ 4.5 for normal text, ≥ 3 for large text).
 * The only deliberate exceptions are the tiny decorative badge tints
 * (`--accent` on `--accent-dim`), which are still held to ≥ 3.
 */
function assertPair(theme: string, label: string, fg: string, bg: string, min = 4.5): void {
  const ratio = contrastRatio(fg, bg);
  expect(ratio, `${theme}: ${label} (${fg} on ${bg})`).toBeGreaterThanOrEqual(min);
}

function checkPalette(theme: string, p: Palette): void {
  assertPair(theme, "text on bg", p.text, p.bg);
  assertPair(theme, "text on panel", p.text, p.panel);
  assertPair(theme, "muted on bg", p.muted, p.bg);
  assertPair(theme, "muted on raised", p.muted, p.raised);
  assertPair(theme, "accent (link text) on bg", p.accent, p.bg);
  assertPair(theme, "accent on panel", p.accent, p.panel);
  // Primary button: accent-contrast label on the deep accent fill.
  assertPair(theme, "primary button label on accent-strong", p.accentContrast, p.accentStrong);
  // Unread badge: white label on the deep accent fill.
  assertPair(theme, "unread badge label on accent-strong", p.accentContrast, p.accentStrong);
  // Danger button hover: danger-contrast label on the danger fill.
  assertPair(theme, "danger button label on danger", p.dangerContrast, p.danger);
  // Badges: accent on the dimmed accent surface (composited over panel).
  const accentSurface = blend(p.accentDim, p.panel);
  assertPair(theme, "badge accent on accent-dim", p.accent, accentSurface, 3);
  // Danger text on the dimmed danger surface.
  const dangerSurface = blend(p.dangerDim, p.panel);
  assertPair(theme, "danger text on danger-dim", p.danger, dangerSurface, 3);
}

describe("design-token contrast (WCAG AA)", () => {
  it("dark (teal) theme keeps text readable", () => {
    checkPalette("dark", dark);
  });

  it("light (pistachio) theme keeps text readable", () => {
    checkPalette("light", light);
  });

  it("themes actually differ (teal vs pistachio)", () => {
    expect(dark.accent).not.toBe(light.accent);
  });
});

describe("contrast helpers", () => {
  it("computes the WCAG ratio for black/white", () => {
    expect(contrastRatio("#ffffff", "#000000")).toBeGreaterThan(20);
    expect(contrastRatio("#000000", "#000000")).toBe(1);
  });

  it("wcagAA respects the text-size threshold", () => {
    expect(wcagAA(4.5)).toBe(true);
    expect(wcagAA(4.49)).toBe(false);
    expect(wcagAA(3, true)).toBe(true);
    expect(wcagAA(2.99, true)).toBe(false);
  });

  it("blends rgba over a background", () => {
    expect(blend("rgba(20,184,166,0.16)", "#16201f")).toBe("#163835");
    expect(blend("rgba(255,0,0,1)", "#000000")).toBe("#ff0000");
  });
});
