import { useEffect, useMemo, useState } from "react";
import type { AuditEntry, DiffLine, DocVersion, DocVersionSummary } from "@cvgood/shared";
import { diffLines } from "@cvgood/shared";
import Modal from "./Modal";
import { useStore } from "../store/useStore";
import { useI18n } from "../i18n";
import { getVersion } from "../api/client";

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleString();
}

function shortId(id: string): string {
  return id.slice(0, 8);
}

function diffStats(lines: DiffLine[]): { adds: number; dels: number } {
  let adds = 0;
  let dels = 0;
  for (const line of lines) {
    if (line.type === "add") adds++;
    else if (line.type === "del") dels++;
  }
  return { adds, dels };
}

/** Unified diff viewer (git-style +/- lines with line numbers). */
function DiffView({ lines }: { lines: DiffLine[] }) {
  const { adds, dels } = diffStats(lines);
  const { t } = useI18n();
  return (
    <div className="diff-block">
      <div className="diff-summary">
        <span className="diff-add-count">+{adds}</span>
        <span className="diff-del-count">−{dels}</span>
        <span className="muted">{t("history.line-diff")}</span>
      </div>
      <div className="diff-view" role="region" aria-label={t("history.diff")}>
        {lines.map((line, i) => (
          <div key={i} className={`diff-line diff-${line.type}`}>
            <span className="diff-old">{line.oldNo ?? ""}</span>
            <span className="diff-new">{line.newNo ?? ""}</span>
            <span className="diff-mark">{line.type === "add" ? "+" : line.type === "del" ? "−" : " "}</span>
            <code className="diff-text">{line.text || " "}</code>
          </div>
        ))}
      </div>
    </div>
  );
}

interface CompareState {
  fromId: string;
  toId: string;
  /** Loaded diff (null while loading / not yet requested). */
  diff: { from: DocVersion; to: DocVersion; lines: DiffLine[] } | null;
}

/**
 * Git-style version history: per-file history, compare any two snapshots,
 * restore (append-only). Committing adds history; publishing (push) freezes
 * a snapshot for HRs; `parentId` chains versions of the same file like
 * commits on a branch.
 */
