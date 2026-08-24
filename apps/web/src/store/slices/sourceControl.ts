/**
 * Source-control slice — the git-style working tree (changes vs last commit)
 * and commits, plus the global activity feed.
 */
import type { ActivityEntry, FileChange } from "@cvgood/shared";
import * as client from "../../api/client";
import { logger } from "../../logger";
import { t } from "../../i18n";
import type { StoreSlice } from "./types";

interface SourceControlSlice {
  /** Working-tree changes vs the last commit (null = not loaded yet). */
  changes: FileChange[] | null;
  loadChanges: (projectId: string) => Promise<void>;
  /** Commit all (or the given) working-tree changes with a message. */
  commitChanges: (projectId: string, message: string, files?: string[]) => Promise<boolean>;

  /* ------------------------- global activity ------------------------- */
  activity: ActivityEntry[] | null;
  loadActivity: () => Promise<void>;
}

export const sourceControlSlice: StoreSlice<SourceControlSlice> = (set, get) => ({
  changes: null,
  loadChanges: async (projectId) => {
    if (!projectId) return;
    try {
      const res = await client.getChanges(projectId);
      set({ changes: res.changes });
    } catch (err) {
      // Best-effort — the Source control panel degrades to "no changes".
      // Never surface a toast here: this runs on every save.
      logger.debug("loadChanges failed (degrading to clean tree)", err);
      set({ changes: [] });
    }
  },
  commitChanges: async (projectId, message, files) => {
    try {
      const res = await client.commitChanges(projectId, message, files);
      get().addToast(
        "success",
        t("Committed {count} file(s) — \"{message}\"", { count: res.committed.length, message: res.message }),
      );
      await get().loadHistory(projectId);
      await get().loadChanges(projectId);
      void get().loadAudit(projectId);
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to commit changes"));
      return false;
    }
  },

  /* ------------------------- global activity ------------------------- */
  activity: null,
  loadActivity: async () => {
    try {
      const { entries } = await client.getActivity();
      set({ activity: entries });
    } catch (err) {
      // activity is best-effort
      logger.debug("activity load failed", err);
    }
  },
});
