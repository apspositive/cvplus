import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import type { ProjectMeta } from "@cvgood/shared";
import { Icon } from "@cvgood/ui";
import { useStore } from "../store/useStore";
import { exportProject } from "../api/client";
import { useI18n } from "../i18n";

interface DocumentContextMenuProps {
  project: ProjectMeta;
  x: number;
  y: number;
  onClose: () => void;
  variant?: "normal" | "trash";
  onTrashed?: () => void;
}

/**
 * Right-click context menu for a document: quick-select star, AI target,
 * copy/paste, move to folder, rename, share, export, archive and
 * delete-to-trash (or restore/purge in the trash view).
 */
export default function DocumentContextMenu({
  project,
  x,
  y,
  onClose,
  variant = "normal",
  onTrashed,
}: DocumentContextMenuProps) {
  const navigate = useNavigate();
  const updateMeta = useStore((s) => s.updateMeta);
  const copyDocument = useStore((s) => s.copyDocument);
  const pasteDocument = useStore((s) => s.pasteDocument);
  const clipboardDocId = useStore((s) => s.clipboardDocId);
  const trashProject = useStore((s) => s.trashProject);
  const restoreProject = useStore((s) => s.restoreProject);
  const deleteProject = useStore((s) => s.deleteProject);
  const requestConfirm = useStore((s) => s.requestConfirm);
  const openShareDialog = useStore((s) => s.openShareDialog);
  const openMoveDialog = useStore((s) => s.openMoveDialog);
  const selectDocumentForAi = useStore((s) => s.selectDocumentForAi);
  const { t } = useI18n();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const left = typeof window !== "undefined" ? Math.max(8, Math.min(x, window.innerWidth - 220)) : x;
  const top = typeof window !== "undefined" ? Math.max(8, Math.min(y, window.innerHeight - 360)) : y;

  const run = (fn: () => unknown) => {
    onClose();
    void fn();
  };

  const moveToFolder = () => {
    openMoveDialog(project.id);
  };

  const rename = () => {
    const value = window.prompt(t("menu.rename-document-prompt"), project.name);
    if (value === null || !value.trim() || value.trim() === project.name) return;
    void updateMeta(project.id, { name: value.trim() });
  };

  const onDeleteForever = () => {
    requestConfirm(t("menu.delete-confirm", { name: project.name }), () => {
      void deleteProject(project.id);
    });
  };

  const onTrash = async () => {
    await trashProject(project.id);
    onTrashed?.();
  };

  return (
    <>
      <div className="ctx-backdrop" onMouseDown={onClose} onContextMenu={(e) => e.preventDefault()} />
      <div
        className="ctx-menu"
        role="menu"
        aria-label={t("menu.actions-for", { name: project.name })}
        style={{ left, top }}
        onContextMenu={(e) => e.preventDefault()}
      >
        {variant === "trash" ? (
          <>
            <button className="ctx-item" role="menuitem" onClick={() => run(() => restoreProject(project.id))}>
              <Icon name="restore" size={15} />
              {t("common.restore")}
            </button>
            <button className="ctx-item ctx-danger" role="menuitem" onClick={() => run(onDeleteForever)}>
              <Icon name="trash" size={15} />
              {t("menu.delete-forever")}
            </button>
          </>
        ) : (
          <>
            <button className="ctx-item" role="menuitem" onClick={() => run(() => navigate(`/project/${project.id}`))}>
              <Icon name="file-text" size={15} />
              {t("menu.open")}
            </button>
            <button
              className="ctx-item"
              role="menuitem"
              onClick={() =>
                run(async () => {
                  const ok = await selectDocumentForAi(project.id);
                  if (ok) navigate(`/project/${project.id}`);
                })
              }
            >
              <Icon name="sparkles" size={15} />
              {t("menu.use-for-ai")}
            </button>
            <button
              className="ctx-item"
              role="menuitem"
              onClick={() => run(() => updateMeta(project.id, { starred: !project.starred }))}
            >
              <Icon name={project.starred ? "star-filled" : "star"} size={15} />
              {project.starred ? t("catalogue.quick-remove") : t("catalogue.quick-add")}
            </button>
            <div className="ctx-sep" />
            <button className="ctx-item" role="menuitem" onClick={() => run(() => copyDocument(project.id))}>
              <Icon name="copy" size={15} />
              {t("menu.copy")}
            </button>
            <button
              className="ctx-item"
              role="menuitem"
              disabled={!clipboardDocId}
              onClick={() => run(() => pasteDocument(project.folder ?? null))}
              title={clipboardDocId ? t("menu.paste-copy-title") : t("menu.copy-first")}
            >
              <Icon name="clipboard" size={15} />
              {t("menu.paste-copy-here")}
            </button>
            <button className="ctx-item" role="menuitem" onClick={() => run(moveToFolder)}>
              <Icon name="folder" size={15} />
              {t("menu.move-to-folder")}
            </button>
            <button className="ctx-item" role="menuitem" onClick={() => run(rename)}>
              <Icon name="edit" size={15} />
              {t("menu.rename")}
            </button>
            <div className="ctx-sep" />
            <button className="ctx-item" role="menuitem" onClick={() => run(() => openShareDialog(project.id))}>
              <Icon name="share" size={15} />
              {t("menu.share")}
            </button>
            <button className="ctx-item" role="menuitem" onClick={() => run(() => exportProject(project.id, "zip"))}>
              <Icon name="download" size={15} />
              {t("menu.export-zip")}
            </button>
            <button
              className="ctx-item"
              role="menuitem"
              onClick={() => run(() => updateMeta(project.id, { archived: !project.archived }))}
            >
              <Icon name="box" size={15} />
              {project.archived ? t("menu.restore-from-archive") : t("common.archive")}
            </button>
            <div className="ctx-sep" />
            <button className="ctx-item ctx-danger" role="menuitem" onClick={() => run(onTrash)}>
              <Icon name="trash" size={15} />
              {t("menu.delete-to-trash")}
            </button>
          </>
        )}
      </div>
    </>
  );
}
