import { useEffect } from "react";
import type { ActivityAction, ActivityEntry } from "@cvgood/shared";
import Modal from "./Modal";
import { useStore } from "../store/useStore";
import { t } from "../i18n";

const ACTION_LABELS: Record<ActivityAction, string> = {
  "project.created": t("Created project"),
  "project.deleted": t("Deleted project"),
  "project.archived": t("Archived project"),
  "project.unarchived": t("Restored project from archive"),
  "project.renamed": t("Renamed project"),
  "project.imported": t("Imported document"),
  "project.published": t("Published"),
  "project.unpublished": t("Unpublished"),
  "project.format-changed": t("Changed document format"),
  "file.saved": t("Edited file"),
  "file.created": t("Created file"),
  "file.edited": t("Edited image"),
  "file.renamed": t("Renamed file"),
  "file.deleted": t("Deleted file"),
  "section.changed": t("Changed sections"),
  "document.split": t("Split document into sections"),
  "version.restored": t("Restored version"),
  "version.checked-out": t("Checked out version"),
  "version.committed": t("Committed changes"),
  "cloud.pushed": t("Pushed to cloud"),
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

  useEffect(() => {
    void loadActivity();
  }, [loadActivity]);

  return (
    <Modal title={t("Activity")} onClose={onClose} wide>
      <p className="muted history-toolbar">
        {t(
          "Every create, import, edit, publish and delete across your documents — a durable, git-style history that survives project deletion.",
        )}
      </p>
      {(activity ?? []).length === 0 && (
        <p className="empty-hint">{t("No activity yet — changes to your documents will show up here.")}</p>
      )}
      <ul className="history-list">
        {activity?.map((entry: ActivityEntry) => (
          <li key={entry.id} className="history-row">
            <div className="history-main">
              <span className="history-msg">
                <span className={`activity-dot activity-${entry.action.split(".")[0]}`} aria-hidden="true" />
                {ACTION_LABELS[entry.action] ?? entry.action}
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
