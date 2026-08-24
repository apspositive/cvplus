import { describe, it, expect, beforeEach } from "vitest";
import { RULER_PX, cycleRulerUnit, getRulerUnit, rulerTicks, setRulerUnit } from "../ruler";

beforeEach(() => {
  localStorage.clear();
});

describe("ruler units", () => {
  it("defaults to cm and persists the choice", () => {
    expect(getRulerUnit()).toBe("cm");

    setRulerUnit("in");
    expect(getRulerUnit()).toBe("in");
    expect(localStorage.getItem("cvgood.rulerUnit")).toBe("in");
  });

  it("cycles px → cm → in → px", () => {
    setRulerUnit("px");
    expect(cycleRulerUnit()).toBe("cm");
    expect(cycleRulerUnit()).toBe("in");
    expect(cycleRulerUnit()).toBe("px");
  });

  it("ignores corrupt stored values", () => {
    localStorage.setItem("cvgood.rulerUnit", "furlong");
    expect(getRulerUnit()).toBe("cm");
  });
});

describe("rulerTicks", () => {
  it("produces pixel ticks every 10px with major ticks every 50px", () => {
    const ticks = rulerTicks(100, "px");
    expect(ticks[0]).toEqual({ pos: 0, major: true, label: "0" });
    // every 10px, starting at 0 → 11 ticks at 0..100
    expect(ticks.map((t) => t.pos)).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
    // major at 0, 50, 100
    expect(ticks.filter((t) => t.major).map((t) => t.pos)).toEqual([0, 50, 100]);
    expect(ticks.find((t) => t.pos === 50)?.label).toBe("50");
  });

  it("spaces centimeter ticks at ~37.8px with major ticks every 1cm", () => {
    const ticks = rulerTicks(200, "cm");
    expect(ticks[1].pos).toBe(Math.round(RULER_PX.cm * 0.5)); // 0.5cm minor
    expect(ticks[2].pos).toBe(Math.round(RULER_PX.cm)); // 1cm major
    expect(ticks[2].major).toBe(true);
    expect(ticks[2].label).toBe("1");
  });

  it("labels inch ticks with a double-prime", () => {
    const ticks = rulerTicks(200, "in");
    expect(ticks.find((t) => t.pos === 96)?.label).toBe('1"');
  });

  it("returns no ticks for a zero-sized ruler", () => {
    expect(rulerTicks(0, "cm")).toEqual([]);
  });
});
