/**
 * Editable AI assistant prompts.
 *
 * Every quick-action tool (Summarize, Outline, Stats, Translate, Adapt to job
 * ad, Apply template, Improve, Cover letter, ATS check) has a main prompt the
 * user can edit from the assistant panel. Edits are persisted in localStorage
 * (`cvgood.prompts`), following the `theme.ts` / `previewSkin.ts` pattern.
 * Templates may contain `{language}` (Translate), `{jobAd}` (Adapt / Cover
 * letter) and `{template}` (Apply template) placeholders that are replaced when
 * the tool is used.
 */

import { useEffect, useReducer } from "react";
import { getLocale, subscribeLocale, t as translate } from "./i18n";

export type AiToolId =
  | "Summarize"
  | "Outline"
  | "Stats"
  | "Translate"
  | "Adapt"
  | "Template"
  | "Improve"
  | "CoverLetter"
  | "ATS";

export interface AiToolInfo {
  id: AiToolId;
  label: string;
  description: string;
  /** i18n keys for the localized label/description (fall back to label/description). */
  labelKey: string;
  descriptionKey: string;
  /** The tool shows a language picker (fills {language}). */
  hasLanguage?: boolean;
  /** The tool shows a job-ad textarea (fills {jobAd}). */
  hasJobAd?: boolean;
  /** The tool shows a template picker (fills {template}). */
  hasTemplate?: boolean;
}

export const AI_TOOLS: readonly AiToolInfo[] = [
  { id: "Summarize", label: "Summarize", description: "Short summary of the document.", labelKey: "ai.tool.Summarize.label", descriptionKey: "ai.tool.Summarize.desc" },
  { id: "Outline", label: "Outline", description: "Structured outline of the document.", labelKey: "ai.tool.Outline.label", descriptionKey: "ai.tool.Outline.desc" },
  { id: "Stats", label: "Stats", description: "Word / character / reading-time statistics.", labelKey: "ai.tool.Stats.label", descriptionKey: "ai.tool.Stats.desc" },
  {
    id: "Translate",
    label: "Translate",
    description: "Translate the document to a chosen language.",
    labelKey: "ai.tool.Translate.label",
    descriptionKey: "ai.tool.Translate.desc",
    hasLanguage: true,
  },
  {
    id: "Adapt",
    label: "Adapt to job ad",
    description: "Adapt the CV to a job advertisement without inventing anything.",
    labelKey: "ai.tool.Adapt.label",
    descriptionKey: "ai.tool.Adapt.desc",
    hasJobAd: true,
  },
  {
    id: "Template",
    label: "Apply template",
    description: "Re-layout the CV using a CV template without changing facts.",
    labelKey: "ai.tool.Template.label",
    descriptionKey: "ai.tool.Template.desc",
    hasTemplate: true,
  },
  {
    id: "Improve",
    label: "Improve",
    description: "Polish wording, structure and impact without inventing facts.",
    labelKey: "ai.tool.Improve.label",
    descriptionKey: "ai.tool.Improve.desc",
  },
  {
    id: "CoverLetter",
    label: "Cover letter",
    description: "Draft a cover letter from this CV for a job advertisement.",
    labelKey: "ai.tool.CoverLetter.label",
    descriptionKey: "ai.tool.CoverLetter.desc",
    hasJobAd: true,
  },
  {
    id: "ATS",
    label: "ATS check",
    description: "Review the CV for applicant-tracking-system readability and keywords.",
    labelKey: "ai.tool.ATS.label",
    descriptionKey: "ai.tool.ATS.desc",
  },
];

/** Localized label of a tool (falls back to its English label). */
export function toolLabel(tool: AiToolInfo): string {
  const key = tool.labelKey;
  const value = translate(key);
  return value === key ? tool.label : value;
}

/** Localized description of a tool (falls back to its English description). */
export function toolDescription(tool: AiToolInfo): string {
  const key = tool.descriptionKey;
  const value = translate(key);
  return value === key ? tool.description : value;
}

