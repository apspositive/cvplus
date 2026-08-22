import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { ProjectMeta } from "@cvgood/shared";
import { Logo } from "@cvgood/ui";
import NewProjectDialog from "./NewProjectDialog";
import ExportMenu from "./ExportMenu";
import ActivityPanel from "./ActivityPanel";
import { useStore } from "../store/useStore";
import { createProject, exportProject, formatOfImportTarget, importFile, isImagePath } from "../api/client";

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
  const [view, setView] = useState<ViewMode>("cards");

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
}

function ProjectCard({ project, archived, onRemove }: ProjectCardProps) {
  const navigate = useNavigate();
  const updateMeta = useStore((s) => s.updateMeta);
  const cloudPush = useStore((s) => s.cloudPush);

  const archive = () => {
    void updateMeta(project.id, { archived: !project.archived });
  };

  const stats = project.stats;
  return (
    <div className={`card project-card ${archived ? "card-archived" : ""}`}>
      <div className="project-card-main" onClick={() => navigate(`/project/${project.id}`)}>
        <h3 className="project-card-title">{project.name}</h3>
        <div className="project-card-badges">
          <span className="badge">{formatBadge(project.format)}</span>
          {archived && <span className="badge badge-muted">archived</span>}
        </div>
        {stats ? (
          <p className="project-card-stats">
            {stats.words.toLocaleString()} words · {stats.sections} sections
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
        <p className="project-card-updated">Updated {relativeTime(project.updatedAt)}</p>
      </div>
      <div className="project-card-actions">
        <button className="btn btn-sm" onClick={() => navigate(`/project/${project.id}`)}>
          Open
        </button>
        <ExportMenu projectId={project.id} />
        <button
          className="btn btn-sm"
          onClick={() => void cloudPush(project.id)}
          title="Push to cloud"
        >
          ☁ Push
        </button>
        <button className="btn btn-sm" onClick={archive}>
          {project.archived ? "Restore" : "Archive"}
        </button>
        <button className="btn btn-sm btn-danger" onClick={() => onRemove(project)}>
          Delete
        </button>
      </div>
    </div>
  );
}

/** Overleaf-style table row: Title | Format | Words | Last modified | Actions. */
function ProjectTableRow({ project, archived, onRemove }: ProjectCardProps) {
  const navigate = useNavigate();
  const updateMeta = useStore((s) => s.updateMeta);
  const cloudPush = useStore((s) => s.cloudPush);

  return (
    <tr className="project-table-row">
      <td>
        <a className="table-title" onClick={() => navigate(`/project/${project.id}`)}>
          {project.name}
        </a>
      </td>
      <td>
        <span className="badge">{formatBadge(project.format)}</span>
        {archived && <span className="badge badge-muted">archived</span>}
        {(project.tags?.length ?? 0) > 0 && (
          <span className="table-tags muted">{(project.tags ?? []).slice(0, 4).join(" · ")}</span>
        )}
      </td>
      <td className="muted">{project.stats?.words.toLocaleString() ?? "—"}</td>
      <td className="muted table-updated">{relativeTime(project.updatedAt)}</td>
      <td>
        <div className="table-actions">
          <button className="btn btn-sm" onClick={() => exportProject(project.id, "pdf")} title="Export PDF">
            PDF
          </button>
          <button className="btn btn-sm" onClick={() => exportProject(project.id, "zip")} title="Download ZIP">
            ZIP
          </button>
          <button className="btn btn-sm" onClick={() => void cloudPush(project.id)} title="Push to cloud">
            ☁
          </button>
          <button className="btn btn-sm" onClick={() => void updateMeta(project.id, { archived: !project.archived })}>
            {project.archived ? "Restore" : "Archive"}
          </button>
          <button className="btn btn-sm btn-danger" onClick={() => onRemove(project)}>
            Delete
          </button>
        </div>
      </td>
    </tr>
  );
}

/** Page at "/" — project catalogue with search, sort, view toggle, import/archive/export/cloud. */
export default function CatalogueView() {
  const navigate = useNavigate();
  const projects = useStore((s) => s.projects);
  const archivedProjects = useStore((s) => s.archivedProjects);
  const loadProjects = useStore((s) => s.loadProjects);
  const cloudStatus = useStore((s) => s.cloudStatus);
  const loadCloudStatus = useStore((s) => s.loadCloudStatus);
  const openSettings = useStore((s) => s.openSettings);
  const addToast = useStore((s) => s.addToast);
  const deleteProject = useStore((s) => s.deleteProject);
  const requestConfirm = useStore((s) => s.requestConfirm);
  const [newOpen, setNewOpen] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [importing, setImporting] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { query, setQuery, sort, setSort, view, setView, filtered } = useCatalogueFilters(projects);

  useEffect(() => {
    void loadProjects();
    void loadCloudStatus();
  }, [loadProjects, loadCloudStatus]);

  /**
   * Import one or more files into a fresh project: images become dependency
   * files (images/), the first document drives the main file.
   */
  const onImportFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setImporting(true);
    try {
      // Name the project after the first document (skip leading images).
      const docFile = files.find((f) => !isImagePath(f.name)) ?? files[0];
      const name = docFile.name.replace(/\.[^.]+$/, "") || "Imported";
      const meta = await createProject({ name });
      await importFile(meta.id, files, formatOfImportTarget(docFile.name));
      addToast("success", `Imported ${files.length} file${files.length > 1 ? "s" : ""}`);
      await loadProjects();
      navigate(`/project/${meta.id}`);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : "Failed to import files");
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const cloudLabel = cloudStatus
    ? cloudStatus.configured
      ? `Cloud: ${cloudStatus.provider} · ${cloudStatus.location}`
      : "Cloud: not configured"
    : "Cloud: …";

  /**
   * Delete a project and then select the next available one (Overleaf-style
   * project switcher): the project that takes the deleted one's place in the
   * current list, else the first remaining project. When nothing is left the
   * empty state takes over and offers create/import. The deleted project is
   * never re-selected, even if the list has not refreshed yet.
   */
  const removeProject = (project: ProjectMeta, siblings: ProjectMeta[]) => {
    requestConfirm(`Delete project "${project.name}"? This cannot be undone.`, () => {
      void (async () => {
        const idx = siblings.findIndex((p) => p.id === project.id);
        const preferred = idx >= 0 ? siblings[idx + 1]?.id ?? siblings[idx - 1]?.id : undefined;
        await deleteProject(project.id);
        const state = useStore.getState();
        const remaining = state.projects;
        const remainingArchived = state.archivedProjects;
        const pool = project.archived ? remainingArchived : remaining;
        const next = [pool.find((p) => p.id === preferred), pool[0], remaining[0], remainingArchived[0]].find(
          (p) => p && p.id !== project.id,
        );
        if (next) navigate(`/project/${next.id}`);
      })();
    });
  };

  const renderList = (items: ProjectMeta[], archived: boolean) =>
    view === "table" ? (
      <div className="table-scroll">
        <table className="project-table">
          <thead>
            <tr>
              <th>Title</th>
              <th>Format</th>
              <th>Words</th>
              <th>Last modified</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((p) => (
              <ProjectTableRow key={p.id} project={p} archived={archived} onRemove={(pr) => removeProject(pr, items)} />
            ))}
          </tbody>
        </table>
      </div>
    ) : (
      <div className="card-grid">
        {items.map((p) => (
          <ProjectCard key={p.id} project={p} archived={archived} onRemove={(pr) => removeProject(pr, items)} />
        ))}
      </div>
    );

  return (
    <div className="catalogue">
      <div className="toolbar">
        <div className="toolbar-group">
          <button className="btn btn-primary" onClick={() => setNewOpen(true)}>
            + New project
          </button>
          <button className="btn" onClick={() => fileInputRef.current?.click()} disabled={importing}>
            {importing ? "Importing…" : "Import"}
          </button>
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
        </div>
        <div className="toolbar-group toolbar-group-wide">
          <input
            className="catalogue-search"
            type="search"
            placeholder="Search projects…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search projects"
          />
          <select value={sort} onChange={(e) => setSort(e.target.value as SortMode)} aria-label="Sort projects">
            <option value="updated">Last modified</option>
            <option value="name">Title</option>
            <option value="words">Word count</option>
          </select>
          <div className="view-toggle" role="group" aria-label="View">
            <button
              className={`btn btn-sm ${view === "cards" ? "btn-active" : ""}`}
              onClick={() => setView("cards")}
              title="Card view"
            >
              ▦
            </button>
            <button
              className={`btn btn-sm ${view === "table" ? "btn-active" : ""}`}
              onClick={() => setView("table")}
              title="Table view"
            >
              ☰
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
            Show archived
          </label>
          <button className="btn btn-sm" onClick={() => setActivityOpen(true)} title="Global activity feed">
            Activity
          </button>
          <button className="chip" onClick={openSettings} title="Cloud settings">
            {cloudLabel}
          </button>
        </div>
      </div>

      {projects.length === 0 && !showArchived && (
        <div className="catalogue-empty">
          <Logo size={40} />
          <h2>No documents yet</h2>
          <p>Create a document or import a PDF / Markdown / LaTeX / HTML file to get started.</p>
          <div className="toolbar-group">
            <button className="btn btn-primary" onClick={() => setNewOpen(true)}>
              + Create document
            </button>
            <button className="btn" onClick={() => fileInputRef.current?.click()} disabled={importing}>
              {importing ? "Importing…" : "Import document"}
            </button>
          </div>
        </div>
      )}
      {projects.length > 0 && filtered.length === 0 && (
        <p className="empty-hint">No projects match "{query}".</p>
      )}

      {!showArchived && filtered.length > 0 && (
        <>
          {renderList(filtered, false)}
          <p className="catalogue-count">
            Showing {filtered.length} of {projects.length} projects.
          </p>
        </>
      )}

      {showArchived && (
        <section className="archived-section">
          <h2 className="section-title">Archived</h2>
          {archivedProjects.length === 0 ? (
            <p className="empty-hint">Nothing archived.</p>
          ) : (
            renderList(archivedProjects, true)
          )}
        </section>
      )}

      {newOpen && <NewProjectDialog onClose={() => setNewOpen(false)} />}
      {activityOpen && <ActivityPanel onClose={() => setActivityOpen(false)} />}
    </div>
  );
}
