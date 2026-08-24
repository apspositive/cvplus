/**
 * Preview pagination: split the converted document into real printable pages.
 *
 * The preview iframe is sandboxed without `allow-scripts`, but it is
 * same-origin, so the app paginates it from the parent once the frame loads.
 * The document's blocks — the `.doc-header` plus every child of
 * `main.doc-main` — are measured in a page-width context and then distributed
 * into `.preview-sheet` cards, each exactly one sheet of the selected paper
 * with the print margin (see `previewPage.ts`). Breaks follow the converter's
 * print CSS: headings are kept with the following block, and no block
 * straddles a page boundary (taller-than-a-page blocks are clipped in place,
 * like `page-break-inside:avoid`).
 *
 * Multi-column templates (deedy / twocolumn / engineering) fragment each
 * column across the pages the way print does: the document is measured in its
 * two-column layout, every column is paginated on its own, and page k shows
 * column k-fragments side by side. Single-column documents paginate directly.
 *
 * The split is driven by the rendered positions of the blocks (their border
 * boxes), so margins, image sizes and template typography are all respected.
 * Pagination is idempotent: re-running it (after a reload or a pane resize)
 * undoes the previous split first.
 */

export interface MeasuredBlock {
  /** Flow offset of the border-box top, normalized so block 0 starts at 0. */
  top: number;
  /** Border-box height in px. */
  height: number;
  /** True for h1-h6 — kept with the following block when possible. */
  heading?: boolean;
}

/**
 * Pure pagination: distribute measured blocks into page groups so no block
 * straddles a page boundary. `contentHeight` is the usable height of one page
 * (page height minus the print margins). Within a page the used height is the
 * sum of the blocks' heights plus the rendered gaps between consecutive
 * blocks; a block that would overflow starts the next page (its leading gap
 * is dropped, matching print margin suppression at page breaks). Returns
 * arrays of block indices, one per page.
 */
export function splitIntoPages(blocks: MeasuredBlock[], contentHeight: number): number[][] {
  const ch = contentHeight;
  const pages: number[][] = [[]];
  let used = 0;

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    // Rendered gap from the previous block in the continuous flow (0 for the
    // first block, or right after a page break — that gap is dropped).
    const gap = i === 0 || pages[pages.length - 1].length === 0 ? 0 : Math.max(0, b.top - blocks[i - 1].top - blocks[i - 1].height);

    // Break before the block when it doesn't fit after the previous content.
    let push = used + gap + b.height > ch;
    // Keep a heading with the next block: if the heading fits alone but the
    // heading + next wouldn't, push the heading too (never orphan it at the
    // bottom of a page).
    if (!push && b.heading && i + 1 < blocks.length) {
      const nx = blocks[i + 1];
      const ngap = Math.max(0, nx.top - b.top - b.height);
      push = used + gap + b.height + ngap + nx.height > ch;
    }

    if (push) {
      pages.push([]);
      used = 0;
      // The block now starts a fresh page — its leading gap is dropped.
      pages[pages.length - 1].push(i);
      used += b.height;
    } else {
      pages[pages.length - 1].push(i);
      used += gap + b.height;
    }
  }
  return pages.filter((p) => p.length > 0);
}

export interface MeasuredWithIdx extends MeasuredBlock {
  /** Index of the block in the original document flow. */
  idx: number;
}

export interface ColumnPageAssignment {
  /** Block indices (into the original flow) per page. */
  groups: number[][];
  /** The column each block index belongs to. */
  cols: number[];
}

/**
 * Paginate a multi-column flow: each column is paginated on its own and page
 * k shows fragment k of every column (the way print fragments columns across
 * pages). `columns[c]` holds the blocks of column c in flow order (their
 * `top`s are normalized within the column).
 */
