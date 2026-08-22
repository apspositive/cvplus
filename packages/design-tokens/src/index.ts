/**
 * CVgood design tokens — the single source of truth for the look & feel.
 *
 * The web app mirrors these as CSS custom properties in `apps/web/src/styles.css`
 * (static palettes under `:root` / `:root[data-theme=...]` — see the drift-guard
 * test in `apps/web/src/test/theme.test.ts`); the mobile app can consume the raw
 * palette objects. Adding a new theme = adding a palette + a `ThemeName` entry
 * here, then the matching CSS block + docs.
 *
 * Named themes: dark = teal, light = pistachio.
 */

export type ThemeName = "light" | "dark";

export interface Palette {
  /** App background. */
  bg: string;
  /** Panel / card background. */
  panel: string;
  /** Raised surfaces (menus, dialogs, hovers). */
  raised: string;
  /** Hover background. */
  hover: string;
  /** Borders. */
  border: string;
  /** Primary text. */
  text: string;
  /** Secondary text. */
  muted: string;
  /** Accent (links, primary buttons). */
  accent: string;
  accentDim: string;
  /**
   * Fill color for primary buttons and filled badges. In dark mode this is a
   * deeper teal than `accent` so a white label keeps WCAG AA contrast.
   */
  accentStrong: string;
  /** Text color placed ON top of `accentStrong` (primary button label). */
  accentContrast: string;
  /** Danger (destructive actions, errors). */
  danger: string;
  dangerDim: string;
  /** Text color placed ON top of the danger color (danger button hover). */
  dangerContrast: string;
  /** Success / positive state. */
  success: string;
  /** Code / editor background. */
  codeBg: string;
  /** Code text. */
  codeText: string;
  /** Toast surface. */
  toastBg: string;
  /** Focus ring color. */
  focus: string;
  /** Overlay behind modals. */
  overlay: string;
}

export const dark: Palette = {
  bg: "#0f1616",
  panel: "#16201f",
  raised: "#1d2b2a",
  hover: "#243432",
  border: "#2f423f",
  text: "#e6efee",
  muted: "#9db0ad",
  accent: "#14b8a6",
  accentDim: "rgba(20,184,166,0.16)",
  accentStrong: "#0f766e",
  accentContrast: "#ffffff",
  danger: "#f07168",
  dangerDim: "rgba(240,113,104,0.14)",
  dangerContrast: "#0f1616",
  success: "#4fae6e",
  codeBg: "#16201f",
  codeText: "#e6efee",
  toastBg: "#1d2b2a",
  focus: "#14b8a6",
  overlay: "rgba(0,0,0,0.6)",
};

export const light: Palette = {
  bg: "#e7eedb",
  panel: "#f2f6ea",
  raised: "#f7faf2",
  hover: "#dfe8d1",
  border: "#c9d6b8",
  text: "#24301f",
  muted: "#5f6f52",
  // Deep enough green for WCAG AA (>= 4.5) as link text, button labels and
  // badge text on the pistachio surfaces (verified in packages/ui tests).
  accent: "#466e24",
  accentDim: "rgba(70,110,36,0.13)",
  accentStrong: "#466e24",
  accentContrast: "#ffffff",
  danger: "#a33d36",
  dangerDim: "rgba(163,61,54,0.12)",
  dangerContrast: "#ffffff",
  success: "#3c7d4e",
  codeBg: "#e9f0de",
  codeText: "#24301f",
  toastBg: "#f2f6ea",
  focus: "#466e24",
  overlay: "rgba(30,40,20,0.4)",
};

export const palettes: Record<ThemeName, Palette> = { light, dark };

/* ------------------------------------------------------------------ */
/* Spacing / radii / typography / elevation                            */
/* ------------------------------------------------------------------ */

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
} as const;

export const radius = {
  sm: 6,
  md: 8,
  lg: 12,
} as const;

export const fontSize = {
  sm: 12,
  md: 14,
  lg: 16,
  xl: 22,
} as const;

export const fontFamily = {
  ui: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`,
  mono: `"SF Mono", "Fira Code", Menlo, Consolas, monospace`,
} as const;

export const zIndex = {
  menu: 100,
  modal: 200,
  toast: 300,
} as const;

export const shadow = {
  modal: "0 12px 32px rgba(0,0,0,0.45)",
} as const;

/** CSS custom properties for the web app (`--bg`, `--accent`, ...). */
export function cssVars(p: Palette): Record<string, string> {
  return {
    "--bg": p.bg,
    "--bg-panel": p.panel,
    "--bg-raised": p.raised,
    "--bg-hover": p.hover,
    "--border": p.border,
    "--text": p.text,
    "--muted": p.muted,
    "--accent": p.accent,
    "--accent-dim": p.accentDim,
    "--accent-strong": p.accentStrong,
    "--accent-contrast": p.accentContrast,
    "--danger": p.danger,
    "--danger-dim": p.dangerDim,
    "--danger-contrast": p.dangerContrast,
    "--success": p.success,
    "--code-bg": p.codeBg,
    "--code-text": p.codeText,
    "--toast-bg": p.toastBg,
    "--focus": p.focus,
    "--overlay": p.overlay,
    "--radius": `${radius.md}px`,
    "--radius-sm": `${radius.sm}px`,
    "--radius-lg": `${radius.lg}px`,
    "--shadow": shadow.modal,
  };
}
