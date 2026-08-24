/**
 * Versioning slice — per-project version history, refs and audit log, plus
 * restore/checkout, and the Explorer tab/history-focus state the history modal
 * drives (switching the left panel to its History tab and selecting a row).
 */
import type { AuditEntry, DocVersionSummary, Refs } from "@cvgood/shared";
import * as client from "../../api/client";
import { logger } from "../../logger";
import { t } from "../../i18n";
import type { StoreSlice } from "./types";

interface VersioningSlice {
  /* --------------------------- explorer view -------------------------- */
  /** Left-panel (Explorer) tab — lifted to the store so the history modal can switch it. */
  explorerView: "project" | "history";
  setExplorerView: (view: "project" | "history") => void;
  /**
   * Jump target from the version-history modal: switch the left panel to its
   * History tab and select the given version there (like clicking its row).
   * `seq` increments per jump so repeated jumps to the same version re-fire.
   */
  historyFocus: { projectId: string; versionId: string; seq: number } | null;
  focusHistoryItem: (projectId: string, versionId: string) => void;
  clearHistoryFocus: () => void;

  /* --------------------------- versioning --------------------------- */
  history: DocVersionSummary[] | null;
  auditEntries: AuditEntry[] | null;
  refs: Refs | null;
  loadHistory: (projectId: string) => Promise<void>;
  loadRefs: (projectId: string) => Promise<void>;
  loadAudit: (projectId: string) => Promise<void>;
  restoreVersion: (projectId: string, versionId: string) => Promise<boolean>;
  checkoutRef: (projectId: string, body: { branch?: string; versionId?: string }) => Promise<boolean>;
}

/* Monotonic counter for `historyFocus.seq` — each jump from the history
   modal gets a fresh id so repeated jumps to the same version re-fire. */
let historyFocusSeq = 0;

export const versioningSlice: StoreSlice<VersioningSlice> = (set, get) => ({
  /* --------------------------- explorer view -------------------------- */
  explorerView: "project",
  setExplorerView: (explorerView) => set({ explorerView }),
  historyFocus: null,
  focusHistoryItem: (projectId, versionId) =>
    set({ explorerView: "history", historyFocus: { projectId, versionId, seq: ++historyFocusSeq } }),
  clearHistoryFocus: () => set({ historyFocus: null }),

  /* --------------------------- versioning --------------------------- */
  history: null,
  auditEntries: null,
  refs: null,
  loadHistory: async (projectId) => {
    // Never send an undefined id — that would 404 as `/projects/undefined/…`.
    if (!projectId) return;
    try {
      const { versions } = await client.getHistory(projectId);
      set({ history: versions });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to load history"));
    }
  },
  loadRefs: async (projectId) => {
    if (!projectId) return;
    try {
      const { refs } = await client.getRefs(projectId);
      set({ refs });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to load refs"));
    }
  },
  loadAudit: async (projectId) => {
    if (!projectId) return;
    try {
      const { entries } = await client.getAudit(projectId);
      set({ auditEntries: entries });
    } catch (err) {
      // audit is best-effort
      logger.debug("audit load failed", err);
    }
  },
  restoreVersion: async (projectId, versionId) => {
    try {
      await client.restoreVersion(projectId, versionId);
      // Update the editor with the restored content (the main file case).
      const cur = get().current;
      if (cur && cur.meta.mainFile) {
        const file = await client.getFile(projectId, cur.meta.mainFile);
        if (get().currentFile?.path === cur.meta.mainFile) {
          set({ content: file.content, dirty: false, saveStatus: "saved" });
        }
      }
      void get().refreshStructure();
      await get().loadHistory(projectId);
      void get().loadChanges(projectId);
      void get().loadRefs(projectId);
      get().addToast("success", t("Version restored"));
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to restore version"));
      return false;
    }
  },
  checkoutRef: async (projectId, body) => {
    try {
      await client.checkoutRef(projectId, body);
      // After checkout, reload project state and refs
      await get().loadProject(projectId);
      await get().loadHistory(projectId);
      void get().loadChanges(projectId);
      await get().loadRefs(projectId);
      get().addToast("success", t("Checked out"));
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to checkout"));
      return false;
    }
  },
});
