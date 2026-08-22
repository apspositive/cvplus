import { describe, expect, it } from "vitest";
import { diffLines, splitLines } from "@cvgood/shared";

describe("diffLines", () => {
  it("returns no lines for identical texts", () => {
    expect(diffLines("a\nb\n", "a\nb\n")).toEqual([
      { type: "context", text: "a", oldNo: 1, newNo: 1 },
      { type: "context", text: "b", oldNo: 2, newNo: 2 },
    ]);
  });

  it("detects inserted lines", () => {
    const lines = diffLines("a\nc\n", "a\nb\nc\n");
    expect(lines).toEqual([
      { type: "context", text: "a", oldNo: 1, newNo: 1 },
      { type: "add", text: "b", oldNo: null, newNo: 2 },
      { type: "context", text: "c", oldNo: 2, newNo: 3 },
    ]);
  });

  it("detects removed lines", () => {
    const lines = diffLines("a\nb\nc\n", "a\nc\n");
    expect(lines.some((l) => l.type === "del" && l.text === "b")).toBe(true);
    expect(lines.find((l) => l.type === "del")?.oldNo).toBe(2);
    expect(lines.find((l) => l.type === "del")?.newNo).toBeNull();
  });

  it("tracks changed blocks as del + add", () => {
    const lines = diffLines("alpha\nbeta\n", "alpha\ngamma\n");
    expect(lines).toEqual([
      { type: "context", text: "alpha", oldNo: 1, newNo: 1 },
      { type: "del", text: "beta", oldNo: 2, newNo: null },
      { type: "add", text: "gamma", oldNo: null, newNo: 2 },
    ]);
  });

  it("handles empty inputs", () => {
    expect(diffLines("", "")).toEqual([]);
    const added = diffLines("", "x\n");
    expect(added).toEqual([{ type: "add", text: "x", oldNo: null, newNo: 1 }]);
    const removed = diffLines("x\n", "");
    expect(removed).toEqual([{ type: "del", text: "x", oldNo: 1, newNo: null }]);
  });

  it("normalizes CRLF line endings", () => {
    expect(diffLines("a\r\nb\r\n", "a\nb\n")).toEqual([
      { type: "context", text: "a", oldNo: 1, newNo: 1 },
      { type: "context", text: "b", oldNo: 2, newNo: 2 },
    ]);
  });

  it("falls back to a whole-file replace for very large inputs", () => {
    const big = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join("\n");
    const lines = diffLines(big, big + "\nline 3000");
    // Fallback: every old line deleted, every new line added.
    expect(lines.filter((l) => l.type === "del")).toHaveLength(3000);
    expect(lines.filter((l) => l.type === "add")).toHaveLength(3001);
  });
});

describe("splitLines", () => {
  it("drops a trailing newline like git", () => {
    expect(splitLines("a\nb\n")).toEqual(["a", "b"]);
    expect(splitLines("a\nb")).toEqual(["a", "b"]);
  });
});
