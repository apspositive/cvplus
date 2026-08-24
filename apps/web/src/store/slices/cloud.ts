/**
 * Cloud slice — the push/pull sync status for projects.
 */
import type { CloudStatus, ProjectMeta } from "@cvgood/shared";
import * as client from "../../api/client";
import { t } from "../../i18n";
import type { StoreSlice } from "./types";

interface CloudSlice {
  cloudStatus: CloudStatus | null;
  loadCloudStatus: () => Promise<void>;
  cloudPush: (projectId: string) => Promise<void>;
  cloudPull: (key: string) => Promise<ProjectMeta | null>;
}

export const cloudSlice: StoreSlice<CloudSlice> = (set, get) => ({
  cloudStatus: null,
  loadCloudStatus: async () => {
    try {
      const status = await client.getCloudStatus();
      set({ cloudStatus: status });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to load cloud status"));
    }
  },
  cloudPush: async (projectId) => {
    try {
      const { key } = await client.cloudPush(projectId);
      get().addToast("success", `Pushed to cloud: ${key}`);
      await get().loadCloudStatus();
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to push to cloud"));
    }
  },
  cloudPull: async (key) => {
    try {
      const meta = await client.cloudPull(key);
      get().addToast("success", `Pulled "${meta.name}" from cloud`);
      await get().loadProjects();
      await get().loadCloudStatus();
      return meta;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to pull from cloud"));
      return null;
    }
  },
});
