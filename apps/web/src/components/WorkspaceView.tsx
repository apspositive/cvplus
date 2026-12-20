import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import Explorer from "./Explorer";
import EditorPane from "./EditorPane";
import PreviewPane from "./PreviewPane";
import AssistantPanel from "./AssistantPanel";
import VersionHistoryPanel from "./VersionHistoryPanel";
import ExportMenu from "./ExportMenu";
import DocumentContextMenu from "./DocumentContextMenu";
import { BlocksPanel, TemplateApplyDialog } from "./DocumentTools";
import CvRevisionDialog from "./CvRevisionDialog";
import DocPane from "./DocPane";
import type { ProjectMeta } from "@cvgood/shared";
import { Icon, ResizeHandle } from "@cvgood/ui";
import { MAX_OPEN_DOCUMENTS, useStore } from "../store/useStore";
import { useResizableColumn } from "../columns";
import { formatOfImportTarget, importFile } from "../api/client";
import { useI18n } from "../i18n";

function formatLabel(format: string): string {
  switch (format) {
    case "latex":
      return "LaTeX";
    case "html":
      return "HTML";
    case "pdf":
      return "PDF";
    default:
      return "Markdown";
  }
}

/** HTML and PDF documents open in Preview mode by default. */
function prefersPreview(pathOrFormat?: string | null): boolean {
  if (!pathOrFormat) return false;
  const value = pathOrFormat.toLowerCase();
  return (
    value === "html" ||
    value === "pdf" ||
    value.endsWith(".html") ||
    value.endsWith(".htm") ||
    value.endsWith(".pdf")
  );
}

