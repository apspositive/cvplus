import { useEffect } from "react";
import type { ActivityAction, ActivityEntry } from "@cvgood/shared";
import Modal from "./Modal";
import { useStore } from "../store/useStore";
import { useI18n } from "../i18n";

const ACTION_LABELS: Record<ActivityAction, string> = {
  "project.created": "Created project",
  "project.deleted": "Deleted project",
  "project.archived": "Archived project",
  "project.unarchived": "Restored project from archive",
  "project.renamed": "Renamed project",
  "project.imported": "Imported document",
  "project.published": "Published",
  "project.unpublished": "Unpublished",
  "project.trashed": "Moved to trash",
  "project.restored": "Restored from trash",
  "project.copied": "Copied document",
  "project.moved": "Moved to folder",
  "project.starred": "Added to quick select",
  "project.unstarred": "Removed from quick select",
  "project.shared": "Shared document",
  "project.unshared": "Revoked share link",
  "folder.created": "Created folder",
  "folder.renamed": "Renamed folder",
  "folder.deleted": "Deleted folder",
  "file.saved": "Edited file",
  "file.created": "Created file",
  "file.renamed": "Renamed file",
  "file.deleted": "Deleted file",
  "section.changed": "Changed sections",
  "document.split": "Split document into sections",
  "version.restored": "Restored version",
  "version.committed": "Committed changes",
  "cloud.pushed": "Pushed to cloud",
};

function shortId(id: string): string {
  return id.slice(0, 8);
}

/**
 * Global activity feed — the git-reflog of the whole workspace: every
 * create / import / edit / delete / publish across all documents, newest
 * first. Survives project deletion (unlike the per-project audit log).
 */
export default function ActivityPanel({ onClose }: { onClose: () => void }) {
  const activity = useStore((s) => s.activity);
  const loadActivity = useStore((s) => s.loadActivity);
  const { t } = useI18n();

  useEffect(() => {
    void loadActivity();
  }, [loadActivity]);

  return (
    <Modal title={t("activity.title")} onClose={onClose} wide>
      <p className="muted history-toolbar">{t("activity.desc")}</p>
      {(activity ?? []).length === 0 && <p className="empty-hint">{t("activity.empty")}</p>}
      <ul className="history-list">
        {activity?.map((entry: ActivityEntry) => (
          <li key={entry.id} className="history-row">
            <div className="history-main">
              <span className="history-msg">
                <span className={`activity-dot activity-${entry.action.split(".")[0]}`} aria-hidden="true" />
                {t(`activity.${entry.action}`) !== `activity.${entry.action}` ? t(`activity.${entry.action}`) : ACTION_LABELS[entry.action] ?? entry.action}
                {entry.projectName && <span className="muted"> — {entry.projectName}</span>}
              </span>
              <span className="muted">
                {shortId(entry.actorId)} · {new Date(entry.createdAt).toLocaleString()}
                {entry.detail && <span className="history-detail"> · {entry.detail}</span>}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
