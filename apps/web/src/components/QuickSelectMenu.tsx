import { useState } from "react";
import { useNavigate } from "react-router-dom";
import type { ProjectMeta } from "@cvgood/shared";
import { Icon } from "@cvgood/ui";
import { useStore } from "../store/useStore";
import DocumentContextMenu from "./DocumentContextMenu";
import { useI18n } from "../i18n";

/**
 * Quick select — the starred documents (ProjectMeta.starred). Left-click a
 * row to open it; right-click a row for the document context menu (including
 * "Use for AI", copy/paste, move to folder, share, delete to trash, …).
 */
export default function QuickSelectMenu({ compact = false }: { compact?: boolean }) {
  const navigate = useNavigate();
  const projects = useStore((s) => s.projects);
  const archivedProjects = useStore((s) => s.archivedProjects);
  const loadProjects = useStore((s) => s.loadProjects);
  const activeDocId = useStore((s) => s.activeDocId);
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<{ project: ProjectMeta; x: number; y: number } | null>(null);

  const starred = [...projects, ...archivedProjects]
    .filter((p) => p.starred && !p.trashedAt)
    .sort((a, b) => a.name.localeCompare(b.name));

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && projects.length === 0) void loadProjects();
  };

  return (
    <div className="menu-wrap quick-select">
      <button
        className={`btn btn-sm quick-select-btn ${compact ? "btn-xs" : ""}`}
        onClick={toggle}
        title={t("quick-select.title")}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Icon name={starred.length > 0 ? "star-filled" : "star"} size={14} />
        {t("quick-select.button")}
        {starred.length > 0 && <span className="quick-count">{starred.length}</span>}
      </button>
      {open && (
        <>
          <div className="menu-backdrop" onClick={() => setOpen(false)} />
          <div className="menu menu-right quick-menu" role="menu" aria-label={t("quick-select.aria")}>
            <p className="quick-hint muted">{t("quick-select.hint")}</p>
            {starred.length === 0 && (
              <p className="empty-hint quick-empty">
                {t("quick-select.empty")}
              </p>
            )}
            {starred.map((p) => (
              <button
                key={p.id}
                className={`menu-item quick-item ${p.id === activeDocId ? "menu-item-active" : ""}`}
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  navigate(`/project/${p.id}`);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setOpen(false);
                  setMenu({ project: p, x: e.clientX, y: e.clientY });
                }}
                title={t("quick-select.item-title", { name: `${p.name}${p.folder ? ` · ${p.folder}/` : ""}` })}
              >
                <Icon name="star-filled" size={13} className="quick-star" />
                <span className="quick-name">{p.name}</span>
                <span className="quick-meta muted">{p.format}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {menu && (
        <DocumentContextMenu
          project={menu.project}
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
