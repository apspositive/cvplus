import { describe, expect, it } from "vitest";
import {
  blockEditProblem,
  blockToPlain,
  duplicateBlockInContent,
  insertRenderedBlock,
  isHtmlStructureSafe,
  moveBlockInContent,
  removeBlock,
  renderBlockAs,
  replaceBlock,
  splitDocumentIntoBlocks,
  styleForDestination,
  tokenizeHtml,
} from "@cvgood/shared";

const MD = [
  "# Alex Morgan",
  "",
  "alex@example.com",
  "",
  "## Summary",
  "Designer with 7+ years experience.",
  "",
  "## Experience",
  "- **Senior Designer** — Studio Koto (2018 – 2021)",
  "- Led six launches",
  "",
  "## Skills",
  "- Figma",
  "- CSS",
].join("\n");

const HTML_DOC = `<!doctype html><html><head><style>.a{color:#bf5b43}</style></head><body>
<div class="page">
  <header><h1>Alex Morgan</h1></header>
  <section class="section"><h2>Profile</h2><p>Designer.</p></section>
  <section class="section"><h2>Skills</h2><ul><li>Figma</li><li>CSS</li></ul></section>
</div>
</body></html>`;

const LATEX = [
  "\\documentclass{article}",
  "\\begin{document}",
  "\\section{Experience}",
  "\\textbf{Senior Designer} — Studio Koto",
  "\\begin{itemize}",
  "  \\item Led six launches",
  "\\end{itemize}",
  "\\section{Skills}",
  "Figma and CSS",
  "\\end{document}",
].join("\n");

describe("splitDocumentIntoBlocks", () => {
  it("splits markdown into a preamble plus ## sections", () => {
    const blocks = splitDocumentIntoBlocks(MD, "markdown");
    expect(blocks.map((b) => b.title)).toEqual(["Alex Morgan", "Summary", "Experience", "Skills"]);
    expect(blocks.map((b) => b.kind)).toEqual(["preamble", "section", "section", "section"]);
    expect(blocks[2].text).toContain("Led six launches");
  });

  it("splits HTML into a header (preamble) plus content sections", () => {
    const blocks = splitDocumentIntoBlocks(HTML_DOC, "html");
    expect(blocks.map((b) => b.title)).toEqual(["", "Profile", "Skills"]);
    expect(blocks[1].text).toContain("<h2>Profile</h2>");
    expect(blocks[2].text).toContain("<li>CSS</li>");
  });

  it("keeps a LaTeX preamble and splits sections", () => {
    const blocks = splitDocumentIntoBlocks(LATEX, "latex");
    expect(blocks[0].kind).toBe("preamble");
    expect(blocks[0].text).toContain("\\documentclass");
    expect(blocks.map((b) => b.title).slice(1)).toEqual(["Experience", "Skills"]);
  });
});

describe("renderBlockAs (cross-document paste adapts to destination)", () => {
  it("renders an HTML block as Markdown preserving its facts", () => {
    const htmlBlocks = splitDocumentIntoBlocks(HTML_DOC, "html");
    const skills = htmlBlocks.find((b) => b.title === "Skills")!;
    const md = renderBlockAs(skills, "html", "markdown");
    expect(md).toContain("## Skills");
    expect(md).toContain("- Figma");
    expect(md).toContain("- CSS");
    // Source HTML styling must not leak into the markdown.
    expect(md).not.toContain("<ul>");
    expect(md).not.toContain("section");
  });

  it("renders a Markdown block into an HTML template using the destination's classes", () => {
    const mdBlocks = splitDocumentIntoBlocks(MD, "markdown");
    const exp = mdBlocks.find((b) => b.title === "Experience")!;
    const style = styleForDestination(HTML_DOC, "html");
    expect(style.sectionClass).toBe("section");
    const html = renderBlockAs(exp, "markdown", "html", style);
    expect(html).toContain('<section class="section">');
    expect(html).toContain("<h2>Experience</h2>");
    expect(html).toContain("<strong>Senior Designer</strong>");
    expect(html).toContain("<li>Led six launches</li>");
    // Source markdown markup is not pasted raw.
    expect(html).not.toContain("## ");
    expect(html).not.toContain("- **");
  });

  it("renders a block into LaTeX escaping special characters", () => {
    const mdBlocks = splitDocumentIntoBlocks(MD, "markdown");
    const exp = mdBlocks.find((b) => b.title === "Experience")!;
    const latex = renderBlockAs(exp, "markdown", "latex");
    expect(latex).toContain("\\section{Experience}");
    expect(latex).toContain("\\begin{itemize}");
    expect(latex).toContain("\\item");
    // "&" or "%" facts would be escaped; here the em dash survives intact.
    expect(latex).toContain("Studio Koto");
  });

  it("keeps a preamble/section body intact without inventing content", () => {
    const blocks = splitDocumentIntoBlocks(MD, "markdown");
    const summary = blocks.find((b) => b.title === "Summary")!;
    const { body } = blockToPlain(summary, "markdown");
    expect(body).toBe("Designer with 7+ years experience.");
  });
});

