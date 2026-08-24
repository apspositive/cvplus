/**
 * Editor slice — the open file, its content and the save pipeline, plus the
 * three "editor window display modes" (diff / published view / binary asset).
 * These modes are editor-scoped state (EditorPane renders exactly one of
 * them), so they live here with the rest of the editor state.
 */
import type { FileInfo } from "@cvgood/shared";
import * as client from "../../api/client";
import { logger } from "../../logger";
import { t } from "../../i18n";
import type { FileDiff, PublishedView, SaveStatus, StoreSlice } from "./types";

interface EditorSlice {
  currentFile: FileInfo | null;
  content: string;
  dirty: boolean;
  saveStatus: SaveStatus;
  openFile: (path: string) => Promise<void>;
  setContent: (content: string) => void;
  /** Flush unsaved edits before an action that would otherwise overwrite them. */
  ensureSaved: () => Promise<boolean>;
  saveFile: () => Promise<void>;
  refreshStructure: () => Promise<void>;

  /* ----------------------------- file diff ----------------------------- */
  /** Diff shown in the editor window (source control → editor, VS Code style). */
  diff: FileDiff | null;
  openDiff: (diff: FileDiff) => void;
  closeDiff: () => void;

  /* -------------------------- published view --------------------------- */
  /** The published document + metadata, shown when a publish line is selected. */
  publishedView: PublishedView | null;
  openPublishedView: (view: PublishedView) => void;
  closePublishedView: () => void;

  /* ---------------------------- asset viewer --------------------------- */
  /** Binary asset (image / original PDF) previewed read-only in the editor. */
  assetView: { path: string; name: string; size: number } | null;
  openAsset: (path: string) => void;
  closeAsset: () => void;
}

/* A save is already in flight when saveFile is re-entered — remember to
   re-save the newest content once the current write settles. */
let pendingSave = false;

export const editorSlice: StoreSlice<EditorSlice> = (set, get) => ({
  currentFile: null,
  content: "",
  dirty: false,
  saveStatus: "saved",
  openFile: async (path) => {
    const cur = get().current;
    if (!cur) return;
    // Don't discard unsaved edits when switching files.
    if (get().dirty && !(await get().ensureSaved())) return;
    // Images/PDFs are binary reference files (kept in the project, included
    // in exports) — they can't be edited as text, so show them read-only in
    // the editor window (images render; original PDFs show in an iframe).
    if (client.isBinaryPath(path)) {
      get().openAsset(path);
      return;
    }
    try {
      const file = await client.getFile(cur.meta.id, path);
      set({
        currentFile: { path: file.path, name: file.name, size: file.size, updatedAt: file.updatedAt },
        content: file.content,
        dirty: false,
        saveStatus: "saved",
        previewHtml: null,
        previewError: null,
        selectedSectionId: null,
        currentSectionId: null,
        diff: null,
        publishedView: null,
        assetView: null,
      });
      // The outline follows the open file (Overleaf-style File outline).
      void get().refreshStructure();
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to open file"));
    }
  },
  setContent: (content) => {
    set({ content, dirty: true });
  },
  /**
   * Flush unsaved edits before an action that would otherwise overwrite them
   * (switching files, section operations). Returns false when the save failed.
   */
  ensureSaved: async () => {
    while (get().saveStatus === "saving") {
      // a save is already in flight (possibly re-saving newer content via
      // pendingSave) — wait for it to settle before checking dirty again
      await new Promise((r) => setTimeout(r, 50));
    }
    if (get().dirty) await get().saveFile();
    return get().saveStatus !== "error";
  },
  saveFile: async () => {
    const { current, currentFile, content, saveStatus } = get();
    if (!current || !currentFile) return;
    if (saveStatus === "saving") {
      pendingSave = true;
      return;
    }
    set({ saveStatus: "saving" });
    try {
      const info = await client.saveFile(current.meta.id, currentFile.path, content);
      set({ saveStatus: "saved", dirty: false, currentFile: info });
      // Keep the section tree in sync with saved content (best-effort).
      void get().refreshStructure();
      // A save may create a commit (auto mode) or leave the change pending
      // (manual mode) — either way the working tree changed.
      void get().loadChanges(current.meta.id);
    } catch (err) {
      set({ saveStatus: "error" });
      get().addToast("error", err instanceof Error ? err.message : t("Failed to save file"));
    }
    if (pendingSave) {
      pendingSave = false;
      void get().saveFile();
    }
  },
  refreshStructure: async () => {
    const cur = get().current;
    if (!cur) return;
    try {
      const structure = await client.getStructure(cur.meta.id, get().currentFile?.path);
      if (structure) set({ current: { ...cur, structure } });
    } catch (err) {
      // Structure refresh is best-effort — never block editing over it, but
      // keep the failure visible in the console.
      logger.warn("structure refresh failed", err);
    }
  },

  /* ----------------------------- file diff ----------------------------- */
  diff: null,
  openDiff: (diff) => set({ diff, assetView: null, publishedView: null }),
  closeDiff: () => set({ diff: null }),

  /* -------------------------- published view --------------------------- */
  publishedView: null,
  openPublishedView: (view) => set({ publishedView: view, diff: null, assetView: null }),
  closePublishedView: () => set({ publishedView: null }),

  /* ---------------------------- asset viewer --------------------------- */
  assetView: null,
  openAsset: (path) => {
    const cur = get().current;
    if (!cur) return;
    const file = cur.files.find((f) => f.path === path);
    if (!file) return;
    // Viewing an asset is transient — the open text document stays as-is.
    set({
      assetView: { path: file.path, name: file.name, size: file.size },
      diff: null,
      publishedView: null,
      selectedSectionId: null,
      currentSectionId: null,
    });
  },
  closeAsset: () => set({ assetView: null }),
});
