import { describe, expect, it } from "vitest";
import type { ParseResult, SectionNode, SplitInfo } from "@cvgood/shared";
import { pieceForSection, sectionLevel, sectionNodesAtLevel } from "../splitDoc";

const roots: SectionNode[] = [
  {
    id: "0:1:root",
    kind: "root",
    title: "Document",
    level: 0,
    startLine: 1,
    endLine: 10,
    filePath: "main.md",
    children: [
      {
        id: "1:1:name",
        kind: "h1",
        title: "Resume",
        level: 1,
        startLine: 1,
        endLine: 10,
        filePath: "main.md",
        children: [
          { id: "2:3:objective", kind: "h2", title: "Objective", level: 2, startLine: 3, endLine: 5, filePath: "main.md", children: [] },
          { id: "2:6:experience", kind: "h2", title: "Experience", level: 2, startLine: 6, endLine: 10, filePath: "main.md", children: [] },
        ],
      },
    ],
  },
];

const split: SplitInfo = {
  folder: "sections",
  pieces: ["sections/00-preamble.md", "sections/01-objective.md", "sections/02-experience.md"],
  mainFile: "main.md",
};

describe("splitDoc helpers", () => {
  it("picks the most common heading level (ties → shallower)", () => {
    expect(sectionLevel(roots)).toBe(2);
    // A single section heading → its own level.
    const single: SectionNode[] = [
      {
        id: "0:1:root",
        kind: "root",
        title: "Document",
        level: 0,
        startLine: 1,
        endLine: 3,
        filePath: "main.md",
        children: [{ id: "1:1:only", kind: "h1", title: "Only", level: 1, startLine: 1, endLine: 3, filePath: "main.md", children: [] }],
      },
    ];
    expect(sectionLevel(single)).toBe(1);
    expect(sectionLevel([])).toBeNull();
  });

  it("collects section-level nodes in document order", () => {
    const sections = sectionNodesAtLevel(roots, 2);
    expect(sections.map((s) => s.title)).toEqual(["Objective", "Experience"]);
  });

  it("maps a clicked section (or a deeper node) to its piece file", () => {
    const objective = roots[0].children[0].children[0];
    expect(pieceForSection(objective, roots, split)).toBe("sections/01-objective.md");

    // A deeper node falls into its section-level ancestor's piece.
    const nested: SectionNode = {
      id: "3:4:sub",
      kind: "h3",
      title: "Sub point",
      level: 3,
      startLine: 4,
      endLine: 4,
      filePath: "main.md",
      children: [],
    };
    expect(pieceForSection(nested, roots, split)).toBe("sections/01-objective.md");

    // Nodes outside every section (preamble) map to nothing.
    const preamble: SectionNode = {
      id: "2:2:pre",
      kind: "preamble",
      title: "Preamble",
      level: 1,
      startLine: 1,
      endLine: 2,
      filePath: "main.md",
      children: [],
    };
    expect(pieceForSection(preamble, roots, split)).toBeNull();
  });

  it("maps by index even when the tree drifted (existence is checked by the caller)", () => {
    const onlyH1: ParseResult = {
      format: "markdown",
      stats: { words: 1, chars: 3, lines: 1, sections: 1 },
      warnings: [],
      nodes: [
        {
          id: "0:1:root",
          kind: "root",
          title: "Document",
          level: 0,
          startLine: 1,
          endLine: 1,
          filePath: "main.md",
          children: [{ id: "1:1:x", kind: "h1", title: "X", level: 1, startLine: 1, endLine: 1, filePath: "main.md", children: [] }],
        },
      ],
    };
    const node = onlyH1.nodes[0].children[0];
    // The section-level ancestor maps to the first section piece by index;
    // the Explorer only opens it when the file actually exists.
    expect(pieceForSection(node, onlyH1.nodes, split)).toBe("sections/01-objective.md");
  });
});
