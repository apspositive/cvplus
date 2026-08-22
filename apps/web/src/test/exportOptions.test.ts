import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DEFAULT_PRINT } from "../api/client";
import { getExportOptions, setExportOptions, subscribeExportOptions } from "../exportOptions";

const KEY = "cvgood.export";

describe("exportOptions module (preview ↔ export linkage)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("defaults to DEFAULT_PRINT and persists a chosen option set", () => {
    expect(getExportOptions()).toEqual(DEFAULT_PRINT);
    setExportOptions({ enabled: true, paperSize: "letter", orientation: "landscape", pages: 2 });
    expect(JSON.parse(localStorage.getItem(KEY) ?? "{}")).toMatchObject({
      enabled: true,
      paperSize: "letter",
      orientation: "landscape",
      pages: 2,
    });
    expect(getExportOptions()).toMatchObject({ enabled: true, paperSize: "letter", pages: 2 });
  });

  it("returns a stable reference between changes (subscribers diff by identity)", () => {
    const a = getExportOptions();
    expect(getExportOptions()).toBe(a);
    setExportOptions({ ...DEFAULT_PRINT, paperSize: "a5" });
    expect(getExportOptions()).not.toBe(a);
  });

  it("clamps and validates corrupt or invalid stored values", () => {
    localStorage.setItem(KEY, JSON.stringify({ enabled: true, paperSize: "banana", orientation: "diagonal", pages: 99 }));
    const opts = getExportOptions();
    expect(opts.paperSize).toBe("a4"); // invalid → default
    expect(opts.orientation).toBe("portrait"); // invalid → default
    expect(opts.pages).toBe(4); // clamped to the max

    localStorage.setItem(KEY, "not json");
    expect(getExportOptions()).toEqual(DEFAULT_PRINT);
  });

  it("notifies subscribers on change", () => {
    const fn = vi.fn();
    const unsubscribe = subscribeExportOptions(fn);
    setExportOptions({ ...DEFAULT_PRINT, enabled: true });
    expect(fn).toHaveBeenCalledTimes(1);
    unsubscribe();
    setExportOptions({ ...DEFAULT_PRINT, pages: 3 });
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
