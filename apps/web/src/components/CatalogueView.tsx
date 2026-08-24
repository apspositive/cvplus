import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { ProjectMeta, SalaryExpectation } from "@cvgood/shared";
import { Logo } from "@cvgood/ui";
import NewProjectDialog from "./NewProjectDialog";
import ExportMenu from "./ExportMenu";
import ActivityPanel from "./ActivityPanel";
import { SalaryExpectationModal } from "./PublishBar";
import { useStore } from "../store/useStore";
import { createProject, exportProject, formatOfImportTarget, importFile, isImagePath, LABEL_COLORS, type LabelColor } from "../api/client";
import { t } from "../i18n";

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

/* Star rating 1..5 — an independent personal ranking (the color label below
   is a separate user choice). Hovering previews the rating (stars fill up to
   the hovered star); a click sets exactly that value. A small ✕ appears next
   to the stars once rated — that's the only way to clear (clicking the
   current star never silently clears it). Filled stars are gold (`.star-on`). */
function StarRating({ project, compact = false }: { project: ProjectMeta; compact?: boolean }) {
  const updateMeta = useStore((s) => s.updateMeta);
  const rating = project.rating ?? null;
  const [hover, setHover] = useState<number | null>(null);
  /* Live preview on hover; otherwise the committed rating. */
  const shown = hover ?? rating ?? 0;
  const set = (value: number | null) => (e: React.MouseEvent) => {
    e.stopPropagation(); // the card/title area is a navigation target
    void updateMeta(project.id, { rating: value });
  };
  return (
    <span
      className={`star-rating ${compact ? "star-rating-compact" : ""}`}
      role="group"
      aria-label={t("Document rating")}
      onMouseLeave={() => setHover(null)}
    >
      {[1, 2, 3, 4, 5].map((i) => (
        <button
          key={i}
          type="button"
          className={`star ${i <= shown ? "star-on" : ""}`}
          onClick={set(i)}
          onMouseEnter={() => setHover(i)}
          aria-label={t("Rate {n} of 5", { n: i })}
          aria-pressed={i <= (rating ?? 0)}
          title={t("Rate {n} of 5", { n: i })}
        >
          ★
        </button>
      ))}
      {rating != null && (
        <button
          type="button"
          className="star-clear"
          onClick={set(null)}
          aria-label={t("Clear rating")}
          title={t("Clear rating")}
        >
          ✕
        </button>
      )}
    </span>
  );
}

/* Color label picker — a separate, user-picked tile color (not derived from
   the rating). The footer swatch opens a "revolver": a transparent ring of
   chambers centered on the trigger button — the 6 palette colors plus a
   "no color" (transparent) chamber. The ring spins open with a scale-in
   animation; picking the active color again — or the empty chamber — clears
   the label. The chosen color tints the whole card. */
function ColorLabel({ project }: { project: ProjectMeta }) {
  const updateMeta = useStore((s) => s.updateMeta);
  const [open, setOpen] = useState(false);
  const color = project.color ?? null;
  const pick = (c: LabelColor | null) => {
    setOpen(false);
    void updateMeta(project.id, { color: c });
  };
  // Revolver chambers are evenly spaced around the button: one per palette
  // color plus one "no color" (transparent) chamber.
  const chambers = LABEL_COLORS.length + 1;
  const angle = (i: number) => `${(i / chambers) * 360}deg`;
  return (
    <span className="color-label-wrap">
      <button
        type="button"
        className={`color-label ${color ? `label-${color}` : ""}`}
        onClick={() => setOpen((v) => !v)}
        aria-label={color ? t("Remove color label") : t("Add a color label")}
        aria-haspopup="menu"
        aria-expanded={open}
        title={color ? t("Remove color label") : t("Add a color label")}
      />
      {open && (
        <>
          <div className="menu-backdrop" onClick={() => setOpen(false)} />
          <div className="color-label-revolver" role="menu" aria-label={t("Color label")}>
            {LABEL_COLORS.map((c, i) => (
              <button
                key={c}
                type="button"
                className={`color-option ${color === c ? "color-option-active" : ""}`}
                style={{ "--angle": angle(i), "--i": i } as React.CSSProperties}
                onClick={(e) => {
                  e.stopPropagation(); // the card/title area is a navigation target
                  pick(color === c ? null : c);
                }}
                aria-label={c}
                title={c}
              >
                <span className={`color-swatch label-${c}`} />
              </button>
            ))}
            {/* No color: the transparent chamber — click to clear the label. */}
            <button
              type="button"
              className={`color-option ${color === null ? "color-option-active" : ""}`}
              style={{ "--angle": angle(LABEL_COLORS.length), "--i": LABEL_COLORS.length } as React.CSSProperties}
              onClick={(e) => {
                e.stopPropagation();
                pick(null);
              }}
              aria-label={t("Remove color label")}
              title={t("Remove color label")}
            >
              <span className="color-swatch color-swatch-empty" />
            </button>
          </div>
        </>
      )}
    </span>
  );
}

