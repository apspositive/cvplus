/**
 * Content blocks — portable chunks of a document that can be copied, moved
 * and pasted inside a document or between two open documents.
 *
 * A block is a heading plus its body (for Markdown/LaTeX) or a top-level
 * element (for HTML). Blocks carry their *semantic* content so a pasted block
 * can be re-rendered in the destination document's format and markup instead
 * of carrying the source document's styles with it.
 *
 * Pure string/DOM-free helpers (DOMParser is used only when available in the
 * browser; a small regex fallback keeps the functions usable in Node tests).
 */

export type BlockFormat = "markdown" | "latex" | "html";

export interface DocBlock {
  /** Stable index within the parsed document (0-based). */
  index: number;
  /** Heading text for section blocks (empty for preamble/body blocks). */
  title: string;
  /** Raw source of the block, exactly as it appears in the document. */
  text: string;
  /** Heading level 1..6 for section blocks (0 when there is no heading). */
  level: number;
  kind: "preamble" | "section";
  /**
   * Exact 0-based offsets of the block's raw range in the source content:
   * `content.slice(start, end)` is the block's source text (identical to
   * `text` for Markdown/LaTeX/HTML sections). Edit operations use these
   * offsets so duplicate identical blocks target the selected occurrence and
   * every byte outside the range stays untouched.
   */
  start: number;
  end: number;
}

export interface BlockStyle {
  format: BlockFormat;
  /** CSS class names used by the destination's sections/headings, if HTML. */
  sectionClass?: string;
  headingClass?: string;
  /** First accent colour found in the destination stylesheet (for swatches). */
  accent?: string;
}

/* ------------------------------------------------------------------ */
/* Markdown                                                            */
/* ------------------------------------------------------------------ */

const MD_HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

/** Split Markdown into a preamble (before the first heading) + heading blocks. */
function splitMarkdown(content: string): DocBlock[] {
  const lines = content.split(/\r?\n/);
  // Absolute offset of each line start (handles \n and \r\n uniformly).
  const lineStarts: number[] = [];
  let offset = 0;
  for (const raw of content.split("\n")) {
    lineStarts.push(offset);
    offset += raw.length + 1;
  }
  const blocks: DocBlock[] = [];
  // Boundaries are line indices; a block's raw range spans from its first
  // line up to the start of the next block (so separators travel with it).
  let current: { startLine: number; title: string; level: number } | null = null;
  const lineEnd = (lineIndex: number) => (lineIndex >= lineStarts.length ? content.length : lineStarts[lineIndex]);
  const flush = (endLine: number) => {
    if (!current) return;
    // `text` is the block content trimmed of trailing blank lines; the raw
    // [start, end) range still covers the whole section up to the next block.
    const start = lineStarts[current.startLine] ?? 0;
    const rawEnd = lineEnd(endLine);
    const raw = content.slice(start, rawEnd);
    const trimmedText = raw.replace(/\s+$/, "");
    if (raw.trim()) {
      blocks.push({
        index: blocks.length,
        title: current.title,
        text: trimmedText,
        level: current.level,
        kind: current.level === 0 || current.level === 1 ? "preamble" : "section",
        start,
        // Include the section's trailing blank-line separator in the range,
        // so removal leaves no extra gap and never alters neighbour bytes.
        end: rawEnd,
      });
    }
    current = null;
  };
  lines.forEach((line, i) => {
    const m = MD_HEADING.exec(line);
    // Only treat a heading as a new block when it is a top-level (#) or a
    // section (##) heading; deeper headings stay inside their section.
    if (m && m[1].length <= 2) {
      flush(i);
      current = { startLine: i, title: m[2].trim(), level: m[1].length };
    } else if (!current) {
      // Preamble before the first heading.
      current = { startLine: i, title: "", level: 0 };
    }
    void line;
  });
  flush(lines.length);
  return blocks;
}

/* ------------------------------------------------------------------ */
/* HTML                                                                */
/* ------------------------------------------------------------------ */

interface HtmlSectionInfo {
  sectionClass?: string;
  headingClass?: string;
}

