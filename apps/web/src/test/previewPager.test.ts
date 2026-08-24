import { afterEach, describe, expect, it } from "vitest";
import {
  paginateColumns,
  paginatePreviewFrame,
  splitIntoPages,
  type MeasuredBlock,
  type MeasuredWithIdx,
} from "../previewPager";

const b = (top: number, height: number, heading = false): MeasuredBlock => ({ top, height, heading });
const bi = (idx: number, top: number, height: number): MeasuredWithIdx => ({ idx, top, height });

/** jsdom has no layout: stub the border-box geometry per element. */
const stubRect = (el: Element, top: number, height: number, width = 794, left = 0) => {
  Object.defineProperty(el, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      top,
      height,
      width,
      left,
      right: left + width,
      bottom: top + height,
      x: left,
      y: top,
      toJSON: () => ({}),
    }),
  });
};

describe("splitIntoPages", () => {
  it("keeps everything on one page when it fits", () => {
    const blocks = [b(0, 50), b(60, 50)];
    expect(splitIntoPages(blocks, 200)).toEqual([[0, 1]]);
  });

  it("breaks before a block that would overflow the page", () => {
    // content height 150: block A (100) + gap 10 + block B (100) = 210 > 150.
    const blocks = [b(0, 100), b(110, 100)];
    expect(splitIntoPages(blocks, 150)).toEqual([[0], [1]]);
  });

  it("accounts for the rendered gaps between blocks", () => {
    // gap 50 pushes block B to the next page at ch=200 (100 + 50 + 100).
    const blocks = [b(0, 100), b(150, 100)];
    expect(splitIntoPages(blocks, 200)).toEqual([[0], [1]]);
  });

  it("allows a zero gap between adjacent blocks", () => {
    const blocks = [b(0, 50), b(50, 50)];
    expect(splitIntoPages(blocks, 100)).toEqual([[0, 1]]);
  });

  it("keeps a heading with the next block instead of orphaning it", () => {
    // Heading fits alone (40) and heading + next (40+10+80=130) fits ch=130.
    const fits = [b(0, 40, true), b(50, 80)];
    expect(splitIntoPages(fits, 130)).toEqual([[0, 1]]);
    // When the next block doesn't fit even after the heading, they still split.
    const splits = [b(0, 40, true), b(50, 100)];
    expect(splitIntoPages(splits, 130)).toEqual([[0], [1]]);
  });

  it("gives oversized blocks their own page (clipped by the card)", () => {
    const blocks = [b(0, 300), b(310, 50)];
    expect(splitIntoPages(blocks, 100)).toEqual([[0], [1]]);
  });

  it("handles an empty block list", () => {
    expect(splitIntoPages([], 100)).toEqual([]);
  });
});

describe("paginateColumns", () => {
  it("fragments balanced columns across pages (page k = column k-fragments)", () => {
    // Each column spans two pages (content height 600).
    const cols = [
      [bi(0, 0, 500), bi(1, 510, 500)], // col 0 → pages 1-2
      [bi(2, 0, 500), bi(3, 510, 500)], // col 1 → pages 1-2
    ];
    const { groups, cols: colOf } = paginateColumns(cols, 600);
    expect(groups).toEqual([
      [0, 2],
      [1, 3],
    ]);
    expect(colOf).toEqual([0, 0, 1, 1]);
  });

  it("keeps columns with fewer pages on the pages they have", () => {
    const cols = [
      [bi(0, 0, 400), bi(1, 410, 400)], // col 0 → two pages
      [bi(2, 0, 300)], // col 1 → one page
    ];
    const { groups, cols: colOf } = paginateColumns(cols, 600);
    expect(groups).toEqual([
      [0, 2],
      [1],
    ]);
    expect(colOf).toEqual([0, 0, 1]);
  });

  it("handles an empty first column", () => {
    const cols = [[], [bi(0, 0, 100)]];
    const { groups, cols: colOf } = paginateColumns(cols, 600);
    expect(groups).toEqual([[0]]);
    expect(colOf).toEqual([1]);
  });
});