export const DEFAULT_PROMPTS: Record<AiToolId, string> = {
  Summarize: "Summarize this document.",
  Outline: "Outline this document.",
  Stats: "Give word, character and reading-time statistics for this document.",
  Translate:
    "Translate this document into {language}. Keep the structure (headings, lists, emphasis) and every fact exact — only the language changes. Output only the translation.",
  Adapt:
    "Adapt this CV to the following job advertisement to match its requirements as closely as possible, WITHOUT lying or inventing anything.\nRules:\n- Never fabricate skills, employers, job titles, dates, degrees or projects.\n- Reword and reorder existing content to highlight what the ad asks for.\n- Use the ad's keywords only where they truthfully describe existing experience.\n- If something the ad requires is genuinely missing from the CV, say so honestly in a short \"Gaps\" note instead of inventing it.\n\nJOB ADVERTISEMENT:\n{jobAd}",
  Template:
    "Re-layout this CV using the following template. Keep every fact from the CV exact — do not add, remove or invent skills, employers, job titles, dates, degrees or projects; if a template section has no matching content, leave it empty or omit it.\n\nTEMPLATE — {template}\n\nOutput only the complete rewritten document in the same format as the open file, with no introductory or concluding commentary.",
  Improve:
    "Improve this CV's wording, structure and impact without changing its facts.\nRules:\n- Keep every employer, title, date, degree, skill and project truthful — never invent anything.\n- Make bullets concise, concrete and outcome-oriented; remove repetition and filler.\n- Keep the existing section structure and language unless a change is clearly needed.\n- Output only the complete improved document.",
  CoverLetter:
    "Write a tailored cover letter based on this CV for the job advertisement below.\nRules:\n- Use only facts, experiences and skills that are present in the CV — never invent anything.\n- Match the tone to the advertisement and highlight the most relevant experience.\n- Keep it to 3–4 short paragraphs and output only the letter.\n\nJOB ADVERTISEMENT:\n{jobAd}",
  ATS:
    "Review this CV for applicant tracking system (ATS) compatibility.\nReport:\n- Formatting/structure issues that could confuse parsers (tables, columns, images, unusual headings).\n- Important keywords from the CV that are present, and likely role keywords that are missing (clearly marked as suggestions, not facts to invent).\n- Concrete, truthful improvements the candidate can make.\nDo not rewrite the whole CV unless asked.",
};

const STORAGE_KEY = "cvgood.prompts";
const listeners = new Set<() => void>();

/** Cache keyed by the raw stored value + locale: stable refs, re-reads on change. */
let cache: { raw: string | null; locale: string; value: Record<AiToolId, string> } | null = null;

/** Default prompt for a tool in the active UI language. */
export function getDefaultPrompt(id: AiToolId): string {
  const key = `ai.prompt.${id}`;
  const value = translate(key);
  return value === key ? DEFAULT_PROMPTS[id] : value;
}

/** Default prompts for every tool in the active UI language. */
export function getDefaultPrompts(): Record<AiToolId, string> {
  const out = { ...DEFAULT_PROMPTS };
  for (const tool of AI_TOOLS) out[tool.id] = getDefaultPrompt(tool.id);
  return out;
}

function readStored(): Record<AiToolId, string> {
  const stored: Partial<Record<AiToolId, string>> = {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) Object.assign(stored, JSON.parse(raw));
  } catch {
    // missing or corrupt storage — defaults only
  }
  const out = getDefaultPrompts();
  for (const tool of AI_TOOLS) {
    const v = stored[tool.id];
    if (typeof v === "string" && v.trim()) out[tool.id] = v;
  }
  return out;
}

export function getPrompts(): Record<AiToolId, string> {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    // storage unavailable — treat as empty
  }
  const locale = getLocale();
  if (!cache || cache.raw !== raw || cache.locale !== locale) cache = { raw, locale, value: readStored() };
  return cache.value;
}

export function setPrompt(id: AiToolId, value: string): void {
  const next = { ...getPrompts(), [id]: value };
  let raw: string | null = null;
  try {
    raw = JSON.stringify(next);
    localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    // non-fatal: the in-memory prompts still apply for this session
  }
  cache = { raw, locale: getLocale(), value: next };
  notify();
}

export function resetPrompt(id: AiToolId): void {
  setPrompt(id, getDefaultPrompt(id));
}

function notify(): void {
  for (const fn of listeners) fn();
}

/** Subscribe to prompt changes; returns an unsubscribe function. */
export function subscribePrompts(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** React hook: current prompts, re-renders on changes (incl. UI language). */
export function usePrompts(): Record<AiToolId, string> {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => subscribePrompts(force), []);
  useEffect(() => subscribeLocale(force), []);
  return getPrompts();
}

/** Replace `{name}` placeholders in a prompt template with actual values. */
export function renderPrompt(template: string, vars: Record<string, string>): string {
  let out = template;
  for (const [key, value] of Object.entries(vars)) out = out.split(`{${key}}`).join(value);
  return out;
}
