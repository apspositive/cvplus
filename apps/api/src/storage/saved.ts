import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../config";

/**
 * Per-HR shortlist of saved candidate projects ("bookmarked CVs").
 * Stored under data/saved/<hrId>.json — private to that HR.
 */

function savedFile(hrId: string): string {
  return path.join(DATA_DIR, "saved", `${hrId}.json`);
}

export function savedProjectIds(hrId: string): string[] {
  try {
    const raw = JSON.parse(fs.readFileSync(savedFile(hrId), "utf8")) as { projectIds: string[] };
    return Array.isArray(raw.projectIds) ? raw.projectIds : [];
  } catch {
    return [];
  }
}

export function saveProject(hrId: string, projectId: string): string[] {
  const ids = savedProjectIds(hrId);
  if (!ids.includes(projectId)) ids.push(projectId);
  fs.mkdirSync(path.dirname(savedFile(hrId)), { recursive: true });
  fs.writeFileSync(savedFile(hrId), JSON.stringify({ projectIds: ids }, null, 2));
  return ids;
}

export function unsaveProject(hrId: string, projectId: string): string[] {
  const ids = savedProjectIds(hrId).filter((id) => id !== projectId);
  fs.mkdirSync(path.dirname(savedFile(hrId)), { recursive: true });
  fs.writeFileSync(savedFile(hrId), JSON.stringify({ projectIds: ids }, null, 2));
  return ids;
}
