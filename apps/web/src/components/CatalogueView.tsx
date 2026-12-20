import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { renderDocumentPreviewHtml, type ProjectMeta, type TemplateInfo } from "@cvgood/shared";
import { Icon, Logo, type IconName } from "@cvgood/ui";
import NewProjectDialog from "./NewProjectDialog";
import ExportMenu from "./ExportMenu";
import ActivityPanel from "./ActivityPanel";
import BundleDialog from "./BundleDialog";
import DocumentContextMenu from "./DocumentContextMenu";
import PreviewThumb, { PreviewModal, loadPreview } from "./DocumentPreview";
import { useStore } from "../store/useStore";
import { useI18n } from "../i18n";
import { createProject, exportProject, formatOfImportTarget, importFile, isImagePath } from "../api/client";
import * as previewApi from "../api/client";
import {
  FOLDER_IMPORTED,
  FOLDER_TEMPLATES,
  FOLDER_TRASH,
  catalogueFolders,
  childFoldersOf,
  folderParent,
  isBuiltInFolder,
} from "../folderModel";

const DEFAULT_IMPORT_FOLDER = FOLDER_IMPORTED;

function formatBadge(format: string): string {
  switch (format) {
    case "latex":
      return "LaTeX";
    case "html":
      return "HTML";
    default:
      return "Markdown";
  }
}

function relativeTime(iso: string): string {
  return new Date(iso).toLocaleString();
}


type ViewMode = "cards" | "table";
type SortMode = "updated" | "name" | "words";

/** Search + sort + view state for the catalogue (Overleaf-style project list). */
function useCatalogueFilters(projects: ProjectMeta[]) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortMode>("updated");
  const [view, setView] = useState<ViewMode>("table");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const items = q
      ? projects.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            formatBadge(p.format).toLowerCase().includes(q) ||
            (p.tags ?? []).some((t) => t.toLowerCase().includes(q)),
        )
      : [...projects];
    items.sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "words") return (b.stats?.words ?? 0) - (a.stats?.words ?? 0);
      return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    });
    return items;
  }, [projects, query, sort]);

  return { query, setQuery, sort, setSort, view, setView, filtered };
}

interface ProjectCardProps {
  project: ProjectMeta;
  archived: boolean;
  onRemove: (project: ProjectMeta) => void;
  onContextMenu: (project: ProjectMeta, x: number, y: number) => void;
  onPreview: (title: string, html: string) => void;
}

function projectPreviewKey(project: ProjectMeta): string {
  return `project:${project.id}:${project.updatedAt}:${project.mainFile}`;
}


/**
 * Preview HTML for a project. Uses the dedicated /preview endpoint, with a
 * client-side fallback (project detail + main file + conversion) so previews
 * still work if the API is an older build or the dedicated route is unavailable.
 */
async function loadProjectPreviewHtml(project: ProjectMeta): Promise<string> {
  if (typeof previewApi.getProjectPreview === "function") {
    try {
      const result = await previewApi.getProjectPreview(project.id);
      if (result?.html) return result.html;
    } catch {
      // fall through to the client-side preview pipeline
    }
  }
  if (typeof previewApi.getProject === "function" && typeof previewApi.getFile === "function") {
    const detail = await previewApi.getProject(project.id);
    const main = detail?.meta?.mainFile || project.mainFile;
    const format = detail?.meta?.format ?? project.format;
    if (!main) return renderDocumentPreviewHtml(project.name, format, project.description || "");
    const file = await previewApi.getFile(project.id, main);
    if (format === "html") {
      return file.content || renderDocumentPreviewHtml(project.name, "html", "");
    }
    if (typeof previewApi.convertTo === "function") {
      try {
        const converted = await previewApi.convertTo({
          from: format,
          to: "html",
          content: file.content,
          options: { standalone: true, theme: "paper" },
        });
        if (converted?.content) return converted.content;
      } catch {
        // converter offline — render the document locally below
      }
    }
    return renderDocumentPreviewHtml(project.name, format, file.content || "");
  }
  throw new Error("Preview is not available");
}

function projectPreviewLoader(project: ProjectMeta): () => Promise<string> {
  const key = projectPreviewKey(project);
  return () => loadPreview(key, () => loadProjectPreviewHtml(project));
}