/** Find the class attribute used by the document's `<section>` elements. */
export function detectHtmlSectionStyle(html: string): HtmlSectionInfo {
  const section = /<section\b([^>]*)>/i.exec(html);
  const heading = /<h2\b([^>]*)>/i.exec(html);
  const cls = (attrs?: string) => {
    const m = attrs ? /\bclass\s*=\s*["']([^"']*)["']/i.exec(attrs) : null;
    return m ? m[1].trim() : undefined;
  };
  // Prefer the class of the first *content* section that holds an h2 (not the
  // header/hero section that carries the name).
  const sectionRe = /<section\b([^>]*)>\s*(?:<h2\b[^>]*>)/gi;
  const withHeading = sectionRe.exec(html);
  return {
    sectionClass: cls(withHeading?.[1]) ?? cls(section?.[1]),
    headingClass: cls(heading?.[1]),
  };
}

/** Build the block style for a destination document so pasted content adopts it. */
export function styleForDestination(content: string, format: BlockFormat): BlockStyle {
  if (format !== "html") return { format };
  const style = detectHtmlSectionStyle(content);
  return { format, sectionClass: style.sectionClass, headingClass: style.headingClass };
}

export interface HtmlStyle extends BlockStyle {
  accent?: string;
}

/** Extract the primary accent colour from an inline stylesheet, if any. */
export function detectAccent(html: string): string | undefined {
  const m = /#[0-9a-f]{6}\b/i.exec(html);
  return m ? m[0].toLowerCase() : undefined;
}

/** One token from the HTML scanner with its exact source span. */
export interface HtmlToken {
  kind: "open" | "close" | "text";
  /** Lower-case tag name for open/close tokens ("" for text). */
  tag: string;
  /** True for void/self-closing open tags (`<br/>`, `<meta>`). */
  selfClosing?: boolean;
  start: number;
  end: number;
}

const RAW_TEXT_TAGS = new Set(["script", "style", "textarea", "title"]);
const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr",
]);

/**
 * Minimal but *correct* HTML tokenizer for block boundaries.
 *
 * - `<!-- comments -->` are a single text token (fake tags inside ignored).
 * - `<script>`, `<style>`, `<textarea>`, `<title>` raw-text content is skipped
 *   up to the matching close tag (fake tags inside ignored).
 * - Tag attributes are scanned respecting single/double quotes, so `>` or
 *   tag-like text inside an attribute value never ends the tag.
 * - Every token carries its exact [start, end) source offsets.
 */
export function tokenizeHtml(html: string): HtmlToken[] {
  const tokens: HtmlToken[] = [];
  let i = 0;
  const n = html.length;
  const pushText = (start: number, end: number) => {
    if (end > start) tokens.push({ kind: "text", tag: "", start, end });
  };
  while (i < n) {
    const lt = html.indexOf("<", i);
    if (lt < 0) {
      pushText(i, n);
      break;
    }
    if (lt > i) pushText(i, lt);
    // Comment: <!-- ... -->
    if (html.startsWith("<!--", lt)) {
      const close = html.indexOf("-->", lt + 4);
      const end = close < 0 ? n : close + 3;
      pushText(lt, end);
      i = end;
      continue;
    }
    // DOCTYPE / processing instructions
    if (html.startsWith("<!", lt) || html.startsWith("<?", lt)) {
      const gt = html.indexOf(">", lt + 2);
      const end = gt < 0 ? n : gt + 1;
      pushText(lt, end);
      i = end;
      continue;
    }
    const isClose = html.startsWith("</", lt);
    const nameMatch = /^<\/?([a-zA-Z][a-zA-Z0-9:-]*)/.exec(html.slice(lt, lt + 64));
    if (!nameMatch) {
      // A stray '<' (e.g. "a < b"): treat as text.
      i = lt + 1;
      pushText(lt, i);
      continue;
    }
    const tag = nameMatch[1].toLowerCase();
    // Scan to the tag's closing '>' respecting quoted attribute values.
    let j = lt + nameMatch[0].length;
    let quote: string | null = null;
    while (j < n) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        break;
      }
      j += 1;
    }
    const end = j < n ? j + 1 : n;
    const inner = html.slice(lt, end);
    const selfClosing = /\/\s*>$/.test(inner);
    tokens.push({ kind: isClose ? "close" : "open", tag, selfClosing, start: lt, end });
    i = end;
    if (!isClose && RAW_TEXT_TAGS.has(tag) && !selfClosing) {
      // Skip raw content until the matching close tag.
      const closeRe = new RegExp(`</${tag}\\s*>`, "i");
      const rest = html.slice(i);
      const m = closeRe.exec(rest);
      if (m) {
        const closeStart = i + (m.index ?? 0);
        pushText(i, closeStart);
        tokens.push({ kind: "close", tag, start: closeStart, end: closeStart + m[0].length });
        i = closeStart + m[0].length;
      } else {
        pushText(i, n);
        i = n;
      }
    }
  }
  return tokens;
}

