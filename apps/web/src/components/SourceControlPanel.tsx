import { useEffect, useState } from "react";
import { Icon } from "@cvgood/ui";
import { useStore } from "../store/useStore";
import { useI18n } from "../i18n";
import PublishBar from "./PublishBar";
import VersionHistoryPanel from "./VersionHistoryPanel";

function fmtShort(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/**
 * Git-style source control, combined with the document tree (like the Source
 * control view in VS Code / Git Changes in Visual Studio):
 *
 * - **Changes** — working-tree files that differ from the last commit (HEAD),
 *   with ± line counts. Clicking a row opens the file.
 * - **Commit** — "history add is commit": type a message and commit the
 *   changes as versions (POST /commit). Auto-commit mode commits saves,
 *   section edits and imports automatically; manual mode leaves everything
 *   uncommitted until you commit here.
 * - **Push = publish** — the PublishBar: pushing freezes the CV as a
 *   searchable snapshot for HRs (consent), unpublishing withdraws it.
 * - **History** — the last commits inline, plus a button for the full
 *   compare/restore panel.
 */
export default function SourceControlPanel() {
  const current = useStore((s) => s.current);
  const user = useStore((s) => s.user);
  const changes = useStore((s) => s.changes);
  const history = useStore((s) => s.history);
  const loadChanges = useStore((s) => s.loadChanges);
  const loadHistory = useStore((s) => s.loadHistory);
  const commitChanges = useStore((s) => s.commitChanges);
  const updateMeta = useStore((s) => s.updateMeta);
  const openFile = useStore((s) => s.openFile);
  const { t } = useI18n();

  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const projectId = current?.meta.id;
  const isOwner = Boolean(user && current && current.meta.ownerId === user.id);
  const commitMode = current?.meta.commitMode ?? "auto";
  const changeCount = changes?.length ?? 0;
  const hasChanges = changeCount > 0;

  useEffect(() => {
    if (!projectId || !isOwner) return;
    void loadChanges(projectId);
    void loadHistory(projectId);
  }, [projectId, isOwner, loadChanges, loadHistory]);

  if (!current || !user) return null;

  const onCommit = async () => {
    if (!projectId || !message.trim()) return;
    setBusy(true);
    const ok = await commitChanges(projectId, message.trim());
    setBusy(false);
    if (ok) setMessage("");
  };

  const toggleAutoCommit = () => {
    void updateMeta(current.meta.id, { commitMode: commitMode === "auto" ? "manual" : "auto" });
  };

  return (
    <section className="explorer-section sc-panel">
      <header className="explorer-header sc-header">
        <button className="sc-toggle-btn" onClick={() => setCollapsed((v) => !v)} aria-expanded={!collapsed} title={t("sc.toggle")}>
          <span className="tree-chevron">
            <Icon name={collapsed ? "chevron-right" : "chevron-down"} size={12} />
          </span>
          <span className="explorer-title">{t("sc.source-control")}</span>
        </button>
        {!collapsed && (
          <span className={`sc-count ${hasChanges ? "sc-count-dirty" : ""}`}>
            {hasChanges ? t(changeCount > 1 ? "sc.changes-plural" : "sc.changes", { count: changeCount }) : t("sc.clean")}
          </span>
        )}
      </header>

      {!collapsed && (
        <div className="sc-body">
          {isOwner ? (
            <>
              <PublishBar project={current.meta} user={user} variant="panel" />

              <label className="sc-toggle" title={t("sc.auto-commit-title")}>
                <input type="checkbox" checked={commitMode === "auto"} onChange={toggleAutoCommit} />
                <span>{t("sc.auto-commit")}</span>
              </label>
              <p className="sc-hint">
                {commitMode === "auto" ? t("sc.hint-auto") : t("sc.hint-manual")}
              </p>

              <div className="sc-changes" role="list" aria-label={t("sc.uncommitted")}>
                {!hasChanges && (
                  <p className="sc-hint sc-clean">
                    <Icon name="check" size={13} />
                    {t("sc.working-tree-clean")}
                  </p>
                )}
                {changes?.map((c) => (
                  <button
                    key={c.path}
                    className="sc-change-row"
                    onClick={() => void openFile(c.path)}
                    title={t("sc.open-file", { path: c.path })}
                    role="listitem"
                  >
                    <span className={`sc-status sc-status-${c.status}`}>{c.status === "added" ? "A" : "M"}</span>
                    <span className="sc-path">{c.path}</span>
                    <span className="sc-diff">
                      +{c.additions} −{c.deletions}
                    </span>
                  </button>
                ))}
              </div>

              <div className="sc-commit-box">
                <input
                  className="sc-commit-input"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder={t("sc.commit-message")}
                  aria-label={t("sc.commit-message")}
                  maxLength={200}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void onCommit();
                  }}
                />
                <button
                  className="btn btn-sm btn-primary"
                  disabled={busy || !hasChanges || !message.trim()}
                  onClick={() => void onCommit()}
                  title={t("sc.commit-title")}
                >
                  {busy ? t("sc.committing") : t("sc.commit")}
                </button>
              </div>
            </>
          ) : (
            <p className="sc-hint">{t("sc.owner-only")}</p>
          )}

          <div className="sc-history">
            <div className="sc-history-head">
              <span className="sc-history-title">{t("sc.recent-commits")}</span>
              <button className="btn btn-xs" onClick={() => setHistoryOpen(true)} title={t("sc.full-history-title")}>
                {t("sc.history")}
              </button>
            </div>
            {(history ?? []).length === 0 && <p className="sc-hint">{t("sc.no-commits")}</p>}
            <ul className="sc-recent">
              {history?.slice(0, 5).map((v) => (
                <li key={v.id} className="sc-recent-row" title={`${v.message} · ${v.filePath}`}>
                  <span className="commit-dot" aria-hidden="true" />
                  <span className="sc-recent-msg">{v.message}</span>
                  <span className="sc-recent-meta">{fmtShort(v.createdAt)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {historyOpen && <VersionHistoryPanel projectId={current.meta.id} onClose={() => setHistoryOpen(false)} />}
    </section>
  );
}
