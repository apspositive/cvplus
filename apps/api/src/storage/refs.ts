import fs from "node:fs";
import path from "path";
import type { Refs, TagInfo } from "@cvgood/shared";
import { projectDir } from "./storage";
import { HttpError } from "../utils/errors";

// The refs shape is shared with the web/mobile apps (packages/shared).
export type { Refs, TagInfo };

const REFS_FILE = "refs.json";

function refsFile(projectId: string) {
  return path.join(projectDir(projectId), REFS_FILE);
}

export function loadRefs(projectId: string): Refs {
  const file = refsFile(projectId);
  if (!fs.existsSync(file)) {
    const init: Refs = { head: "main", branches: {}, tags: {} };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(init, null, 2));
    return init;
  }
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Refs;
  } catch {
    throw new HttpError(500, "Corrupt refs file");
  }
}

export function saveRefs(projectId: string, refs: Refs): void {
  const file = refsFile(projectId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(refs, null, 2));
}

export function getHeadBranch(projectId: string): string {
  const refs = loadRefs(projectId);
  return refs.head || "main";
}

export function setHeadBranch(projectId: string, branch: string): void {
  const refs = loadRefs(projectId);
  refs.head = branch;
  if (!refs.branches[branch]) refs.branches[branch] = refs.branches[branch] ?? "";
  saveRefs(projectId, refs);
}

export function setBranchHead(projectId: string, branch: string, versionId: string): void {
  const refs = loadRefs(projectId);
  refs.branches[branch] = versionId;
  // if head not set, set it
  if (!refs.head) refs.head = branch;
  saveRefs(projectId, refs);
}

export function getBranchHead(projectId: string, branch: string): string | null {
  const refs = loadRefs(projectId);
  return refs.branches[branch] ?? null;
}

export function listBranches(projectId: string): Record<string, string> {
  const refs = loadRefs(projectId);
  return refs.branches;
}

export function createTag(projectId: string, name: string, versionId: string, authorId: string, message?: string): TagInfo {
  const refs = loadRefs(projectId);
  if (Object.prototype.hasOwnProperty.call(refs.tags, name)) {
    throw new HttpError(409, `Tag already exists: ${name}`);
  }
  const info: TagInfo = { versionId, createdAt: new Date().toISOString(), authorId, message };
  refs.tags[name] = info;
  saveRefs(projectId, refs);
  return info;
}

export function listTags(projectId: string): Record<string, TagInfo> {
  const refs = loadRefs(projectId);
  return refs.tags;
}

export function getTag(projectId: string, name: string): TagInfo | null {
  const refs = loadRefs(projectId);
  return refs.tags[name] ?? null;
}
