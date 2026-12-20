import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../config";
import { HttpError } from "../utils/errors";
import { listProjects, normalizeFolder, saveProjectMeta, type UpdateProjectPatch } from "./storage";

/**
 * First-class document folders (a small per-user file system for the
 * catalogue). Folder paths are "/"-separated; parent paths are created
 * automatically. "Templates" and "Trash" are reserved system folders.
 */

const FOLDERS_DIR = path.join(DATA_DIR, "folders");
const RESERVED_TOP_LEVEL = new Set(["templates", "trash"]);

interface FolderStore {
  folders: string[];
}

function storeFile(ownerId: string): string {
  const safe = (ownerId || "anonymous").replace(/[^a-zA-Z0-9._-]/g, "-");
  return path.join(FOLDERS_DIR, `${safe}.json`);
}

function readStored(ownerId: string): string[] {
  try {
    const raw = JSON.parse(fs.readFileSync(storeFile(ownerId), "utf8")) as Partial<FolderStore>;
    if (!Array.isArray(raw.folders)) return [];
    return raw.folders
      .map((f) => normalizeFolder(f))
      .filter((f): f is string => Boolean(f));
  } catch {
    return [];
  }
}

function writeStored(ownerId: string, folders: string[]): void {
  fs.mkdirSync(FOLDERS_DIR, { recursive: true });
  fs.writeFileSync(storeFile(ownerId), JSON.stringify({ folders: uniqueSorted(folders) }, null, 2));
}

function uniqueSorted(list: string[]): string[] {
  return [...new Set(list)].sort((a, b) => a.localeCompare(b));
}

/** All parent prefixes of a folder path, e.g. "A/B/C" → ["A", "A/B", "A/B/C"]. */
export function folderPrefixes(folder: string): string[] {
  const parts = folder.split("/").filter(Boolean);
  const out: string[] = [];
  let current = "";
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    out.push(current);
  }
  return out;
}

function assertNotReserved(folder: string): void {
  const top = folder.split("/")[0]?.toLowerCase() ?? "";
  if (RESERVED_TOP_LEVEL.has(top)) {
    throw new HttpError(400, `"${folder.split("/")[0]}" is a reserved system folder`);
  }
}

/** All folders for a user: stored folders + those referenced by their documents. */
export function listAllFolders(ownerId: string): string[] {
  const set = new Set<string>();
  for (const stored of readStored(ownerId)) {
    for (const prefix of folderPrefixes(stored)) set.add(prefix);
  }
  for (const trashed of [false, true]) {
    for (const project of listProjects(undefined, ownerId, trashed)) {
      if (!project.folder) continue;
      for (const prefix of folderPrefixes(project.folder)) set.add(prefix);
    }
  }
  return uniqueSorted([...set]);
}

/** Ensure a folder (and its parents) exists in the user's folder store. */
export function ensureFolder(ownerId: string, folder: string | null | undefined): string | null {
  const normalized = normalizeFolder(folder);
  if (!normalized) return null;
  if (RESERVED_TOP_LEVEL.has(normalized.split("/")[0].toLowerCase())) return normalized;
  const stored = readStored(ownerId);
  const set = new Set(stored);
  let changed = false;
  for (const prefix of folderPrefixes(normalized)) {
    if (!set.has(prefix)) {
      set.add(prefix);
      changed = true;
    }
  }
  if (changed) writeStored(ownerId, [...set]);
  return normalized;
}

export function createFolder(ownerId: string, rawPath: string): string[] {
  const folder = normalizeFolder(rawPath);
  if (!folder) throw new HttpError(400, "Folder path is required");
  assertNotReserved(folder);
  const stored = readStored(ownerId);
  if (stored.includes(folder)) throw new HttpError(409, `Folder already exists: ${folder}`);
  const set = new Set(stored);
  for (const prefix of folderPrefixes(folder)) set.add(prefix);
  writeStored(ownerId, [...set]);
  return listAllFolders(ownerId);
}

/**
 * Rename a folder and every nested folder/document path beneath it.
 * Returns the updated folder list.
 */
export function renameFolder(ownerId: string, rawFrom: string, rawTo: string): string[] {
  const from = normalizeFolder(rawFrom);
  const to = normalizeFolder(rawTo);
  if (!from) throw new HttpError(400, "Source folder is required");
  if (!to) throw new HttpError(400, "New folder name is required");
  assertNotReserved(from);
  assertNotReserved(to);
  if (from === to) return listAllFolders(ownerId);

  const existing = listAllFolders(ownerId);
  if (!existing.includes(from)) throw new HttpError(404, `Folder not found: ${from}`);
  if (existing.includes(to) && !to.startsWith(`${from}/`)) {
    throw new HttpError(409, `Folder already exists: ${to}`);
  }

  const replacePrefix = (value: string) => {
    if (value === from) return to;
    if (value.startsWith(`${from}/`)) return `${to}${value.slice(from.length)}`;
    return value;
  };

  const nextStored = new Set<string>();
  for (const folder of readStored(ownerId)) {
    const replaced = replacePrefix(folder);
    for (const prefix of folderPrefixes(replaced)) nextStored.add(prefix);
  }
  for (const prefix of folderPrefixes(to)) nextStored.add(prefix);
  writeStored(ownerId, [...nextStored]);

  // Update every owned document (active, archived and trashed) whose folder is
  // the renamed folder or a descendant.
  for (const trashed of [false, true]) {
    for (const project of listProjects(undefined, ownerId, trashed)) {
      if (!project.folder) continue;
      const nextFolder = replacePrefix(project.folder);
      if (nextFolder !== project.folder) {
        const patch: UpdateProjectPatch = { folder: nextFolder };
        const meta = { ...project, ...patch, folder: normalizeFolder(nextFolder), updatedAt: new Date().toISOString() };
        saveProjectMeta(meta);
      }
    }
  }
  return listAllFolders(ownerId);
}

/**
 * Delete a folder (and nested folders). Documents inside are moved to Trash
 * and detached from the deleted folder (so the folder does not reappear).
 */
export function deleteFolder(ownerId: string, rawPath: string): { folders: string[]; trashedCount: number } {
  const folder = normalizeFolder(rawPath);
  if (!folder) throw new HttpError(400, "Folder path is required");
  assertNotReserved(folder);
  const isInFolder = (value: string | null | undefined) =>
    Boolean(value) && (value === folder || (value as string).startsWith(`${folder}/`));

  const stored = readStored(ownerId).filter((f) => !isInFolder(f));
  writeStored(ownerId, stored);

  let trashedCount = 0;
  const now = new Date().toISOString();
  for (const trashed of [false, true]) {
    for (const project of listProjects(undefined, ownerId, trashed)) {
      if (!isInFolder(project.folder)) continue;
      if (!trashed) trashedCount++;
      saveProjectMeta({
        ...project,
        folder: null,
        trashedAt: project.trashedAt ?? now,
        updatedAt: now,
      });
    }
  }
  return { folders: listAllFolders(ownerId), trashedCount };
}