/* Publish / unpublish control for the catalogue tiles — publishing freezes the
   CV as a searchable HR snapshot (salary expectations are mandatory). Only the
   owner sees it; the state comes straight from the project meta, so every tile
   stays independent (no shared store field). */
function TilePublish({ project }: { project: ProjectMeta }) {
  const user = useStore((s) => s.user);
  const [open, setOpen] = useState(false);
  if (!user || project.ownerId !== user.id) return null;
  const published = project.published === true;
  const confirmPublish = (salary: SalaryExpectation) => {
    setOpen(false);
    void useStore.getState().publishProject(project.id, salary);
  };
  const confirmUnpublish = () => {
    void useStore.getState().unpublishProject(project.id);
  };
  return (
    <>
      {published ? (
        <button
          className="btn btn-sm"
          onClick={confirmUnpublish}
          title="Unpublish — remove from HR search"
        >
          {t("Unpublish")}
        </button>
      ) : (
        <button
          className="btn btn-sm btn-primary"
          onClick={() => setOpen(true)}
          title="Publish — make searchable by HRs (salary expectations are required)"
        >
          {t("Publish")}
        </button>
      )}
      {open && <SalaryExpectationModal onClose={() => setOpen(false)} onSubmit={confirmPublish} />}
    </>
  );
}

