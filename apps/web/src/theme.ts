/**
 * Theme management for the web app.
 *
 * The palettes live in `@cvgood/design-tokens` and are mirrored as static CSS
 * custom properties in `@cvgood/ui`'s stylesheet under `:root` (dark/navy) and
 * `:root[data-theme="light"]` (light/blue-tinted). This module owns the *state*:
 *
 * - preference is persisted in localStorage (`cvgood.theme`): "light" | "dark" | "auto"
 * - "auto" follows the OS via `prefers-color-scheme` and reacts to live changes
 * - the resolved theme is exposed as `data-theme` + `color-scheme` on `<html>`,
 *   which the static CSS uses — so the correct theme applies before first paint
 *   (the inline script in index.html mirrors the same resolution logic)
 */

import { useEffect, useReducer } from "react";
import type { ThemeName } from "@cvgood/design-tokens";

export type ThemePreference = ThemeName | "auto";

const STORAGE_KEY = "cvgood.theme";
const LIGHT_QUERY = "(prefers-color-scheme: light)";

const listeners = new Set<() => void>();

function readStored(): ThemePreference {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === "light" || v === "dark" || v === "auto") return v;
  } catch {
    // storage unavailable (private mode / SSR) — fall through to auto
  }
  return "auto";
}

export function systemTheme(): ThemeName {
  if (typeof window !== "undefined" && window.matchMedia?.(LIGHT_QUERY).matches) return "light";
  return "dark";
}

export function getThemePreference(): ThemePreference {
  return readStored();
}

export function getResolvedTheme(): ThemeName {
  const pref = getThemePreference();
  return pref === "auto" ? systemTheme() : pref;
}

function notify(): void {
  for (const fn of listeners) fn();
}

/** Apply the resolved theme to <html> (`data-theme` + `color-scheme`). */
export function applyTheme(): void {
  const root = document.documentElement;
  const resolved = getResolvedTheme();
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
}

export function setThemePreference(pref: ThemePreference): void {
  try {
    localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    // non-fatal: the in-memory preference still applies for this session
  }
  applyTheme();
  notify();
}

function onSystemThemeChange(): void {
  // Only matters while on "auto" — re-apply and re-render.
  if (getThemePreference() === "auto") {
    applyTheme();
    notify();
  }
}

/** Subscribe to theme changes; returns an unsubscribe function. */
export function subscribeTheme(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** React hook: current preference + resolved theme, re-renders on changes. */
export function useTheme(): { pref: ThemePreference; resolved: ThemeName; setPref: (p: ThemePreference) => void } {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => subscribeTheme(force), []);

  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(LIGHT_QUERY);
    mq.addEventListener?.("change", onSystemThemeChange);
    return () => mq.removeEventListener?.("change", onSystemThemeChange);
  }, []);

  return { pref: getThemePreference(), resolved: getResolvedTheme(), setPref: setThemePreference };
}

/** Call once at startup (before the first render) to avoid a theme flash. */
export function initTheme(): void {
  applyTheme();
}
