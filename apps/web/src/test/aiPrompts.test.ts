import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  AI_TOOLS,
  DEFAULT_PROMPTS,
  getDefaultPrompt,
  getDefaultPrompts,
  getPrompts,
  renderPrompt,
  resetPrompt,
  setPrompt,
  subscribePrompts,
  toolDescription,
  toolLabel,
} from "../aiPrompts";
import { setLocale } from "../i18n";

const KEY = "cvgood.prompts";

beforeEach(() => {
  localStorage.clear();
  setLocale("en");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("aiPrompts module (editable assistant prompts)", () => {
  it("defaults to the built-in prompts for every tool", () => {
    const prompts = getPrompts();
    expect(Object.keys(prompts).sort()).toEqual(
      ["Adapt", "ATS", "CoverLetter", "Improve", "Outline", "Stats", "Summarize", "Template", "Translate"].sort(),
    );
    expect(prompts.Summarize).toBe("Summarize this document.");
    expect(prompts.Translate).toContain("{language}");
    expect(prompts.Adapt).toContain("{jobAd}");
    expect(prompts.Template).toContain("{template}");
    expect(prompts.CoverLetter).toContain("{jobAd}");
  });

  it("persists edits per tool and resets a single tool to its default", () => {
    setPrompt("Summarize", "Give a very short TL;DR.");
    expect(getPrompts().Summarize).toBe("Give a very short TL;DR.");
    expect(JSON.parse(localStorage.getItem(KEY) ?? "{}").Summarize).toBe("Give a very short TL;DR.");

    // Other tools keep their defaults; resetting one tool restores only it.
    expect(getPrompts().Outline).toBe(DEFAULT_PROMPTS.Outline);
    resetPrompt("Summarize");
    expect(getPrompts().Summarize).toBe(DEFAULT_PROMPTS.Summarize);
    expect(localStorage.getItem(KEY)).toContain("Summarize");
  });

  it("falls back to defaults for corrupt or partial storage", () => {
    localStorage.setItem(KEY, "not json");
    expect(getPrompts().Translate).toBe(DEFAULT_PROMPTS.Translate);

    localStorage.setItem(KEY, JSON.stringify({ Summarize: "", Translate: 42 }));
    const prompts = getPrompts();
    expect(prompts.Summarize).toBe(DEFAULT_PROMPTS.Summarize); // empty → default
    expect(prompts.Translate).toBe(DEFAULT_PROMPTS.Translate); // non-string → default
  });

  it("replaces {language}, {jobAd} and {template} placeholders", () => {
    expect(renderPrompt("Translate into {language}.", { language: "German" })).toBe("Translate into German.");
    const out = renderPrompt("Ad: {jobAd}\nGo.", { jobAd: "Need Go dev" });
    expect(out).toBe("Ad: Need Go dev\nGo.");
    expect(renderPrompt("Use {template}.", { template: "Classic CV" })).toBe("Use Classic CV.");
    expect(renderPrompt("no vars", { language: "X" })).toBe("no vars");
  });

  it("notifies subscribers on change", () => {
    const fn = vi.fn();
    const unsubscribe = subscribePrompts(fn);
    setPrompt("Stats", "Give me the numbers.");
    expect(fn).toHaveBeenCalledTimes(1);
    unsubscribe();
    setPrompt("Stats", "More numbers.");
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe("aiPrompts — localized defaults (AI tools follow the UI language)", () => {
  it("returns English defaults by default and Russian defaults after switching the locale", () => {
    expect(getDefaultPrompt("Translate")).toBe(DEFAULT_PROMPTS.Translate);
    expect(getPrompts().Translate).toBe(DEFAULT_PROMPTS.Translate);

    setLocale("ru");
    const ruTranslate = getDefaultPrompt("Translate");
    expect(ruTranslate).not.toBe(DEFAULT_PROMPTS.Translate);
    expect(ruTranslate).toContain("Переведи");
    // The placeholder still survives translation — the tool fills it in.
    expect(ruTranslate).toContain("{language}");
    expect(getPrompts().Translate).toBe(ruTranslate);
    // Every tool's default is localized too.
    const ru = getDefaultPrompts();
    for (const tool of AI_TOOLS) {
      expect(ru[tool.id]).not.toBe("");
      expect(ru[tool.id]).toBe(getDefaultPrompt(tool.id));
    }
    expect(ru.Adapt).toContain("{jobAd}");
    expect(ru.Template).toContain("{template}");
    expect(ru.CoverLetter).toContain("{jobAd}");
  });

  it("an explicit user edit wins over the locale default; reset returns to the active locale default", () => {
    setLocale("ru");
    setPrompt("Translate", "Переведи на {language} кратко.");
    expect(getPrompts().Translate).toBe("Переведи на {language} кратко.");
    // Switching UI language keeps the user's own prompt.
    setLocale("en");
    expect(getPrompts().Translate).toBe("Переведи на {language} кратко.");
    // Reset goes back to the active locale's default (English here).
    resetPrompt("Translate");
    expect(getPrompts().Translate).toBe(DEFAULT_PROMPTS.Translate);
  });

  it("localizes the tool chip labels and descriptions (with English fallback)", () => {
    const translate = AI_TOOLS.find((tool) => tool.id === "Translate")!;
    expect(toolLabel(translate)).toBe("Translate");
    expect(toolDescription(translate)).toBe("Translate the document to a chosen language.");
    setLocale("ru");
    expect(toolLabel(translate)).toBe("Перевести");
    expect(toolDescription(translate)).toContain("Перевести документ");
    for (const tool of AI_TOOLS) {
      expect(toolLabel(tool)).not.toBe("");
      expect(toolDescription(tool)).not.toBe("");
    }
    // An unknown key falls back to the English label rather than the key.
    expect(toolLabel({ ...translate, labelKey: "ai.tool.Missing.label" })).toBe("Translate");
  });
});
