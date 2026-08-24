import { useCallback, useEffect, useState } from "react";
import type { HrCandidateDetail, HrCandidateItem, HrNote } from "@cvgood/shared";
import { formatSalary } from "@cvgood/shared";
import Modal from "./Modal";
import { useStore } from "../store/useStore";
import { t } from "../i18n";
import {
  addNote,
  convertTo,
  deleteNote,
  getCandidateDetail,
  getMyNotes,
  saveCandidate,
  unsaveCandidate,
} from "../api/client";

/** Notes panel for one candidate — only the current HR's own private notes. */
export function NotesPanel({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const addToast = useStore((s) => s.addToast);
  const [notes, setNotes] = useState<HrNote[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    try {
      const { notes } = await getMyNotes(projectId);
      setNotes(notes);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("Failed to load notes"));
    }
  }, [projectId, addToast]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const submit = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      await addNote(projectId, text);
      setText("");
      await reload();
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("Failed to add note"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (noteId: string) => {
    try {
      await deleteNote(projectId, noteId);
      await reload();
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("Failed to delete note"));
    }
  };

  return (
    <Modal title={t("Private notes")} onClose={onClose}>
      <div className="notes-body">
        <p className="muted">{t("Notes are visible only to you — never to the candidate.")}</p>
        <ul className="notes-list">
          {notes.length === 0 && <p className="empty-hint">{t("No notes yet.")}</p>}
          {notes.map((n) => (
            <li key={n.id} className="note-item">
              <p className="note-text">{n.text}</p>
              <span className="muted">{new Date(n.createdAt).toLocaleString()}</span>
              <button className="icon-btn" title="Delete note" onClick={() => void remove(n.id)}>
                🗑
              </button>
            </li>
          ))}
        </ul>
        <textarea
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("Add a private note about this candidate…")}
        />
        <button className="btn btn-primary" onClick={() => void submit()} disabled={busy || !text.trim()}>
          {t("Add note")}
        </button>
      </div>
    </Modal>
  );
}

/** Full published CV in a modal: converted to HTML for reading. */
export function CandidateViewModal({
  item,
  onClose,
  onMessage,
  onNotes,
}: {
  item: HrCandidateItem;
  onClose: () => void;
  onMessage: () => void;
  onNotes: () => void;
}) {
  const addToast = useStore((s) => s.addToast);
  const [detail, setDetail] = useState<HrCandidateDetail | null>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void (async () => {
      try {
        const d = await getCandidateDetail(item.projectId);
        setDetail(d);
        if (d.format === "html") {
          setHtml(d.content);
        } else {
          const converted = await convertTo({ from: d.format, to: "html", content: d.content });
          setHtml(converted.content ?? "");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : t("Failed to load CV"));
        addToast("error", err instanceof Error ? err.message : t("Failed to load CV"));
      }
    })();
  }, [item.projectId, addToast]);

  return (
    <Modal title={`${item.ownerName} — ${item.title}`} onClose={onClose} wide>
      {error && <p className="error-text">{error}</p>}
      {!detail && !error && <p className="muted">{t("Loading…")}</p>}
      {detail && (
        <>
          <div className="cv-head">
            <span className="cv-headline">{detail.headline || "—"}</span>
            {detail.location && <span className="badge">{detail.location}</span>}
            <span className="badge badge-muted">{detail.format}</span>
            {detail.salary && (
              <span className="badge" title={t("Salary expectation attached at publish time")}>
                {formatSalary(detail.salary)}
              </span>
            )}
            {detail.costRating && (
              <span className="badge badge-notes" title={t("Internal cost rating — 1 low … 5 high")}>
                {t("cost {level}/5", { level: detail.costRating.level })}
              </span>
            )}
            {detail.skills.length > 0 && (
              <div className="chips">
                {detail.skills.map((s) => (
                  <span key={s} className="chip chip-static">
                    {s}
                  </span>
                ))}
              </div>
            )}
            {detail.tags.length > 0 && (
              <div className="chips" title={t("Published document tags")}>
                {detail.tags.map((tag) => (
                  <span key={tag} className="chip chip-static tag-chip">
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>
          {html === null && !error && <p className="muted">{t("Rendering…")}</p>}
          {html !== null && <div className="cv-content" dangerouslySetInnerHTML={{ __html: html }} />}
        </>
      )}
      <div className="modal-actions">
        <button className="btn" onClick={onNotes}>
          {t("Notes")}
        </button>
        <button className="btn btn-primary" onClick={onMessage}>
          {t("Message candidate")}
        </button>
      </div>
    </Modal>
  );
}
