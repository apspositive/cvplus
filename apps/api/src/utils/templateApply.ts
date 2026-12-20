import {
  insertRenderedBlock,
  renderBlockAs,
  splitDocumentIntoBlocks,
  styleForDestination,
  type BlockFormat,
} from "@cvgood/shared";

/**
 * Non-destructive template application: re-render an existing document's
 * content into a template's HTML layout, preserving every fact. The template's
 * own demo `<section>` blocks are removed and the converted content blocks are
 * inserted using the template's section/heading markup so the content adopts
 * the template's styling.
 *
 * Pure string transformation — the caller keeps the old document (version +
 * source file), so applying a template never loses the original.
 */
export function applyTemplateToHtml(templateHtml: string, sourceContent: string, sourceFormat: BlockFormat): string {
  // 1. Convert the source to semantic blocks (markdown/html/latex accepted).
  const blocks = splitDocumentIntoBlocks(sourceContent, sourceFormat);
  // 2. Strip the template's demo content sections, keeping its <head>/<style>,
  //    wrapper and the <header> (name/contact) is replaced from the source if
  //    the source has one; otherwise the template's header is kept.
  let withoutSections = templateHtml.replace(/<section\b[^>]*>[\s\S]*?<\/section>\s*/gi, "");
  // Also remove any leftover demo sections written as <div class="section">.
  withoutSections = withoutSections.replace(/<div\b[^>]*class=["'][^"']*\bsection\b[^"']*["'][^>]*>[\s\S]*?<\/div>\s*(?=<section|<div class="section"|<\/main>|<\/div>\s*<\/body>|<\/body>)/gi, "");
  // The source has a name/contact header block (preamble) — remove the
  // template's demo <header> (e.g. "Your Name") so it isn't duplicated.
  const sourceHasHeader = blocks.some((b) => b.kind === "preamble" && b.level <= 1);
  if (sourceHasHeader) {
    withoutSections = withoutSections.replace(/<header\b[^>]*>[\s\S]*?<\/header>\s*/gi, "");
  }

  const style = styleForDestination(templateHtml, "html");
  // The source's first preamble block is the name/header; others are sections.
  const rendered = blocks
    .map((block) => {
      if (block.kind === "preamble" && block.level <= 1) {
        // Name/contact header block: render as a heading + body paragraph(s)
        // inside a neutral wrapper so it adopts the template's base type.
        const { title, body } = { title: block.title, body: blockToBody(block, sourceFormat) };
        const inlineBody = body
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l) => `<p>${escapeHtml(l)}</p>`)
          .join("\n  ");
        return title
          ? `<header>\n  <h1>${escapeHtml(title)}</h1>\n  ${inlineBody}\n</header>`
          : inlineBody;
      }
      return renderBlockAs(block, sourceFormat, "html", style);
    })
    .filter((s) => s.trim());

  let output = withoutSections;
  // Give the document a title matching the CV's name when we know it.
  const name = blocks.find((b) => b.kind === "preamble" && b.level <= 1)?.title;
  if (name) {
    output = output.replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, `<title>${escapeHtml(name)} — CV</title>`);
  }
  // Insert the rendered content after the template's <header>...</header> if it
  // has one, otherwise after <main> / the page wrapper's opening.
  for (const html of rendered) {
    output = insertRenderedBlock(output, "html", html);
  }
  return output;
}

function blockToBody(block: { text: string }, format: BlockFormat): string {
  if (format === "markdown") {
    return block.text.replace(/^#\s+.*$/m, "").trim();
  }
  if (format === "html") {
    return block.text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  }
  return block.text.replace(/\\[a-zA-Z]+\*?(\{[^}]*\})?/g, "").replace(/[{}]/g, " ").replace(/\s+/g, " ").trim();
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
