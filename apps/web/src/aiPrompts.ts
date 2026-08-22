/**
 * Editable AI assistant prompts.
 *
 * Every quick-action tool (Summarize, Outline, Stats, Translate, Adapt to job
 * ad) has a main prompt the user can edit from the assistant panel. Edits are
 * persisted in localStorage (`cvgood.prompts`), following the `theme.ts` /
 * `previewSkin.ts` pattern. Templates may contain `{language}` (Translate)
 * and `{jobAd}` (Adapt) placeholders that are replaced when the tool is used.
 */

import { useEffect, useReducer } from "react";

export type AiToolId = "Summarize" | "Outline" | "Stats" | "Translate" | "Adapt";

export interface AiToolInfo {
  id: AiToolId;
  label: string;
  description: string;
  /** The tool shows a language picker (fills {language}). */
  hasLanguage?: boolean;
  /** The tool shows a job-ad textarea (fills {jobAd}). */
  hasJobAd?: boolean;
}

export const AI_TOOLS: readonly AiToolInfo[] = [
  { id: "Summarize", label: "Summarize", description: "Short summary of the document." },
  { id: "Outline", label: "Outline", description: "Structured outline of the document." },
  { id: "Stats", label: "Stats", description: "Word / character / reading-time statistics." },
  { id: "Translate", label: "Translate", description: "Translate the document to a chosen language.", hasLanguage: true },
  {
    id: "Adapt",
    label: "Adapt to job ad",
    description: "Adapt the CV to a job advertisement without inventing anything.",
    hasJobAd: true,
  },
];

export const DEFAULT_PROMPTS: Record<AiToolId, string> = {
  Summarize: "Summarize this document.",
  Outline: "Outline this document.",
  Stats: "Give word, character and reading-time statistics for this document.",
  Translate:
    "Translate this document into {language}. Keep the structure (headings, lists, emphasis) and every fact exact — only the language changes. Output only the translation.",
  Adapt:
    "Adapt this CV to the following job advertisement to match its requirements as closely as possible, WITHOUT lying or inventing anything.\nRules:\n- Never fabricate skills, employers, job titles, dates, degrees or projects.\n- Reword and reorder existing content to highlight what the ad asks for.\n- Use the ad's keywords only where they truthfully describe existing experience.\n- If something the ad requires is genuinely missing from the CV, say so honestly in a short \"Gaps\" note instead of inventing it.\n\nJOB ADVERTISEMENT:\n{jobAd}",
};

const STORAGE_KEY = "cvgood.prompts";
const listeners = new Set<() => void>();

/** Cache keyed by the raw stored value: stable refs, but re-reads on change. */
let cache: { raw: string | null; value: Record<AiToolId, string> } | null = null;

function readStored(): Record<AiToolId, string> {
  const stored: Partial<Record<AiToolId, string>> = {};
  try {
    Object.assign(stored, JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}"));
  } catch {
    // missing or corrupt storage — defaults only
  }
  const out = { ...DEFAULT_PROMPTS };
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
  if (!cache || cache.raw !== raw) cache = { raw, value: readStored() };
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
  cache = { raw, value: next };
  notify();
}

export function resetPrompt(id: AiToolId): void {
  setPrompt(id, DEFAULT_PROMPTS[id]);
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

/** React hook: current prompts, re-renders on changes. */
export function usePrompts(): Record<AiToolId, string> {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => subscribePrompts(force), []);
  return getPrompts();
}

/** Replace `{name}` placeholders in a prompt template with actual values. */
export function renderPrompt(template: string, vars: Record<string, string>): string {
  let out = template;
  for (const [key, value] of Object.entries(vars)) out = out.split(`{${key}}`).join(value);
  return out;
}
