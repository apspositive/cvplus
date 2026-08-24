import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { getLocale, setLocale, t, LANGUAGES } from "../i18n";
import en from "../i18n/locales/en";
import cs from "../i18n/locales/cs";
import de from "../i18n/locales/de";
import es from "../i18n/locales/es";
import fr from "../i18n/locales/fr";
import itDict from "../i18n/locales/it";
import ru from "../i18n/locales/ru";
import sr from "../i18n/locales/sr";
import tr from "../i18n/locales/tr";
import uk from "../i18n/locales/uk";
import zh from "../i18n/locales/zh";

const ALL_DICTS: Record<string, Record<string, string>> = { cs, de, es, fr, it: itDict, ru, sr, tr, uk, zh };

describe("i18n", () => {
  beforeEach(() => setLocale("en"));
  afterEach(() => setLocale("en"));

  it("returns the English key itself in the default locale", () => {
    expect(t("Save")).toBe("Save");
    expect(t("Publish")).toBe("Publish");
  });

  it("switches locales and translates", () => {
    setLocale("de");
    expect(getLocale()).toBe("de");
    expect(t("Save")).toBe("Speichern");
    setLocale("en");
    expect(t("Save")).toBe("Save");
  });

  it("interpolates {placeholders}", () => {
    expect(t("Message {name}", { name: "Alice" })).toBe("Message Alice");
    setLocale("uk");
    expect(t("{count} unread", { count: 3 })).toContain("3");
  });

  it("offers the 11 requested languages", () => {
    const codes = LANGUAGES.map((l) => l.code);
    expect(codes.sort()).toEqual(["cs", "de", "en", "es", "fr", "it", "ru", "sr", "tr", "uk", "zh"]);
  });

  it("every locale dictionary covers all English keys", () => {
    const missing: string[] = [];
    for (const [code, dict] of Object.entries(ALL_DICTS)) {
      for (const key of Object.keys(en)) {
        if (!(key in dict)) missing.push(`${code}: ${key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("locale dictionaries contain no keys outside the English master", () => {
    const english = new Set(Object.keys(en));
    const extra: string[] = [];
    for (const [code, dict] of Object.entries(ALL_DICTS)) {
      for (const key of Object.keys(dict)) {
        if (!english.has(key)) extra.push(`${code}: ${key}`);
      }
    }
    expect(extra).toEqual([]);
  });
});
