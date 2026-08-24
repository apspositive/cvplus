import { describe, it, expect } from "vitest";
import { sectionScrollTop } from "../editorScroll";

describe("sectionScrollTop (centered section reveal)", () => {
  const clientHeight = 800;

  it("places the section heading a bit above the center, leaving context above", () => {
    // Viewport 800px tall → heading lands at 40% (320px) from the top.
    const scrollTop = sectionScrollTop(5000, clientHeight, 6000, 100);
    expect(scrollTop).toBe(5000 - 800 * 0.4); // 4680
  });

  it("clamps to the top when the heading is too close to the document start", () => {
    // Would need a negative scroll — fall back to the very top.
    const scrollTop = sectionScrollTop(300, clientHeight, 6000, 0);
    expect(scrollTop).toBe(0);
  });

  it("clamps to the bottom when the heading is near the document end", () => {
    const scrollTop = sectionScrollTop(5900, clientHeight, 6000, 100);
    expect(scrollTop).toBe(6000 - clientHeight); // 5200 — as far down as possible
  });

  it("keeps the current scroll position when the content does not overflow", () => {
    expect(sectionScrollTop(100, clientHeight, 800, 25)).toBe(25);
  });

  it("honors a custom fraction (e.g. exact center)", () => {
    const scrollTop = sectionScrollTop(5000, clientHeight, 6000, 0, 0.5);
    expect(scrollTop).toBe(5000 - 800 * 0.5);
  });
});
