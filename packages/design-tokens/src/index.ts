/**
 * CVgood design tokens — the single source of truth for the look & feel.
 *
 * The web app mirrors these as CSS custom properties in `@cvgood/ui`'s
 * stylesheet (static palettes under `:root` / `:root[data-theme="light"]` —
 * see the drift-guard test in `apps/web/src/test/theme.test.tsx`); the mobile
 * app can consume the raw palette objects. Adding a new theme = adding a
 * palette + a `ThemeName` entry here, then the matching CSS block + docs.
 *
 * Palette identity: CV Plus is the warm-blue product (navy chrome, sky-blue
 * accent, light = blue-tinted surfaces). Interview Assistant keeps its teal
 * palette — the two products live side by side in the Second Life store.
 * Same glass cards, radii and 45° pinstriped background as Interview Assistant.
 */

export type ThemeName = "light" | "dark";

export interface Palette {
  /** App background. */
  bg: string;
  /** Recessed surface (code / inline panels). */
  surface: string;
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
   * deeper blue than `accent` so a white label keeps WCAG AA contrast.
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
  bg: "#071426",
  surface: "#0b1c33",
  panel: "#0f2540",
  raised: "#153354",
  hover: "#1e4470",
  border: "#27496e",
  text: "#e8f1fb",
  muted: "#9db4cf",
  accent: "#6cb6ff",
  accentDim: "rgba(108,182,255,0.16)",
  // Deep blue fill so the white primary-button label keeps WCAG AA contrast.
  accentStrong: "#1f5fa8",
  accentContrast: "#ffffff",
  danger: "#f87171",
  dangerDim: "rgba(248,113,113,0.14)",
  dangerContrast: "#071426",
  success: "#4ade80",
  codeBg: "#0b1c33",
  codeText: "#e8f1fb",
  toastBg: "#153354",
  focus: "#6cb6ff",
  overlay: "rgba(0,0,0,0.65)",
};

export const light: Palette = {
  bg: "#f2f7fd",
  surface: "#f8fbff",
  panel: "#ffffff",
  raised: "#ffffff",
  hover: "#e6f0fb",
  border: "#c9d9ee",
  text: "#10243d",
  muted: "#516a86",
  // Deep enough blue for WCAG AA on the blue-tinted surfaces.
  accent: "#1b63b8",
  accentDim: "rgba(27,99,184,0.12)",
  accentStrong: "#1b63b8",
  accentContrast: "#ffffff",
  danger: "#be3a2b",
  dangerDim: "rgba(190,58,43,0.12)",
  dangerContrast: "#ffffff",
  success: "#0f8a55",
  codeBg: "#f8fbff",
  codeText: "#10243d",
  toastBg: "#ffffff",
  focus: "#1b63b8",
  overlay: "rgba(7,20,38,0.35)",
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
  sm: 8,
  md: 12,
  lg: 20,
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
    "--bg-surface": p.surface,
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
