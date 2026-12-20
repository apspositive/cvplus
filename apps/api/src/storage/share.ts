import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DocFormat, ShareLink, SharedDocument } from "@cvgood/shared";
import { HttpError } from "../utils/errors";
import { PROJECTS_DIR, getProject, readFile, saveProjectMeta } from "./storage";

/**
 * Read-only share links: a snapshot of the project's main file stored in the
 * project directory (`shared.json`). The public `/api/shared/:token` endpoint
 * looks the snapshot up by token; revoking removes the snapshot.
 */

const SHARED_FILE = "shared.json";

interface ShareSnapshot extends SharedDocument {
  token: string;
  sharedBy: string;
}

function projectDir(id: string): string {
  return path.join(PROJECTS_DIR, id);
}

function validToken(token: string): boolean {
  return typeof token === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(token);
}

export function shareProject(projectId: string, actorId: string): ShareLink {
  const meta = getProject(projectId);
  if (!meta.mainFile) throw new HttpError(400, "Project has no main file to share");
  const { content } = readFile(projectId, meta.mainFile);
  const token = meta.shareToken || crypto.randomBytes(12).toString("base64url");
  const sharedAt = new Date().toISOString();
  const snapshot: ShareSnapshot = {
    token,
    name: meta.name,
    format: meta.format as DocFormat,
    content,
    sharedAt,
    sharedBy: actorId,
  };
  fs.mkdirSync(projectDir(projectId), { recursive: true });
  fs.writeFileSync(path.join(projectDir(projectId), SHARED_FILE), JSON.stringify(snapshot, null, 2));
  meta.shareToken = token;
  meta.sharedAt = sharedAt;
  saveProjectMeta(meta);
  return { token, path: `/share/${token}`, sharedAt };
}

export function unshareProject(projectId: string): void {
  const meta = getProject(projectId);
  const file = path.join(projectDir(projectId), SHARED_FILE);
  if (fs.existsSync(file)) fs.rmSync(file, { force: true });
  meta.shareToken = null;
  meta.sharedAt = null;
  saveProjectMeta(meta);
}

/** Public lookup by token (never touches live files — reads the snapshot). */
export function findShared(token: string): SharedDocument | null {
  if (!validToken(token) || !fs.existsSync(PROJECTS_DIR)) return null;
  for (const entry of fs.readdirSync(PROJECTS_DIR)) {
    const file = path.join(PROJECTS_DIR, entry, SHARED_FILE);
    if (!fs.existsSync(file)) continue;
    try {
      const snapshot = JSON.parse(fs.readFileSync(file, "utf8")) as ShareSnapshot;
      if (snapshot.token === token) {
        return {
          name: snapshot.name,
          format: snapshot.format,
          content: snapshot.content,
          sharedAt: snapshot.sharedAt,
        };
      }
    } catch {
      // skip corrupt snapshots
    }
  }
  return null;
}
