/**
 * Publishing slice — the publish/unpublish flow. Publishing freezes the main
 * document into a searchable snapshot (a version), which is why the flow also
 * reloads history and the working tree.
 */
import type { PublishStatus, SalaryExpectation } from "@cvgood/shared";
import * as client from "../../api/client";
import { t } from "../../i18n";
import type { StoreSlice } from "./types";

interface PublishingSlice {
  publishStatus: PublishStatus | null;
  loadPublishStatus: (projectId: string) => Promise<void>;
  publishProject: (projectId: string, salary: SalaryExpectation) => Promise<boolean>;
  unpublishProject: (projectId: string) => Promise<boolean>;
}

export const publishingSlice: StoreSlice<PublishingSlice> = (set, get) => ({
  publishStatus: null,
  loadPublishStatus: async (projectId) => {
    if (!projectId) return;
    try {
      const status = await client.getPublishStatus(projectId);
      set({ publishStatus: status });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to load publish status"));
    }
  },
  publishProject: async (projectId, salary) => {
    try {
      await client.publish(projectId, salary);
      await get().loadPublishStatus(projectId);
      await get().loadMe(); // refresh lastSalary so the publish form can prefill it
      await get().loadHistory(projectId); // a publish is a version too
      void get().loadChanges(projectId);
      await get().loadProjects(); // the catalogue tile flips to Published
      get().addToast("success", t("Published — your CV is now searchable by HRs"));
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to publish"));
      return false;
    }
  },
  unpublishProject: async (projectId) => {
    try {
      await client.unpublish(projectId);
      await get().loadPublishStatus(projectId);
      await get().loadProjects(); // the catalogue tile flips back to Private
      get().addToast("success", t("Unpublished — removed from HR search"));
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to unpublish"));
      return false;
    }
  },
});
