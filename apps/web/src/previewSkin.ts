/**
 * Preview style (skin) for the document preview pane.
 *
 * The converter returns a full, app-themed document for Markdown/LaTeX, and
 * raw HTML files keep their own look. A skin lets the user override that for
 * *previewing only* — the exported file is never touched. Skins are applied
 * client-side by injecting a small `!important` stylesheet into the iframe
 * document, so switching styles is instant (no re-conversion).
 *
 * The **default is "paper"** — a white, print-like rendering that matches the
 * exported document — so the preview always looks like the printed output
 * first. Users can turn the white theme off from the dropdown (Follow app
 * theme / Sepia / Dark). The choice persists in localStorage
 * (`cvgood.previewSkin`), and `usePreviewSkin` re-renders on changes.
 */

import { useEffect, useReducer } from "react";
import type { IconName } from "@cvgood/ui";
import { getResolvedTheme } from "./theme";

export type PreviewSkin = "auto" | "paper" | "sepia" | "dark" | "color-paper";

export const PREVIEW_SKIN_OPTIONS: readonly { value: PreviewSkin; label: string; labelKey: string; icon: IconName }[] = [
  { value: "auto", label: "Follow app theme", labelKey: "preview.skin-auto", icon: "monitor" },
  { value: "paper", label: "Paper", labelKey: "preview.skin-paper", icon: "file-text" },
  { value: "color-paper", label: "Color paper", labelKey: "preview.skin-color-paper", icon: "image" },
  { value: "sepia", label: "Sepia", labelKey: "preview.skin-sepia", icon: "book" },
  { value: "dark", label: "Dark", labelKey: "preview.skin-dark", icon: "moon" },
];

interface SkinPalette {
  scheme: "light" | "dark";
  bg: string;
  text: string;
  muted: string;
  border: string;
  accent: string;
  codeBg: string;
  codeText: string;
  raised: string;
}

/** Fixed skins mirror the app tokens where they overlap (dark = CV Plus blue). */
const SKIN_PALETTES: Record<Exclude<PreviewSkin, "auto">, SkinPalette> = {
  paper: {
    scheme: "light",
    bg: "#ffffff",
    text: "#1f2937",
    muted: "#6b7280",
    border: "#e5e7eb",
    accent: "#1b63b8",
    codeBg: "#f3f4f6",
    codeText: "#111827",
    raised: "#f9fafb",
  },
  sepia: {
    scheme: "light",
    bg: "#f4ecd8",
    text: "#5b4636",
    muted: "#8a7360",
    border: "#ddd0b8",
    accent: "#9a6b1f",
    codeBg: "#efe6d0",
    codeText: "#4a3a28",
    raised: "#efe7d2",
  },
  // White paper page that keeps the document's colors (see previewSkinCss —
  // only the page chrome is overridden, heading/link/code colors are kept).
  "color-paper": {
    scheme: "light",
    bg: "#ffffff",
    text: "#1f2937",
    muted: "#6b7280",
    border: "#e5e7eb",
    accent: "#1b63b8",
    codeBg: "#f3f4f6",
    codeText: "#111827",
    raised: "#f9fafb",
  },
  dark: {
    scheme: "dark",
    bg: "#0b1c33",
    text: "#e8f1fb",
    muted: "#9db4cf",
    border: "#27496e",
    accent: "#6cb6ff",
    codeBg: "#0f2540",
    codeText: "#e8f1fb",
    raised: "#153354",
  },
};

/** Background for the iframe element itself (no white edges around the doc). */
export function previewSkinBg(skin: PreviewSkin, resolvedTheme: "dark" | "light"): string {
  if (skin === "auto") return resolvedTheme === "dark" ? "#0b1c33" : "#f2f7fd";
  return SKIN_PALETTES[skin].bg;
}

/**
 * The converter theme that matches the current preview skin — what exports
 * use, so the exported document looks exactly like the preview. "auto" falls
 * back to the resolved app theme; the default skin is white "paper".
 */