/** Page at "/project/:id" — Explorer + editor/preview + AI assistant. */
export default function WorkspaceView() {
  const { id } = useParams<"id">();
  const navigate = useNavigate();
  const current = useStore((s) => s.current);
  const currentLoading = useStore((s) => s.currentLoading);
  const loadProject = useStore((s) => s.loadProject);
  const openFile = useStore((s) => s.openFile);
  const updateMeta = useStore((s) => s.updateMeta);
  const openDocs = useStore((s) => s.openDocs);
  const activeDocId = useStore((s) => s.activeDocId);
  const multiPane = useStore((s) => s.multiPane);
  const setMultiPane = useStore((s) => s.setMultiPane);
  const closeDocument = useStore((s) => s.closeDocument);
  const currentFile = useStore((s) => s.currentFile);
  const activeDirty = useStore((s) => s.dirty);
  const saveStatus = useStore((s) => s.saveStatus);
  const dirty = useStore((s) => s.dirty);
  const addToast = useStore((s) => s.addToast);
  const setPreviewExport = useStore((s) => s.setPreviewExport);
  const splitProject = useStore((s) => s.splitProject);
  const requestConfirm = useStore((s) => s.requestConfirm);
  const { t } = useI18n();

  const [tabByDoc, setTabByDoc] = useState<Record<string, "editor" | "preview">>({});
  const [assistantOpen, setAssistantOpen] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [cvTool, setCvTool] = useState<"template" | "translate" | "fit" | "blocks" | null>(null);
  const [name, setName] = useState("");
  const [tabMenu, setTabMenu] = useState<{ project: ProjectMeta; x: number; y: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isPdfFile = Boolean(currentFile && /\.pdf$/i.test(currentFile.path));
  const activeProjectFormat =
    current?.meta.format ?? openDocs.find((d) => d.id === activeDocId)?.format ?? "markdown";
  const mainBase = (current?.meta.mainFile ?? "").split("/").pop()?.replace(/\.[^.]+$/, "").toLowerCase() ?? "";
  const importedFromPdf = Boolean(
    current &&
      current.meta.format !== "html" &&
      current.files.some((f) => {
        const lower = f.path.toLowerCase();
        if (!lower.startsWith("originals/") || !lower.endsWith(".pdf")) return false;
        return (f.name.replace(/\.pdf$/i, "").toLowerCase() || "") === mainBase;
      }),
  );
  const viewingMainFile = Boolean(currentFile && currentFile.path === current?.meta.mainFile);
  const previewPreferred = currentFile
    ? prefersPreview(currentFile.path) || (viewingMainFile && importedFromPdf)
    : prefersPreview(activeProjectFormat) || importedFromPdf;
  const tabKey = `${current?.meta.id ?? activeDocId ?? "none"}:${previewPreferred ? "previewable" : "editable"}`;
  const tab = tabByDoc[tabKey] ?? (previewPreferred ? "preview" : "editor");
  const setTab = (next: "editor" | "preview") =>
    setTabByDoc((prev) => ({ ...prev, [tabKey]: next }));

  /* Draggable pane widths (persisted in localStorage via ../columns). */
  const explorer = useResizableColumn("explorer", "right");
  const assistant = useResizableColumn("assistant", "left");

  /* Load (or switch to) the document and open its main file on first load. */
  useEffect(() => {
    if (!id) return;
    setName("");
    void (async () => {
      const ok = await loadProject(id);
      const st = useStore.getState();
      if (!ok) {
        // A 5th document was rejected — keep the URL on the still-open document.
        if (st.activeDocId && st.activeDocId !== id) navigate(`/project/${st.activeDocId}`, { replace: true });
        return;
      }
      if (st.current?.meta.id === id && !st.currentFile) {
        await st.openFile(st.current.meta.mainFile);
      }
    })();
  }, [id, loadProject, openFile, navigate]);

  /* Cmd/Ctrl+1..4 switches between the open document tabs. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      const index = Number(e.key) - 1;
      if (!Number.isInteger(index) || index < 0 || index >= MAX_OPEN_DOCUMENTS) return;
      const doc = useStore.getState().openDocs[index];
      if (!doc) return;
      e.preventDefault();
      if (doc.id !== useStore.getState().activeDocId) navigate(`/project/${doc.id}`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);

  /* Keep the editable name in sync with the server-side meta. */
  useEffect(() => {
    if (current) setName(current.meta.name);
  }, [current?.meta.name]);

  const commitName = () => {
    if (!current || name.trim() === current.meta.name) return;
    void updateMeta(current.meta.id, { name: name.trim() || t("ws.untitled") });
  };

  const onImport = async (files: File[]) => {
    if (!current || !files.length || importing) return;
    setImporting(true);
    const projectId = current.meta.id;
    try {
      if (!(await useStore.getState().ensureSaved())) return;
      const detail = await importFile(projectId, files, formatOfImportTarget(files[0].name));
      addToast("success", files.length === 1 ? t("ws.imported-one", { count: 1 }) : t("ws.imported", { count: files.length }));
      const st = useStore.getState();
      if (st.current?.meta.id === projectId) {
        useStore.setState({
          current: detail,
          openDocs: st.openDocs.map((doc) => doc.id === projectId ? { ...doc, format: detail.meta.format } : doc),
        });
        await st.openFile(detail.meta.mainFile);
      }
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("ws.import-failed"));
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  /* Divide the document into section files (or regenerate them). */
  const doSplit = async () => {
    if (!current) return;
    const ok = await splitProject(current.meta.id);
    if (ok) {
      const st = useStore.getState();
      if (st.current) await st.openFile(st.current.meta.mainFile);
    }
  };
  const onSplit = () => {
    if (!current) return;
    if (current.split) {
      requestConfirm(t("ws.re-split-confirm"), () => void doSplit());
    } else {
      void doSplit();
    }
  };

  const saveLabel = dirty
    ? t("ws.unsaved-label")
    : saveStatus === "saving"
      ? t("common.saving")
      : saveStatus === "error"
        ? t("ws.save-error")
        : t("common.saved");

  /** Resolve a tab's full ProjectMeta for its right-click context menu. */
  const projectForTab = (docId: string, name: string, format: ProjectMeta["format"]): ProjectMeta => {
    const st = useStore.getState();
    const found = [...st.projects, ...st.archivedProjects].find((p) => p.id === docId);
    if (found) return found;
    if (st.current?.meta.id === docId) return st.current.meta;
    return {
      id: docId,
      name,
      description: "",
      mainFile: "main.md",
      format,
      archived: false,
      ownerId: st.user?.id ?? "",
      tags: [],
      published: false,
      publishedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      stats: null,
    };
  };

  /** Close an open document tab and navigate to the next open document. */
  const onCloseTab = async (docId: string) => {
    await closeDocument(docId);
    const st = useStore.getState();
    if (st.activeDocId) navigate(`/project/${st.activeDocId}`);
    else navigate("/");
  };

  return (
    <div className="workspace">
      <header className="ws-topbar">
        <div className="ws-topbar-group ws-topbar-left">
          <Link to="/" className="icon-btn ws-back" title={t("ws.back-to-projects")} aria-label={t("ws.back-to-projects")}>
            <Icon name="arrow-left" size={16} />
          </Link>
          <input
            className="ws-name"
            value={name}
            placeholder={t("ws.project-name")}
            aria-label={t("ws.project-name")}
            onChange={(e) => setName(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
          {current && (
            <button
              className={`icon-btn ws-star ${current.meta.starred ? "ws-star-active" : ""}`}
              onClick={() => void updateMeta(current.meta.id, { starred: !current.meta.starred })}
              title={current.meta.starred ? t("catalogue.quick-remove") : t("catalogue.quick-add")}
              aria-label={current.meta.starred ? t("catalogue.quick-remove") : t("catalogue.quick-add")}
              aria-pressed={Boolean(current.meta.starred)}
            >
              <Icon name={current.meta.starred ? "star-filled" : "star"} size={16} />
            </button>
          )}
          {current && <span className="badge">{formatLabel(current.meta.format)}</span>}
          <span className={`save-indicator save-${saveStatus}`}>{saveLabel}</span>
        </div>

        <div className="ws-tabs" role="tablist">
          <button
            className={`ws-tab ${tab === "editor" ? "ws-tab-active" : ""}`}
            onClick={() => setTab("editor")}
            disabled={isPdfFile}
            title={isPdfFile ? t("ws.pdf-preview-only") : undefined}
          >
            {t("ws.editor")}
          </button>
          <button
            className={`ws-tab ${tab === "preview" ? "ws-tab-active" : ""}`}
            onClick={() => setTab("preview")}
          >
            {t("ws.preview")}
          </button>
        </div>

        <div className="ws-topbar-group ws-topbar-right">
          {openDocs.length > 1 && (
            <button
              className={`btn btn-sm ${multiPane ? "btn-active" : ""}`}
              onClick={() => void setMultiPane(!multiPane)}
              title={multiPane ? t("ws.single-view-title") : t("ws.two-by-two-title")}
              aria-pressed={multiPane}
            >
              <Icon name="grid" size={14} />
              {multiPane ? t("ws.single-view") : t("ws.two-by-two")}
            </button>
          )}
          {current && currentFile && !isPdfFile && (
            <button className="btn btn-sm" onClick={() => setCvTool("blocks")} title={t("tools.content-blocks")}>
              <Icon name="layout" size={14} /> {t("tools.content-blocks")}
            </button>
          )}
          {current && current.meta.format !== "html" && !isPdfFile && (
            <button
              className={`btn btn-sm ${current.split ? "btn-active" : ""}`}
              onClick={onSplit}
              title={current.split ? t("ws.re-split-title") : t("ws.split-title")}
            >
              {current.split ? t("ws.re-split") : t("ws.split")}
            </button>
          )}
          <button
            className={`btn btn-sm ${assistantOpen ? "btn-active" : ""}`}
            onClick={() => setAssistantOpen((v) => !v)}
            title={t("ws.ai-toggle")}
            aria-pressed={assistantOpen}
          >
            <Icon name="sparkles" size={14} />
            {t("ws.ai")}
          </button>
        </div>
      </header>

      {current && (
        <nav className="cv-workflow" aria-label={t("cv.workflow")}>
          <span className="cv-workflow-label">{t("cv.workflow")}</span>
          <button className="btn btn-sm" onClick={() => fileInputRef.current?.click()} disabled={importing}>
            <Icon name="file-plus" size={14} />
            {t(importing ? "catalogue.importing" : "cv.import")}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            hidden
            multiple
            accept=".pdf,.md,.markdown,.tex,.html,.htm,image/*"
            onChange={(e) => {
              const files = e.target.files ? [...e.target.files] : [];
              if (files.length > 0) void onImport(files);
            }}
          />
          <button className="btn btn-sm" onClick={() => setCvTool("template")} disabled={current.meta.format === "pdf"}>
            <Icon name="layout" size={14} /> {t("cv.find-template")}
          </button>
          <button className="btn btn-sm" onClick={() => setCvTool("translate")} disabled={!currentFile || isPdfFile}>
            <Icon name="globe" size={14} /> {t("cv.translate")}
          </button>
          <button className="btn btn-sm" onClick={() => setCvTool("fit")} disabled={!currentFile || isPdfFile}>
            <Icon name="sliders" size={14} /> {t("cv.fit")}
          </button>
          <button className="btn btn-sm" onClick={() => setHistoryOpen(true)} title={t("ws.history-title")}>
            <Icon name="history" size={14} />
            {t("ws.history")}
          </button>
          {current && (
            <ExportMenu
              projectId={current.meta.id}
              onPreview={() => {
                // Link export → preview: open the preview pane in export view, so
                // the document is shown exactly as it will be exported.
                setTab("preview");
                setPreviewExport(true);
              }}
            />
          )}

        </nav>
      )}

      {openDocs.length > 0 && (
        <div className="doc-tabs" role="tablist" aria-label={t("ws.open-documents")}>
          {openDocs.map((doc) => {
            const active = doc.id === activeDocId;
            return (
              <div
                key={doc.id}
                className={`doc-tab ${active ? "doc-tab-active" : ""}`}
                role="tab"
                aria-selected={active}
              >
                <button
                  className="doc-tab-title"
                  onClick={() => navigate(`/project/${doc.id}`)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setTabMenu({
                      project: projectForTab(doc.id, doc.name, doc.format),
                      x: e.clientX,
                      y: e.clientY,
                    });
                  }}
                  title={t("ws.tab-title", { name: doc.name, format: formatLabel(doc.format), n: openDocs.indexOf(doc) + 1 })}
                >
                  <span className="doc-tab-format">{formatLabel(doc.format)}</span>
                  <span className="doc-tab-name">{doc.name}</span>
                  {active && activeDirty && (
                    <span className="doc-tab-dirty" title={t("ws.unsaved")}>
                      <Icon name="dot" size={7} />
                    </span>
                  )}
                </button>
                <button
                  className="doc-tab-close"
                  onClick={(e) => {
                    e.stopPropagation();
                    void onCloseTab(doc.id);
                  }}
                  title={t("ws.close-tab", { name: doc.name })}
                  aria-label={t("ws.close-tab", { name: doc.name })}
                >
                  <Icon name="x" size={12} />
                </button>
              </div>
            );
          })}
          <span className="doc-tabs-count" title={t("ws.max-open-title")}>
            {openDocs.length}/{MAX_OPEN_DOCUMENTS}
          </span>
        </div>
      )}

      <div className="ws-body">
        {!multiPane && (
          <>
            <Explorer width={explorer.width} />
            <ResizeHandle {...explorer.handleProps} />
          </>
        )}
        <main className={`ws-main ${multiPane ? "ws-main-grid" : ""}`}>
          {multiPane ? (
            openDocs.length === 0 ? (
              <div className="pane-empty">
                <p>{t("ws.side-by-side-empty")}</p>
              </div>
            ) : (
              <div className="pane-grid" data-testid="pane-grid">
                {openDocs.slice(0, MAX_OPEN_DOCUMENTS).map((doc, i) => (
                  <DocPane key={doc.id} docId={doc.id} index={i} />
                ))}
              </div>
            )
          ) : currentLoading && !current ? (
            <div className="pane-empty">
              <p>{t("ws.loading-project")}</p>
            </div>
          ) : !current ? (
            <div className="pane-empty">
              <p>{t("ws.project-not-found")}</p>
              <Link to="/" className="btn btn-sm">
                {t("ws.back-to-projects")}
              </Link>
            </div>
          ) : tab === "editor" ? (
            <EditorPane />
          ) : (
            <PreviewPane />
          )}
        </main>
        {assistantOpen && !multiPane && (
          <>
            <ResizeHandle {...assistant.handleProps} />
            <AssistantPanel width={assistant.width} />
          </>
        )}
      </div>
      {cvTool === "blocks" && <BlocksPanel onClose={() => setCvTool(null)} />}
      {cvTool === "template" && <TemplateApplyDialog onClose={() => setCvTool(null)} />}
      {(cvTool === "translate" || cvTool === "fit") && <CvRevisionDialog kind={cvTool} onClose={() => setCvTool(null)} />}
      {historyOpen && current && <VersionHistoryPanel projectId={current.meta.id} onClose={() => setHistoryOpen(false)} />}
      {tabMenu && (
        <DocumentContextMenu
          project={tabMenu.project}
          x={tabMenu.x}
          y={tabMenu.y}
          onClose={() => setTabMenu(null)}
          onTrashed={() => {
            const next = useStore.getState().activeDocId;
            navigate(next ? `/project/${next}` : "/");
          }}
        />
      )}
    </div>
  );
}
