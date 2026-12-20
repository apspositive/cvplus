import { useEffect } from "react";
import type { ProjectMeta, User } from "@cvgood/shared";
import { useStore } from "../store/useStore";
import { useI18n } from "../i18n";

/**
 * Publish / unpublish control (git-flavored "push"). Publishing is the
 * candidate's explicit consent to be found by HRs; it freezes the current main
 * file into a searchable snapshot (the "pushed" state). Unpublishing withdraws
 * consent immediately.
 *
 * `variant="panel"` renders the full-width row used inside the Source control
 * panel; the default `topbar` variant is the compact header badge + button.
 */
export default function PublishBar({
  project,
  user,
  variant = "topbar",
}: {
  project: ProjectMeta;
  user: User;
  variant?: "topbar" | "panel";
}) {
  const publishStatus = useStore((s) => s.publishStatus);
  const loadPublishStatus = useStore((s) => s.loadPublishStatus);
  const publishProject = useStore((s) => s.publishProject);
  const unpublishProject = useStore((s) => s.unpublishProject);
  const requestConfirm = useStore((s) => s.requestConfirm);
  const { t } = useI18n();

  const isOwner = project.ownerId === user.id;
  const published = publishStatus?.published === true;

  useEffect(() => {
    if (isOwner) void loadPublishStatus(project.id);
  }, [isOwner, project.id, loadPublishStatus]);

  if (!isOwner) return null;

  const onPublish = () => {
    requestConfirm(t("publish.push-title"), () => void publishProject(project.id));
  };

  const onUnpublish = () => {
    requestConfirm(t("publish.unpublish-confirm"), () => void unpublishProject(project.id));
  };

  return (
    <div className={variant === "panel" ? "publish-bar publish-bar-panel" : "publish-bar"}>
      {published ? (
        <>
          <span className="badge badge-published">{t("publish.published")}</span>
          {publishStatus?.publishedAt && (
            <span className="muted" title={new Date(publishStatus.publishedAt).toLocaleString()}>
              {new Date(publishStatus.publishedAt).toLocaleDateString()}
            </span>
          )}
          <span className="row-spacer" aria-hidden="true" />
          <button className="btn btn-sm" onClick={onUnpublish} title={t("publish.unpublish-title")}>
            {t("publish.unpublish")}
          </button>
        </>
      ) : (
        <>
          <span className="badge badge-muted">{t("publish.private")}</span>
          <span className="row-spacer" aria-hidden="true" />
          <button
            className="btn btn-sm btn-primary"
            onClick={onPublish}
            title={t("publish.push-btn-title")}
          >
            {t("publish.push")}
          </button>
        </>
      )}
    </div>
  );
}