export function paginateColumns(columns: MeasuredWithIdx[][], contentHeight: number): ColumnPageAssignment {
  const cols: number[] = [];
  const colFrags: number[][][] = columns.map((list, c) => {
    const frags = splitIntoPages(list, contentHeight);
    return frags.map((frag) => {
      const idxs = frag.map((pos) => list[pos].idx);
      for (const idx of idxs) cols[idx] = c;
      return idxs;
    });
  });
  const pageCount = Math.max(1, ...colFrags.map((f) => f.length));
  const groups: number[][] = Array.from({ length: pageCount }, () => []);
  for (let g = 0; g < pageCount; g++) {
    for (let c = 0; c < columns.length; c++) {
      const frag = colFrags[c][g];
      if (frag) groups[g].push(...frag);
    }
  }
  return { groups: groups.filter((p) => p.length > 0), cols };
}

/**
 * Realm-safe element check: the iframe's document lives in another realm, so
 * `instanceof HTMLElement` (this window's constructor) is always false for its
 * elements — `nodeType` works across realms.
 */
const isElementNode = (n: unknown): n is Element => typeof n === "object" && n !== null && (n as Node).nodeType === 1;

/** Undo a previous pagination: move blocks back into `.doc-main` and restore
 *  its styles, so the next run re-measures from the continuous document. */
function unpaginate(doc: Document, main: HTMLElement): void {
  const sheets = Array.from(main.querySelectorAll<HTMLElement>(".preview-sheet"));
  if (sheets.length === 0) return;
  const blocks: HTMLElement[] = [];
  for (const sheet of sheets) {
    for (const el of Array.from(sheet.children)) {
      if (isElementNode(el)) blocks.push(el as HTMLElement);
    }
    sheet.remove();
  }
  const header = blocks.find((b) => b.classList.contains("doc-header"));
  for (const b of blocks) {
    b.style.marginTop = "";
    b.style.marginBottom = "";
    if (b !== header) main.appendChild(b);
  }
  if (header && main.parentElement) main.parentElement.insertBefore(header, main);
  main.style.cssText = "";
}

/**
 * Split the loaded preview frame's document into printable pages. Returns
 * false when there is nothing to paginate (raw HTML without `.doc-main`, a
 * frame that isn't ready, or no page geometry in the injected CSS).
 */
