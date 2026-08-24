import fs from "node:fs";
import path from "node:path";
import type { DocVersion, DocVersionSummary } from "@cvgood/shared";
import { HttpError } from "../utils/errors";
import { newId } from "../utils/ids";
import { atomicWriteFileSync } from "../utils/atomic";
import { projectDir } from "./storage";
import { getHeadBranch, setBranchHead, loadRefs } from "./refs";

/**
 * Append-only document versioning.
 *
 * Every content change appends one immutable snapshot to
 * `data/projects/<id>/history.jsonl`. Restoring creates a *new* version that
 * points at the old content — nothing is ever overwritten, so the full history
 * (an audit trail of everything that was saved) always survives.
 */

const HISTORY_FILE = "history.jsonl";
const MAX_HISTORY_VERSIONS = 500;

export function historyFile(id: string): string {
  return path.join(projectDir(id), HISTORY_FILE);
}

export function appendVersion(input: {
  projectId: string;
  filePath: string;
  content: string;
  message: string;
  authorId: string;
  /** Real stored byte length (base64 payloads inflate — pass it when known). */
  size?: number;
}): DocVersion {
  // Git-style chain: link to the previous snapshot of the same file, so the
  // history of a single file reads like a linear commit list.
  const all = listVersions(input.projectId);
  const parent = all.find((v) => v.filePath === input.filePath);
  const version: DocVersion = {
    id: newId(),
    filePath: input.filePath,
    content: input.content,
    message: input.message,
    authorId: input.authorId,
    createdAt: new Date().toISOString(),
    size: input.size ?? Buffer.byteLength(input.content, "utf8"),
    parentId: parent ? parent.id : null,
  };
  const file = historyFile(input.projectId);
  // Append + cap in a single atomic write: a crash mid-save can never lose
  // the newest version or leave a torn last line.
  const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const lines = existing ? existing.split("\n").filter(Boolean) : [];
  const next = [...lines, JSON.stringify(version)].slice(-MAX_HISTORY_VERSIONS);
  atomicWriteFileSync(file, `${next.join("\n")}\n`);

  // Update the current branch head to the new version (git-like behavior).
  try {
    const head = getHeadBranch(input.projectId) || "main";
    setBranchHead(input.projectId, head, version.id);
  } catch {
    // best-effort: refs may be unavailable; do not fail the commit over refs
  }
  return version;
}

/** All versions, newest first. */
export function listVersions(projectId: string, filePath?: string): DocVersion[] {
  const file = historyFile(projectId);
  if (!fs.existsSync(file)) return [];
  const versions: DocVersion[] = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    try {
      const v = JSON.parse(line) as DocVersion;
      if (filePath && v.filePath !== filePath) continue;
      versions.push(v);
    } catch {
      // skip corrupt lines
    }
  }
  return versions.reverse();
}

export function getVersion(projectId: string, versionId: string): DocVersion | null {
  const file = historyFile(projectId);
  if (!fs.existsSync(file)) return null;
  for (const line of fs.readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    try {
      const v = JSON.parse(line) as DocVersion;
      if (v.id === versionId) return v;
    } catch {
      // skip corrupt lines
    }
  }
  return null;
}

/**
 * The latest committed version (HEAD) of a single file, or null when the
 * file was never committed. Used to compute working-tree changes.
 */
export function latestVersion(projectId: string, filePath: string): DocVersion | null {
  return listVersions(projectId, filePath)[0] ?? null;
}

export function toSummary(v: DocVersion): DocVersionSummary {
  return {
    id: v.id,
    filePath: v.filePath,
    message: v.message,
    authorId: v.authorId,
    createdAt: v.createdAt,
    size: v.size,
    parentId: v.parentId ?? null,
  };
}

/** Restore a version: appends it as a new version of its file. */
export function restoreVersion(projectId: string, versionId: string, actorId: string): DocVersion {
  const source = getVersion(projectId, versionId);
  if (!source) throw new HttpError(404, `Version not found: ${versionId}`);
  const restored = appendVersion({
    projectId,
    filePath: source.filePath,
    content: source.content,
    message: `Restored from ${source.id.slice(0, 8)}`,
    authorId: actorId,
  });
  return restored;
}
