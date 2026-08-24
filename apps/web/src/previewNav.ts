/**
 * Preview section navigation: map section-tree nodes to the headings in the
 * rendered preview HTML and scroll the preview frame to a section. Kept out
 * of PreviewPane.tsx so the component file stays a pure component (fast
 * refresh).
 */

import type { SectionNode } from "@cvgood/shared";

/** Section nodes that render as a heading (root + preamble have none). */
export function collectSectionNodes(nodes: SectionNode[]): SectionNode[] {
  const out: SectionNode[] = [];
  const walk = (node: SectionNode) => {
    if (node.kind !== "root" && node.kind !== "preamble") out.push(node);
    for (const child of node.children) walk(child);
  };
  for (const node of nodes) walk(node);
  return out;
}

/** Case/whitespace/punctuation-insensitive heading key for matching. */
export function normalizeHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Map section-node ids to their normalized heading text in the preview HTML.
 * Matching by normalized title (consuming matches) is robust across
 * markdown / latex / html: inline markup like `**Bold**` normalizes to the
 * same key as the rendered "Bold". Unmatched sections are simply left out
 * (no jump). Built from the HTML string, so it works before the frame loads.
 */
export function buildSectionHeadingIndex(html: string, nodes: SectionNode[]): Map<string, string> {
  const index = new Map<string, string>();
  const sections = collectSectionNodes(nodes);
  if (sections.length === 0 || !html) return index;
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(html, "text/html");
  } catch {
    return index;
  }
  const headings = Array.from(doc.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"));
  const used = new Set<HTMLElement>();
  for (const section of sections) {
    const key = normalizeHeading(section.title);
    const match = headings.find((h) => !used.has(h) && normalizeHeading(h.textContent ?? "") === key);
    if (match) {
      used.add(match);
      index.set(section.id, key);
    }
  }
  return index;
}

/**
 * Scroll the preview frame to the heading of a section. Returns true when the
 * heading was found and scrolled (false = frame not ready or no match — the
 * caller can retry on load).
 */
export function scrollToSectionHeading(
  container: Document | Element | null | undefined,
  sectionId: string,
  index: Map<string, string> | null,
): boolean {
  const key = index?.get(sectionId);
  if (!key || !container) return false;
  const el = Array.from(container.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")).find(
    (h) => normalizeHeading(h.textContent ?? "") === key,
  );
  if (!el) return false;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  try {
    el.animate(
      [{ backgroundColor: "rgba(20,184,166,0.28)" }, { backgroundColor: "rgba(20,184,166,0)" }],
      { duration: 1400, easing: "ease-out" },
    );
  } catch {
    // animation is a nicety — ignore
  }
  return true;
}
