/**
 * WCAG 2.x contrast helpers — used by the `@cvgood/ui` contrast tests to
 * guarantee the token pairings stay readable in every theme.
 */

function linearize(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Relative luminance of a `#rrggbb` color (0..1). */
export function hexLuminance(hex: string): number {
  const normalized = hex.trim().replace(/^#/, "");
  const full = normalized.length === 3 ? normalized.split("").map((c) => c + c).join("") : normalized;
  const n = parseInt(full, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

/** WCAG contrast ratio between two `#rrggbb` colors (1..21). */
export function contrastRatio(a: string, b: string): number {
  const [l1, l2] = [hexLuminance(a), hexLuminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

/** True when the ratio passes WCAG AA for its text size class. */
export function wcagAA(ratio: number, large = false): boolean {
  return ratio >= (large ? 3 : 4.5);
}

/** Composite a semi-transparent rgba color over a solid background → #rrggbb. */
export function blend(rgba: string, background: string): string {
  const match = rgba.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
  if (!match) return rgba;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  const alpha = match[4] === undefined ? 1 : Number(match[4]);
  const bgRgb = [background.slice(1, 3), background.slice(3, 5), background.slice(5, 7)].map((h) => parseInt(h, 16));
  const out = [r, g, b].map((channel, i) => Math.round(alpha * channel + (1 - alpha) * bgRgb[i]));
  return "#" + out.map((v) => v.toString(16).padStart(2, "0")).join("");
}
