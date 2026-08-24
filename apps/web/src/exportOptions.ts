/**
 * Shared print/export options — the single source of truth that *links* the
 * preview to the export.
 *
 * The "Print optimized" settings (paper size, orientation, target pages) are
 * edited on the preview page (`PrintOptionsMenu` in `PreviewPane`) and used
 * both for the actual export/print and for the preview's "Export view" mode,
 * so what you see in the preview is exactly what gets exported. Persists in
 * localStorage (`cvgood.export`), following the `theme.ts` / `previewSkin.ts`
 * pattern.
 */

import { useEffect, useReducer } from "react";
import { DEFAULT_PRINT, type PrintExportOptions } from "./api/client";

const STORAGE_KEY = "cvgood.export";
const listeners = new Set<() => void>();

const PAPERS = new Set(["a4", "a5", "letter", "legal"]);
const ORIENTATIONS = new Set(["portrait", "landscape"]);

/**
 * Cache keyed by the raw stored value: stable reference between renders
 * (subscribers diff by identity) but re-reads when storage changes (e.g.
 * another tab, or tests clearing localStorage).
 */
let cache: { raw: string | null; value: PrintExportOptions } | null = null;

function readStored(): PrintExportOptions {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "") as Partial<PrintExportOptions>;
    const pages = Math.min(4, Math.max(1, Number(raw.pages) || 1));
    return {
      enabled: raw.enabled === true,
      paperSize: PAPERS.has(raw.paperSize ?? "") ? raw.paperSize! : DEFAULT_PRINT.paperSize,
      orientation: ORIENTATIONS.has(raw.orientation ?? "") ? raw.orientation! : DEFAULT_PRINT.orientation,
      pages: Number.isFinite(pages) ? pages : DEFAULT_PRINT.pages,
    };
  } catch {
    // missing or corrupt storage — fall back to the defaults
    return { ...DEFAULT_PRINT };
  }
}

export function getExportOptions(): PrintExportOptions {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    // storage unavailable — treat as empty
  }
  if (!cache || cache.raw !== raw) cache = { raw, value: readStored() };
  return cache.value;
}

export function setExportOptions(next: PrintExportOptions): void {
  let raw: string | null = null;
  try {
    raw = JSON.stringify(next);
    localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    // non-fatal: the in-memory preference still applies for this session
  }
  cache = { raw, value: next };
  notify();
}

function notify(): void {
  for (const fn of listeners) fn();
}

/** Subscribe to export-option changes; returns an unsubscribe function. */
export function subscribeExportOptions(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** React hook: current export options, re-renders on changes. */
export function useExportOptions(): PrintExportOptions {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => subscribeExportOptions(force), []);
  return getExportOptions();
}
