/**
 * CV template selection — popular CV layouts (Overleaf-style) that restyle the
 * converted document's typography and columns.
 *
 * The template is a shared preview/export setting: the preview re-converts
 * with it (so the preview shows the exact template) and exports pass it to the
 * converter, so the downloaded HTML/PDF has the same layout. The preview skin
 * still controls the color scheme. Persists in localStorage
 * (`cvgood.template`), following the theme.ts / previewSkin.ts pattern. The
 * empty string means "no template — the app's own layout".
 */

import { useEffect, useReducer } from "react";
import type { CvTemplate, CvTemplateId } from "@cvgood/shared";

export interface CvTemplateOption {
  id: CvTemplateId;
  label: string;
  icon: string;
  /** One-line description shown in the dropdown. */
  blurb: string;
}

/** The 10 most popular CV styles (Overleaf gallery), in a sensible order. */
export const CV_TEMPLATE_OPTIONS: readonly CvTemplateOption[] = [
  { id: "classic", label: "Classic", icon: "▤", blurb: "Jake's Resume — clean single column" },
  { id: "deedy", label: "Deedy", icon: "▥", blurb: "Deedy Resume — compact two columns" },
  { id: "altacv", label: "AltaCV", icon: "◫", blurb: "Elegant sections with trailing rules" },
  { id: "fancy", label: "Fancy", icon: "❖", blurb: "Ruled headings with accent bands" },
  { id: "academic", label: "Academic", icon: "§", blurb: "Serif layout, publications-friendly" },
  { id: "twocolumn", label: "Two-column", icon: "▦", blurb: "Balanced two-column flow" },
  { id: "engineering", label: "Engineering", icon: "⚙", blurb: "Compact, dense, small caps" },
  { id: "minimal", label: "Minimal", icon: "◌", blurb: "Airy modern whitespace" },
  { id: "serif", label: "Serif", icon: "¶", blurb: "Classic formal serif" },
  { id: "creative", label: "Creative", icon: "✦", blurb: "Bold accents and diamond bullets" },
];

export function templateOption(id: CvTemplate): CvTemplateOption | undefined {
  return CV_TEMPLATE_OPTIONS.find((t) => t.id === id);
}

/* ------------------------------ persistence ------------------------------ */

const STORAGE_KEY = "cvgood.template";
const listeners = new Set<() => void>();

function readStored(): CvTemplate {
  try {
    const v = localStorage.getItem(STORAGE_KEY) as CvTemplate | null;
    if (v && templateOption(v)) return v;
  } catch {
    // storage unavailable — fall through to the default
  }
  return "";
}

export function getCvTemplate(): CvTemplate {
  return readStored();
}

export function setCvTemplate(template: CvTemplate): void {
  try {
    if (template) localStorage.setItem(STORAGE_KEY, template);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // non-fatal: the in-memory preference still applies for this session
  }
  notify();
}

function notify(): void {
  for (const fn of listeners) fn();
}

/** Subscribe to template changes; returns an unsubscribe function. */
export function subscribeCvTemplate(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** React hook: current CV template, re-renders on changes. */
export function useCvTemplate(): CvTemplate {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => subscribeCvTemplate(force), []);
  return getCvTemplate();
}
