/**
 * Projects slice — the catalogue lists (active + archived) and their loader.
 */
import type { ProjectMeta } from "@cvgood/shared";
import * as client from "../../api/client";
import { t } from "../../i18n";
import type { StoreSlice } from "./types";

interface ProjectsSlice {
  projects: ProjectMeta[];
  archivedProjects: ProjectMeta[];
  projectsLoading: boolean;
  loadProjects: () => Promise<void>;
}

export const projectsSlice: StoreSlice<ProjectsSlice> = (set, get) => ({
  projects: [],
  archivedProjects: [],
  projectsLoading: false,
  loadProjects: async () => {
    set({ projectsLoading: true });
    try {
      const [active, archived] = await Promise.all([
        client.listProjects(false),
        client.listProjects(true),
      ]);
      set({ projects: active, archivedProjects: archived });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to load projects"));
    } finally {
      set({ projectsLoading: false });
    }
  },
});
