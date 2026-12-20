/**
 * Simple catalogue folder model shared by the explorer and dialogs.
 * Built-in folders (Templates, Imported, Trash) are folders too, so they are
 * included in the same list as user folders and folders referenced by documents.
 */
export const FOLDER_TEMPLATES = "Templates";
export const FOLDER_TRASH = "Trash";
export const FOLDER_IMPORTED = "Imported";

/** Built-in folders that are not stored as user folders (read-only in the UI). */
export const BUILT_IN_FOLDERS = [FOLDER_TEMPLATES, FOLDER_IMPORTED, FOLDER_TRASH] as const;

export function isBuiltInFolder(path: string): boolean {
  return (BUILT_IN_FOLDERS as readonly string[]).includes(path);
}

/** Expand folder paths with all parent prefixes ("A/B" → ["A", "A/B"]). */
export function expandFolderPaths(paths: (string | null | undefined)[]): string[] {
  const set = new Set<string>();
  for (const raw of paths) {
    if (!raw) continue;
    const parts = raw.split("/").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      set.add(current);
    }
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

interface FolderRef {
  folder?: string | null;
}

/** All catalogue folders: built-ins + stored folders + folders used by documents. */
export function catalogueFolders(stored: string[], projects: FolderRef[]): string[] {
  return expandFolderPaths([
    ...BUILT_IN_FOLDERS,
    ...stored,
    ...projects.map((project) => project.folder),
  ]);
}

/** Direct child folders of `current` in the flat folder list. */
export function childFoldersOf(allFolders: string[], current: string): string[] {
  if (!current) return allFolders.filter((folder) => !folder.includes("/"));
  return allFolders.filter(
    (folder) => folder.startsWith(`${current}/`) && !folder.slice(current.length + 1).includes("/"),
  );
}

export function folderParent(path: string): string {
  return path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
}
