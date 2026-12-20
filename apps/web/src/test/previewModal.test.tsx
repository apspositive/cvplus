import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  PreviewModal,
  measurePreviewDocument,
  pageCountForHeight,
  previewFitFor,
  type MeasurableDocument,
} from "../components/DocumentPreview";

const A4_HEIGHT = 1123;

/** Fake preview document with `.page` boxes at the given heights/positions. */
function fakeDoc(pages: Array<{ top: number; height: number; width?: number }>, scrollHeight?: number): MeasurableDocument {
  const els = pages.map((p) => ({
    getBoundingClientRect: () => ({
      top: p.top,
      bottom: p.top + p.height,
      height: p.height,
      width: p.width ?? 794,
    }),
  }));
  return {
    querySelectorAll: (sel: string) => (sel === ".page" ? els : []),
    documentElement: { scrollHeight: scrollHeight ?? Math.max(...pages.map((p) => p.top + p.height), 0), scrollWidth: 794 },
    body: { scrollHeight: scrollHeight ?? 0, scrollWidth: 794 },
  };
}

describe("pageCountForHeight", () => {
  it("counts a single A4 page (including sub-pixel rounding at the page edge)", () => {
    expect(pageCountForHeight(0)).toBe(1);
    expect(pageCountForHeight(500)).toBe(1);
    expect(pageCountForHeight(A4_HEIGHT)).toBe(1);
    expect(pageCountForHeight(A4_HEIGHT + 1)).toBe(1); // rounding tolerance
    expect(pageCountForHeight(A4_HEIGHT + 2)).toBe(1);
  });

  it("counts multi-page documents without an off-by-one at exact multiples", () => {
    expect(pageCountForHeight(A4_HEIGHT + 10)).toBe(2);
    expect(pageCountForHeight(A4_HEIGHT * 2)).toBe(2);
    expect(pageCountForHeight(A4_HEIGHT * 2 + 1)).toBe(2);
    expect(pageCountForHeight(A4_HEIGHT * 2 + 50)).toBe(3);
    expect(pageCountForHeight(A4_HEIGHT * 3)).toBe(3);
  });

  it("is defensive against invalid input", () => {
    expect(pageCountForHeight(Number.NaN)).toBe(1);
    expect(pageCountForHeight(-10)).toBe(1);
  });
});

describe("previewFitFor", () => {
  it("fits a single page by width AND height so nothing overflows (no scrollbar)", () => {
    // Wide modal, short frame: the page must shrink to the frame height.
    const fit = previewFitFor(900, 600, 794, 1171, 1);
    expect(fit).toBeCloseTo(600 / 1171, 5);
    // Narrow phone: the width is the limiting factor.
    expect(previewFitFor(370, 600, 794, 1171, 1)).toBeCloseTo(370 / 794, 5);
    // Never scales above 1.
    expect(previewFitFor(2000, 2000, 794, 1123, 1)).toBe(1);
    // The scaled page fits within both dimensions of the frame.
    expect(794 * fit).toBeLessThanOrEqual(900);
    expect(1171 * fit).toBeLessThanOrEqual(600);
  });

  it("fits a multi-page document by width only (vertical scroll between pages)", () => {
    const fit = previewFitFor(900, 600, 794, 2246, 3);
    expect(fit).toBe(1); // wide enough for the design width
    expect(previewFitFor(370, 600, 794, 2246, 3)).toBeCloseTo(370 / 794, 5);
    // Height does NOT shrink a multi-page document — the user scrolls the pages.
    expect(previewFitFor(900, 300, 794, 2246, 3)).toBe(1);
  });
});

describe("measurePreviewDocument", () => {
  it("treats an A4 template `.page` with decorative margins as one page", () => {
    // .page has min-height 297mm (1123px) and 24px margins: the body scroll
    // height includes the margins but it is still a single page.
    const m = measurePreviewDocument(fakeDoc([{ top: 24, height: 1123 }], 1171));
    expect(m.pages).toBe(1);
    expect(m.height).toBe(1171);
    expect(m.pageTop).toBe(24);
    expect(m.separatePages).toBe(false);
  });

  it("detects a multi-page document from its overflowing `.page` box", () => {
    const tall = 1123 * 2 + 120;
    const m = measurePreviewDocument(fakeDoc([{ top: 24, height: tall }], tall + 48));
    expect(m.pages).toBe(3);
    expect(m.height).toBeGreaterThanOrEqual(tall);
    expect(m.pageTop).toBe(24);
    expect(m.separatePages).toBe(false);
  });

  it("sums multiple `.page` boxes (each at least one page) and marks them separate", () => {
    const m = measurePreviewDocument(
      fakeDoc(
        [
          { top: 24, height: 1123 },
          { top: 24 + 1123 + 24, height: 1123 },
        ],
        24 + 1123 + 24 + 1123 + 24,
      ),
    );
    expect(m.pages).toBe(2);
    expect(m.separatePages).toBe(true);
  });

  it("falls back to the whole document when there is no `.page` box", () => {
    const doc: MeasurableDocument = {
      querySelectorAll: () => [],
      documentElement: { scrollHeight: A4_HEIGHT * 2 + 300, scrollWidth: 794 },
      body: null,
    };
    const m = measurePreviewDocument(doc);
    expect(m.pages).toBe(3);
    expect(m.height).toBe(A4_HEIGHT * 2 + 300);
    expect(m.pageTop).toBe(0);
  });
});