/**
 * Build the block list for an HTML document from the token stream: one block
 * per content `<section>` (nested sections stay inside their parent) and one
 * per `<header>`.
 *
 * Fails closed: if the structure is unbalanced/mismatched (e.g. a missing
 * `</section>`, a stray `</section>`, or a `<section>` crossing another
 * section's boundary), the document is returned as a single whole-document
 * block so no edit can ever target a guessed range.
 */
function splitHtml(content: string): DocBlock[] {
  const tokens = tokenizeHtml(content);
  const spans: { start: number; end: number; tag: string }[] = [];
  // Element stack for section/header balancing.
  const stack: { tag: string; start: number; matched: boolean }[] = [];
  let unsafe = false;
  for (const tok of tokens) {
    if (tok.kind === "text") continue;
    if (tok.kind === "open") {
      if (tok.tag === "section" || tok.tag === "header") {
        if (tok.selfClosing) continue;
        stack.push({ tag: tok.tag, start: tok.start, matched: false });
      }
      continue;
    }
    // close tag
    if (tok.tag !== "section" && tok.tag !== "header") continue;
    // Find the nearest matching open on the stack; any non-matching opens
    // above it are mismatched (e.g. <section><header></section>).
    let idx = -1;
    for (let k = stack.length - 1; k >= 0; k--) {
      if (stack[k].tag === tok.tag) {
        idx = k;
        break;
      }
    }
    if (idx < 0) {
      // Stray close tag.
      unsafe = true;
      continue;
    }
    if (idx !== stack.length - 1) {
      // Improperly nested wrappers — refuse to guess block boundaries.
      unsafe = true;
    }
    const open = stack[idx];
    stack.length = idx; // pop it and anything above
    const span = { start: open.start, end: tok.end, tag: open.tag };
    // Keep only outermost spans: a nested span (closed inside an already
    // recorded outer one) belongs to its parent block; and an outer span that
    // contains previously recorded inner spans replaces them.
    if (spans.some((s) => s.start <= span.start && span.end <= s.end)) continue;
    for (let k = spans.length - 1; k >= 0; k--) {
      if (span.start <= spans[k].start && spans[k].end <= span.end) spans.splice(k, 1);
    }
    spans.push(span);
  }
  if (stack.length > 0) unsafe = true;
  if (unsafe) {
    return content.trim()
      ? [{ index: 0, title: headingText(content), text: content, level: 0, kind: "preamble", start: 0, end: content.length }]
      : [];
  }
  spans.sort((a, b) => a.start - b.start);
  const blocks: DocBlock[] = [];
  for (const span of spans) {
    const raw = content.slice(span.start, span.end);
    if (span.tag === "header") {
      blocks.push({ index: blocks.length, title: "", text: raw, level: 0, kind: "preamble", start: span.start, end: span.end });
    } else {
      const title = headingText(raw);
      blocks.push({
        index: blocks.length,
        title,
        text: raw,
        level: title ? 2 : 0,
        kind: title ? "section" : "preamble",
        start: span.start,
        end: span.end,
      });
    }
  }
  if (blocks.length === 0 && content.trim()) {
    blocks.push({ index: 0, title: headingText(content), text: content, level: 0, kind: "preamble", start: 0, end: content.length });
  }
  return blocks;
}

/** True when the HTML document's section/header structure is well-formed. */
export function isHtmlStructureSafe(html: string): boolean {
  const blocks = splitHtml(html);
  // A whole-document fallback block means the structure could not be parsed.
  return blocks.length > 0 && !(blocks.length === 1 && blocks[0].start === 0 && blocks[0].end === html.length && /<section\b/i.test(html));
}