function ProjectCard({ project, archived, onRemove, onContextMenu, onPreview }: ProjectCardProps) {
  const navigate = useNavigate();
  const updateMeta = useStore((s) => s.updateMeta);
  const cloudPush = useStore((s) => s.cloudPush);
  const { t } = useI18n();

  const archive = () => {
    void updateMeta(project.id, { archived: !project.archived });
  };

  const stats = project.stats;
  return (
    <div
      className={`card project-card ${archived ? "card-archived" : ""}`}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(project, e.clientX, e.clientY);
      }}
    >
      <PreviewThumb
        cacheKey={projectPreviewKey(project)}
        title={project.name}
        load={projectPreviewLoader(project)}
        onPreview={(html) => onPreview(project.name, html)}
      />
      <button
        className={`icon-btn card-star ${project.starred ? "card-star-active" : ""}`}
        onClick={() => void updateMeta(project.id, { starred: !project.starred })}
        title={project.starred ? t("catalogue.quick-remove") : t("catalogue.quick-add")}
        aria-label={project.starred ? t("catalogue.quick-remove") : t("catalogue.quick-add")}
        aria-pressed={Boolean(project.starred)}
      >
        <Icon name={project.starred ? "star-filled" : "star"} size={15} />
      </button>
      <div className="project-card-main" onClick={() => navigate(`/project/${project.id}`)}>
        <h3 className="project-card-title">{project.name}</h3>
        <div className="project-card-badges">
          <span className="badge">{formatBadge(project.format)}</span>
          {project.folder && (
            <span className="badge badge-muted badge-with-icon">
              <Icon name="folder" size={11} />
              {project.folder}
            </span>
          )}
          {archived && <span className="badge badge-muted">{t("catalogue.archived")}</span>}
        </div>
        {stats ? (
          <p className="project-card-stats">
            {t("catalogue.words-sections", { words: stats.words.toLocaleString(), sections: stats.sections })}
          </p>
        ) : (
          <p className="project-card-stats">—</p>
        )}
        {(project.tags?.length ?? 0) > 0 && (
          <div className="chips project-card-tags">
            {project.tags!.slice(0, 6).map((tag) => (
              <span key={tag} className="chip-static tag-chip">
                {tag}
              </span>
            ))}
          </div>
        )}
        <p className="project-card-updated">{t("catalogue.updated", { time: relativeTime(project.updatedAt) })}</p>
      </div>
      <div className="project-card-actions">
        <button className="btn btn-sm btn-primary" onClick={() => navigate(`/project/${project.id}`)}>
          {t("catalogue.open")}
        </button>
        <ExportMenu projectId={project.id} />
        <button
          className="btn btn-sm"
          onClick={() => void cloudPush(project.id)}
          title={t("catalogue.push-title")}
        >
          <Icon name="cloud" size={14} />
          {t("catalogue.push")}
        </button>
        <button className="btn btn-sm" onClick={archive}>
          {project.archived ? t("common.restore") : t("common.archive")}
        </button>
        <button className="btn btn-sm btn-danger" onClick={() => onRemove(project)}>
          {t("common.delete")}
        </button>
      </div>
    </div>
  );
}

/** Overleaf-style table row: Title | Format | Words | Last modified | Actions. */
function ProjectTableRow({ project, archived, onRemove, onContextMenu, onPreview }: ProjectCardProps) {
  const navigate = useNavigate();
  const updateMeta = useStore((s) => s.updateMeta);
  const cloudPush = useStore((s) => s.cloudPush);
  const { t } = useI18n();

  return (
    <tr
      className="project-table-row"
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(project, e.clientX, e.clientY);
      }}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest("button, a")) return;
        navigate(`/project/${project.id}`);
      }}
    >
      <td>
        <div className="table-title-cell">
          <PreviewThumb
            className="doc-thumb-table"
            cacheKey={projectPreviewKey(project)}
            title={project.name}
            load={projectPreviewLoader(project)}
            onPreview={(html) => onPreview(project.name, html)}
          />
          <div>
            <a className="table-title" onClick={() => navigate(`/project/${project.id}`)}>
              {project.starred && (
                <span className="table-star" title={t("catalogue.in-quick-select")}>
                  <Icon name="star-filled" size={12} />
                </span>
              )}
              {project.name}
            </a>
            {project.folder && (
              <span className="table-folder muted">
                <Icon name="folder" size={11} />
                {project.folder}
              </span>
            )}
          </div>
        </div>
      </td>
      <td>
        <span className="badge">{formatBadge(project.format)}</span>
        {archived && <span className="badge badge-muted">{t("catalogue.archived")}</span>}
        {(project.tags?.length ?? 0) > 0 && (
          <span className="table-tags muted">{(project.tags ?? []).slice(0, 4).join(" · ")}</span>
        )}
      </td>
      <td className="muted">{project.stats?.words.toLocaleString() ?? "—"}</td>
      <td className="muted table-updated">{relativeTime(project.updatedAt)}</td>
      <td>
        <div className="table-actions">
          <button
            className={`icon-btn card-star ${project.starred ? "card-star-active" : ""}`}
            onClick={() => void updateMeta(project.id, { starred: !project.starred })}
            title={project.starred ? t("catalogue.quick-remove") : t("catalogue.quick-add")}
            aria-label={project.starred ? t("catalogue.quick-remove") : t("catalogue.quick-add")}
            aria-pressed={Boolean(project.starred)}
          >
            <Icon name={project.starred ? "star-filled" : "star"} size={15} />
          </button>
          <button className="btn btn-sm" onClick={() => exportProject(project.id, "pdf")} title={t("catalogue.export-pdf")}>
            PDF
          </button>
          <button className="btn btn-sm" onClick={() => exportProject(project.id, "zip")} title={t("catalogue.download-zip")}>
            ZIP
          </button>
          <button
            className="btn btn-sm"
            onClick={() => void cloudPush(project.id)}
            title={t("catalogue.push-title")}
            aria-label={t("catalogue.push-title")}
          >
            <Icon name="cloud" size={14} />
          </button>
          <button className="btn btn-sm" onClick={() => void updateMeta(project.id, { archived: !project.archived })}>
            {project.archived ? t("common.restore") : t("common.archive")}
          </button>
          <button className="btn btn-sm btn-danger" onClick={() => onRemove(project)}>
            {t("common.delete")}
          </button>
        </div>
      </td>
    </tr>
  );
}