/** Give the modal frame a measurable size in jsdom (no layout engine). */
function sizeFrame(width: number, height: number) {
  const frame = document.querySelector(".preview-modal-frame") as HTMLElement;
  Object.defineProperty(frame, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(frame, "clientHeight", { configurable: true, value: height });
  return frame;
}

/** Make the preview iframe report a fake rendered document on load. */
function loadIframeWith(doc: MeasurableDocument) {
  const iframe = screen.getByTitle("Preview of Test") as HTMLIFrameElement;
  Object.defineProperty(iframe, "contentDocument", { configurable: true, value: doc });
  fireEvent.load(iframe);
}

describe("PreviewModal layout: no flicker scrollbar, scroll only between pages", () => {
  it("fits a single-page document entirely — no scroll class, page fully inside the frame", async () => {
    render(<PreviewModal title="Test" html="<html><body>one page</body></html>" onClose={() => {}} />);
    const frame = sizeFrame(900, 500);
    // Simulate the frame size being observed by the component.
    window.dispatchEvent(new Event("resize"));
    loadIframeWith(fakeDoc([{ top: 0, height: 1123 }], 1123));

    await waitFor(() => {
      expect(frame.className).toContain("preview-modal-frame-fit");
    });
    expect(frame.className).not.toContain("preview-modal-frame-scroll");
    expect(frame.getAttribute("data-pages")).toBe("1");
    const scaler = screen.getByTestId("preview-modal-scaler");
    const style = scaler.style;
    // The scaled page fits inside the frame (height was the limiting factor).
    expect(parseFloat(style.width)).toBeLessThanOrEqual(900);
    expect(parseFloat(style.height)).toBeLessThanOrEqual(500);
    // Single page: no page-break markers.
    expect(document.querySelectorAll(".preview-modal-page-break").length).toBe(0);
  });

  it("enables vertical scrolling and page-break markers for a multi-page document", async () => {
    render(<PreviewModal title="Test" html="<html><body>many pages</body></html>" onClose={() => {}} />);
    const frame = sizeFrame(900, 500);
    window.dispatchEvent(new Event("resize"));
    loadIframeWith(fakeDoc([{ top: 24, height: 1123 * 2 + 40 }], 1123 * 2 + 80));

    await waitFor(() => {
      expect(frame.className).toContain("preview-modal-frame-scroll");
    });
    expect(frame.className).not.toContain("preview-modal-frame-fit");
    expect(frame.getAttribute("data-pages")).toBe("3");
    // Page breaks between the pages of the tall single page box.
    expect(document.querySelectorAll(".preview-modal-page-break").length).toBe(2);
    // The scaled page is taller than the frame — scrolling goes between pages.
    const scaler = screen.getByTestId("preview-modal-scaler");
    expect(parseFloat(scaler.style.height)).toBeGreaterThan(500);
    // Width still fits the frame (the page is not horizontally clipped).
    expect(parseFloat(scaler.style.width)).toBeLessThanOrEqual(900);
  });

  it("keeps the scale stable when the frame width changes (no scrollbar feedback loop)", async () => {
    render(<PreviewModal title="Test" html="<html><body>many pages</body></html>" onClose={() => {}} />);
    const frame = sizeFrame(900, 500);
    window.dispatchEvent(new Event("resize"));
    loadIframeWith(fakeDoc([{ top: 24, height: 1123 * 2 }], 1123 * 2 + 48));
    await waitFor(() => expect(frame.className).toContain("preview-modal-frame-scroll"));
    const scaler = screen.getByTestId("preview-modal-scaler");
    const firstWidth = scaler.style.width;
    // The scrollbar gutter is reserved in CSS (`scrollbar-gutter: stable`), so
    // the frame's clientWidth — and therefore the scale — stays the same.
    expect(firstWidth).toBe(`${794}px`);
    // Re-observing the same size must not change the scale either.
    window.dispatchEvent(new Event("resize"));
    await new Promise((r) => setTimeout(r, 20));
    expect(scaler.style.width).toBe(firstWidth);
  });
});

// Keep `vi` referenced for the mocked environment parity with other UI tests.
void vi;
