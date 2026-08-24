/**
 * Current-project slice — the open project's detail (meta + files + structure),
 * meta updates, deletion, file-list refresh, the working-format switch, the
 * section-split action and auto-tagging.
 */
import type { DocFormat, LabelColor } from "@cvgood/shared";
import * as client from "../../api/client";
import type { ProjectDetail } from "../../api/client";
import { logger } from "../../logger";
import { t } from "../../i18n";
import type { StoreSlice } from "./types";

interface CurrentSlice {
  current: ProjectDetail | null;
  currentLoading: boolean;
  loadProject: (id: string) => Promise<void>;
  updateMeta: (id: string, patch: { name?: string; description?: string; archived?: boolean; commitMode?: "auto" | "manual"; tags?: string[]; rating?: number | null; color?: LabelColor | null }) => Promise<void>;
  /** Switch the main document's working format (converts the main file in place). */
  switchFormat: (format: DocFormat) => Promise<boolean>;
  deleteProject: (id: string) => Promise<void>;
  refreshFiles: (renamedToPath?: string) => Promise<void>;
  /** Divide the main document into separate section files (sections/). */
  splitProject: (id: string) => Promise<boolean>;
  /** Auto-generate tags from the main document and merge them into the meta. */
  autoTagProject: (projectId: string) => Promise<boolean>;
}

export const currentSlice: StoreSlice<CurrentSlice> = (set, get) => ({
  current: null,
  currentLoading: false,
  loadProject: async (id) => {
    set({ currentLoading: true });
    try {
      const detail = await client.getProject(id);
      set({ current: detail, previewHtml: null, previewError: null, diff: null, publishedView: null });
      // The Source control panel needs the working-tree state right away.
      void get().loadChanges(id);
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to load project"));
    } finally {
      set({ currentLoading: false });
    }
  },
  updateMeta: async (id, patch) => {
    try {
      const meta = await client.updateProject(id, patch);
      const cur = get().current;
      if (cur && cur.meta.id === id) {
        set({ current: { ...cur, meta } });
      }
      // Patch the catalogue lists in place (no refetch): meta updates are
      // frequent (e.g. every tag add/remove) and the server already returned
      // the fresh ProjectMeta. Archived projects move between the two lists.
      const projects = get().projects.filter((p) => p.id !== id);
      const archivedProjects = get().archivedProjects.filter((p) => p.id !== id);
      set({
        projects: meta.archived ? projects : [...projects, meta],
        archivedProjects: meta.archived ? [...archivedProjects, meta] : archivedProjects,
      });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to update project"));
    }
  },
  deleteProject: async (id) => {
    try {
      await client.deleteProject(id);
      const cur = get().current;
      if (cur && cur.meta.id === id) {
        set({ current: null, currentFile: null, content: "", dirty: false, saveStatus: "saved", diff: null, publishedView: null });
      }
      await get().loadProjects();
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to delete project"));
    }
  },
  refreshFiles: async (renamedToPath) => {
    const cur = get().current;
    if (!cur) return;
    try {
      const detail = await client.getProject(cur.meta.id);
      const cf = get().currentFile;
      const effectivePath = renamedToPath && cf ? renamedToPath : cf?.path;
      const nextFile = effectivePath ? detail.files.find((f) => f.path === effectivePath) : null;
      set({
        current: { meta: detail.meta, files: detail.files, structure: detail.structure },
        previewHtml: null,
        previewError: null,
        diff: null,
        publishedView: null,
      });
      if (effectivePath && cf) {
        if (nextFile) {
          set({ currentFile: nextFile });
        } else {
          await get().openFile(detail.meta.mainFile);
        }
      }
      // detail.structure is the main file's outline; the explorer may be showing
      // a different file — refresh it against the open file.
      void get().refreshStructure();
      // File mutations (create/rename/delete) change the working tree.
      void get().loadChanges(cur.meta.id);
    } catch (err) {
      // A failed refresh must not reject: callers treat it as a side effect
      // (e.g. right after an upload), and a stale tree is better than a
      // misleading "upload failed" toast.
      logger.warn("file list refresh failed", err);
    }
  },
  splitProject: async (id) => {
    try {
      const detail = await client.splitDocument(id);
      set({ current: detail, previewHtml: null, previewError: null });
      await get().loadProjects();
      void get().loadChanges(id);
      get().addToast(
        "success",
        detail.split
          ? `Document divided into ${detail.split.pieces.length} section file(s) in ${detail.split.folder}/`
          : t("Document split"),
      );
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to split document"));
      return false;
    }
  },
  switchFormat: async (format) => {
    const cur = get().current;
    if (!cur || cur.meta.format === format) return true;
    // Never convert over unsaved edits — flush them first.
    if (get().dirty && !(await get().ensureSaved())) return false;
    try {
      await client.updateProject(cur.meta.id, { format });
      await get().loadProject(cur.meta.id);
      const st = get();
      if (st.current) await st.openFile(st.current.meta.mainFile);
      get().addToast("success", t("Switched to {format}", { format }));
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to switch format"));
      return false;
    }
  },
  autoTagProject: async (projectId) => {
    try {
      const { tags } = await client.autoTag(projectId);
      const cur = get().current;
      if (cur && cur.meta.id === projectId) {
        set({ current: { ...cur, meta: { ...cur.meta, tags } } });
      }
      await get().loadProjects();
      get().addToast(
        "success",
        tags.length > 0 ? t("Auto-tagged: {tags}", { tags: tags.join(", ") }) : t("No new tags found"),
      );
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to auto-tag"));
      return false;
    }
  },
});
