import { useCallback, useEffect, useState } from "react";
import type { HrCandidateDetail, HrCandidateItem, HrNote } from "@cvgood/shared";
import { Icon } from "@cvgood/ui";
import Modal from "./Modal";
import { useStore } from "../store/useStore";
import { useI18n } from "../i18n";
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
  const { t } = useI18n();
  const [notes, setNotes] = useState<HrNote[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    try {
      const { notes } = await getMyNotes(projectId);
      setNotes(notes);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("hr.notes-load-failed"));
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
      addToast("error", err instanceof Error ? err.message : t("hr.notes-add-failed"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (noteId: string) => {
    try {
      await deleteNote(projectId, noteId);
      await reload();
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("hr.notes-delete-failed"));
    }
  };

  return (
    <Modal title={t("hr.notes-title")} onClose={onClose}>
      <div className="notes-body">
        <p className="muted">{t("hr.notes-desc")}</p>
        <ul className="notes-list">
          {notes.length === 0 && <p className="empty-hint">{t("hr.no-notes")}</p>}
          {notes.map((n) => (
            <li key={n.id} className="note-item">
              <p className="note-text">{n.text}</p>
              <span className="muted">{new Date(n.createdAt).toLocaleString()}</span>
              <button
                className="icon-btn"
                title={t("hr.delete-note")}
                aria-label={t("hr.delete-note")}
                onClick={() => void remove(n.id)}
              >
                <Icon name="trash" size={15} />
              </button>
            </li>
          ))}
        </ul>
        <textarea
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("hr.notes-placeholder")}
        />
        <button className="btn btn-primary" onClick={() => void submit()} disabled={busy || !text.trim()}>
          {t("hr.add-note")}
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
  const { t } = useI18n();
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
        setError(err instanceof Error ? err.message : t("hr.cv-load-failed"));
        addToast("error", err instanceof Error ? err.message : t("hr.cv-load-failed"));
      }
    })();
  }, [item.projectId, addToast]);

  return (
    <Modal title={`${item.ownerName} — ${item.title}`} onClose={onClose} wide>
      {error && <p className="error-text">{error}</p>}
      {!detail && !error && <p className="muted">{t("hr.loading")}</p>}
      {detail && (
        <>
          <div className="cv-head">
            <span className="cv-headline">{detail.headline || "—"}</span>
            {detail.location && <span className="badge">{detail.location}</span>}
            <span className="badge badge-muted">{detail.format}</span>
            {detail.skills.length > 0 && (
              <div className="chips">
                {detail.skills.map((s) => (
                  <span key={s} className="chip chip-static">
                    {s}
                  </span>
                ))}
              </div>
            )}
          </div>
          {html === null && !error && <p className="muted">{t("hr.rendering")}</p>}
          {html !== null && <div className="cv-content" dangerouslySetInnerHTML={{ __html: html }} />}
        </>
      )}
      <div className="modal-actions">
        <button className="btn" onClick={onNotes}>
          {t("hr.notes")}
        </button>
        <button className="btn btn-primary" onClick={onMessage}>
          {t("hr.message-candidate")}
        </button>
      </div>
    </Modal>
  );
}
