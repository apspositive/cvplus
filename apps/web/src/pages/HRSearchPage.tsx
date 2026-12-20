import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { HrCandidateItem } from "@cvgood/shared";
import { Icon } from "@cvgood/ui";
import { useStore } from "../store/useStore";
import { useI18n } from "../i18n";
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
  const { t } = useI18n();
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
      addToast("error", err instanceof Error ? err.message : t("hr.search-failed"));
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
      addToast("error", err instanceof Error ? err.message : t("hr.shortlist-failed"));
    }
  };

  const sendCompose = async () => {
    if (!compose || !composeText.trim()) return;
    const conversationId = await startConversation(compose.ownerId, composeText.trim());
    if (conversationId) {
      setCompose(null);
      setComposeText("");
      addToast("success", t("hr.message-sent"));
      navigate("/messages");
    }
  };

  if (!canHr) {
    return (
      <div className="pane-empty">
        <p>{t("hr.forbidden")}</p>
        <p className="muted">{t("hr.forbidden-hint")}</p>
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="hr-page">
      <header className="page-header">
        <h1 className="page-title">{t("hr.search-title")}</h1>
        <p className="muted">{t("hr.search-desc")}</p>
      </header>

      <form className="hr-filters" onSubmit={apply}>
        <input
          className="hr-search"
          placeholder={t("hr.search-placeholder")}
          value={filters.q}
          onChange={(e) => setFilters({ ...filters, q: e.target.value })}
        />
        <select
          value={filters.format}
          onChange={(e) => setFilters({ ...filters, format: e.target.value })}
          aria-label={t("hr.format")}
        >
          <option value="">{t("hr.any-format")}</option>
          <option value="markdown">Markdown</option>
          <option value="latex">LaTeX</option>
          <option value="html">HTML</option>
        </select>
        <input
          placeholder={t("hr.skills-placeholder")}
          value={filters.skills}
          onChange={(e) => setFilters({ ...filters, skills: e.target.value })}
        />
        <input
          placeholder={t("hr.location-placeholder")}
          value={filters.location}
          onChange={(e) => setFilters({ ...filters, location: e.target.value })}
        />
        <input
          placeholder={t("hr.tags-placeholder")}
          value={filters.tags}
          onChange={(e) => setFilters({ ...filters, tags: e.target.value })}
        />
        <select value={filters.sort} onChange={(e) => setFilters({ ...filters, sort: e.target.value as Filters["sort"] })} aria-label={t("hr.sort")}>
          <option value="recent">{t("hr.sort-recent")}</option>
          <option value="name">{t("hr.sort-name")}</option>
          <option value="relevance">{t("hr.sort-relevance")}</option>
        </select>
        <button className="btn btn-primary" disabled={loading}>
          {loading ? t("hr.searching") : t("hr.search")}
        </button>
      </form>

      {total > 0 && (
        <p className="muted">
          {t(total === 1 ? "hr.count-one" : "hr.count", { count: total, page, pages: totalPages })}
        </p>
      )}

      <div className="hr-results">
        {!loading && items.length === 0 && (
          <p className="empty-hint">{t("hr.no-results")}</p>
        )}
        {items.map((item) => (
          <div key={item.projectId} className="hr-card">
            <div className="hr-card-head">
              <span className="hr-card-name">{item.ownerName}</span>
              {item.savedByMe && <span className="badge badge-saved">{t("hr.saved")}</span>}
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
            <div className="hr-card-meta">
              {item.location && <span className="badge">{item.location}</span>}
              <span className="badge badge-muted">{item.format}</span>
              <span className="muted">{t("hr.words", { count: item.words })}</span>
              {item.notesCount > 0 && <span className="badge badge-notes">{t("hr.notes-count", { count: item.notesCount })}</span>}
            </div>
            <div className="hr-card-actions">
              <button className="btn btn-sm" onClick={() => setViewing(item)}>
                {t("hr.view-cv")}
              </button>
              <button className="btn btn-sm" onClick={() => setNotesFor(item)}>
                {t("hr.notes")}
              </button>
              <button
                className={`btn btn-sm ${item.savedByMe ? "btn-active" : ""}`}
                onClick={() => void toggleSave(item)}
                aria-pressed={item.savedByMe}
              >
                <Icon name={item.savedByMe ? "star-filled" : "star"} size={14} />
                {item.savedByMe ? t("hr.saved-btn") : t("hr.save-btn")}
              </button>
              <button className="btn btn-sm btn-primary" onClick={() => setCompose(item)}>
                {t("hr.message-btn")}
              </button>
            </div>
          </div>
        ))}
      </div>

      {totalPages > 1 && (
        <div className="pager">
          <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            <Icon name="arrow-left" size={13} />
            {t("hr.prev")}
          </button>
          <span className="muted">
            {t("hr.page", { page, pages: totalPages })}
          </span>
          <button className="btn btn-sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
            {t("hr.next")}
            <Icon name="chevron-right" size={13} />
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
        <Modal title={t("hr.compose-title", { name: compose.ownerName })} onClose={() => setCompose(null)}>
          <div className="compose-body">
            <p className="muted">{t("hr.compose-desc")}</p>
            <textarea
              rows={4}
              value={composeText}
              onChange={(e) => setComposeText(e.target.value)}
              placeholder={t("hr.compose-placeholder")}
              autoFocus
            />
            <div className="modal-actions">
              <button className="btn" onClick={() => setCompose(null)}>
                {t("common.cancel")}
              </button>
              <button className="btn btn-primary" disabled={!composeText.trim()} onClick={() => void sendCompose()}>
                {t("hr.send")}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