describe("paginatePreviewFrame", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    for (const name of ["--doc-page-w", "--doc-page-h", "--doc-page-pad"]) {
      document.documentElement.style.removeProperty(name);
    }
  });

  const setup = () => {
    document.body.innerHTML = `
      <header class="doc-header"><span>logo</span></header>
      <main class="doc-main">
        <h1>Title</h1>
        <p>One</p>
        <p>Two</p>
      </main>`;
    document.documentElement.style.setProperty("--doc-page-w", "794px");
    document.documentElement.style.setProperty("--doc-page-h", "1123px");
    document.documentElement.style.setProperty("--doc-page-pad", "45px");
    const main = document.querySelector<HTMLElement>("main.doc-main")!;
    const header = document.querySelector<HTMLElement>("header.doc-header")!;
    const [h1, p1, p2] = Array.from(main.children) as HTMLElement[];
    return { main, header, h1, p1, p2 };
  };

  const frame = () => ({ contentDocument: document }) as unknown as HTMLIFrameElement;

  it("returns false when there is no frame document", () => {
    expect(paginatePreviewFrame(null)).toBe(false);
  });

  it("returns false for raw HTML without .doc-main", () => {
    document.body.innerHTML = "<p>raw look</p>";
    expect(paginatePreviewFrame(frame())).toBe(false);
  });

  it("returns false when the page geometry CSS is missing", () => {
    setup();
    document.documentElement.style.removeProperty("--doc-page-w");
    expect(paginatePreviewFrame(frame())).toBe(false);
  });

  it("splits the blocks into stacked page cards", () => {
    const { header, h1, p1, p2 } = setup();
    // Header 40, h1 40 (gap 10), p1 600 (gap 10), p2 600 → two pages
    // (usable page height 1123 − 2·45 = 1033).
    stubRect(header, 0, 40);
    stubRect(h1, 50, 40);
    stubRect(p1, 100, 600);
    stubRect(p2, 710, 600);
    expect(paginatePreviewFrame(frame())).toBe(true);

    const sheets = document.querySelectorAll(".preview-sheet");
    expect(sheets.length).toBe(2);
    expect(Array.from(sheets[0].children)).toEqual([header, h1, p1]);
    expect(Array.from(sheets[1].children)).toEqual([p2]);
    // Margins are suppressed at the page boundary (print behavior).
    expect(p1.style.marginBottom).toBe("0px");
    expect(p2.style.marginTop).toBe("0px");
    // The page cards carry the paper geometry + print margin.
    expect((sheets[0] as HTMLElement).style.height).toBe("1123px");
    expect((sheets[0] as HTMLElement).style.padding).toBe("45px");
  });

  it("keeps short documents on a single page", () => {
    const { header, h1, p1, p2 } = setup();
    stubRect(header, 0, 40);
    stubRect(h1, 50, 40);
    stubRect(p1, 100, 60);
    stubRect(p2, 170, 60);
    expect(paginatePreviewFrame(frame())).toBe(true);
    const sheets = document.querySelectorAll(".preview-sheet");
    expect(sheets.length).toBe(1);
    expect(Array.from(sheets[0].children)).toEqual([header, h1, p1, p2]);
  });

  it("re-paginates idempotently (reloads / pane resizes)", () => {
    const { header, h1, p1, p2 } = setup();
    stubRect(header, 0, 40);
    stubRect(h1, 50, 40);
    stubRect(p1, 100, 600);
    stubRect(p2, 710, 600);
    expect(paginatePreviewFrame(frame())).toBe(true);
    expect(paginatePreviewFrame(frame())).toBe(true);

    const sheets = document.querySelectorAll(".preview-sheet");
    expect(sheets.length).toBe(2);
    expect(Array.from(sheets[0].children)).toEqual([header, h1, p1]);
    expect(Array.from(sheets[1].children)).toEqual([p2]);
  });

  it("paginates a two-column template layout into page cards", () => {
    document.body.innerHTML = `
      <main class="doc-main" style="column-count: 2; column-gap: 32px">
        <h1>Title</h1>
        <p>A</p>
        <p>B</p>
        <p>C</p>
        <p>D</p>
        <p>E</p>
      </main>`;
    document.documentElement.style.setProperty("--doc-page-w", "794px");
    document.documentElement.style.setProperty("--doc-page-h", "1123px");
    document.documentElement.style.setProperty("--doc-page-pad", "45px");
    const main = document.querySelector<HTMLElement>("main.doc-main")!;
    const [h1, a, bEl, c, d, e] = Array.from(main.children) as HTMLElement[];

    // Two columns: col 0 = [h1 span, A, C, E], col 1 = [B, D] (page usable
    // height 1123 − 90 = 1033 → col 0 spans two pages, col 1 fits one).
    stubRect(h1, 0, 40, 794, 45);
    stubRect(a, 50, 500, 336, 45);
    stubRect(bEl, 50, 500, 336, 413);
    stubRect(c, 560, 500, 336, 45);
    stubRect(d, 560, 500, 336, 413);
    stubRect(e, 1070, 500, 336, 45);

    expect(paginatePreviewFrame(frame())).toBe(true);
    const sheets = document.querySelectorAll(".preview-sheet");
    expect(sheets.length).toBe(2);
    expect(Array.from(sheets[0].children)).toEqual([h1, a, bEl, d]);
    expect(Array.from(sheets[1].children)).toEqual([c, e]);
    expect((sheets[0] as HTMLElement).style.columnCount).toBe("2");
  });
});
