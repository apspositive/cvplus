import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import Explorer from "./Explorer";
import EditorPane from "./EditorPane";
import PreviewPane from "./PreviewPane";
import AssistantPanel from "./AssistantPanel";
import VersionHistoryPanel from "./VersionHistoryPanel";
import ExportMenu from "./ExportMenu";
import { ResizeHandle } from "@cvgood/ui";
import { useStore } from "../store/useStore";
import { useResizableColumn } from "../columns";
import { formatOfImportTarget, importFile } from "../api/client";

function formatLabel(format: string): string {
  switch (format) {
    case "latex":
      return "LaTeX";
    case "html":
      return "HTML";
    default:
      return "Markdown";
  }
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
  const saveStatus = useStore((s) => s.saveStatus);
  const dirty = useStore((s) => s.dirty);
  const openSettings = useStore((s) => s.openSettings);
  const addToast = useStore((s) => s.addToast);
  const setPreviewExport = useStore((s) => s.setPreviewExport);
  const splitProject = useStore((s) => s.splitProject);
  const requestConfirm = useStore((s) => s.requestConfirm);

  const [tab, setTab] = useState<"editor" | "preview">("editor");
  const [assistantOpen, setAssistantOpen] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [name, setName] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  /* Draggable pane widths (persisted in localStorage via ../columns). */
  const explorer = useResizableColumn("explorer", "right");
  const assistant = useResizableColumn("assistant", "left");

  /* Load the project and open its main file. */
  useEffect(() => {
    if (!id) return;
    setName("");
    void (async () => {
      await loadProject(id);
      const st = useStore.getState();
      if (st.current) await st.openFile(st.current.meta.mainFile);
    })();
  }, [id, loadProject, openFile]);

  /* Keep the editable name in sync with the server-side meta. */
  useEffect(() => {
    if (current) setName(current.meta.name);
  }, [current?.meta.name]);

  const commitName = () => {
    if (!current || name.trim() === current.meta.name) return;
    void updateMeta(current.meta.id, { name: name.trim() || "Untitled" });
  };

  const onImport = async (files: File[]) => {
    if (!current || files.length === 0) return;
    try {
      await importFile(current.meta.id, files, formatOfImportTarget(files[0].name));
      addToast("success", `Imported ${files.length} file${files.length > 1 ? "s" : ""}`);
      await loadProject(current.meta.id);
      const st = useStore.getState();
      if (st.current) await st.openFile(st.current.meta.mainFile);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : "Failed to import file");
    } finally {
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
      requestConfirm(
        "Re-split will regenerate the section files from the current document (hand-made files in sections/ are kept). Continue?",
        () => void doSplit(),
      );
    } else {
      void doSplit();
    }
  };

  const saveLabel = dirty
    ? "Unsaved changes"
    : saveStatus === "saving"
      ? "Saving…"
      : saveStatus === "error"
        ? "Save error"
        : "Saved";

  return (
    <div className="workspace">
      <header className="ws-topbar">
        <Link to="/" className="btn btn-sm" title="Back to projects">
          ←
        </Link>
        <input
          className="ws-name"
          value={name}
          placeholder="Project name"
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        {current && <span className="badge">{formatLabel(current.meta.format)}</span>}
        <span className={`save-indicator save-${saveStatus}`}>{saveLabel}</span>

        <div className="ws-tabs" role="tablist">
          <button
            className={`ws-tab ${tab === "editor" ? "ws-tab-active" : ""}`}
            onClick={() => setTab("editor")}
          >
            Editor
          </button>
          <button
            className={`ws-tab ${tab === "preview" ? "ws-tab-active" : ""}`}
            onClick={() => setTab("preview")}
          >
            Preview
          </button>
        </div>

        <button className="btn btn-sm" onClick={() => setHistoryOpen(true)} title="Version history">
          History
        </button>
        {current && current.meta.format !== "html" && (
          <button
            className={`btn btn-sm ${current.split ? "btn-active" : ""}`}
            onClick={onSplit}
            title={
              current.split
                ? "Regenerate the section files from the current document"
                : "Divide the document into separate section files"
            }
          >
            {current.split ? "Re-split" : "Split"}
          </button>
        )}
        {current && <ExportMenu projectId={current.meta.id} onPreview={() => {
          // Link export → preview: open the preview pane in export view, so
          // the document is shown exactly as it will be exported.
          setTab("preview");
          setPreviewExport(true);
        }} />}

        <button className="btn btn-sm" onClick={() => fileInputRef.current?.click()}>
          Import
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
        <button
          className={`btn btn-sm ${assistantOpen ? "btn-active" : ""}`}
          onClick={() => setAssistantOpen((v) => !v)}
          title="Toggle AI assistant"
        >
          AI
        </button>
        <button className="icon-btn" onClick={openSettings} title="Settings" aria-label="Settings">
          ⚙
        </button>
      </header>

      <div className="ws-body">
        <Explorer width={explorer.width} />
        <ResizeHandle {...explorer.handleProps} />
        <main className="ws-main">
          {currentLoading && !current ? (
            <div className="pane-empty">
              <p>Loading project…</p>
            </div>
          ) : !current ? (
            <div className="pane-empty">
              <p>Project not found.</p>
              <Link to="/" className="btn btn-sm">
                Back to projects
              </Link>
            </div>
          ) : tab === "editor" ? (
            <EditorPane />
          ) : (
            <PreviewPane />
          )}
        </main>
        {assistantOpen && (
          <>
            <ResizeHandle {...assistant.handleProps} />
            <AssistantPanel width={assistant.width} />
          </>
        )}
      </div>
      {historyOpen && current && <VersionHistoryPanel projectId={current.meta.id} onClose={() => setHistoryOpen(false)} />}
    </div>
  );
}
