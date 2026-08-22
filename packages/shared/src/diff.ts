/**
 * Line-based unified diff (git-style) used by the version-history UI to
 * compare any two snapshots of a document. Pure functions — no I/O — so the
 * web app, the API and tests can all share one implementation.
 *
 * Algorithm: classic longest-common-subsequence dynamic program with full
 * table backtrack. For very large inputs (docs over ~2000 lines on either
 * side) it degrades to a whole-file replacement diff, which is safe and
 * always correct, just coarser.
 */

export type DiffLineType = "context" | "add" | "del";

/** One line of a unified diff. Line numbers are 1-based; null = not present. */
export interface DiffLine {
  type: DiffLineType;
  text: string;
  oldNo: number | null;
  newNo: number | null;
}

/** Split text into lines, normalizing CRLF and dropping a trailing newline. */
export function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  // A trailing newline does not produce an empty last line (like git).
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

const MAX_LINES = 2000;
/** Guard for the O(n·m) DP table: 2000×2000 Uint32 cells ≈ 16 MB transient. */
const MAX_CELLS = MAX_LINES * MAX_LINES;

function replaceAll(a: string[], b: string[]): DiffLine[] {
  const out: DiffLine[] = [];
  let oldNo = 1;
  let newNo = 1;
  for (const line of a) out.push({ type: "del", text: line, oldNo: oldNo++, newNo: null });
  for (const line of b) out.push({ type: "add", text: line, oldNo: null, newNo: newNo++ });
  return out;
}

/** Compute the unified diff between two texts (LCS based). */
export function diffLines(oldText: string, newText: string): DiffLine[] {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  const n = a.length;
  const m = b.length;

  if (n === 0 && m === 0) return [];
  if (n * m > MAX_CELLS) return replaceAll(a, b);

  const width = m + 1;
  const dp = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const eq = a[i] === b[j] ? dp[(i + 1) * width + j + 1] + 1 : 0;
      const skipA = dp[(i + 1) * width + j];
      const skipB = dp[i * width + j + 1];
      dp[i * width + j] = Math.max(eq, skipA, skipB);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let oldNo = 1;
  let newNo = 1;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ type: "context", text: a[i], oldNo: oldNo++, newNo: newNo++ });
      i++;
      j++;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
      out.push({ type: "del", text: a[i], oldNo: oldNo++, newNo: null });
      i++;
    } else {
      out.push({ type: "add", text: b[j], oldNo: null, newNo: newNo++ });
      j++;
    }
  }
  while (i < n) out.push({ type: "del", text: a[i], oldNo: oldNo++, newNo: null }), i++;
  while (j < m) out.push({ type: "add", text: b[j], oldNo: null, newNo: newNo++ }), j++;
  return out;
}
