/**
 * Lightweight i18n layer for the CVgood web app.
 *
 * Design: **string-as-key**. `t("Save")` looks up the current locale's
 * dictionary; English is the identity (the key itself), so untranslated keys
 * degrade gracefully to English instead of breaking the UI. Each locale file
 * is a `Partial<Record<LocaleKey, string>>` — keys it doesn't define fall
 * back to English automatically.
 *
 * The locale persists in localStorage (`cvgood.locale`, default "en") and is
 * applied to `<html lang>`. React components re-render on change via
 * `useLocale()` (same subscription pattern as `theme.ts` / `previewSkin.ts`).
 */

import { useEffect, useReducer } from "react";
import en from "./locales/en";
import cs from "./locales/cs";
import de from "./locales/de";
import es from "./locales/es";
import fr from "./locales/fr";
import it from "./locales/it";
import ru from "./locales/ru";
import sr from "./locales/sr";
import tr from "./locales/tr";
import uk from "./locales/uk";
import zh from "./locales/zh";

export type Locale = "en" | "cs" | "de" | "es" | "fr" | "it" | "ru" | "sr" | "tr" | "uk" | "zh";

/** Every key that can be translated (the English master dictionary). */
export type LocaleKey = keyof typeof en;

export const LANGUAGES: readonly { code: Locale; name: string }[] = [
  { code: "en", name: "English" },
  { code: "cs", name: "Čeština" },
  { code: "de", name: "Deutsch" },
  { code: "es", name: "Español" },
  { code: "fr", name: "Français" },
  { code: "it", name: "Italiano" },
  { code: "ru", name: "Русский" },
  { code: "sr", name: "Srpski" },
  { code: "tr", name: "Türkçe" },
  { code: "uk", name: "Українська" },
  { code: "zh", name: "中文" },
];

const DICTS: Record<Locale, Partial<Record<LocaleKey, string>>> = {
  en: {},
  cs,
  de,
  es,
  fr,
  it,
  ru,
  sr,
  tr,
  uk,
  zh,
};

const STORAGE_KEY = "cvgood.locale";
const SUPPORTED = new Set<string>(LANGUAGES.map((l) => l.code));

function readStored(): Locale {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v && SUPPORTED.has(v)) return v as Locale;
  } catch {
    // storage unavailable — fall through to the default
  }
  return "en";
}

let locale: Locale = readStored();
const listeners = new Set<() => void>();

function applyLang(): void {
  try {
    document.documentElement.lang = locale;
  } catch {
    // non-browser environments (tests) have no document
  }
}

export function getLocale(): Locale {
  return locale;
}

export function setLocale(next: Locale): void {
  if (!SUPPORTED.has(next)) return;
  locale = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // non-fatal: the in-memory preference still applies for this session
  }
  applyLang();
  for (const fn of listeners) fn();
}

/** Subscribe to locale changes; returns an unsubscribe function. */
export function subscribeLocale(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** React hook: current locale, re-renders on changes. */
export function useLocale(): Locale {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => subscribeLocale(force), []);
  return getLocale();
}

/**
 * Translate a key (the English source string) into the current locale.
 * `params` interpolate `{name}` placeholders, e.g. `t("Hello, {name}!", { name })`.
 */
export function t(key: LocaleKey, params?: Record<string, string | number>): string {
  let out = DICTS[locale][key] ?? en[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      out = out.replaceAll(`{${k}}`, String(v));
    }
  }
  return out;
}

applyLang();