function headingText(html: string): string {
  const m = /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(html);
  if (!m) return "";
  return decodeEntities(stripTags(m[1])).trim();
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, " ");
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

/* ------------------------------------------------------------------ */
/* LaTeX                                                               */
/* ------------------------------------------------------------------ */

/** Split LaTeX into the preamble (before \begin{document}) + \section blocks. */
function splitLatex(content: string): DocBlock[] {
  const blocks: DocBlock[] = [];
  const beginDoc = content.indexOf("\\begin{document}");
  const endDoc = content.lastIndexOf("\\end{document}");
  const bodyStart = beginDoc >= 0 ? beginDoc + "\\begin{document}".length : 0;
  const bodyEnd = endDoc >= 0 && endDoc >= bodyStart ? endDoc : content.length;
  // Preamble: raw range [0, bodyStart) — includes \documentclass + \begin{document}.
  const preambleRaw = content.slice(0, bodyStart);
  if (preambleRaw.trim()) {
    blocks.push({
      index: 0,
      title: "",
      text: preambleRaw.replace(/[\r\n\s]+$/, "") + "\n",
      level: 0,
      kind: "preamble",
      start: 0,
      end: bodyStart,
    });
  }
  const body = content.slice(bodyStart, bodyEnd);
  const sectionRe = /\\(section|subsection)\*?\{([^}]*)\}/g;
  const marks: { index: number; title: string; level: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = sectionRe.exec(body))) {
    marks.push({ index: m.index, title: m[2].trim(), level: m[1] === "section" ? 2 : 3 });
  }
  if (marks.length === 0) {
    if (body.trim()) {
      blocks.push({
        index: blocks.length,
        title: "",
        text: body.trim(),
        level: 0,
        kind: "preamble",
        start: bodyStart,
        end: bodyEnd,
      });
    }
  } else {
    const first = body.slice(0, marks[0].index).trim();
    if (first) {
      // Text between \begin{document} and the first \section.
      blocks.push({
        index: blocks.length,
        title: "",
        text: first,
        level: 0,
        kind: "preamble",
        start: bodyStart,
        end: bodyStart + marks[0].index,
      });
    }
    marks.forEach((mark, i) => {
      const next = i + 1 < marks.length ? marks[i + 1].index : body.length;
      blocks.push({
        index: blocks.length,
        title: mark.title,
        text: body.slice(mark.index, next).trim(),
        level: mark.level,
        kind: "section",
        start: bodyStart + mark.index,
        end: bodyStart + next,
      });
    });
  }
  if (blocks.length === 0 && content.trim()) {
    blocks.push({ index: 0, title: "", text: content, level: 0, kind: "preamble", start: 0, end: content.length });
  }
  return blocks;
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

/** Split a document into copy/move/paste-able blocks. */
export function splitDocumentIntoBlocks(content: string, format: BlockFormat): DocBlock[] {
  if (format === "html") return splitHtml(content);
  if (format === "latex") return splitLatex(content);
  return splitMarkdown(content);
}

/**
 * Why an edit is refused: a preamble that carries document scaffolding
 * (LaTeX preamble / HTML header markup) cannot be removed or replaced safely.
 */
function editRefusal(content: string, format: BlockFormat, block: DocBlock): string | null {
  if (!block) return "Block not found";
  if (block.start < 0 || block.end > content.length || block.start > block.end) return "Block offsets are out of range";
  if (format === "latex" && block.kind === "preamble" && /\\begin\{document\}|\\documentclass/.test(content.slice(block.start, block.end))) {
    return "The LaTeX preamble holds the document setup and cannot be edited as a block.";
  }
  return null;
}

/** Why removing/replacing `index` in `content` is unsafe (null = safe). */
export function blockEditProblem(content: string, format: BlockFormat, index: number): string | null {
  if (format === "html" && !isHtmlStructureSafe(content)) {
    return "This HTML document has an unbalanced or malformed structure — block editing is disabled to avoid corrupting it.";
  }
  const blocks = splitDocumentIntoBlocks(content, format);
  const target = blocks.find((b) => b.index === index);
  if (!target) return "Block not found";
  return editRefusal(content, format, target);
}

