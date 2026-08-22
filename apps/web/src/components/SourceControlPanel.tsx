import { useEffect, useState } from "react";
import { useStore } from "../store/useStore";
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
        <button className="sc-toggle-btn" onClick={() => setCollapsed((v) => !v)} aria-expanded={!collapsed} title="Toggle source control">
          <span className="tree-chevron">{collapsed ? "▸" : "▾"}</span>
          <span className="explorer-title">Source control</span>
        </button>
        {!collapsed && (
          <span className={`sc-count ${hasChanges ? "sc-count-dirty" : ""}`}>
            {hasChanges ? `${changeCount} change${changeCount > 1 ? "s" : ""}` : "clean"}
          </span>
        )}
      </header>

      {!collapsed && (
        <div className="sc-body">
          {isOwner ? (
            <>
              <PublishBar project={current.meta} user={user} variant="panel" />

              <label className="sc-toggle" title="Auto-commit commits saves, section edits and imports automatically (significant changes); turn it off to commit manually">
                <input type="checkbox" checked={commitMode === "auto"} onChange={toggleAutoCommit} />
                <span>Auto-commit</span>
              </label>
              <p className="sc-hint">
                {commitMode === "auto"
                  ? "Significant changes (saves, section edits, imports) are committed automatically. You can still commit below."
                  : "Manual mode — nothing is committed until you write a message and press Commit."}
              </p>

              <div className="sc-changes" role="list" aria-label="Uncommitted changes">
                {!hasChanges && <p className="sc-hint sc-clean">Working tree clean ✓</p>}
                {changes?.map((c) => (
                  <button
                    key={c.path}
                    className="sc-change-row"
                    onClick={() => void openFile(c.path)}
                    title={`${c.path} — open file`}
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
                  placeholder="Commit message"
                  aria-label="Commit message"
                  maxLength={200}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void onCommit();
                  }}
                />
                <button
                  className="btn btn-sm btn-primary"
                  disabled={busy || !hasChanges || !message.trim()}
                  onClick={() => void onCommit()}
                  title="Commit the changes as versions (history add)"
                >
                  {busy ? "Committing…" : "Commit"}
                </button>
              </div>
            </>
          ) : (
            <p className="sc-hint">Only the owner can commit or publish.</p>
          )}

          <div className="sc-history">
            <div className="sc-history-head">
              <span className="sc-history-title">Recent commits</span>
              <button className="btn btn-xs" onClick={() => setHistoryOpen(true)} title="Full history: compare, diff, restore">
                History
              </button>
            </div>
            {(history ?? []).length === 0 && <p className="sc-hint">No commits yet — save or commit to create history.</p>}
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
