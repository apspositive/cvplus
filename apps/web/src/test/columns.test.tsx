import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ResizeHandle } from "@cvgood/ui";
import type { ColumnRegion } from "../columns";
import {
  DEFAULT_COLUMNS,
  COLUMN_LIMITS,
  getColumnWidth,
  resizeColumn,
  setColumnWidth,
  resetColumnWidths,
  isNarrowViewport,
  useResizableColumn,
} from "../columns";
import { mockMatchMedia } from "./setup";

const KEY = "cvgood.columns";

/* ------------------------------ module ------------------------------ */

describe("columns module", () => {
  beforeEach(() => {
    localStorage.clear();
    resetColumnWidths();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.matchMedia = mockMatchMedia();
  });

  it("falls back to the CSS defaults when nothing is stored", () => {
    expect(getColumnWidth("explorer")).toBe(DEFAULT_COLUMNS.explorer);
    expect(getColumnWidth("assistant")).toBe(DEFAULT_COLUMNS.assistant);
    expect(getColumnWidth("convList")).toBe(DEFAULT_COLUMNS.convList);
  });

  it("reads persisted widths and clamps out-of-range values", () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ explorer: 300, assistant: 10000, convList: -5 }),
    );
    expect(getColumnWidth("explorer")).toBe(300);
    expect(getColumnWidth("assistant")).toBe(COLUMN_LIMITS.assistant.max);
    expect(getColumnWidth("convList")).toBe(COLUMN_LIMITS.convList.min);
  });

  it("ignores corrupt or invalid stored values", () => {
    localStorage.setItem(KEY, "{not json");
    expect(getColumnWidth("explorer")).toBe(DEFAULT_COLUMNS.explorer);

    localStorage.setItem(KEY, JSON.stringify({ explorer: "wide", other: 42, convList: "narrow" }));
    expect(getColumnWidth("explorer")).toBe(DEFAULT_COLUMNS.explorer);
    expect(getColumnWidth("convList")).toBe(DEFAULT_COLUMNS.convList);
  });

  it("resizeColumn applies live without persisting (drag in progress)", () => {
    resizeColumn("explorer", 340);
    expect(getColumnWidth("explorer")).toBe(340);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("setColumnWidth clamps and persists", () => {
    setColumnWidth("assistant", 9999);
    expect(getColumnWidth("assistant")).toBe(COLUMN_LIMITS.assistant.max);
    expect(JSON.parse(localStorage.getItem(KEY) ?? "{}")).toEqual({
      assistant: COLUMN_LIMITS.assistant.max,
    });
  });

  it("resetColumnWidths drops back to the defaults", () => {
    setColumnWidth("explorer", 380);
    resetColumnWidths();
    expect(getColumnWidth("explorer")).toBe(DEFAULT_COLUMNS.explorer);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("isNarrowViewport follows the stacking breakpoint", () => {
    expect(isNarrowViewport()).toBe(false);
    window.matchMedia = mockMatchMedia({ matches: true });
    expect(isNarrowViewport()).toBe(true);
  });
});

/* --------------------------- hook + handle -------------------------- */

describe("useResizableColumn + ResizeHandle", () => {
  beforeEach(() => {
    localStorage.clear();
    resetColumnWidths();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.matchMedia = mockMatchMedia();
  });

  function Probe({ region, side }: { region: ColumnRegion; side: "left" | "right" }) {
    const { width, handleProps } = useResizableColumn(region, side);
    return (
      <>
        <div data-testid="pane" style={width != null ? { width } : undefined} />
        <ResizeHandle {...handleProps} />
      </>
    );
  }

  it("returns null (no inline width) below the stacking breakpoint", () => {
    window.matchMedia = mockMatchMedia({ matches: true });
    render(<Probe region="explorer" side="right" />);
    expect(screen.getByTestId("pane")).not.toHaveAttribute("style");
  });

  it("applies the stored width on wide viewports", () => {
    setColumnWidth("explorer", 330);
    render(<Probe region="explorer" side="right" />);
    expect(screen.getByTestId("pane")).toHaveStyle({ width: "330px" });
  });

  it("grows the pane while dragging its right handle and commits on release", () => {
    render(<Probe region="explorer" side="right" />);
    const handle = screen.getByRole("separator");

    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 100 });
    expect(document.body.classList.contains("resizing")).toBe(true);

    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 150 });
    expect(getColumnWidth("explorer")).toBe(310); // 260 + 50, live only
    expect(localStorage.getItem(KEY)).toBeNull();

    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 150 });
    expect(document.body.classList.contains("resizing")).toBe(false);
    expect(JSON.parse(localStorage.getItem(KEY) ?? "{}")).toEqual({ explorer: 310 });
  });

  it("shrinks the pane when dragging the handle on its left (assistant)", () => {
    render(<Probe region="assistant" side="left" />);
    const handle = screen.getByRole("separator");

    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 300 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 360 }); // boundary → right: pane shrinks
    expect(getColumnWidth("assistant")).toBe(260); // 320 - 60

    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 360 });
    expect(JSON.parse(localStorage.getItem(KEY) ?? "{}")).toEqual({ assistant: 260 });
  });

  it("clamps a drag that exceeds the limits", () => {
    render(<Probe region="convList" side="right" />);
    const handle = screen.getByRole("separator");

    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 0 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 100000 });
    expect(getColumnWidth("convList")).toBe(COLUMN_LIMITS.convList.max);

    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 100000 });
    expect(JSON.parse(localStorage.getItem(KEY) ?? "{}")).toEqual({
      convList: COLUMN_LIMITS.convList.max,
    });
  });

  it("steps the width with the arrow keys and persists immediately", () => {
    render(<Probe region="explorer" side="right" />);
    const handle = screen.getByRole("separator");

    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(getColumnWidth("explorer")).toBe(276); // 260 + 16
    expect(JSON.parse(localStorage.getItem(KEY) ?? "{}")).toEqual({ explorer: 276 });

    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(getColumnWidth("explorer")).toBe(260);
  });
});