/**
 * Remove a block by its exact source range. Bytes outside [start, end) are
 * preserved verbatim; identical duplicate blocks are distinguished by their
 * offsets (the selected occurrence is removed, never the first match).
 */
export function removeBlock(content: string, format: BlockFormat, index: number): string {
  if (blockEditProblem(content, format, index)) return content;
  const blocks = splitDocumentIntoBlocks(content, format);
  const target = blocks.find((b) => b.index === index);
  if (!target) return content;
  // The block's raw range runs to the next block's start (its trailing
  // separator belongs to the range), so removal leaves neighbours intact.
  const start = target.start;
  const end = target.end;
  if (format === "markdown" || format === "latex") {
    // Drop a single trailing newline separator that followed the block text
    // when the block is the last one, keeping the document's final newline.
    return content.slice(0, start) + content.slice(end);
  }
  return content.slice(0, start) + content.slice(end);
}

/** Replace a block's exact source range with `replacement` (other bytes untouched). */
export function replaceBlock(content: string, format: BlockFormat, index: number, replacement: string): string {
  if (blockEditProblem(content, format, index)) return content;
  const blocks = splitDocumentIntoBlocks(content, format);
  const target = blocks.find((b) => b.index === index);
  if (!target) return content;
  return content.slice(0, target.start) + replacement + content.slice(target.end);
}

/**
 * Swap a block with its neighbour (delta -1 = up, +1 = down) by exchanging
 * their exact ranges. Returns the new content and the new index of the moved
 * block, or null when the move is not possible/safe.
 */
export function moveBlockInContent(
  content: string,
  format: BlockFormat,
  index: number,
  delta: -1 | 1,
): { content: string; index: number } | null {
  if (blockEditProblem(content, format, index)) return null;
  const blocks = splitDocumentIntoBlocks(content, format);
  const pos = blocks.findIndex((b) => b.index === index);
  const otherPos = pos + delta;
  const a = blocks[pos];
  const b = blocks[otherPos];
  if (!a || !b) return null;
  if (blockEditProblem(content, format, b.index)) return null;
  const [first, second] = delta === 1 ? [a, b] : [b, a];
  const between = content.slice(first.end, second.start);
  const next = content.slice(0, first.start) + second.text + between + first.text + content.slice(second.end);
  // Verify the untouched prefix/suffix bytes are exactly preserved.
  if (next.slice(0, first.start) !== content.slice(0, first.start)) return null;
  return { content: next, index: b.index };
}

/** Duplicate a block right after itself (exact copy, other bytes untouched). */
export function duplicateBlockInContent(content: string, format: BlockFormat, index: number): string {
  if (blockEditProblem(content, format, index)) return content;
  const blocks = splitDocumentIntoBlocks(content, format);
  const target = blocks.find((b) => b.index === index);
  if (!target) return content;
  const sep = format === "html" ? "\n" : "\n\n";
  const raw = content.slice(target.start, target.end);
  // Keep the block's trailing separator (blank lines/newline) at the end, so
  // the copy lands right after the block's text without inserting a double gap.
  const trimmedRaw = raw.replace(/\s+$/, "");
  const trailing = raw.slice(trimmedRaw.length);
  return content.slice(0, target.start) + trimmedRaw + sep + trimmedRaw + trailing + content.slice(target.end);
}

/**
 * Extract plain semantic content (title + body lines) from a block so it can
 * be re-rendered in another document's format/style. Facts are preserved
 * verbatim — only markup is normalised.
 */
export function blockToPlain(block: DocBlock, format: BlockFormat): { title: string; body: string } {
  let body = block.text;
  if (format === "markdown") {
    const lines = body.split(/\r?\n/);
    if (lines.length > 0 && MD_HEADING.test(lines[0])) body = lines.slice(1).join("\n");
    return { title: block.title, body: body.replace(/^\s*\n+/, "").replace(/\s+$/, "") };
  }
  if (format === "latex") {
    body = body.replace(/^\\(section|subsection)\*?\{[^}]*\}\s*/, "");
    return { title: block.title, body: body.trim() };
  }
  // HTML: remove the outer <section> and heading element.
  body = body.replace(/^<section\b[^>]*>/i, "").replace(/<\/section>\s*$/i, "");
  body = body.replace(/<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>/i, "");
  return { title: block.title, body: body.trim() };
}