export function exportTheme(): "light" | "dark" | "paper" | "sepia" | "color-paper" {
  const skin = getPreviewSkin();
  if (skin === "auto") return getResolvedTheme();
  return skin;
}

/**
 * Stylesheet that overrides the document's own styles for a fixed skin.
 * `!important` beats both the converter's embedded stylesheet and any inline
 * styles in raw HTML files. "auto" injects nothing (the document keeps its
 * native look, which already follows the app theme for converted files).
 *
 * "color-paper" is the exception: it only turns the page into white paper
 * (background + base ink + header chrome) and deliberately leaves headings,
 * links, code, blockquotes and tables alone — so the document keeps its own
 * colors instead of being flattened like the neutral "paper" skin.
 */
export function previewSkinCss(skin: PreviewSkin): string {
  if (skin === "auto") return "";
  const p = SKIN_PALETTES[skin];
  const chrome = [
    `:root{color-scheme:${p.scheme}}`,
    `html,body{background:${p.bg} !important;color:${p.text} !important}`,
    `.doc-header{background:${p.raised} !important;border-bottom-color:${p.border} !important}`,
    `.doc-brand{color:${p.text} !important}`,
    `.doc-tagline{color:${p.muted} !important}`,
  ];
  if (skin === "color-paper") return chrome.join("\n");
  return [
    ...chrome,
    `h1,h2,h3,h4,h5,h6{color:${p.text} !important}`,
    `h1,h2{border-bottom-color:${p.border} !important}`,
    `a{color:${p.accent} !important}`,
    `code{background:${p.codeBg} !important;color:${p.codeText} !important}`,
    `pre{background:${p.codeBg} !important;border-color:${p.border} !important}`,
    `pre code{background:none !important}`,
    `blockquote{border-left-color:${p.accent} !important;color:${p.muted} !important}`,
    `hr{border-color:${p.border} !important}`,
    `table{border-color:${p.border} !important}`,
    `th,td{border-color:${p.border} !important}`,
    `th{background:${p.raised} !important}`,
  ].join("\n");
}

/**
 * Inject the skin stylesheet into a document string. Leaves "auto" and empty
 * input untouched; handles full documents (with a head), bare <html> shells
 * and plain fragments.
 */
export function applyPreviewSkin(html: string, skin: PreviewSkin): string {
  if (skin === "auto" || !html) return html;
  const tag = `<style data-preview-skin="${skin}">\n${previewSkinCss(skin)}\n</style>`;
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, () => `${tag}\n</head>`);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (m) => `${m}\n${tag}`);
  return `${tag}\n${html}`;
}

/* ------------------------------ persistence ------------------------------ */

const STORAGE_KEY = "cvgood.previewSkin";
const listeners = new Set<() => void>();

function readStored(): PreviewSkin {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === "auto" || v === "paper" || v === "sepia" || v === "dark" || v === "color-paper") return v;
  } catch {
    // storage unavailable — fall through to the default
  }
  // Default to the white, print-like "paper" skin so the preview matches the
  // exported document; the dropdown can turn it off (auto / sepia / dark /
  // color-paper).
  return "paper";
}

export function getPreviewSkin(): PreviewSkin {
  return readStored();
}

export function setPreviewSkin(skin: PreviewSkin): void {
  try {
    localStorage.setItem(STORAGE_KEY, skin);
  } catch {
    // non-fatal: the in-memory preference still applies for this session
  }
  notify();
}

function notify(): void {
  for (const fn of listeners) fn();
}

/** Subscribe to preview-skin changes; returns an unsubscribe function. */
export function subscribePreviewSkin(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** React hook: current preview skin, re-renders on changes. */
export function usePreviewSkin(): PreviewSkin {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => subscribePreviewSkin(force), []);
  return getPreviewSkin();
}