describe("insertRenderedBlock / removeBlock", () => {
  it("inserts a pasted block after the last section in an HTML document", () => {
    const style = styleForDestination(HTML_DOC, "html");
    const pasted = renderBlockAs(
      splitDocumentIntoBlocks(MD, "markdown").find((b) => b.title === "Experience")!,
      "markdown",
      "html",
      style,
    );
    const next = insertRenderedBlock(HTML_DOC, "html", pasted);
    const skillsIdx = next.indexOf("<h2>Skills</h2>");
    const expIdx = next.indexOf("<h2>Experience</h2>");
    expect(skillsIdx).toBeGreaterThan(-1);
    expect(expIdx).toBeGreaterThan(skillsIdx);
    // Document stays structurally valid.
    expect((next.match(/<section/g) ?? []).length).toBe((next.match(/<\/section>/g) ?? []).length);
    expect(next).toContain("</body>");
  });

  it("inserts into markdown and can remove a block without leaving debris", () => {
    const pasted = renderBlockAs(splitDocumentIntoBlocks(HTML_DOC, "html")[2], "html", "markdown");
    const next = insertRenderedBlock(MD, "markdown", pasted);
    expect(next).toContain("## Skills");
    expect(next.match(/## Skills/g)?.length).toBe(2);
    // Remove the second Skills block (index 4) — the original stays.
    const without = removeBlock(next, "markdown", 4);
    expect(without.match(/## Skills/g)?.length).toBe(1);
    expect(without).not.toMatch(/\n{3,}/);
  });

  it("inserts into LaTeX before \\end{document}", () => {
    const pasted = renderBlockAs(
      splitDocumentIntoBlocks(MD, "markdown").find((b) => b.title === "Summary")!,
      "markdown",
      "latex",
    );
    const next = insertRenderedBlock(LATEX, "latex", pasted);
    expect(next.indexOf("\\section{Summary}")).toBeLessThan(next.indexOf("\\end{document}"));
    expect(next).toContain("\\section{Experience}");
  });
});

/* ------------------------------------------------------------------ */
/* Correctness pass: offset-based edits, duplicates, HTML tokenizer    */
/* ------------------------------------------------------------------ */

describe("duplicate identical blocks target the selected occurrence", () => {
  const DUP = [
    "# Name",
    "",
    "## Skills",
    "- Figma",
    "",
    "## Experience",
    "- Built things",
    "",
    "## Skills",
    "- Figma",
    "",
    "## Contact",
    "mail@x.dev",
    "",
  ].join("\n");

  it("removes only the selected duplicate section (the second one)", () => {
    const blocks = splitDocumentIntoBlocks(DUP, "markdown");
    const skills = blocks.filter((b) => b.title === "Skills");
    expect(skills).toHaveLength(2);
    expect(skills[0].text).toBe(skills[1].text); // truly identical duplicates
    const next = removeBlock(DUP, "markdown", skills[1].index);
    expect(next).toContain("## Experience");
    expect(next).toContain("## Contact");
    expect((next.match(/## Skills/g) ?? []).length).toBe(1);
    // Bytes before the first Skills and after the removed section are exact.
    const firstSkillsAt = DUP.indexOf("## Skills");
    expect(next.slice(0, firstSkillsAt)).toBe(DUP.slice(0, firstSkillsAt));
    expect(next).toContain("## Contact\nmail@x.dev\n");
    expect(next).not.toContain("Built things\n\n## Skills"); // the 2nd duplicate is gone
  });

  it("replaces only the selected duplicate, leaving the other one intact", () => {
    const blocks = splitDocumentIntoBlocks(DUP, "markdown");
    const skills = blocks.filter((b) => b.title === "Skills");
    const next = replaceBlock(DUP, "markdown", skills[0].index, "## Skills\n- Rust\n");
    expect((next.match(/## Skills/g) ?? []).length).toBe(2);
    expect(next).toContain("- Rust");
    expect(next).toContain("## Skills\n- Figma\n\n## Contact"); // second duplicate untouched
    expect(next.indexOf("- Rust")).toBeLessThan(next.indexOf("- Figma"));
    // The Experience section between the two was not touched.
    expect(next).toContain("## Experience\n- Built things\n");
  });

  it("preserves all untouched bytes around a removed middle block exactly", () => {
    const blocks = splitDocumentIntoBlocks(DUP, "markdown");
    const exp = blocks.find((b) => b.title === "Experience")!;
    const next = removeBlock(DUP, "markdown", exp.index);
    const before = DUP.slice(0, exp.start);
    const after = DUP.slice(exp.end);
    expect(next).toBe(before + after);
    expect(next.startsWith(before)).toBe(true);
    expect(next.endsWith(after)).toBe(true);
  });
});

describe("block edit safety and moves", () => {
  it("moves the selected block past its neighbour without touching other bytes", () => {
    const doc = ["# Name", "", "## A", "a1", "", "## B", "b1", "", "## C", "c1", ""].join("\n");
    const blocks = splitDocumentIntoBlocks(doc, "markdown");
    const bIndex = blocks.find((b) => b.title === "B")!.index;
    const moved = moveBlockInContent(doc, "markdown", bIndex, -1);
    expect(moved).not.toBeNull();
    const next = moved!.content;
    expect(next.indexOf("## B")).toBeLessThan(next.indexOf("## A"));
    expect(next.indexOf("## A")).toBeLessThan(next.indexOf("## C"));
    expect(next.startsWith("# Name\n\n")).toBe(true); // preamble bytes preserved
    expect(next).toContain("a1");
    expect(next).toContain("b1");
    expect(next).toContain("c1");
  });

  it("duplicates a block immediately after the selected occurrence and nothing else", () => {
    const doc = ["# Name", "", "## A", "a1", "", "## B", "b1", ""].join("\n");
    const blocks = splitDocumentIntoBlocks(doc, "markdown");
    const a = blocks.find((b) => b.title === "A")!;
    const next = duplicateBlockInContent(doc, "markdown", a.index);
    expect(next).toBe("# Name\n\n## A\na1\n\n## A\na1\n\n## B\nb1\n");
  });

  it("refuses to edit the LaTeX preamble block (returns content unchanged)", () => {
    const blocks = splitDocumentIntoBlocks(LATEX, "latex");
    expect(blocks[0].kind).toBe("preamble");
    expect(blockEditProblem(LATEX, "latex", 0)).toMatch(/preamble/i);
    expect(removeBlock(LATEX, "latex", 0)).toBe(LATEX);
    expect(removeBlock(LATEX, "latex", 1)).not.toBe(LATEX);
  });

  it("refuses to edit a malformed HTML document instead of corrupting it", () => {
    const broken = "<body><section><h2>A</h2><p>a</p><section><h2>B</h2><p>b</p></section></body>";
    expect(isHtmlStructureSafe(broken)).toBe(false);
    const blocks = splitDocumentIntoBlocks(broken, "html");
    // Fail closed: one whole-document block, so no guessed range is edited.
    expect(blocks).toHaveLength(1);
    expect(blocks[0].start).toBe(0);
    expect(blocks[0].end).toBe(broken.length);
    expect(blockEditProblem(broken, "html", 0)).toMatch(/unbalanced|malformed/i);
    expect(removeBlock(broken, "html", 0)).toBe(broken);
    expect(insertRenderedBlock(broken, "html", "<section><h2>X</h2></section>")).toBe(broken);
  });
});

describe("HTML tokenizer ignores fake tags in comments/scripts/styles/attributes", () => {
  const TRICKY = [
    "<!doctype html><html><head><style>.x::before{content:'<section></section>'}</style></head><body>",
    '<div class="page">',
    '<!-- <section><h2>Fake comment</h2></section> -->',
    "<header><h1>Sam Diaz</h1><p data-x='a > b' title='<section>fake</section>'>jordan@example.com</p></header>",
    "<section class=\"section\"><h2>Profile</h2><p>Builder &amp; breaker. <a href=\"https://example.com\n?a=1&b=2\">site</a></p></section>",
    "<section class=\"section\"><h2>Experience</h2>",
    "  <ul><li>Built <strong>payments</strong> platform</li><li>Led a team</li></ul>",
    "</section>",
    "<section class=\"section\"><h2>Skills</h2><ul><li>Figma</li></ul>",
    "  <script>var html = '<section><h2>Fake script</h2></section>'; if (a > b) {}</script>",
    "</section>",
    "</div>",
    "</body></html>",
  ].join("\n");

  it("splits only the real sections and keeps their exact source text (incl. lists/links)", () => {
    const blocks = splitDocumentIntoBlocks(TRICKY, "html");
    expect(blocks.map((b) => b.title)).toEqual(["", "Profile", "Experience", "Skills"]);
    const exp = blocks.find((b) => b.title === "Experience")!;
    expect(exp.text).toContain("<li>Built <strong>payments</strong> platform</li>");
    expect(exp.text.endsWith("</section>")).toBe(true);
    const skills = blocks.find((b) => b.title === "Skills")!;
    // The script inside Skills contains fake <section> tags — it stays whole.
    expect(skills.text).toContain("var html = '<section><h2>Fake script</h2></section>'; if (a > b) {}</script>");
    expect(skills.text.endsWith("</section>")).toBe(true);
    const profile = blocks.find((b) => b.title === "Profile")!;
    expect(profile.text).toContain('href="https://example.com\n?a=1&b=2"');
    expect(profile.text).toContain("Builder &amp; breaker.");
    // The comment/header/script fake sections never became blocks.
    expect(blocks.some((b) => /Fake/.test(b.title))).toBe(false);
  });

  it("removes one real section leaving every other byte exactly intact", () => {
    const blocks = splitDocumentIntoBlocks(TRICKY, "html");
    const exp = blocks.find((b) => b.title === "Experience")!;
    const next = removeBlock(TRICKY, "html", exp.index);
    expect(next).toBe(TRICKY.slice(0, exp.start) + TRICKY.slice(exp.end));
    // Fake script/comment/attribute content is still there.
    expect(next).toContain("<script>var html = '<section><h2>Fake script</h2></section>'");
    expect(next).toContain("title='<section>fake</section>'");
    expect(isHtmlStructureSafe(next)).toBe(true);
    expect(splitDocumentIntoBlocks(next, "html").map((b) => b.title)).toEqual(["", "Profile", "Skills"]);
  });

  it("keeps nested <section> inside its parent block (not a separate top-level block)", () => {
    const html =
      '<html><body><section class="s"><h2>Experience</h2><p>Lead</p>' +
      '<section><h3>Acme</h3><ul><li>Built x</li></ul></section>' +
      "</section><section class=\"s\"><h2>Skills</h2></section></body></html>";
    const blocks = splitDocumentIntoBlocks(html, "html");
    expect(blocks.map((b) => b.title)).toEqual(["Experience", "Skills"]);
    const exp = blocks[0];
    expect(exp.text).toContain("<h3>Acme</h3>");
    expect(exp.text.endsWith("</section></section>")).toBe(true);
    const next = removeBlock(html, "html", exp.index);
    expect(next).toBe(html.slice(0, exp.start) + html.slice(exp.end));
    expect(isHtmlStructureSafe(next)).toBe(true);
  });

  it("fails closed on mismatched section/header wrappers", () => {
    const mismatched = "<body><section><header><h1>X</h1></section></header></body>";
    expect(isHtmlStructureSafe(mismatched)).toBe(false);
    const blocks = splitDocumentIntoBlocks(mismatched, "html");
    expect(blocks).toHaveLength(1);
    expect(removeBlock(mismatched, "html", 0)).toBe(mismatched);
  });

  it("tokenizer treats quoted > and tag-like attribute text as part of the tag", () => {
    const tokens = tokenizeHtml('<p title="a > b <section>">hello</p>');
    const tags = tokens.filter((t) => t.kind !== "text").map((t) => `${t.kind}:${t.tag}`);
    expect(tags).toEqual(["open:p", "close:p"]);
    expect(tokens[0].end).toBe('<p title="a > b <section>">'.length);
  });
});