export function paginatePreviewFrame(frame: HTMLIFrameElement | null): boolean {
  if (!frame) return false;
  const doc = frame.contentDocument;
  if (!doc) return false;
  const win = doc.defaultView;
  if (!win) return false;
  const main = doc.querySelector<HTMLElement>("main.doc-main");
  if (!main) return false;

  const readVar = (name: string) => parseFloat(win.getComputedStyle(doc.documentElement).getPropertyValue(name) ?? "");
  const pageW = readVar("--doc-page-w");
  const pageH = readVar("--doc-page-h");
  const pad = readVar("--doc-page-pad");
  if (!pageW || !pageH || !pad) return false;

  unpaginate(doc, main);

  // Detect a multi-column template layout (deedy / twocolumn / engineering)
  // before resetting `.doc-main`, so the measuring card can replicate it.
  const mainStyle = win.getComputedStyle(main);
  const cols = Math.max(1, Math.round(parseFloat(mainStyle.columnCount) || 1));
  const colGap = parseFloat(mainStyle.columnGap) || 0;

  const header = doc.querySelector<HTMLElement>("header.doc-header");
  const blocks: HTMLElement[] = [];
  if (header && header.parentElement === doc.body) blocks.push(header);
  for (const el of Array.from(main.children)) {
    if (isElementNode(el)) blocks.push(el as HTMLElement);
  }
  if (blocks.length === 0) return true;

  // `.doc-main` becomes a neutral wrapper for the page cards (its own
  // padding/max-width/background move onto the cards; the template's columns
  // are reproduced by the measuring cards).
  main.style.padding = "0";
  main.style.maxWidth = "none";
  main.style.margin = "0";
  main.style.minHeight = "0";
  main.style.background = "transparent";
  main.style.boxShadow = "none";
  main.style.borderRadius = "0";
  main.style.columnCount = "unset";
  main.style.columnGap = "normal";

  // Measuring card at the final page width; the blocks are laid out in it
  // continuously (height auto — overflow positions stay intact).
  const card = doc.createElement("div");
  card.className = "preview-sheet";
  card.style.height = "auto";
  card.style.padding = `${pad}px`;
  if (cols > 1) {
    card.style.columnCount = String(cols);
    card.style.columnGap = `${colGap}px`;
  }
  main.appendChild(card);
  for (const el of blocks) card.appendChild(el);

  // When the pane is narrower than the paper the cards shrink (max-width:
  // 100%) — keep the paper aspect and scale the padding with the width.
  const cardW = card.getBoundingClientRect().width || pageW;
  const scale = Math.min(1, cardW / pageW);
  const effH = Math.round(pageH * scale);
  const effPad = Math.round(pad * scale);
  card.style.padding = `${effPad}px`;

  const cardRect = card.getBoundingClientRect();
  const contentH = effH - 2 * effPad;
  if (contentH <= 0) return true;

  const blockCol = new Map<number, number>();
  let groups: number[][];
  if (cols > 1) {
    // Split by rendered column: a block's column is where its left edge
    // lands (spanning blocks like the template title fall into column 0).
    const contentLeft = cardRect.left + effPad;
    const contentW = Math.max(1, cardW - 2 * effPad);
    const colW = (contentW - (cols - 1) * colGap) / cols;
    const columns: MeasuredWithIdx[][] = Array.from({ length: cols }, () => []);
    blocks.forEach((el, idx) => {
      const r = el.getBoundingClientRect();
      let col = Math.floor((r.left - contentLeft + colGap / 2) / (colW + colGap));
      col = Math.min(cols - 1, Math.max(0, col));
      const top = r.top - cardRect.top;
      const h = r.height;
      columns[col].push({ idx, top, height: h, heading: /^H[1-6]$/.test(el.tagName) });
    });
    for (const list of columns) {
      list.sort((a, b) => a.top - b.top);
      const base = list.length ? list[0].top : 0;
      for (const item of list) item.top = Math.max(0, item.top - base);
    }
    const assignment = paginateColumns(columns, contentH);
    groups = assignment.groups;
    assignment.cols.forEach((c, idx) => blockCol.set(idx, c));
  } else {
    const base = blocks[0].getBoundingClientRect().top - cardRect.top;
    const measured: MeasuredBlock[] = blocks.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        top: Math.max(0, r.top - cardRect.top - base),
        height: r.height,
        heading: /^H[1-6]$/.test(el.tagName),
      };
    });
    groups = splitIntoPages(measured, contentH);
    for (const g of groups) for (const idx of g) blockCol.set(idx, 0);
  }

  const cards: HTMLElement[] = [card];
  for (let g = 1; g < groups.length; g++) {
    const c = doc.createElement("div");
    c.className = "preview-sheet";
    c.style.height = `${effH}px`;
    c.style.padding = `${effPad}px`;
    if (cols > 1) {
      c.style.columnCount = String(cols);
      c.style.columnGap = `${colGap}px`;
      c.style.columnFill = "auto";
    }
    main.appendChild(c);
    cards.push(c);
  }
  card.style.height = `${effH}px`;
  if (cols > 1) card.style.columnFill = "auto";

  for (let g = 0; g < groups.length; g++) {
    const c = cards[g];
    const list = groups[g];
    for (const idx of list) c.appendChild(blocks[idx]);
    // Suppress margins at page/column boundaries (print behavior): the first
    // block of every fragment except the document's first, and the last block
    // of every fragment except the document's last.
    for (let i = 0; i < list.length; i++) {
      const idx = list[i];
      const col = blockCol.get(idx) ?? 0;
      const fragStart = i === 0 || col !== (blockCol.get(list[i - 1]) ?? 0);
      const fragEnd = i === list.length - 1 || col !== (blockCol.get(list[i + 1]) ?? 0);
      if (fragStart && !(g === 0 && i === 0)) blocks[idx].style.marginTop = "0";
      if (fragEnd && !(g === groups.length - 1 && i === list.length - 1)) blocks[idx].style.marginBottom = "0";
    }
  }
  return true;
}
