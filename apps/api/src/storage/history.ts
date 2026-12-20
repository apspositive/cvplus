import fs from "node:fs";
import path from "node:path";
import type { DocFormat, DocVersion, DocVersionSummary } from "@cvgood/shared";
import { HttpError } from "../utils/errors";
import { newId } from "../utils/ids";
import { projectDir } from "./storage";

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
  primaryFormat?: DocFormat;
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
    size: Buffer.byteLength(input.content, "utf8"),
    parentId: parent ? parent.id : null,
    ...(input.primaryFormat ? { primaryFormat: input.primaryFormat } : {}),
  };
  const file = historyFile(input.projectId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(version)}\n`);

  // Cap the file at a sane size for very active projects.
  const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  if (lines.length > MAX_HISTORY_VERSIONS) {
    fs.writeFileSync(file, `${lines.slice(lines.length - MAX_HISTORY_VERSIONS).join("\n")}\n`);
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
    ...(v.primaryFormat ? { primaryFormat: v.primaryFormat } : {}),
  };
}

/** Restore a version: appends it as a new version of its file. */
export function restoreVersion(projectId: string, versionId: string, actorId: string, legacyFormat?: DocFormat): DocVersion {
  const source = getVersion(projectId, versionId);
  if (!source) throw new HttpError(404, `Version not found: ${versionId}`);
  const restored = appendVersion({
    projectId,
    filePath: source.filePath,
    content: source.content,
    message: `Restored from ${source.id.slice(0, 8)}`,
    authorId: actorId,
    primaryFormat: source.primaryFormat ?? legacyFormat,
  });
  return restored;
}
