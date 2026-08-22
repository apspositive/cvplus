import { useEffect } from "react";
import type { ProjectMeta, User } from "@cvgood/shared";
import { useStore } from "../store/useStore";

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

  const isOwner = project.ownerId === user.id;
  const published = publishStatus?.published === true;

  useEffect(() => {
    if (isOwner) void loadPublishStatus(project.id);
  }, [isOwner, project.id, loadPublishStatus]);

  if (!isOwner) return null;

  const onPublish = () => {
    requestConfirm(
      "Push (publish) makes your CV searchable by HRs and freezes the current version as a public snapshot. Your contact stays private — HRs can only message you in-app. Continue?",
      () => void publishProject(project.id),
    );
  };

  const onUnpublish = () => {
    requestConfirm(
      "Unpublishing immediately removes your CV from HR search. Your documents and history stay untouched. Continue?",
      () => void unpublishProject(project.id),
    );
  };

  return (
    <div className={variant === "panel" ? "publish-bar publish-bar-panel" : "publish-bar"}>
      {published ? (
        <>
          <span className="badge badge-published">Published</span>
          {publishStatus?.publishedAt && (
            <span className="muted" title={new Date(publishStatus.publishedAt).toLocaleString()}>
              {new Date(publishStatus.publishedAt).toLocaleDateString()}
            </span>
          )}
          <span className="row-spacer" aria-hidden="true" />
          <button className="btn btn-sm" onClick={onUnpublish} title="Withdraw consent — remove from HR search">
            Unpublish
          </button>
        </>
      ) : (
        <>
          <span className="badge badge-muted">Private</span>
          <span className="row-spacer" aria-hidden="true" />
          <button
            className="btn btn-sm btn-primary"
            onClick={onPublish}
            title="Publish — make searchable by HRs (like git push)"
          >
            Push
          </button>
        </>
      )}
    </div>
  );
}
