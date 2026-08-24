/**
 * Preview ruler units (the horizontal + vertical rulers around the preview
 * document). Clicking a ruler cycles the unit; the choice persists in
 * localStorage (`cvgood.rulerUnit`), following the theme.ts / previewSkin.ts
 * pattern.
 */

import { useEffect, useReducer } from "react";

export type RulerUnit = "px" | "cm" | "in";

export const RULER_UNITS: readonly RulerUnit[] = ["px", "cm", "in"];

/** Pixels per unit (96 dpi). */
export const RULER_PX: Record<RulerUnit, number> = {
  px: 1,
  cm: 96 / 2.54, // ≈ 37.8 px per cm
  in: 96,
};

/** Units between major ticks and between minor ticks. */
export const RULER_STEPS: Record<RulerUnit, { major: number; minor: number }> = {
  px: { major: 50, minor: 10 },
  cm: { major: 1, minor: 0.5 },
  in: { major: 1, minor: 0.25 },
};

const STORAGE_KEY = "cvgood.rulerUnit";
const listeners = new Set<() => void>();

function readStored(): RulerUnit {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === "px" || v === "cm" || v === "in") return v;
  } catch {
    // storage unavailable — fall through to the default
  }
  return "cm";
}

export function getRulerUnit(): RulerUnit {
  return readStored();
}

export function setRulerUnit(unit: RulerUnit): void {
  try {
    localStorage.setItem(STORAGE_KEY, unit);
  } catch {
    // non-fatal: the in-memory preference still applies for this session
  }
  notify();
}

/** Cycle to the next unit (px → cm → in → px). */
export function cycleRulerUnit(): RulerUnit {
  const current = getRulerUnit();
  const next = RULER_UNITS[(RULER_UNITS.indexOf(current) + 1) % RULER_UNITS.length];
  setRulerUnit(next);
  return next;
}

function notify(): void {
  for (const fn of listeners) fn();
}

/** Subscribe to ruler-unit changes; returns an unsubscribe function. */
export function subscribeRulerUnit(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** React hook: current ruler unit, re-renders on changes. */
export function useRulerUnit(): RulerUnit {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => subscribeRulerUnit(force), []);
  return getRulerUnit();
}

export interface RulerTick {
  /** Pixel position along the ruler (from the origin). */
  pos: number;
  major: boolean;
  /** Label for major ticks ("" for minor). */
  label: string;
}

function fmtValue(v: number, unit: RulerUnit): string {
  const rounded = Math.round(v);
  if (unit === "in") return `${rounded}"`;
  return `${rounded}`;
}

/** Ticks along `lengthPx` pixels of ruler for the given unit. */
export function rulerTicks(lengthPx: number, unit: RulerUnit): RulerTick[] {
  if (lengthPx <= 0) return [];
  const pxPerUnit = RULER_PX[unit];
  const { major, minor } = RULER_STEPS[unit];
  const out: RulerTick[] = [];
  const steps = Math.ceil(lengthPx / pxPerUnit / minor);
  for (let i = 0; i <= steps; i++) {
    const value = i * minor;
    const pos = value * pxPerUnit;
    if (pos > lengthPx) break;
    const ratio = value / major;
    const isMajor = Math.abs(ratio - Math.round(ratio)) < 1e-6;
    out.push({ pos: Math.round(pos), major: isMajor, label: isMajor ? fmtValue(Math.round(ratio) * major, unit) : "" });
  }
  return out;
}