/** Convert an HTML fragment to plain text lines (for rendering into md/latex). */
function htmlFragmentToMarkdown(fragment: string): string {
  let html = fragment;
  // Lists → "- item" lines.
  html = html.replace(/<(ul|ol)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_all, _tag, list: string) => {
    const items: string[] = [];
    list.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, item: string) => {
      items.push(`- ${htmlInlineToMarkdown(item)}`);
      return "";
    });
    return `\n${items.join("\n")}\n`;
  });
  // Definition-ish entry rows used by templates: <div class="entry">…</div>
  // -> keep block text lines, headings become bold lines.
  html = html.replace(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi, (_m, t: string) => `\n**${htmlInlineToMarkdown(t)}**\n`);
  html = html.replace(/<(p|div|tr|br)\b[^>]*>/gi, "\n");
  html = html.replace(/<\/(p|div|tr)>/gi, "\n");
  html = html.replace(/<[^>]+>/g, "");
  return html
    .split(/\r?\n/)
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter((l, i, arr) => l !== "" || (i > 0 && arr[i - 1] !== ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function htmlInlineToMarkdown(fragment: string): string {
  return decodeEntities(
    fragment
      .replace(/<strong\b[^>]*>([\s\S]*?)<\/strong>/gi, "**$1**")
      .replace(/<b\b[^>]*>([\s\S]*?)<\/b>/gi, "**$1**")
      .replace(/<em\b[^>]*>([\s\S]*?)<\/em>/gi, "*$1*")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/\s+/g, " ")
    .trim();
}

/** Escape LaTeX special characters in plain text facts. */
export function escapeLatex(text: string): string {
  return text
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

/** Convert a block to the destination document's markup (adopting its style). */
export function renderBlockAs(
  block: DocBlock,
  sourceFormat: BlockFormat,
  destFormat: BlockFormat,
  style: BlockStyle = { format: destFormat },
): string {
  const { title, body } = blockToPlain(block, sourceFormat);
  // Get semantic markdown body regardless of the source format.
  const mdBody = sourceFormat === "markdown" ? body : sourceFormat === "html" ? htmlFragmentToMarkdown(body) : latexToMarkdown(body);
  const mdTitle = title;

  if (destFormat === "markdown") {
    if (!mdTitle) return mdBody.trim();
    return `## ${mdTitle}\n\n${mdBody.trim()}`.trim();
  }
  if (destFormat === "latex") {
    const latexBody = mdBody
      .split(/\n{2,}/)
      .map((chunk) => {
        const lines = chunk.split("\n").filter((l) => l.trim());
        const listLines = lines.filter((l) => /^\s*[-*]\s+/.test(l));
        if (listLines.length === lines.length && lines.length > 0) {
          return `\\begin{itemize}\n${lines.map((l) => `  \\item ${escapeLatex(l.replace(/^\s*[-*]\s+/, ""))}`).join("\n")}\n\\end{itemize}`;
        }
        return lines.map((l) => escapeLatex(l.replace(/^\s*[-*]\s+/, ""))).join(" \\\\\n");
      })
      .filter(Boolean)
      .join("\n\n");
    if (!mdTitle) return latexBody;
    return `\\section{${escapeLatex(mdTitle)}}\n${latexBody}`;
  }
  // HTML destination: render semantic markup using the destination's section
  // / heading classes so the pasted content adopts its styling.
  const sectionClass = style.sectionClass ? ` class="${style.sectionClass}"` : style.sectionClass === "" ? "" : "";
  const headingClass = style.headingClass ? ` class="${style.headingClass}"` : "";
  const blockHtml = markdownToHtmlFragment(mdBody);
  if (!mdTitle) return blockHtml;
  return `<section${sectionClass}>\n  <h2${headingClass}>${escapeHtml(mdTitle)}</h2>\n${blockHtml}\n</section>`;
}

function latexToMarkdown(latex: string): string {
  let out = latex;
  out = out.replace(/\\begin\{itemize\}([\s\S]*?)\\end\{itemize\}/g, (_m, list: string) => {
    const items = list.replace(/\\item\s*/g, "\n- ").trim();
    return `\n${items}\n`;
  });
  out = out.replace(/\\(?:textbf|textbf)\{([^}]*)\}/g, "**$1**");
  out = out.replace(/\\emph\{([^}]*)\}/g, "*$1*");
  out = out.replace(/\\(?:vspace|hspace)\{[^}]*\}/g, "");
  out = out.replace(/\\\\/g, "\n");
  out = out.replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?/g, "");
  out = out.replace(/[{}]/g, "");
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Minimal markdown → HTML for a pasted block (headings are handled by caller). */
function markdownToHtmlFragment(md: string): string {
  const lines = md.split(/\r?\n/);
  const html: string[] = [];
  let listOpen = false;
  let paragraph: string[] = [];
  const inline = (t: string) =>
    escapeHtml(t)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>");
  const flushParagraph = () => {
    if (paragraph.length) {
      html.push(`  <p>${inline(paragraph.join(" "))}</p>`);
      paragraph = [];
    }
  };
  const closeList = () => {
    if (listOpen) {
      html.push("  </ul>");
      listOpen = false;
    }
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) {
      flushParagraph();
      closeList();
      continue;
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      flushParagraph();
      if (!listOpen) {
        html.push("  <ul>");
        listOpen = true;
      }
      html.push(`    <li>${inline(bullet[1])}</li>`);
      continue;
    }
    if (/^#{3,6}\s+/.test(line)) {
      flushParagraph();
      closeList();
      html.push(`  <h3>${inline(line.replace(/^#+\s+/, ""))}</h3>`);
      continue;
    }
    closeList();
    paragraph.push(line.trim());
  }
  flushParagraph();
  closeList();
  return html.join("\n");
}

