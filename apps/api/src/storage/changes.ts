import type { FileChange } from "@cvgood/shared";
import { diffLines } from "@cvgood/shared";
import { isBinaryFilename } from "../utils/images";
import { latestVersion } from "./history";
import { listFiles, readFile } from "./storage";

/**
 * Working-tree changes (git-style).
 *
 * A file is a "change" when its current content differs from the last
 * committed version (HEAD). Files that were never committed show up as
 * "added"; committed-but-edited files as "modified"; deleted files are not
 * reported here — their history entries remain as the record (file deletion
 * is already tracked by the activity feed).
 *
 * Line counts come from the shared LCS `diffLines` util, so the badge numbers
 * in the Source control panel match what the version-history diff shows.
 */
export function listChanges(projectId: string): FileChange[] {
  const changes: FileChange[] = [];
  for (const file of listFiles(projectId)) {
    if (isBinaryFilename(file.path)) continue; // images/PDFs are assets, not text
    let content: string;
    try {
      content = readFile(projectId, file.path).content;
    } catch {
      continue; // vanished mid-scan — treat as not a change
    }
    const head = latestVersion(projectId, file.path);
    if (!head) {
      const additions = content.split("\n").filter((line) => line.trim() !== "").length;
      changes.push({ path: file.path, status: "added", additions, deletions: 0 });
    } else if (head.content !== content) {
      let additions = 0;
      let deletions = 0;
      for (const line of diffLines(head.content, content)) {
        if (line.type === "add") additions++;
        else if (line.type === "del") deletions++;
      }
      changes.push({ path: file.path, status: "modified", additions, deletions });
    }
  }
  return changes.sort((a, b) => a.path.localeCompare(b.path));
}
