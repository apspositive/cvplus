import { useCallback, useEffect, useState } from "react";
import type { ShareLink } from "@cvgood/shared";
import Modal from "./Modal";
import { useStore } from "../store/useStore";
import { useI18n } from "../i18n";

/** Share dialog — creates/refreshes/revokes the read-only share link. */
export default function ShareDialog() {
  const projectId = useStore((s) => s.shareProjectId);
  const projects = useStore((s) => s.projects);
  const archivedProjects = useStore((s) => s.archivedProjects);
  const closeShareDialog = useStore((s) => s.closeShareDialog);
  const shareProject = useStore((s) => s.shareProject);
  const unshareProject = useStore((s) => s.unshareProject);
  const addToast = useStore((s) => s.addToast);
  const { t } = useI18n();

  const project = [...projects, ...archivedProjects].find((p) => p.id === projectId) ?? null;
  const [link, setLink] = useState<ShareLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const createLink = useCallback(async () => {
    if (!projectId) return;
    setBusy(true);
    setError(null);
    const result = await shareProject(projectId);
    if (result) setLink(result);
    else setError(t("share.could-not-create"));
    setBusy(false);
  }, [projectId, shareProject]);

  useEffect(() => {
    if (!projectId) return;
    setLink(null);
    setError(null);
    if (project?.shareToken && project.sharedAt) {
      setLink({ token: project.shareToken, path: `/share/${project.shareToken}`, sharedAt: project.sharedAt });
      return;
    }
    void createLink();
    // Only re-run when the dialog target changes — project changes after
    // creating a link are reflected in `link` state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  if (!projectId) return null;

  const url = link ? `${window.location.origin}${link.path}` : "";

  const copyLink = async () => {
    if (!url) return;
    try {
      await navigator.clipboard?.writeText(url);
      addToast("success", t("share.copied"));
    } catch {
      addToast("error", t("share.copy-failed"));
    }
  };

  const revoke = async () => {
    if (!projectId) return;
    const ok = await unshareProject(projectId);
    if (ok) setLink(null);
  };

  return (
    <Modal title={t("share.title")} onClose={closeShareDialog}>
      <div className="share-dialog">
        <p className="muted">
          {t("share.desc")}
        </p>
        <p>
          <strong>{project?.name ?? projectId}</strong>
        </p>

        {busy && <p className="muted">{t("share.creating")}</p>}
        {error && <p className="error-text">{error}</p>}

        {link && (
          <>
            <label className="field">
              <span>{t("share.link")}</span>
              <input type="text" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label={t("share.link")} />
            </label>
            <p className="muted share-meta">
              {t("share.snapshot-updated", { time: new Date(link.sharedAt).toLocaleString() })}
            </p>
            <div className="modal-actions share-actions">
              <button className="btn" onClick={() => void copyLink()}>
                {t("share.copy-link")}
              </button>
              <a className="btn" href={link.path} target="_blank" rel="noreferrer">
                {t("share.open")}
              </a>
              <button className="btn" onClick={() => void createLink()} disabled={busy}>
                {t("share.refresh-snapshot")}
              </button>
              <button className="btn btn-danger" onClick={() => void revoke()} disabled={busy}>
                {t("share.revoke")}
              </button>
            </div>
          </>
        )}

        {!link && !busy && !error && (
          <div className="modal-actions">
            <button className="btn btn-primary" onClick={() => void createLink()}>
              {t("share.create")}
            </button>
          </div>
        )}
        <div className="modal-actions">
          <button className="btn" onClick={closeShareDialog}>
            {t("common.close")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