export default function VersionHistoryPanel({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const history = useStore((s) => s.history);
  const auditEntries = useStore((s) => s.auditEntries);
  const loadHistory = useStore((s) => s.loadHistory);
  const loadAudit = useStore((s) => s.loadAudit);
  const restoreVersion = useStore((s) => s.restoreVersion);
  const requestConfirm = useStore((s) => s.requestConfirm);
  const { t } = useI18n();

  const [showAudit, setShowAudit] = useState(false);
  const [viewing, setViewing] = useState<DocVersion | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [fileFilter, setFileFilter] = useState<string | null>(null);
  const [compare, setCompare] = useState<CompareState | null>(null);

  useEffect(() => {
    void loadHistory(projectId);
    void loadAudit(projectId);
  }, [projectId, loadHistory, loadAudit]);

  const files = useMemo(() => {
    const seen = new Set<string>();
    for (const v of history ?? []) if (v.filePath && !seen.has(v.filePath)) seen.add(v.filePath);
    return [...seen].sort();
  }, [history]);

  // Newest first, optionally scoped to one file (per-file history).
  const filtered = useMemo(() => (history ?? []).filter((v) => !fileFilter || v.filePath === fileFilter), [history, fileFilter]);

  const viewVersion = async (id: string) => {
    try {
      const { version } = await getVersion(projectId, id);
      setViewing(version);
    } catch {
      // toast handled by caller in most cases; ignore here
    }
  };

  const loadDiff = async (fromId: string, toId: string) => {
    if (!fromId || !toId || fromId === toId) return;
    try {
      const [fromRes, toRes] = await Promise.all([getVersion(projectId, fromId), getVersion(projectId, toId)]);
      setCompare({ fromId, toId, diff: { from: fromRes.version, to: toRes.version, lines: diffLines(fromRes.version.content, toRes.version.content) } });
    } catch {
      setCompare({ fromId, toId, diff: null });
    }
  };

  const openCompare = () => {
    // Default: the newest version vs its predecessor (git diff HEAD~1 HEAD).
    const to = filtered[0];
    const from = filtered.find((v) => v.id !== to?.id);
    if (!to || !from) {
      setCompare(null);
      return;
    }
    void loadDiff(from.id, to.id);
  };

  const pickDiff = (v: DocVersionSummary) => {
    const idx = filtered.findIndex((x) => x.id === v.id);
    const parent = v.parentId ? filtered.find((x) => x.id === v.parentId) : undefined;
    const from = parent ?? filtered[idx + 1];
    if (!from) return; // oldest snapshot — nothing to compare against
    setCompare(null);
    void loadDiff(from.id, v.id);
  };

  const selectFrom = (id: string) => {
    const next: CompareState = compare ?? { fromId: id, toId: filtered[0]?.id ?? "", diff: null };
    next.fromId = id;
    next.diff = null;
    setCompare({ ...next });
    if (next.fromId !== next.toId) void loadDiff(next.fromId, next.toId);
  };

  const selectTo = (id: string) => {
    const next: CompareState = compare ?? { fromId: filtered[1]?.id ?? filtered[0]?.id ?? "", toId: id, diff: null };
    next.toId = id;
    next.diff = null;
    setCompare({ ...next });
    if (next.fromId !== next.toId) void loadDiff(next.fromId, next.toId);
  };

  const doRestore = async (id: string) => {
    setBusyId(id);
    const ok = await restoreVersion(projectId, id);
    setBusyId(null);
    if (ok) void loadAudit(projectId);
  };

  const onRestore = (id: string, message: string) => {
    requestConfirm(t("history.restore-confirm", { message }), () => {
      void doRestore(id);
    });
  };

  const compareLabel = (v: DocVersionSummary | undefined, index: number): string =>
    v ? `#${filtered.length - index} ${shortId(v.id)} — ${v.message}` : "";

  return (
    <Modal title={t("history.title")} onClose={onClose} wide>
      <div className="history-toolbar">
        <span className="muted">
          {t("history.toolbar-hint")}
        </span>
        <div className="toolbar-group">
          <button className="btn btn-sm" onClick={() => { setCompare(null); setShowAudit((v) => !v); }}>
            {showAudit ? t("history.versions") : t("history.audit-log")}
          </button>
          {!showAudit && (
            <button
              className="btn btn-sm"
              onClick={() => {
                setShowAudit(false);
                if (compare) setCompare(null);
                else openCompare();
              }}
              title={t("history.compare-title")}
            >
              {compare ? t("history.close-compare") : t("history.compare")}
            </button>
          )}
        </div>
      </div>

      {showAudit ? (
        <ul className="history-list">
          {(auditEntries ?? []).length === 0 && <p className="empty-hint">{t("history.no-audit")}</p>}
          {auditEntries?.map((entry: AuditEntry) => (
            <li key={entry.id} className="history-row">
              <span className="badge">{entry.action}</span>
              <span className="muted">
                {shortId(entry.actorId)} · {fmtDate(entry.createdAt)}
              </span>
              {entry.detail && <span className="muted history-detail">{entry.detail}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <>
          {files.length > 1 && (
            <div className="history-files" role="group" aria-label={t("history.filter-file")}>
              <button className={`chip ${fileFilter === null ? "chip-active" : ""}`} onClick={() => setFileFilter(null)}>
                All files
              </button>
              {files.map((f) => (
                <button key={f} className={`chip ${fileFilter === f ? "chip-active" : ""}`} onClick={() => { setFileFilter(f); setCompare(null); }}>
                  {f}
                </button>
              ))}
            </div>
          )}

          {compare && (
            <div className="compare-bar">
              <label>
                From
                <select value={compare.fromId} onChange={(e) => selectFrom(e.target.value)} aria-label={t("history.compare-from")}>
                  {filtered.map((v, i) => (
                    <option key={v.id} value={v.id}>
                      {compareLabel(v, i)}
                    </option>
                  ))}
                </select>
              </label>
              <span className="muted">→</span>
              <label>
                To
                <select value={compare.toId} onChange={(e) => selectTo(e.target.value)} aria-label={t("history.compare-to")}>
                  {filtered.map((v, i) => (
                    <option key={v.id} value={v.id}>
                      {compareLabel(v, i)}
                    </option>
                  ))}
                </select>
              </label>
              {compare.diff && (
                <span className="muted compare-path">
                  {compare.diff.from.filePath} ({shortId(compare.diff.from.id)} → {shortId(compare.diff.to.id)})
                </span>
              )}
            </div>
          )}
          {compare?.diff && <DiffView lines={compare.diff.lines} />}
          {compare && !compare.diff && <p className="empty-hint">{t("history.pick-two")}</p>}

          <ul className="history-list">
            {filtered.map((v) => (
              <li key={v.id} className="history-row">
                <div className="history-main">
                  <span className="history-msg">
                    <span className="commit-dot" aria-hidden="true" />
                    {v.message}
                  </span>
                  <span className="muted">
                    {shortId(v.id)} · {v.filePath} · {shortId(v.authorId)} · {fmtDate(v.createdAt)} · {(v.size / 1024).toFixed(1)} KB
                  </span>
                </div>
                <div className="row-actions">
                  <button className="btn btn-sm" onClick={() => void viewVersion(v.id)}>
                    View
                  </button>
                  <button className="btn btn-sm" onClick={() => pickDiff(v)} disabled={!v.parentId && filtered.length === 1}>
                    Diff
                  </button>
                  <button className="btn btn-sm" disabled={busyId === v.id} onClick={() => onRestore(v.id, v.message)}>
                    {busyId === v.id ? t("history.restoring") : t("history.restore")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {filtered.length === 0 && (
            <p className="empty-hint">{t("history.no-versions")}</p>
          )}
        </>
      )}

      {viewing && (
        <Modal title={t("history.version-title", { message: viewing.message })} onClose={() => setViewing(null)} wide>
          <pre className="version-content">{viewing.content}</pre>
        </Modal>
      )}
    </Modal>
  );
}