interface FolderCardProps {
  icon: IconName;
  name: string;
  subtitle?: string;
  path?: string;
  onOpen: () => void;
  onRename?: () => void;
  onDelete?: () => void;
}

function FolderTableRow({ icon, name, subtitle, path, onOpen, onRename, onDelete }: FolderCardProps) {
  const { t } = useI18n();
  return (
    <tr
      className="folder-table-row"
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest("button, a")) return;
        onOpen();
      }}
    >
      <td>
        <button
          type="button"
          className="folder-row-main"
          onClick={onOpen}
          title={t("catalogue.open-path", { path: path ?? name })}
        >
          <span className="folder-row-icon" aria-hidden="true">
            <Icon name={icon} size={18} />
          </span>
          <span className="folder-row-text">
            <span className="folder-row-name">{name}</span>
            {subtitle && <span className="folder-row-sub muted">{subtitle}</span>}
          </span>
        </button>
      </td>
      <td>
        <span className="badge badge-muted">{t("catalogue.folder")}</span>
      </td>
      <td className="muted">—</td>
      <td className="muted">—</td>
      <td>
        <div className="table-actions">
          {onRename && (
            <button
              className="icon-btn"
              onClick={onRename}
              title={t("catalogue.rename-folder", { name })}
              aria-label={t("catalogue.rename-folder", { name })}
            >
              <Icon name="edit" size={15} />
            </button>
          )}
          {onDelete && (
            <button
              className="icon-btn"
              onClick={onDelete}
              title={t("catalogue.delete-folder", { name })}
              aria-label={t("catalogue.delete-folder", { name })}
            >
              <Icon name="trash" size={15} />
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

function FolderCard({ icon, name, subtitle, path, onOpen, onRename, onDelete }: FolderCardProps) {
  const { t } = useI18n();
  return (
    <div className="card folder-card">
      <button type="button" className="folder-card-main" onClick={onOpen} title={t("catalogue.open-path", { path: path ?? name })}>
        <span className="folder-card-icon" aria-hidden="true">
          <Icon name={icon} size={19} />
        </span>
        <span className="folder-card-text">
          <span className="folder-card-name">{name}</span>
          {subtitle && <span className="folder-card-sub muted">{subtitle}</span>}
        </span>
      </button>
      {(onRename || onDelete) && (
        <div className="folder-card-actions">
          {onRename && (
            <button className="icon-btn" onClick={onRename} title={t("catalogue.rename-folder", { name })} aria-label={t("catalogue.rename-folder", { name })}>
              <Icon name="edit" size={15} />
            </button>
          )}
          {onDelete && (
            <button className="icon-btn" onClick={onDelete} title={t("catalogue.delete-folder", { name })} aria-label={t("catalogue.delete-folder", { name })}>
              <Icon name="trash" size={15} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Page at "/" — file-system-like catalogue: folders, templates, trash, star/quick-select. */
export default function CatalogueView() {
  const navigate = useNavigate();
  const projects = useStore((s) => s.projects);
  const archivedProjects = useStore((s) => s.archivedProjects);
  const trashProjects = useStore((s) => s.trashProjects);
  const folders = useStore((s) => s.folders);
  const loadProjects = useStore((s) => s.loadProjects);
  const loadTrash = useStore((s) => s.loadTrash);
  const loadFolders = useStore((s) => s.loadFolders);
  const createFolder = useStore((s) => s.createFolder);
  const renameFolder = useStore((s) => s.renameFolder);
  const deleteFolder = useStore((s) => s.deleteFolder);
  const loadTemplates = useStore((s) => s.loadTemplates);
  const templates = useStore((s) => s.templates);
  const cloudStatus = useStore((s) => s.cloudStatus);
  const loadCloudStatus = useStore((s) => s.loadCloudStatus);
  const openSettings = useStore((s) => s.openSettings);
  const addToast = useStore((s) => s.addToast);
  const trashProject = useStore((s) => s.trashProject);
  const restoreProject = useStore((s) => s.restoreProject);
  const deleteProject = useStore((s) => s.deleteProject);
  const pasteDocument = useStore((s) => s.pasteDocument);
  const clipboardDocId = useStore((s) => s.clipboardDocId);
  const requestConfirm = useStore((s) => s.requestConfirm);
  const { t } = useI18n();

  const [newOpen, setNewOpen] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [importing, setImporting] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [bundleOpen, setBundleOpen] = useState(false);
  const [currentFolder, setCurrentFolder] = useState("");
  const [creatingTemplate, setCreatingTemplate] = useState<string | null>(null);
  const [collapsedTree, setCollapsedTree] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<{ title: string; html: string } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{
    project: ProjectMeta;
    x: number;
    y: number;
    variant: "normal" | "trash";
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const { query, setQuery, sort, setSort, view, setView, filtered } = useCatalogueFilters(projects);

  useEffect(() => {
    void loadProjects();
    void loadCloudStatus();
    void loadTemplates();
    void loadFolders();
  }, [loadProjects, loadCloudStatus, loadTemplates, loadFolders]);

  const isTemplates = currentFolder === FOLDER_TEMPLATES;
  const isTrash = currentFolder === FOLDER_TRASH;
  const isSystemFolder = isTemplates || isTrash;

  /* All folders = built-in folders + stored folders + folders referenced by docs. */
  const allFolders = useMemo(
    () => catalogueFolders(folders, [...projects, ...archivedProjects]),
    [folders, projects, archivedProjects],
  );

  /* Direct child folders of the current folder. */
  const childFolders = useMemo(
    () => (isSystemFolder ? [] : childFoldersOf(allFolders, currentFolder)),
    [allFolders, currentFolder, isSystemFolder],
  );

  /* Folders visible in the sidebar tree (hidden when an ancestor is collapsed). */
  const sidebarFolders = useMemo(
    () =>
      allFolders.filter((folder) => {
        const parts = folder.split("/");
        for (let i = 1; i < parts.length; i++) {
          if (collapsedTree.has(parts.slice(0, i).join("/"))) return false;
        }
        return true;
      }),
    [allFolders, collapsedTree],
  );

  const toggleTreeFolder = (path: string) => {
    setCollapsedTree((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  /* Documents directly inside the current folder. */
  const visibleActive = filtered.filter((p) => (p.folder ?? "") === currentFolder);
  const visibleArchived = archivedProjects.filter((p) => (p.folder ?? "") === currentFolder);

  const docsInFolder = (folder: string) =>
    [...projects, ...archivedProjects].filter(
      (p) => p.folder === folder || (p.folder ?? "").startsWith(`${folder}/`),
    ).length;

  /** Folder icon, count and subtitle — built-in folders behave like any other folder. */
  const folderIcon = (folder: string): IconName => {
    if (folder === FOLDER_TEMPLATES) return "layout";
    if (folder === FOLDER_TRASH) return "trash";
    if (folder === FOLDER_IMPORTED) return "download";
    return "folder";
  };

  const folderCount = (folder: string): number => {
    if (folder === FOLDER_TEMPLATES) return templates.length;
    if (folder === FOLDER_TRASH) return trashProjects.length;
    return docsInFolder(folder);
  };

  const folderSubtitle = (folder: string): string => {
    if (folder === FOLDER_TEMPLATES) {
      return templates.length === 1
        ? t("catalogue.template-count-one", { count: templates.length })
        : t("catalogue.template-count", { count: templates.length });
    }
    const count = folderCount(folder);
    const label = count === 1 ? t("catalogue.doc-count-one", { count }) : t("catalogue.doc-count", { count });
    return folder.includes("/") ? `${label} · ${folder}` : label;
  };

  const breadcrumbSegments = currentFolder ? currentFolder.split("/") : [];

  /* ------------------------------ navigation ----------------------------- */

  const openFolder = (path: string) => {
    setCurrentFolder(path);
    if (path === FOLDER_TRASH) void loadTrash();
    if (path === FOLDER_TEMPLATES && templates.length === 0) void loadTemplates();
  };

  const parentOf = (path: string) => folderParent(path);

  const onNewFolder = async () => {
    const name = window.prompt(t("catalogue.new-folder-prompt"));
    if (!name || !name.trim()) return;
    const typed = name.trim().replace(/\\/g, "/");
    const path = !isSystemFolder && currentFolder ? `${currentFolder}/${typed}` : typed;
    const ok = await createFolder(path);
    if (ok) await loadFolders();
  };

  const onRenameFolder = async (path: string) => {
    const currentName = path.split("/").pop() ?? path;
    const value = window.prompt(t("catalogue.rename-folder-prompt"), currentName);
    if (!value || !value.trim() || value.trim() === currentName) return;
    const parent = parentOf(path);
    const nextPath = parent ? `${parent}/${value.trim()}` : value.trim();
    const ok = await renameFolder(path, nextPath);
    if (ok) {
      if (currentFolder === path || currentFolder.startsWith(`${path}/`)) {
        setCurrentFolder(`${nextPath}${currentFolder.slice(path.length)}`);
      }
      await loadFolders();
    }
  };

  const onDeleteFolder = (path: string) => {
    const parent = parentOf(path);
    const displayName = path.split("/").pop() ?? path;
    requestConfirm(
      t("catalogue.delete-folder-confirm", { name: displayName }),
      () => {
        void (async () => {
          const ok = await deleteFolder(path);
          if (ok) {
            if (currentFolder === path || currentFolder.startsWith(`${path}/`)) setCurrentFolder(parent);
            await loadFolders();
            await loadTrash();
          }
        })();
      },
    );
  };

  /* ------------------------------- importing ----------------------------- */

  /** Target folder for regular imports: current folder, else the default Imported folder. */
  const importTargetFolder = () => (!isSystemFolder && currentFolder ? currentFolder : DEFAULT_IMPORT_FOLDER);

  /**
   * Import one or more files into a project in the current/default folder.
   */
  const onImportFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setImporting(true);
    try {
      const docFile = files.find((f) => !isImagePath(f.name)) ?? files[0];
      const name = docFile.name.replace(/\.[^.]+$/, "") || "Imported";
      const folder = importTargetFolder();
      const meta = await createProject({ name, folder });
      await importFile(meta.id, files, formatOfImportTarget(docFile.name));
      addToast(
        "success",
        files.length === 1
          ? t("catalogue.imported-one", { count: files.length, folder })
          : t("catalogue.imported", { count: files.length, folder }),
      );
      await loadProjects();
      void loadFolders();
      navigate(`/project/${meta.id}`);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("catalogue.import-failed"));
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  /**
   * Import a folder tree: preserve the folder structure in the catalogue and
   * create one document per directory group.
   */
  const onImportFolder = async (files: File[]) => {
    if (files.length === 0) return;
    setImporting(true);
    try {
      const groups = new Map<string, File[]>();
      for (const file of files) {
        const rawRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        const parts = rawRel.split("/").filter(Boolean);
        const dir = parts.slice(0, -1).join("/") || DEFAULT_IMPORT_FOLDER;
        const list = groups.get(dir) ?? [];
        list.push(file);
        groups.set(dir, list);
      }

      let created = 0;
      let firstMeta: ProjectMeta | null = null;
      for (const [folder, groupFiles] of groups) {
        const docFile = groupFiles.find((f) => !isImagePath(f.name)) ?? groupFiles[0];
        const folderName = folder.split("/").pop() || DEFAULT_IMPORT_FOLDER;
        const name = docFile.name.replace(/\.[^.]+$/, "") || folderName;
        const meta = await createProject({ name, folder });
        await importFile(meta.id, groupFiles, formatOfImportTarget(docFile.name));
        created++;
        if (!firstMeta) firstMeta = meta;
      }
      await loadProjects();
      await loadFolders();
      addToast("success", t("catalogue.imported-folder", { count: created }));
      if (created === 1 && firstMeta) navigate(`/project/${firstMeta.id}`);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("catalogue.import-folder-failed"));
    } finally {
      setImporting(false);
      if (folderInputRef.current) folderInputRef.current.value = "";
    }
  };

  const cloudLabel = cloudStatus
    ? cloudStatus.configured
      ? t("catalogue.cloud-configured", { provider: cloudStatus.provider, location: cloudStatus.location })
      : t("catalogue.cloud-not-configured")
    : t("catalogue.cloud-loading");

  /** Delete button moves a document to Trash (reversible). */
  const removeProject = (project: ProjectMeta) => {
    requestConfirm(t("catalogue.trash-confirm", { name: project.name }), () => {
      void trashProject(project.id);
    });
  };

  const onPermanentDelete = (project: ProjectMeta) => {
    requestConfirm(t("catalogue.delete-confirm", { name: project.name }), () => {
      void deleteProject(project.id);
    });
  };

  const onUseTemplate = async (tpl: TemplateInfo) => {
    setCreatingTemplate(tpl.id);
    try {
      const meta = await createProject({ name: tpl.name, templateId: tpl.id });
      await loadProjects();
      addToast("success", t("catalogue.created-from-template", { name: meta.name, template: tpl.name }));
      navigate(`/project/${meta.id}`);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("catalogue.template-create-failed"));
    } finally {
      setCreatingTemplate(null);
    }
  };

  const openContextMenu = (project: ProjectMeta, x: number, y: number) => {
    setCtxMenu({ project, x, y, variant: "normal" });
  };

  const openPreview = (title: string, html: string) => setPreview({ title, html });

  /* Folders shown in the current location (cards in grid view, rows in the explorer list). */
  const folderItems: FolderCardProps[] = [];
  if (!isSystemFolder) {
    for (const folder of childFolders) {
      const builtIn = isBuiltInFolder(folder);
      folderItems.push({
        icon: folderIcon(folder),
        name: folder.split("/").pop() ?? folder,
        path: folder,
        subtitle: folderSubtitle(folder),
        onOpen: () => openFolder(folder),
        onRename: builtIn ? undefined : () => void onRenameFolder(folder),
        onDelete: builtIn ? undefined : () => onDeleteFolder(folder),
      });
    }
  }

  const renderList = (items: ProjectMeta[], archived: boolean) =>
    view === "table" ? (
      <div className="table-scroll">
        <table className="project-table fs-table">
          <thead>
            <tr>
              <th>{t("catalogue.col-name")}</th>
              <th>{t("catalogue.col-type")}</th>
              <th>{t("catalogue.col-words")}</th>
              <th>{t("catalogue.col-modified")}</th>
              <th>{t("catalogue.col-actions")}</th>
            </tr>
          </thead>
          <tbody>
            {!archived &&
              folderItems.map((folder) => (
                <FolderTableRow
                  key={`folder-${folder.path ?? folder.name}`}
                  icon={folder.icon}
                  name={folder.name}
                  subtitle={folder.subtitle}
                  path={folder.path}
                  onOpen={folder.onOpen}
                  onRename={folder.onRename}
                  onDelete={folder.onDelete}
                />
              ))}
            {items.map((p) => (
              <ProjectTableRow
                key={p.id}
                project={p}
                archived={archived}
                onRemove={(pr) => removeProject(pr)}
                onContextMenu={openContextMenu}
                onPreview={openPreview}
              />
            ))}
          </tbody>
        </table>
      </div>
    ) : (
      <div className="card-grid">
        {items.map((p) => (
          <ProjectCard
            key={p.id}
            project={p}
            archived={archived}
            onRemove={(pr) => removeProject(pr)}
            onContextMenu={openContextMenu}
            onPreview={openPreview}
          />
        ))}
      </div>
    );

  const renderFolderCards = () => (
    <div className="card-grid folder-grid">
      {folderItems.map((folder) => (
        <FolderCard key={`folder-${folder.path ?? folder.name}`} {...folder} />
      ))}
    </div>
  );

  return (
    <div className="catalogue">
      <div className="toolbar">
        <div className="toolbar-group">
          <button className="btn btn-primary" onClick={() => setNewOpen(true)}>
            {t("catalogue.new-project")}
          </button>
          <button className="btn" onClick={() => fileInputRef.current?.click()} disabled={importing}>
            <Icon name="file-plus" size={14} />
            {importing ? t("catalogue.importing") : t("cv.import")}
          </button>
          <button
            className="btn"
            onClick={() => setBundleOpen(true)}
            title={t("bundle.toolbar-title")}
          >
            <Icon name="download" size={14} />
            {t("bundle.toolbar-btn")}
          </button>
          {clipboardDocId && (
            <button
              className="btn"
              onClick={() => void pasteDocument(isSystemFolder ? null : currentFolder || null)}
              title={t("catalogue.paste-title")}
            >
              <Icon name="clipboard" size={14} />
              {t("catalogue.paste")}
            </button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            hidden
            multiple
            accept=".pdf,.md,.markdown,.tex,.html,.htm,image/*"
            onChange={(e) => {
              const files = e.target.files ? [...e.target.files] : [];
              if (files.length > 0) void onImportFiles(files);
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            hidden
            multiple
            {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
            onChange={(e) => {
              const files = e.target.files ? [...e.target.files] : [];
              if (files.length > 0) void onImportFolder(files);
            }}
          />
        </div>
        <div className="toolbar-group toolbar-group-wide">
          <input
            className="catalogue-search"
            type="search"
            placeholder={t("catalogue.search-placeholder")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={t("catalogue.search-aria")}
          />
          <select value={sort} onChange={(e) => setSort(e.target.value as SortMode)} aria-label={t("catalogue.sort-aria")}>
            <option value="updated">{t("catalogue.sort-updated")}</option>
            <option value="name">{t("catalogue.sort-name")}</option>
            <option value="words">{t("catalogue.sort-words")}</option>
          </select>
          <div className="view-toggle" role="group" aria-label={t("catalogue.view-aria")}>
            <button
              className={`btn btn-sm ${view === "table" ? "btn-active" : ""}`}
              onClick={() => setView("table")}
              title={t("catalogue.list-view")}
              aria-label={t("catalogue.list-view")}
              aria-pressed={view === "table"}
            >
              <Icon name="list" size={15} />
            </button>
            <button
              className={`btn btn-sm ${view === "cards" ? "btn-active" : ""}`}
              onClick={() => setView("cards")}
              title={t("catalogue.grid-view")}
              aria-label={t("catalogue.grid-view")}
              aria-pressed={view === "cards"}
            >
              <Icon name="grid" size={15} />
            </button>
          </div>
        </div>
        <div className="toolbar-group">
          <label className="toggle">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            {t("catalogue.show-archived")}
          </label>
          <button className="btn btn-sm" onClick={() => setActivityOpen(true)} title={t("catalogue.activity-title")}>
            {t("catalogue.activity")}
          </button>
          <button className="chip chip-button" onClick={() => openSettings()} title={cloudLabel}>
            <Icon name="cloud" size={14} />
            {t("catalogue.cloud")}
          </button>
        </div>
      </div>

      <div className="fs-layout">
        <aside className="fs-sidebar" aria-label={t("catalogue.folder-explorer")}>
          <div className="fs-sidebar-head">
            <span className="fs-sidebar-title">{t("catalogue.explorer")}</span>
          </div>
          <nav className="fs-tree" role="tree" aria-label={t("catalogue.folder-tree")}>
            <button
              type="button"
              role="treeitem"
              aria-selected={currentFolder === ""}
              aria-label={t("catalogue.root-folder")}
              className={`fs-tree-item ${currentFolder === "" ? "fs-tree-item-active" : ""}`}
              onClick={() => openFolder("")}
            >
              <Icon name="folder" size={15} />
              <span className="fs-tree-label">{t("catalogue.documents")}</span>
              <span className="fs-tree-count">{projects.length}</span>
            </button>
            <div className="fs-tree-heading">
              <span>{t("catalogue.folders")}</span>
              {!isSystemFolder && (
                <button
                  type="button"
                  className="icon-btn fs-tree-add"
                  onClick={() => void onNewFolder()}
                  title={t("catalogue.new-folder")}
                  aria-label={t("catalogue.new-folder-aria")}
                >
                  <Icon name="plus" size={13} />
                </button>
              )}
            </div>
            {sidebarFolders.map((folder) => {
              const name = folder.split("/").pop() ?? folder;
              const depth = folder.split("/").length - 1;
              const hasChildren = allFolders.some((f) => f.startsWith(`${folder}/`));
              const collapsed = collapsedTree.has(folder);
              return (
                <div key={folder} className="fs-tree-branch" style={{ paddingLeft: `${depth * 12}px` }}>
                  {hasChildren ? (
                    <button
                      type="button"
                      className="fs-tree-toggle"
                      onClick={() => toggleTreeFolder(folder)}
                      aria-label={collapsed ? t("catalogue.expand-folder", { folder }) : t("catalogue.collapse-folder", { folder })}
                      title={collapsed ? t("catalogue.expand") : t("catalogue.collapse")}
                    >
                      <Icon name={collapsed ? "chevron-right" : "chevron-down"} size={11} />
                    </button>
                  ) : (
                    <span className="fs-tree-toggle-spacer" aria-hidden="true" />
                  )}
                  <button
                    type="button"
                    role="treeitem"
                    aria-selected={currentFolder === folder}
                    aria-label={t("catalogue.open-folder", { folder })}
                    className={`fs-tree-item ${currentFolder === folder ? "fs-tree-item-active" : ""}`}
                    onClick={() => openFolder(folder)}
                    title={folder}
                  >
                    <Icon name={folderIcon(folder)} size={14} />
                    <span className="fs-tree-label">{name}</span>
                    <span className="fs-tree-count">{folderCount(folder)}</span>
                  </button>
                </div>
              );
            })}
          </nav>
        </aside>

        <div className="fs-main">
      {/* File-system navigation: breadcrumb + folder actions */}
      <div className="fs-bar" role="navigation" aria-label={t("catalogue.folder-navigation")}>
        <div className="breadcrumb">
          <button className="crumb" onClick={() => setCurrentFolder("")}>
            <Icon name="folder" size={14} />
            {t("catalogue.documents")}
          </button>
          {breadcrumbSegments.map((segment, index) => {
            const path = breadcrumbSegments.slice(0, index + 1).join("/");
            const last = index === breadcrumbSegments.length - 1;
            const icon: IconName = folderIcon(path);
            return (
              <Fragment key={path}>
                <span className="crumb-sep" aria-hidden="true">
                  /
                </span>
                <button
                  className={`crumb ${last ? "crumb-current" : ""}`}
                  onClick={() => setCurrentFolder(path)}
                  aria-current={last ? "page" : undefined}
                >
                  <Icon name={icon} size={14} />
                  {segment}
                </button>
              </Fragment>
            );
          })}
        </div>
        {!isSystemFolder && (
          <div className="fs-actions">
            <button className="btn btn-sm" onClick={() => void onNewFolder()}>
              {t("catalogue.new-folder-btn")}
            </button>
            <button className="btn btn-sm" onClick={() => folderInputRef.current?.click()} disabled={importing}>
              <Icon name="folder" size={14} />
              {t("catalogue.import-folder")}
            </button>
          </div>
        )}
      </div>

      {isTemplates && (
        <section className="templates-view" aria-label={t("catalogue.templates-aria")}>
          <div className="templates-view-head">
            <h2>{t("catalogue.templates-title")}</h2>
            <p className="muted">{t("catalogue.templates-desc")}</p>
          </div>
          <div className="card-grid">
            {templates.map((tpl) => (
              <div key={tpl.id} className="card template-card">
                {tpl.accent && (
                  <span className="template-swatch" style={{ background: tpl.accent }} aria-hidden="true" />
                )}
                <PreviewThumb
                  cacheKey={`template:${tpl.id}`}
                  title={tpl.name}
                  load={() =>
                    loadPreview(`template:${tpl.id}`, async () => {
                      if (typeof previewApi.getTemplate !== "function") throw new Error(t("catalogue.preview-unavailable"));
                      const detail = await previewApi.getTemplate(tpl.id);
                      return detail?.content ?? "";
                    })
                  }
                  onPreview={(html) => openPreview(tpl.name, html)}
                />
                <div className="template-card-head">
                  <h3 className="project-card-title">{tpl.name}</h3>
                  <div className="project-card-badges">
                    <span className="badge">{formatBadge(tpl.format)}</span>
                    <span className="badge badge-muted">{tpl.style}</span>
                    {(tpl.tags ?? []).includes("popular") && (
                      <span className="badge badge-star badge-with-icon">
                        <Icon name="star-filled" size={10} />
                        {t("catalogue.popular")}
                      </span>
                    )}
                  </div>
                </div>
                <p className="template-card-desc">{tpl.description}</p>
                {(tpl.tags ?? []).length > 0 && (
                  <div className="chips project-card-tags">
                    {tpl.tags!.slice(0, 5).map((tag) => (
                      <span key={tag} className="chip-static tag-chip">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
                <div className="project-card-actions">
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() => void onUseTemplate(tpl)}
                    disabled={creatingTemplate === tpl.id}
                  >
                    <Icon name="plus" size={13} />
                    {creatingTemplate === tpl.id ? t("catalogue.creating") : t("catalogue.use-template")}
                  </button>
                </div>
              </div>
            ))}
            {templates.length === 0 && <p className="empty-hint">{t("catalogue.no-templates")}</p>}
          </div>
        </section>
      )}

      {isTrash && (
        <section className="trash-view" aria-label={t("catalogue.trash-aria")}>
          <div className="templates-view-head">
            <h2>{t("catalogue.trash-title")}</h2>
            <p className="muted">{t("catalogue.trash-desc")}</p>
          </div>
          {trashProjects.length === 0 ? (
            <p className="empty-hint">{t("catalogue.trash-empty")}</p>
          ) : (
            <div className="card-grid">
              {trashProjects.map((p) => (
                <div
                  key={p.id}
                  className="card project-card card-archived"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setCtxMenu({ project: p, x: e.clientX, y: e.clientY, variant: "trash" });
                  }}
                >
                  <PreviewThumb
                    cacheKey={projectPreviewKey(p)}
                    title={p.name}
                    load={projectPreviewLoader(p)}
                    onPreview={(html) => openPreview(p.name, html)}
                  />
                  <div className="project-card-main">
                    <h3 className="project-card-title">{p.name}</h3>
                    <div className="project-card-badges">
                      <span className="badge">{formatBadge(p.format)}</span>
                      {p.folder && (
                        <span className="badge badge-muted badge-with-icon">
                          <Icon name="folder" size={11} />
                          {p.folder}
                        </span>
                      )}
                    </div>
                    <p className="project-card-updated">
                      {t("catalogue.deleted", { time: p.trashedAt ? relativeTime(p.trashedAt) : t("catalogue.deleted-recently") })}
                    </p>
                  </div>
                  <div className="project-card-actions">
                    <button className="btn btn-sm" onClick={() => void restoreProject(p.id)}>
                      {t("common.restore")}
                    </button>
                    <button className="btn btn-sm btn-danger" onClick={() => onPermanentDelete(p)}>
                      {t("catalogue.delete-forever")}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {!isSystemFolder && (
        <>
          {view === "cards" && renderFolderCards()}

          {currentFolder === "" && projects.length === 0 && folders.length === 0 && !showArchived && (
            <div className="catalogue-empty">
              <Logo size={40} />
              <h2>{t("catalogue.empty-title")}</h2>
              <p>{t("catalogue.empty-desc")}</p>
              <div className="toolbar-group">
                <button className="btn btn-primary" onClick={() => setNewOpen(true)}>
                  {t("catalogue.create-document")}
                </button>
                <button className="btn" onClick={() => fileInputRef.current?.click()} disabled={importing}>
                  {importing ? t("catalogue.importing") : t("catalogue.import-document")}
                </button>
              </div>
            </div>
          )}

          {query.trim() && visibleActive.length === 0 && visibleArchived.length === 0 && (
            <p className="empty-hint">{t("catalogue.no-match", { query })}</p>
          )}

          {projects.length > 0 &&
            !query.trim() &&
            currentFolder !== "" &&
            childFolders.length === 0 &&
            visibleActive.length === 0 &&
            visibleArchived.length === 0 && (
              <p className="empty-hint">{t("catalogue.folder-empty")}</p>
            )}

          {!showArchived && (visibleActive.length > 0 || (view === "table" && folderItems.length > 0)) && (
            <>
              {renderList(visibleActive, false)}
              <p className="catalogue-count">
                {t("catalogue.showing", { shown: visibleActive.length, total: projects.length })}
                {view === "table" && folderItems.length > 0
                  ? folderItems.length === 1
                    ? t("catalogue.showing-folders-one", { count: folderItems.length })
                    : t("catalogue.showing-folders", { count: folderItems.length })
                  : ""}
                .
              </p>
            </>
          )}

          {showArchived && (
            <section className="archived-section">
              <h2 className="section-title">{t("catalogue.archived-title")}</h2>
              {visibleArchived.length === 0 ? (
                <p className="empty-hint">{t("catalogue.nothing-archived")}</p>
              ) : (
                renderList(visibleArchived, true)
              )}
            </section>
          )}
        </>
      )}

        </div>
      </div>

      {newOpen && (
        <NewProjectDialog
          onClose={() => setNewOpen(false)}
          folder={!isSystemFolder && currentFolder ? currentFolder : null}
        />
      )}
      {preview && <PreviewModal title={preview.title} html={preview.html} onClose={() => setPreview(null)} />}
      {activityOpen && <ActivityPanel onClose={() => setActivityOpen(false)} />}
      {bundleOpen && <BundleDialog onClose={() => setBundleOpen(false)} />}
      {ctxMenu && (
        <DocumentContextMenu
          project={ctxMenu.project}
          x={ctxMenu.x}
          y={ctxMenu.y}
          variant={ctxMenu.variant}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </div>
  );
}
