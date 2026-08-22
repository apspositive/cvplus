import type { SectionNode, SplitInfo } from "@cvgood/shared";

/**
 * Client-side helpers for split documents (mirror the API's logic in
 * `apps/api/src/storage/split.ts`): a document divided into section pieces.
 * The tree is parsed from the merged main file; these helpers map a clicked
 * section node to the piece file that holds it.
 */

/** The heading level that makes up "sections" (most common level, ties → shallower). */
export function sectionLevel(nodes: SectionNode[]): number | null {
  const counts = new Map<number, number>();
  const walk = (n: SectionNode) => {
    if (n.kind !== "root" && n.kind !== "preamble") {
      counts.set(n.level, (counts.get(n.level) ?? 0) + 1);
    }
    for (const child of n.children) walk(child);
  };
  for (const n of nodes) walk(n);
  if (counts.size === 0) return null;
  let best = -1;
  let bestCount = -1;
  for (const [level, count] of counts) {
    if (count > bestCount || (count === bestCount && (best === -1 || level < best))) {
      best = level;
      bestCount = count;
    }
  }
  return best;
}

/** Section-level nodes in document order (each includes its subtree). */
export function sectionNodesAtLevel(nodes: SectionNode[], level: number): SectionNode[] {
  const out: SectionNode[] = [];
  const walk = (n: SectionNode) => {
    if (n.kind === "root" || n.kind === "preamble") {
      for (const child of n.children) walk(child);
      return;
    }
    if (n.level === level) {
      out.push(n);
      return; // subtree belongs to this piece
    }
    for (const child of n.children) walk(child);
  };
  for (const n of nodes) walk(n);
  return out;
}

/**
 * The piece file that contains the clicked section node (by line range), or
 * null when the node maps to no piece (e.g. preamble/trailer, or a stale
 * split). `sectionPieces` are the ordered section files, excluding the
 * generated preamble/trailer pieces.
 */
export function pieceForSection(node: SectionNode, roots: SectionNode[], split: SplitInfo): string | null {
  const level = sectionLevel(roots);
  if (level === null) return null;
  const sections = sectionNodesAtLevel(roots, level);
  const containing = sections.find((s) => node.startLine >= s.startLine && node.startLine <= s.endLine);
  if (!containing) return null;
  const idx = sections.indexOf(containing);
  const sectionPieces = split.pieces.filter((p) => {
    const base = p.slice(p.lastIndexOf("/") + 1);
    return !/^(00-preamble|99-trailer)/.test(base);
  });
  return sectionPieces[idx] ?? null;
}
