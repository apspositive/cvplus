import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { HrCandidateItem } from "@cvgood/shared";
import { formatSalary } from "@cvgood/shared";
import { useStore } from "../store/useStore";
import { t } from "../i18n";
import Modal from "../components/Modal";
import { searchCandidates, saveCandidate, unsaveCandidate } from "../api/client";
import { CandidateViewModal, NotesPanel } from "../components/CandidateViewModal";

const PAGE_SIZE = 20;

interface Filters {
  q: string;
  format: string;
  skills: string;
  location: string;
  tags: string;
  sort: "recent" | "name" | "relevance";
}

const emptyFilters: Filters = { q: "", format: "", skills: "", location: "", tags: "", sort: "recent" };

/** HR workspace: search published CVs, view, take notes, save shortlist, message. */
export default function HRSearchPage() {
  const user = useStore((s) => s.user);
  const addToast = useStore((s) => s.addToast);
  const startConversation = useStore((s) => s.startConversation);
  const navigate = useNavigate();

  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<HrCandidateItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);

  const [viewing, setViewing] = useState<HrCandidateItem | null>(null);
  const [notesFor, setNotesFor] = useState<HrCandidateItem | null>(null);
  const [compose, setCompose] = useState<HrCandidateItem | null>(null);
  const [composeText, setComposeText] = useState("");

  const canHr = user?.role === "hr" || user?.role === "admin";

  const runSearch = useCallback(async () => {
    setLoading(true);
    try {
      const result = await searchCandidates({
        q: filters.q || undefined,
        format: filters.format ? (filters.format as never) : undefined,
        skills: filters.skills || undefined,
        location: filters.location || undefined,
        tags: filters.tags || undefined,
        sort: filters.sort,
        page,
        pageSize: PAGE_SIZE,
      });
      setItems(result.items);
      setTotal(result.total);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("Search failed"));
    } finally {
      setLoading(false);
    }
  }, [filters, page, addToast]);

  /* Initial load. */
  useEffect(() => {
    void runSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const apply = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    void runSearch();
  };

  const toggleSave = async (item: HrCandidateItem) => {
    try {
      if (item.savedByMe) await unsaveCandidate(item.projectId);
      else await saveCandidate(item.projectId);
      await runSearch();
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("Failed to update shortlist"));
    }
  };

  const sendCompose = async () => {
    if (!compose || !composeText.trim()) return;
    const conversationId = await startConversation(compose.ownerId, composeText.trim());
    if (conversationId) {
      setCompose(null);
      setComposeText("");
      addToast("success", t("Message sent"));
      navigate("/messages");
    }
  };

  if (!canHr) {
    return (
      <div className="pane-empty">
        <p>{t("This area is for HR users.")}</p>
        <p className="muted">{t("Ask an admin to change your role if you should have access.")}</p>
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="hr-page">
      <header className="page-header">
        <h1 className="page-title">{t("Candidate search")}</h1>
        <p className="muted">{t("Published CVs only — candidates publish their CVs explicitly.")}</p>
      </header>

      <form className="hr-filters" onSubmit={apply}>
        <input
          className="hr-search"
          placeholder={t("Search name, skills, content…")}
          value={filters.q}
          onChange={(e) => setFilters({ ...filters, q: e.target.value })}
        />
        <select
          value={filters.format}
          onChange={(e) => setFilters({ ...filters, format: e.target.value })}
          aria-label={t("Format")}
        >
          <option value="">{t("Any format")}</option>
          <option value="markdown">Markdown</option>
          <option value="latex">LaTeX</option>
          <option value="html">HTML</option>
        </select>
        <input
          placeholder={t("Skills (comma)")}
          value={filters.skills}
          onChange={(e) => setFilters({ ...filters, skills: e.target.value })}
        />
        <input
          placeholder={t("Location")}
          value={filters.location}
          onChange={(e) => setFilters({ ...filters, location: e.target.value })}
        />
        <input
          placeholder={t("Tags (comma)")}
          value={filters.tags}
          onChange={(e) => setFilters({ ...filters, tags: e.target.value })}
        />
        <select value={filters.sort} onChange={(e) => setFilters({ ...filters, sort: e.target.value as Filters["sort"] })} aria-label={t("Sort")}>
          <option value="recent">{t("Recently published")}</option>
          <option value="name">{t("Name")}</option>
          <option value="relevance">{t("Relevance")}</option>
        </select>
        <button className="btn btn-primary" disabled={loading}>
          {loading ? t("Searching…") : t("Search")}
        </button>
      </form>

      {total > 0 && (
        <p className="muted">
          {t(total === 1 ? "{total} candidate" : "{total} candidates", { total })} · {t("page {page} of {totalPages}", { page, totalPages })}
        </p>
      )}

      <div className="hr-results">
        {!loading && items.length === 0 && (
          <p className="empty-hint">{t("No published candidates match your filters.")}</p>
        )}
        {items.map((item) => (
          <div key={item.projectId} className="hr-card">
            <div className="hr-card-head">
              <span className="hr-card-name">{item.ownerName}</span>
              {item.savedByMe && <span className="badge badge-saved">{t("saved")}</span>}
              <span className="muted">{new Date(item.publishedAt).toLocaleDateString()}</span>
            </div>
            {item.headline && <p className="hr-card-headline">{item.headline}</p>}
            {item.skills.length > 0 && (
              <div className="chips">
                {item.skills.slice(0, 6).map((s) => (
                  <span key={s} className="chip chip-static">
                    {s}
                  </span>
                ))}
                {item.skills.length > 6 && <span className="chip chip-static">+{item.skills.length - 6}</span>}
              </div>
            )}
            {item.tags.length > 0 && (
              <div className="chips" title={t("Published document tags")}>
                {item.tags.slice(0, 6).map((tag) => (
                  <span key={tag} className="chip chip-static tag-chip">
                    {tag}
                  </span>
                ))}
                {item.tags.length > 6 && <span className="chip chip-static">+{item.tags.length - 6}</span>}
              </div>
            )}
            <div className="hr-card-meta">
              {item.location && <span className="badge">{item.location}</span>}
              <span className="badge badge-muted">{item.format}</span>
              {item.salary && (
                <span className="badge" title={t("Salary expectation attached at publish time")}>
                  {formatSalary(item.salary)}
                </span>
              )}
              {item.costRating && (
                <span className="badge badge-notes" title={t("Internal cost rating — 1 low … 5 high")}>
                  {t("cost {level}/5", { level: item.costRating.level })}
                </span>
              )}
              <span className="muted">{t("{words} words", { words: item.words })}</span>
              {item.notesCount > 0 && <span className="badge badge-notes">{item.notesCount} {item.notesCount === 1 ? t("note") : t("notes")}</span>}
            </div>
            <div className="hr-card-actions">
              <button className="btn btn-sm" onClick={() => setViewing(item)}>
                {t("View CV")}
              </button>
              <button className="btn btn-sm" onClick={() => setNotesFor(item)}>
                {t("Notes")}
              </button>
              <button className="btn btn-sm" onClick={() => void toggleSave(item)}>
                {item.savedByMe ? t("Unsave") : t("★ Save")}
              </button>
              <button className="btn btn-sm btn-primary" onClick={() => setCompose(item)}>
                {t("Message")}
              </button>
            </div>
          </div>
        ))}
      </div>

      {totalPages > 1 && (
        <div className="pager">
          <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            {t("← Prev")}
          </button>
          <span className="muted">
            {t("Page {page} / {totalPages}", { page, totalPages })}
          </span>
          <button className="btn btn-sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
            {t("Next →")}
          </button>
        </div>
      )}

      {viewing && (
        <CandidateViewModal
          item={viewing}
          onClose={() => setViewing(null)}
          onMessage={() => {
            setCompose(viewing);
            setViewing(null);
          }}
          onNotes={() => {
            setNotesFor(viewing);
            setViewing(null);
          }}
        />
      )}
      {notesFor && <NotesPanel projectId={notesFor.projectId} onClose={() => setNotesFor(null)} />}

      {compose && (
        <Modal title={t("Message {name}", { name: compose.ownerName })} onClose={() => setCompose(null)}>
          <div className="compose-body">
            <p className="muted">{t("Messages stay inside CVgood — no email addresses are shared.")}</p>
            <textarea
              rows={4}
              value={composeText}
              onChange={(e) => setComposeText(e.target.value)}
              placeholder={t("Write your message…")}
              autoFocus
            />
            <div className="modal-actions">
              <button className="btn" onClick={() => setCompose(null)}>
                {t("Cancel")}
              </button>
              <button className="btn btn-primary" disabled={!composeText.trim()} onClick={() => void sendCompose()}>
                {t("Send")}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
