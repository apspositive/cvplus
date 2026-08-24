/**
 * Sections slice — the section tree of the open file: add/rename/delete via
 * the API, plus the two "which section" cursors (tree selection + the one
 * under the editor cursor). All three section ops flush unsaved edits first
 * (ensureSaved) so the API never operates on stale content.
 */
import * as client from "../../api/client";
import { t } from "../../i18n";
import type { CVgoodStore, StoreSlice } from "./types";

interface SectionsSlice {
  /** Jump target picked in the outline (tree click → editor scrolls there). */
  selectedSectionId: string | null;
  /** Section under the editor cursor — tracked live for highlight + outline sync. */
  currentSectionId: string | null;
  /** True while a section add/rename/delete round-trips to the API. */
  sectionsBusy: boolean;
  addChildSection: (parentId: string | null, title: string) => Promise<void>;
  renameSection: (id: string, title: string) => Promise<void>;
  deleteSection: (id: string) => Promise<void>;
  selectSection: (id: string | null) => void;
  setCurrentSection: (id: string | null) => void;
}

export const sectionsSlice: StoreSlice<SectionsSlice> = (set, get) => ({
  selectedSectionId: null,
  currentSectionId: null,
  /* True while a section add/rename/delete round-trips to the API — the
     Explorer shows a spinner and disables the section row actions. */
  sectionsBusy: false,
  addChildSection: async (parentId, title) => {
    const cur = get().current;
    if (!cur) return;
    if (!(await get().ensureSaved())) return;
    set({ sectionsBusy: true });
    try {
      const res = await client.applySections(
        cur.meta.id,
        [{ op: "insert", title, parentId: parentId ?? null }],
        get().currentFile?.path,
      );
      await applyStructureResponse(get, set, res);
      get().addToast("success", t("Section added"));
      void get().loadChanges(cur.meta.id);
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to add section"));
    } finally {
      set({ sectionsBusy: false });
    }
  },
  renameSection: async (id, title) => {
    const cur = get().current;
    if (!cur) return;
    if (!(await get().ensureSaved())) return;
    set({ sectionsBusy: true });
    try {
      const res = await client.applySections(
        cur.meta.id,
        [{ op: "rename", id, title }],
        get().currentFile?.path,
      );
      await applyStructureResponse(get, set, res);
      get().addToast("success", t("Section renamed"));
      void get().loadChanges(cur.meta.id);
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to rename section"));
    } finally {
      set({ sectionsBusy: false });
    }
  },
  deleteSection: async (id) => {
    const cur = get().current;
    if (!cur) return;
    if (!(await get().ensureSaved())) return;
    set({ sectionsBusy: true });
    try {
      const res = await client.applySections(
        cur.meta.id,
        [{ op: "delete", id }],
        get().currentFile?.path,
      );
      await applyStructureResponse(get, set, res);
      set({ selectedSectionId: null, currentSectionId: null });
      get().addToast("success", t("Section deleted"));
      void get().loadChanges(cur.meta.id);
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to delete section"));
    } finally {
      set({ sectionsBusy: false });
    }
  },
  selectSection: (id) =>
    // Selecting a section means "show me the document": leave the asset
    // viewer / diff / published view and return to the editor window.
    set({ selectedSectionId: id, assetView: null, diff: null, publishedView: null }),
  setCurrentSection: (id) => set({ currentSectionId: id }),
});

/** Apply the result of a structure/sections operation to the store. */
async function applyStructureResponse(
  get: () => CVgoodStore,
  set: (partial: Partial<CVgoodStore>) => void,
  res: client.ApplySectionsResponse,
): Promise<void> {
  const { current, currentFile } = get();
  if (!current) return;
  set({ current: { ...current, structure: res.structure } });
  // Section operations always target the open file, so the editor content
  // follows whenever a file is open.
  if (currentFile) {
    set({ content: res.content, dirty: false, previewHtml: null, previewError: null });
  }
}
