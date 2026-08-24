import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  CV_TEMPLATE_OPTIONS,
  getCvTemplate,
  setCvTemplate,
  subscribeCvTemplate,
  templateOption,
} from "../cvTemplate";

describe("cvTemplate", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("defaults to no template (the app's own layout)", () => {
    expect(getCvTemplate()).toBe("");
  });

  it("offers the 10 popular CV templates with unique ids", () => {
    const ids = CV_TEMPLATE_OPTIONS.map((t) => t.id);
    expect(ids).toHaveLength(10);
    expect(new Set(ids).size).toBe(10);
    for (const t of CV_TEMPLATE_OPTIONS) {
      expect(t.label.length).toBeGreaterThan(0);
      expect(t.blurb.length).toBeGreaterThan(0);
    }
    expect(templateOption("deedy")?.label).toBe("Deedy");
    expect(templateOption("")).toBeUndefined();
  });

  it("persists the selection and ignores unknown values", () => {
    setCvTemplate("classic");
    expect(getCvTemplate()).toBe("classic");
    expect(localStorage.getItem("cvgood.template")).toBe("classic");

    localStorage.setItem("cvgood.template", "bogus");
    expect(getCvTemplate()).toBe("");

    setCvTemplate("");
    expect(localStorage.getItem("cvgood.template")).toBeNull();
  });

  it("notifies subscribers on change", () => {
    const fn = vi.fn();
    const unsubscribe = subscribeCvTemplate(fn);
    setCvTemplate("creative");
    expect(fn).toHaveBeenCalledTimes(1);
    unsubscribe();
    setCvTemplate("");
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
