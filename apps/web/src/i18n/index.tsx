/**
 * UI translations for CV Plus.
 *
 * A tiny, dependency-free i18n layer that follows the same pattern as the
 * theme module: the preference is persisted in localStorage (`cvgood.locale`),
 * the resolved language is exposed on `<html lang>`, and components re-render
 * through the `useI18n()` hook.
 *
 * Keys are flat dotted strings (`"nav.catalogue"`). `t(key, vars)` substitutes
 * `{name}` placeholders. Missing keys fall back to English, then to the key
 * itself — a partially translated dictionary never breaks the UI.
 */
import { useEffect, useReducer } from "react";
import { en } from "./en";
import { ru } from "./ru";

export type Locale = "en" | "ru";
export type Dictionary = Record<string, string>;

export interface LocaleInfo {
  id: Locale;
  /** Name shown in the language switcher, in the language itself. */
  native: string;
  /** Short code for compact displays. */
  short: string;
}

export const LOCALES: LocaleInfo[] = [
  { id: "en", native: "English", short: "EN" },
  { id: "ru", native: "Русский", short: "RU" },
];

const DICTIONARIES: Record<Locale, Dictionary> = { en, ru };
const STORAGE_KEY = "cvgood.locale";
const listeners = new Set<() => void>();

function isLocale(v: unknown): v is Locale {
  return v === "en" || v === "ru";
}

function detectFromBrowser(): Locale {
  try {
    const langs = typeof navigator !== "undefined" ? navigator.languages ?? [navigator.language] : [];
    for (const tag of langs) {
      const base = String(tag || "").toLowerCase().split("-")[0];
      if (isLocale(base)) return base;
    }
  } catch {
    // ignore
  }
  return "en";
}

function readStored(): Locale | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (isLocale(v)) return v;
  } catch {
    // storage unavailable — fall back to detection
  }
  return null;
}

let currentLocale: Locale = typeof window !== "undefined" ? readStored() ?? detectFromBrowser() : "en";

export function getLocale(): Locale {
  return currentLocale;
}

export function getLocaleInfo(locale: Locale = currentLocale): LocaleInfo {
  return LOCALES.find((l) => l.id === locale) ?? LOCALES[0];
}

/** Apply the locale to `<html lang>` so screen readers and fonts follow it. */
export function applyLocale(): void {
  if (typeof document !== "undefined") document.documentElement.lang = currentLocale;
}

function notify(): void {
  for (const fn of listeners) fn();
}

export function setLocale(locale: Locale): void {
  if (!isLocale(locale)) return;
  currentLocale = locale;
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // non-fatal: still applies for this session
  }
  applyLocale();
  notify();
}

/** Subscribe to locale changes; returns an unsubscribe function. */
export function subscribeLocale(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Format `{name}` placeholders in a translated string. */
export function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  );
}

/** True when `key` has a translation in the current locale (not just the key fallback). */
export function hasTranslation(key: string, locale: Locale = currentLocale): boolean {
  const dict = DICTIONARIES[locale] ?? en;
  return Object.prototype.hasOwnProperty.call(dict, key) || Object.prototype.hasOwnProperty.call(en, key);
}

/** Translate `key` in the current locale (falls back to English, then the key). */
export function t(key: string, vars?: Record<string, string | number>): string {
  const dict = DICTIONARIES[currentLocale] ?? en;
  const value = dict[key] ?? en[key] ?? key;
  return interpolate(value, vars);
}

/** Call once at startup (before the first render). */
export function initLocale(): void {
  applyLocale();
}

/** React hook: current locale, setter and the `t` function; re-renders on change. */
export function useI18n(): { locale: Locale; setLocale: (l: Locale) => void; t: typeof t } {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => subscribeLocale(force), []);
  return { locale: currentLocale, setLocale, t };
}

export { en, ru };
