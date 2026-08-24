/**
 * Fail-safe file writes.
 *
 * Every file the API persists (project meta, document content, users, refs,
 * history/audit/activity logs, settings) is written through the helpers here,
 * so a crash mid-write can never leave a truncated or corrupt file behind.
 *
 * - `atomicWriteFileSync` — write a temp file in the *same directory*, then
 *   `rename(2)` it over the target. rename is atomic on the same filesystem
 *   (which the sibling temp file guarantees), so readers always see either the
 *   old content or the new content — never a partial write.
 * - `appendJsonlSync` — append one JSON line to a JSONL file through the same
 *   temp+rename path (read-append-write). Node's synchronous fs calls are
 *   serialized on the event loop, so appends within one process cannot
 *   interleave; the atomic rename additionally protects against a crash
 *   leaving a torn last line.
 */
import fs from "node:fs";
import path from "node:path";

/** Write `data` to `file` atomically (temp file + rename in the same dir). */
export function atomicWriteFileSync(file: string, data: string | Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = tempName(file);
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  } catch (err) {
    // Best-effort cleanup of the temp file; the target is untouched.
    try {
      fs.unlinkSync(tmp);
    } catch {
      // temp file may not exist — nothing to clean up
    }
    throw err;
  }
}

/** Append one JSON object as a line of `file` (JSONL) atomically. */
export function appendJsonlSync(file: string, entry: unknown): void {
  const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const base = existing === "" ? "" : existing.endsWith("\n") ? existing : `${existing}\n`;
  atomicWriteFileSync(file, `${base}${JSON.stringify(entry)}\n`);
}

/** Async counterpart of `atomicWriteFileSync` (for `fs.promises` call sites). */
export async function atomicWriteFile(file: string, data: string | Buffer): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const tmp = tempName(file);
  try {
    await fs.promises.writeFile(tmp, data);
    await fs.promises.rename(tmp, file);
  } catch (err) {
    // Best-effort cleanup of the temp file; the target is untouched.
    try {
      await fs.promises.unlink(tmp);
    } catch {
      // temp file may not exist — nothing to clean up
    }
    throw err;
  }
}

/** A unique temp path next to `file` (same directory ⇒ same filesystem). */
function tempName(file: string): string {
  const dir = path.dirname(file);
  const base = path.basename(file);
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  return path.join(dir, `.${base}.${suffix}.tmp`);
}
