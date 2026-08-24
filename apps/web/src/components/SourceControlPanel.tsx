import { useEffect, useRef, useState } from "react";
import type { DocVersionSummary } from "@cvgood/shared";
import { useStore } from "../store/useStore";
import * as client from "../api/client";
import { getVersion } from "../api/client";
import { t } from "../i18n";
import PublishBar from "./PublishBar";
import VersionHistoryPanel from "./VersionHistoryPanel";

function fmtShort(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function shortId(id: string): string {
  return id.slice(0, 8);
}

/**
 * Git-style history. Rendered as its own view in the Explorer (the
 * "History" tab):
 *
 * - **Changes** — working-tree files that differ from the last commit (HEAD),
 *   with ± line counts. Clicking a row opens the file.
 * - **Commit** — type a message and commit the changes as versions
 *   (POST /commit). Auto-commit mode commits saves, section edits and
 *   imports automatically; manual mode leaves everything uncommitted until
 *   you commit here.
 * - **Publish** — the PublishBar: publishing freezes the CV as a searchable
 *   snapshot for HRs (consent) and requires salary expectations. The
 *   snapshot carries the project's **document tags** (auto-generated +
 *   manual), so HRs can find the CV by tag. Selecting the publish line in
 *   the commits list shows the published document with its metadata in the
 *   editor window (not the raw source diff).
 * - **Tags** — the document's tags (auto-tag from the main document, add /
 *   remove freely) are attached to the publish snapshot. Git-style **version
 *   tags** (e.g. the auto-created `published-…` tag) are listed below them
 *   with checkout.
 * - **Branches** — git-style branch refs (checkout switches the working tree
 *   to a branch head).
 * - **Diffs in the editor window** — selecting a committed file (or clicking
 *   a working-tree change) opens a read-only side-by-side (old | new)
 *   CodeMirror diff in the editor pane, VS Code style.
 * - **History** — button for the full compare/restore panel.
 *
 * `focus` is a jump target from the version-history modal: when it changes,
 * the matching committed file is selected (highlighted + its diff/published
 * view opened in the editor) and scrolled into view — as if the row was
 * clicked.
 */
export default function SourceControlPanel({ focus }: { focus?: { versionId: string; seq: number } | null }) {
  const rootRef = useRef<HTMLElement | null>(null);
  const current = useStore((s) => s.current);
  const user = useStore((s) => s.user);
  const changes = useStore((s) => s.changes);
  const history = useStore((s) => s.history);
  const refs = useStore((s) => s.refs);
  const publishStatus = useStore((s) => s.publishStatus);
  const loadChanges = useStore((s) => s.loadChanges);
  const loadHistory = useStore((s) => s.loadHistory);
  const loadRefs = useStore((s) => s.loadRefs);
  const commitChanges = useStore((s) => s.commitChanges);
  const checkoutRef = useStore((s) => s.checkoutRef);
  const updateMeta = useStore((s) => s.updateMeta);
  const autoTagProject = useStore((s) => s.autoTagProject);
  const openDiff = useStore((s) => s.openDiff);
  const openPublishedView = useStore((s) => s.openPublishedView);
  const addToast = useStore((s) => s.addToast);

  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [tagBusy, setTagBusy] = useState(false);
  /* The selected committed file (its row stays highlighted in the panel). */
  const [selectedCommit, setSelectedCommit] = useState<DocVersionSummary | null>(null);

  const projectId = current?.meta.id;
  const isOwner = Boolean(user && current && current.meta.ownerId === user.id);
  const commitMode = current?.meta.commitMode ?? "auto";
  const changeCount = changes?.length ?? 0;
  const hasChanges = changeCount > 0;

  useEffect(() => {
    if (!projectId || !isOwner) return;
    void loadChanges(projectId);
    void loadHistory(projectId);
    void loadRefs(projectId);
  }, [projectId, isOwner, loadChanges, loadHistory, loadRefs]);

  /* A jump from the version-history modal landed on `focus.versionId`:
     select + open that commit (like a row click) and reveal it in the list.
     `seq` is the dependency — repeated jumps to the same version re-fire. */
  useEffect(() => {
    if (!focus) return;
    const v = (history ?? []).find((h) => h.id === focus.versionId);
    if (!v) return;
    setSelectedCommit(v);
    void selectCommit(v);
    requestAnimationFrame(() => {
      const row = rootRef.current?.querySelector<HTMLElement>(`[data-commit-id="${CSS.escape(focus.versionId)}"]`);
      row?.scrollIntoView?.({ block: "nearest" });
    });
    // selectCommit is recreated per render; the jump must only react to the
    // target changing (and to history arriving/refreshing).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.seq, history]);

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

  /* ---- document tags (auto + manual; attached to the publish snapshot) ---- */
  const docTags = current.meta.tags ?? [];
  const addTag = async () => {
    const tag = tagInput.trim();
    if (!tag || docTags.some((t) => t.toLowerCase() === tag.toLowerCase())) {
      setTagInput("");
      return;
    }
    await updateMeta(current.meta.id, { tags: [...docTags, tag] });
    setTagInput("");
  };
  const removeTag = (tag: string) => {
    void updateMeta(current.meta.id, { tags: docTags.filter((t) => t !== tag) });
  };
  const onAutoTag = async () => {
    setTagBusy(true);
    await autoTagProject(current.meta.id);
    setTagBusy(false);
  };

  /* Git-style version tags (refs) — publishing creates a `published-…` one. */
  const versionTags = refs?.tags ?? {};

  /** Open the selected commit's diff (vs its parent) in the editor window.
   *  The oldest commit of a file diffs against an empty file, so the whole
   *  file shows as added.
   *
   *  The *publish line* is special: it is the frozen snapshot HRs see, so the
   *  editor window shows the published document plus its metadata instead of
   *  the raw source diff. */
  const selectCommit = async (v: DocVersionSummary) => {
    if (!projectId) return;
    setSelectedCommit(v);
    try {
      const to = (await getVersion(projectId, v.id)).version;
      if (publishStatus?.versionId === v.id) {
        openPublishedView({
          title: current.meta.name,
          format: current.meta.format,
          content: to.content,
          versionId: v.id,
          publishedAt: publishStatus.publishedAt ?? v.createdAt,
          salary: publishStatus.salary,
          costRating: publishStatus.costRating,
          tags: publishStatus.tags ?? [],
        });
        return;
      }
      const from = v.parentId ? (await getVersion(projectId, v.parentId)).version : null;
      openDiff({
        filePath: v.filePath,
        fromLabel: from ? `#${shortId(from.id)}` : "(new file)",
        toLabel: `#${shortId(v.id)}`,
        from: from ? from.content : "",
        to: to.content,
      });
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : "Failed to load diff");
    }
  };

  /** Open a working-tree change in the editor window. A *new* file (an import
   *  — no committed version yet) has nothing to diff against, so the document
   *  itself is shown instead of a hollow two-column diff. */
  const showChangeDiff = async (path: string) => {
    if (!projectId) return;
    try {
      const st = useStore.getState();
      const head = (history ?? []).find((v) => v.filePath === path); // newest first
      if (!head) {
        // Added file (import): nothing to compare against — open it.
        await st.openFile(path);
        return;
      }
      const live = st.currentFile?.path === path ? st.content : (await client.getFile(projectId, path)).content;
      const headContent = (await getVersion(projectId, head.id)).version.content;
      openDiff({
        filePath: path,
        fromLabel: `HEAD #${shortId(head.id)}`,
        toLabel: "working tree",
        from: headContent,
        to: live,
      });
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : "Failed to load diff");
    }
  };

  return (
    <section className="explorer-section sc-panel sc-panel-tab" ref={rootRef}>
      <header className="explorer-header sc-header">
        <span className="explorer-title">{t("History")}</span>
        <span className={`sc-count ${hasChanges ? "sc-count-dirty" : ""}`}>
          {hasChanges ? `${changeCount} change${changeCount > 1 ? "s" : ""}` : "clean"}
        </span>
      </header>

      <div className="sc-body">
        {isOwner ? (
          <>
            <PublishBar project={current.meta} user={user} variant="panel" />

            <label className="sc-toggle" title="Auto-commit commits saves, section edits and imports automatically (significant changes); turn it off to commit manually">
              <input type="checkbox" checked={commitMode === "auto"} onChange={toggleAutoCommit} />
              <span>{t("Auto-commit")}</span>
            </label>
            <p className="sc-hint">
              {commitMode === "auto"
                ? t("Significant changes (saves, section edits, imports) are committed automatically. You can still commit below.")
                : t("Manual mode — nothing is committed until you write a message and press Commit.")}
            </p>

            <div className="sc-changes" role="list" aria-label="Uncommitted changes">
              {!hasChanges && <p className="sc-hint sc-clean">{t("Working tree clean ✓")}</p>}
              {changes?.map((c) => (
                <button
                  key={c.path}
                  className="sc-change-row"
                  onClick={() => void showChangeDiff(c.path)}
                  title={
                    c.status === "added"
                      ? `${c.path} — open the imported document`
                      : `${c.path} — show diff vs HEAD in the editor`
                  }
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
                placeholder={t("Commit message")}
                aria-label={t("Commit message")}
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
                {busy ? t("Committing…") : t("Commit")}
              </button>
            </div>

            {/* Branches (git-style refs) */}
            <div className="sc-refs">
              <div className="sc-refs-head">
                <span className="section-title">{t("Branches")}</span>
              </div>
              <div className="sc-branches">
                {refs && Object.keys(refs.branches).length === 0 && <p className="sc-hint">{t("No branches yet.")}</p>}
                {refs && Object.entries(refs.branches).map(([name, vid]) => (
                  <div key={name} className={`sc-branch-row ${refs.head === name ? 'sc-branch-active' : ''}`}>
                    <span className="sc-branch-name">{name}</span>
                    <button className="btn btn-xs" onClick={async () => { void checkoutRef(current.meta.id, { branch: name }); }}>
                      {t("Checkout")}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Tags: document tags (auto + manual) + git-style version tags */}
            <div className="sc-refs">
              <div className="sc-refs-head">
                <span className="section-title">{t("Tags")}</span>
                <button
                  className="btn btn-xs"
                  onClick={() => void onAutoTag()}
                  disabled={tagBusy}
                  title={t("Extract top keywords from the main document and add them as tags")}
                >
                  {tagBusy ? t("Tagging…") : t("Auto-tag")}
                </button>
              </div>
              <p className="sc-hint">
                {t("Tags travel with the publish snapshot, so HRs can find you by them. Auto-tag extracts keywords from the document; add or remove tags freely.")}
              </p>
              <div className="doc-tags" role="list" aria-label="Document tags">
                {docTags.length === 0 && <p className="sc-hint">{t("No tags yet — use Auto-tag or add one below.")}</p>}
                {docTags.map((tag) => (
                  <span key={tag} className="chip chip-static tag-chip" role="listitem">
                    {tag}
                    <button
                      className="tag-remove"
                      aria-label={t("Remove tag {tag}", { tag })}
                      onClick={() => removeTag(tag)}
                      title={t("Remove tag {tag}", { tag })}
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>
              <div className="sc-tag-add">
                <input
                  className="sc-commit-input"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void addTag();
                  }}
                  placeholder={t("Add a tag…")}
                  aria-label="New tag name"
                  maxLength={60}
                />
                <button className="btn btn-sm" onClick={() => void addTag()} disabled={!tagInput.trim()}>
                  {t("Add")}
                </button>
              </div>

              <div className="sc-refs-head">
                <span className="section-title">{t("Version tags")}</span>
              </div>
              <div className="sc-tags">
                {Object.keys(versionTags).length === 0 && (
                  <p className="sc-hint">{t("No version tags yet — publishing creates one automatically.")}</p>
                )}
                {Object.entries(versionTags).map(([name, info]) => {
                  const isPublishTag = publishStatus?.versionId === info.versionId;
                  return (
                    <div key={name} className={`sc-tag-row ${isPublishTag ? "sc-tag-published" : ""}`}>
                      <div className="sc-tag-main">
                        <span className="sc-tag-name">🏷 {name}</span>
                        {isPublishTag && <span className="badge badge-published">published</span>}
                        {info.message && <span className="sc-tag-msg muted">{info.message}</span>}
                        <span className="sc-tag-date muted">{fmtShort(info.createdAt)}</span>
                      </div>
                      <button
                        className="btn btn-xs"
                        onClick={() => void checkoutRef(current.meta.id, { versionId: info.versionId })}
                        title="Check out this tag's version"
                      >
                        {t("Checkout")}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        ) : (
          <p className="sc-hint">{t("Only the owner can commit or publish.")}</p>
        )}

        <div className="sc-committed">
          <div className="sc-history-head">
            <span className="sc-history-title">{t("Committed files")}</span>
            <button className="btn btn-xs" onClick={() => setHistoryOpen(true)} title="Full history: compare, diff, restore">
              {t("History")}
            </button>
          </div>
          {(history ?? []).length === 0 && <p className="sc-hint">{t("No commits yet — save or commit to create history.")}</p>}
          <ul className="sc-commits">
            {(history ?? []).map((v) => (
              <li key={v.id}>
                <button
                  className={`sc-commit-row ${selectedCommit?.id === v.id ? "sc-commit-active" : ""}`}
                  data-commit-id={v.id}
                  onClick={() => void selectCommit(v)}
                  title={`${v.filePath} — ${v.message} (#${shortId(v.id)})`}
                >
                  <span className="commit-dot" aria-hidden="true" />
                  <span className="sc-commit-main">
                    <span className="sc-commit-path">{v.filePath}</span>
                    <span className="sc-commit-msg">{v.message}</span>
                  </span>
                  <span className="sc-commit-meta">{fmtShort(v.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>

          {selectedCommit && (
            <p className="sc-hint">
              {publishStatus?.versionId === selectedCommit.id ? (
                <>
                  Published document for {selectedCommit.filePath} (#{shortId(selectedCommit.id)}) is open in the editor
                  window.
                </>
              ) : (
                <>
                  Diff for {selectedCommit.filePath} (#{shortId(selectedCommit.id)}) is open in the editor window.
                </>
              )}
            </p>
          )}
        </div>
      </div>

      {historyOpen && <VersionHistoryPanel projectId={current.meta.id} onClose={() => setHistoryOpen(false)} />}
    </section>
  );
}
