import { useEffect, useState } from "react";
import { Icon } from "@cvgood/ui";
import Modal from "./Modal";
import { useStore } from "../store/useStore";
import { FOLDER_IMPORTED, FOLDER_TEMPLATES, FOLDER_TRASH, catalogueFolders } from "../folderModel";
import { useI18n } from "../i18n";

/** Move-to-folder dialog — pick an existing folder or type a new folder path. */
export default function MoveToFolderDialog() {
  const projectId = useStore((s) => s.moveDialogProjectId);
  const projects = useStore((s) => s.projects);
  const archivedProjects = useStore((s) => s.archivedProjects);
  const folders = useStore((s) => s.folders);
  const updateMeta = useStore((s) => s.updateMeta);
  const closeMoveDialog = useStore((s) => s.closeMoveDialog);
  const addToast = useStore((s) => s.addToast);
  const { t } = useI18n();

  const project = projectId
    ? [...projects, ...archivedProjects].find((p) => p.id === projectId) ?? null
    : null;
  const [selected, setSelected] = useState("");
  const [newFolder, setNewFolder] = useState("");

  useEffect(() => {
    if (!projectId) return;
    setSelected(project?.folder ?? "");
    setNewFolder("");
    // Reset only when the dialog target changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  if (!projectId) return null;

  // Same folder list as the explorer (built-in + stored + doc folders), minus
  // the virtual Templates/Trash folders which are not move targets.
  const options = catalogueFolders(folders, [...projects, ...archivedProjects]).filter(
    (folder) =>
      folder !== FOLDER_TEMPLATES &&
      folder !== FOLDER_TRASH &&
      !folder.startsWith(`${FOLDER_TEMPLATES}/`) &&
      !folder.startsWith(`${FOLDER_TRASH}/`),
  );

  const onMove = async () => {
    const typed = newFolder.trim();
    const target = typed || selected;
    await updateMeta(projectId, { folder: target || null });
    addToast(
      "success",
      target ? t("move-dialog.moved", { folder: target }) : t("move-dialog.moved-root"),
    );
    closeMoveDialog();
  };

  return (
    <Modal title={t("move-dialog.title")} onClose={closeMoveDialog}>
      <div className="move-dialog">
        <p className="muted">
          {t("move-dialog.desc", { name: project?.name ?? t("move-dialog.document") })}
        </p>

        <div className="move-folder-list" role="radiogroup" aria-label={t("move-dialog.folders")}>
          <button
            type="button"
            role="radio"
            aria-checked={selected === ""}
            className={`move-folder-option ${selected === "" ? "move-folder-option-active" : ""}`}
            onClick={() => {
              setSelected("");
              setNewFolder("");
            }}
          >
            <Icon name="folder" size={15} />
            <span>{t("move-dialog.root")}</span>
          </button>
          {options.map((folder) => (
            <button
              key={folder}
              type="button"
              role="radio"
              aria-checked={selected === folder}
              className={`move-folder-option ${selected === folder ? "move-folder-option-active" : ""}`}
              style={{ paddingLeft: `${12 + folder.split("/").length * 12}px` }}
              onClick={() => {
                setSelected(folder);
                setNewFolder("");
              }}
            >
              <Icon name={folder === FOLDER_IMPORTED ? "download" : "folder"} size={15} />
              <span>{folder.split("/").pop()}</span>
              {folder.includes("/") && <span className="muted move-folder-path">/{folder}</span>}
            </button>
          ))}
          {options.length === 0 && <p className="empty-hint">{t("move-dialog.no-folders")}</p>}
        </div>

        <label className="field">
          <span>{t("move-dialog.new-folder")}</span>
          <input
            type="text"
            value={newFolder}
            placeholder="e.g. Work/2026"
            aria-label={t("move-dialog.new-folder-aria")}
            onChange={(e) => setNewFolder(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void onMove();
            }}
          />
        </label>

        <div className="modal-actions">
          <button className="btn" onClick={closeMoveDialog}>
            {t("common.cancel")}
          </button>
          <button className="btn btn-primary" onClick={() => void onMove()}>
            {t("common.move")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
