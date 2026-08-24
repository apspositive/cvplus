import fs from "node:fs";
import path from "node:path";
import type { ActivityAction, ActivityEntry } from "@cvgood/shared";
import { DATA_DIR } from "../config";
import { newId } from "../utils/ids";
import { atomicWriteFileSync } from "../utils/atomic";

/**
 * System-wide activity log (`data/activity.jsonl`).
 *
 * Unlike the per-project audit log (which lives inside the project directory
 * and is deleted with it), the activity log is global and append-only, so
 * project deletions, imports and edits are always traceable — even after the
 * project itself is gone. This is the "git reflog" of CVgood: a durable,
 * chronological record of everything that happened.
 */

const ACTIVITY_FILE = "activity.jsonl";
const MAX_ENTRIES = 2000;

export function activityFile(): string {
  return path.join(DATA_DIR, ACTIVITY_FILE);
}

export function appendActivity(input: {
  actorId: string;
  action: ActivityAction;
  detail: string;
  projectId?: string | null;
  projectName: string;
}): void {
  const entry: ActivityEntry = {
    id: newId(),
    actorId: input.actorId,
    action: input.action,
    detail: input.detail,
    projectId: input.projectId ?? null,
    projectName: input.projectName,
    createdAt: new Date().toISOString(),
  };
  const file = activityFile();
  // Append + cap in a single atomic write (same reasoning as history.jsonl).
  const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const lines = existing ? existing.split("\n").filter(Boolean) : [];
  const next = [...lines, JSON.stringify(entry)].slice(-MAX_ENTRIES);
  atomicWriteFileSync(file, `${next.join("\n")}\n`);
}

/**
 * Recent activity, newest first. `actorId` scopes the feed to one user;
 * admins pass `undefined` to see the whole system.
 */
export function listActivity(actorId?: string, limit = 300): ActivityEntry[] {
  const file = activityFile();
  if (!fs.existsSync(file)) return [];
  const entries: ActivityEntry[] = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    try {
      const entry = JSON.parse(line) as ActivityEntry;
      if (actorId && entry.actorId !== actorId) continue;
      entries.push(entry);
    } catch {
      // skip corrupt lines
    }
  }
  return entries.reverse().slice(0, limit);
}