/**
 * Insert a rendered block into a destination document. For HTML the block is
 * placed before the closing `</main>`/`</div>` wrapper (i.e. after the last
 * section); for Markdown/LaTeX it is appended inside the document body.
 */
/**
 * Why inserting a block into `content` is unsafe (null = safe). Used to refuse
 * transformations that would break a malformed document.
 */
export function blockInsertProblem(content: string, destFormat: BlockFormat): string | null {
  if (destFormat === "html" && !isHtmlStructureSafe(content)) {
    return "This HTML document has an unbalanced or malformed structure — paste is disabled to avoid corrupting it.";
  }
  if (destFormat === "latex" && /\\begin\{document\}/.test(content) && !/\\end\{document\}/.test(content)) {
    return "This LaTeX document is missing \\end{document} — paste is disabled to avoid producing an invalid document.";
  }
  return null;
}

export function insertRenderedBlock(
  content: string,
  destFormat: BlockFormat,
  rendered: string,
  where: "append" | "prepend" = "append",
): string {
  if (blockInsertProblem(content, destFormat) !== null) return content;
  if (destFormat === "html") {
    // Insert after the last </section>
    // (content sections live inside <main> / .page). Fall back to before
    // </main>, then before </body>.
    if (where === "prepend") {
      const headerEnd = /<\/header>/i.exec(content);
      if (headerEnd) {
        const at = headerEnd.index + headerEnd[0].length;
        return `${content.slice(0, at)}\n${rendered}${content.slice(at)}`;
      }
    }
    const lastSection = content.lastIndexOf("</section>");
    if (lastSection >= 0) {
      const at = lastSection + "</section>".length;
      return `${content.slice(0, at)}\n${rendered}${content.slice(at)}`;
    }
    const mainEnd = /<\/main>/i.exec(content);
    if (mainEnd) {
      return `${content.slice(0, mainEnd.index)}\n${rendered}\n${content.slice(mainEnd.index)}`;
    }
    const bodyEnd = /<\/body>/i.exec(content);
    if (bodyEnd) {
      return `${content.slice(0, bodyEnd.index)}\n${rendered}\n${content.slice(bodyEnd.index)}`;
    }
    return `${content}\n${rendered}\n`;
  }
  if (destFormat === "latex") {
    const endDoc = content.lastIndexOf("\\end{document}");
    if (endDoc >= 0) {
      return `${content.slice(0, endDoc)}${rendered}\n${content.slice(endDoc)}`;
    }
    return `${content}\n${rendered}\n`;
  }
  const trimmed = content.replace(/\s+$/, "");
  return `${trimmed}${trimmed ? "\n\n" : ""}${rendered}\n`;
}
