/**
 * Resizable pane widths for the web app.
 *
 * Mirrors the `theme.ts` pattern: a tiny module owns the state, persists it in
 * localStorage (`cvgood.columns`), and exposes React hooks. Panes read their
 * width through `useColumnWidth`; a `ResizeHandle` (from `@cvgood/ui`) feeds
 * live drag deltas back via `resizeColumn` (in-memory only, no disk writes per
 * frame) and commits on drag end via `setColumnWidth` (clamped + persisted).
 *
 * Below the 760px stacking breakpoint the hooks return `null` and the CSS
 * media queries take over (panes stack, splitters are hidden, stored widths
 * are ignored) — so a desktop layout preference can never break the mobile
 * layout.
 */

import { useEffect, useReducer, useRef, useState } from "react";

export type ColumnRegion = "explorer" | "assistant" | "convList";

/** CSS defaults — keep in sync with `apps/web/src/styles.css`. */
export const DEFAULT_COLUMNS: Record<ColumnRegion, number> = {
  explorer: 260,
  assistant: 320,
  convList: 300,
};

export const COLUMN_LIMITS: Record<ColumnRegion, { min: number; max: number }> = {
  explorer: { min: 180, max: 420 },
  assistant: { min: 240, max: 480 },
  convList: { min: 180, max: 480 },
};

/** The stacking breakpoint in `styles.css` (panes stack below this). */
export const NARROW_QUERY = "(max-width: 760px)";

const STORAGE_KEY = "cvgood.columns";
const STEP = 16;

const listeners = new Set<() => void>();

/** Widths from an in-progress drag — applied live, persisted only on commit. */
let live: Partial<Record<ColumnRegion, number>> = {};

function clamp(px: number, region: ColumnRegion): number {
  const { min, max } = COLUMN_LIMITS[region];
  return Math.min(max, Math.max(min, px));
}

function readStored(): Partial<Record<ColumnRegion, number>> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Partial<Record<ColumnRegion, number>> = {};
    for (const region of Object.keys(DEFAULT_COLUMNS) as ColumnRegion[]) {
      const v = (parsed as Record<string, unknown>)[region];
      if (typeof v === "number" && Number.isFinite(v)) out[region] = clamp(v, region);
    }
    return out;
  } catch {
    // corrupted storage (private mode / bad JSON) — fall through to defaults
    return {};
  }
}

function writeStored(value: Partial<Record<ColumnRegion, number>>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // storage unavailable — the preference still applies for this session
  }
}

function notify(): void {
  for (const fn of listeners) fn();
}

/** Effective width for a region: live (in-progress drag) > stored > default. */
export function getColumnWidth(region: ColumnRegion): number {
  return live[region] ?? readStored()[region] ?? DEFAULT_COLUMNS[region];
}

/** Live width update during a drag — re-renders subscribers, does not persist. */
export function resizeColumn(region: ColumnRegion, px: number): void {
  live[region] = clamp(px, region);
  notify();
}

/** Commit a width: clamp, persist to localStorage and notify subscribers. */
export function setColumnWidth(region: ColumnRegion, px: number): void {
  const value = clamp(px, region);
  live[region] = value;
  writeStored({ ...readStored(), [region]: value });
  notify();
}

/** Forget every stored width (drops back to the CSS defaults). */
export function resetColumnWidths(): void {
  live = {};
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  notify();
}

/** Subscribe to width changes; returns an unsubscribe function. */
export function subscribeColumns(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** True below the stacking breakpoint, where stored widths must not apply. */
export function isNarrowViewport(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.(NARROW_QUERY)?.matches ?? false;
}

/**
 * React hook: the current width for a pane, or `null` below the stacking
 * breakpoint (there the CSS media query owns the layout).
 */
export function useColumnWidth(region: ColumnRegion): number | null {
  const [, force] = useReducer((x: number) => x + 1, 0);
  const [narrow, setNarrow] = useState<boolean>(() => isNarrowViewport());

  useEffect(() => {
    const unsubscribe = subscribeColumns(force);
    if (typeof window === "undefined" || !window.matchMedia) return unsubscribe;
    const mq = window.matchMedia(NARROW_QUERY);
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => {
      unsubscribe();
      mq.removeEventListener?.("change", update);
    };
  }, []);

  if (narrow) return null;
  return getColumnWidth(region);
}

export interface ResizableColumnHandleProps {
  orientation: "vertical";
  label: string;
  onResizeStart: () => void;
  onResize: (delta: number) => void;
  onResizeEnd: () => void;
  onStep: (dir: 1 | -1) => void;
}

export interface ResizableColumn {
  /** Pane width (null below the stacking breakpoint). */
  width: number | null;
  /** Props to spread onto a `@cvgood/ui` `ResizeHandle`. */
  handleProps: ResizableColumnHandleProps;
}

/**
 * Hook wiring a pane's width to a `ResizeHandle`.
 *
 * `side` is the edge of the pane the handle sits on: `"right"` means the pane
 * is left of its handle (dragging the boundary right grows the pane), `"left"`
 * the mirror image. Keyboard steps move the boundary 16px per press and commit
 * immediately.
 */
export function useResizableColumn(region: ColumnRegion, side: "left" | "right"): ResizableColumn {
  const width = useColumnWidth(region);
  const start = useRef(0);

  const handleProps: ResizableColumnHandleProps = {
    orientation: "vertical",
    label: `Resize ${region} column`,
    onResizeStart: () => {
      start.current = getColumnWidth(region);
    },
    onResize: (delta: number) => {
      const next = side === "right" ? start.current + delta : start.current - delta;
      resizeColumn(region, next);
    },
    onResizeEnd: () => {
      setColumnWidth(region, getColumnWidth(region));
    },
    onStep: (dir: 1 | -1) => {
      const current = getColumnWidth(region);
      const next = side === "right" ? current + dir * STEP : current - dir * STEP;
      setColumnWidth(region, next);
    },
  };

  return { width, handleProps };
}
