import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  DEFAULT_PROMPTS,
  getPrompts,
  renderPrompt,
  resetPrompt,
  setPrompt,
  subscribePrompts,
} from "../aiPrompts";

const KEY = "cvgood.prompts";

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("aiPrompts module (editable assistant prompts)", () => {
  it("defaults to the built-in prompts for every tool", () => {
    const prompts = getPrompts();
    expect(Object.keys(prompts).sort()).toEqual(["Adapt", "Outline", "Stats", "Summarize", "Translate"].sort());
    expect(prompts.Summarize).toBe("Summarize this document.");
    expect(prompts.Translate).toContain("{language}");
    expect(prompts.Adapt).toContain("{jobAd}");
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

  it("replaces {language} and {jobAd} placeholders", () => {
    expect(renderPrompt("Translate into {language}.", { language: "German" })).toBe("Translate into German.");
    const out = renderPrompt("Ad: {jobAd}\nGo.", { jobAd: "Need Go dev" });
    expect(out).toBe("Ad: Need Go dev\nGo.");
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