function ProjectCard({ project, archived, onRemove }: ProjectCardProps) {
  const navigate = useNavigate();
  const updateMeta = useStore((s) => s.updateMeta);

  const archive = () => {
    void updateMeta(project.id, { archived: !project.archived });
  };

  const stats = project.stats;
  const labelCls = project.color ? `label-${project.color}` : "";
  return (
    <div className={`card project-card ${archived ? "card-archived" : ""} ${labelCls}`}>
      <div className="project-card-main" onClick={() => navigate(`/project/${project.id}`)}>
        <h3 className="project-card-title">{project.name}</h3>
        <div className="project-card-badges">
          {archived && <span className="badge badge-muted">{t("archived")}</span>}
        </div>
        {stats ? (
          <p className="project-card-stats">
            {t("{words} words · {sections} sections", { words: stats.words.toLocaleString(), sections: stats.sections })}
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
        <p className="project-card-updated">{t("Updated {time}", { time: relativeTime(project.updatedAt) })}</p>
      </div>
      <div className="project-card-actions">
        <ExportMenu projectId={project.id} />
        <TilePublish project={project} />
        <button className="btn btn-sm" onClick={archive}>
          {project.archived ? t("Restore") : t("Archive")}
        </button>
        <button className="btn btn-sm btn-danger" onClick={() => onRemove(project)}>
          {t("Delete")}
        </button>
      </div>
      {/* Rating footer: stars bottom-left, the color-label picker bottom-right. */}
      <div className="project-card-footer">
        <StarRating project={project} />
        <ColorLabel project={project} />
      </div>
    </div>
  );
}

/** Overleaf-style table row: Title | Format | Words | Last modified | Actions. */
function ProjectTableRow({ project, archived, onRemove }: ProjectCardProps) {
  const navigate = useNavigate();
  const updateMeta = useStore((s) => s.updateMeta);

  return (
    <tr className="project-table-row">
      <td>
        <a className="table-title" onClick={() => navigate(`/project/${project.id}`)}>
          {project.name}
        </a>
      </td>
      <td>
        <span className="badge">{formatBadge(project.format)}</span>
        {archived && <span className="badge badge-muted">{t("archived")}</span>}
        {(project.tags?.length ?? 0) > 0 && (
          <span className="table-tags muted">{(project.tags ?? []).slice(0, 4).join(" · ")}</span>
        )}
      </td>
      <td className="muted">{project.stats?.words.toLocaleString() ?? "—"}</td>
      <td className="muted table-updated">{relativeTime(project.updatedAt)}</td>
      <td>
        <div className="table-rating">
          <StarRating project={project} compact />
          <ColorLabel project={project} />
        </div>
      </td>
      <td>
        <div className="table-actions">
          <button className="btn btn-sm" onClick={() => exportProject(project.id, "pdf")} title={t("Export PDF")}>
            PDF
          </button>
          <button className="btn btn-sm" onClick={() => exportProject(project.id, "zip")} title={t("Download ZIP")}>
            ZIP
          </button>
          <TilePublish project={project} />
          <button className="btn btn-sm" onClick={() => void updateMeta(project.id, { archived: !project.archived })}>
            {project.archived ? t("Restore") : t("Archive")}
          </button>
          <button className="btn btn-sm btn-danger" onClick={() => onRemove(project)}>
            {t("Delete")}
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
      addToast(
        "success",
        files.length > 1
          ? t("Imported {count} files", { count: files.length })
          : t("Imported {count} file", { count: files.length }),
      );
      await loadProjects();
      navigate(`/project/${meta.id}`);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("Failed to import files"));
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const cloudLabel = cloudStatus
    ? cloudStatus.configured
      ? t("Cloud: {status}", { status: `${cloudStatus.provider} · ${cloudStatus.location}` })
      : t("Cloud: not configured")
    : t("Cloud: …");

  /**
   * Delete a project and stay on the catalogue (the list re-renders; when
   * nothing is left the empty state offers create/import).
   */
  const removeProject = (project: ProjectMeta) => {
    requestConfirm(t('Delete project "{name}"? This cannot be undone.', { name: project.name }), () => {
      void deleteProject(project.id);
    });
  };

  const renderList = (items: ProjectMeta[], archived: boolean) =>
    view === "table" ? (
      <div className="table-scroll">
        <table className="project-table">
          <thead>
            <tr>
              <th>{t("Title")}</th>
              <th>{t("Format")}</th>
              <th>{t("Words")}</th>
              <th>{t("Last modified")}</th>
              <th>{t("Rating")}</th>
              <th>{t("Actions")}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((p) => (
              <ProjectTableRow key={p.id} project={p} archived={archived} onRemove={removeProject} />
            ))}
          </tbody>
        </table>
      </div>
    ) : (
      <div className="card-grid">
        {items.map((p) => (
          <ProjectCard key={p.id} project={p} archived={archived} onRemove={removeProject} />
        ))}
      </div>
    );

  return (
    <div className="catalogue">
      <div className="toolbar">
        <div className="toolbar-group">
          <button className="btn btn-primary" onClick={() => setNewOpen(true)}>
            {t("+ New project")}
          </button>
          <button className="btn" onClick={() => fileInputRef.current?.click()} disabled={importing}>
            {importing ? t("Importing…") : t("Import")}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            hidden
            multiple
            accept=".pdf,.md,.markdown,.tex,.html,.htm,.json,image/*"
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
            placeholder={t("Search projects…")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={t("Search projects")}
          />
          <select value={sort} onChange={(e) => setSort(e.target.value as SortMode)} aria-label={t("Sort projects")}>
            <option value="updated">{t("Last modified")}</option>
            <option value="name">{t("Title")}</option>
            <option value="words">{t("Word count")}</option>
          </select>
          <div className="view-toggle" role="group" aria-label={t("View")}>
            <button
              className={`btn btn-sm ${view === "cards" ? "btn-active" : ""}`}
              onClick={() => setView("cards")}
              title={t("Card view")}
            >
              ▦
            </button>
            <button
              className={`btn btn-sm ${view === "table" ? "btn-active" : ""}`}
              onClick={() => setView("table")}
              title={t("Table view")}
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
            {t("Show archived")}
          </label>
          <button className="btn btn-sm" onClick={() => setActivityOpen(true)} title={t("Global activity feed")}>
            {t("Activity")}
          </button>
          <button className="chip" onClick={openSettings} title={t("Cloud settings")}>
            {cloudLabel}
          </button>
        </div>
      </div>

      {projects.length === 0 && !showArchived && (
        <div className="catalogue-empty">
          <Logo size={40} />
          <h2>{t("No documents yet")}</h2>
          <p>{t("Create a document or import a PDF / Markdown / LaTeX / HTML file to get started.")}</p>
          <div className="toolbar-group">
            <button className="btn btn-primary" onClick={() => setNewOpen(true)}>
              {t("+ Create document")}
            </button>
            <button className="btn" onClick={() => fileInputRef.current?.click()} disabled={importing}>
              {importing ? t("Importing…") : t("Import document")}
            </button>
          </div>
        </div>
      )}
      {projects.length > 0 && filtered.length === 0 && (
        <p className="empty-hint">{t('No projects match "{query}".', { query })}</p>
      )}

      {!showArchived && filtered.length > 0 && (
        <>
          {renderList(filtered, false)}
          <p className="catalogue-count">
            {t("Showing {shown} of {total} projects.", { shown: filtered.length, total: projects.length })}
          </p>
        </>
      )}

      {showArchived && (
        <section className="archived-section">
          <h2 className="section-title">{t("Archived")}</h2>
          {archivedProjects.length === 0 ? (
            <p className="empty-hint">{t("Nothing archived.")}</p>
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
