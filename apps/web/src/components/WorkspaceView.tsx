import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { DocFormat } from "@cvgood/shared";
import Explorer from "./Explorer";
import EditorPane from "./EditorPane";
import PreviewPane from "./PreviewPane";
import AssistantPanel from "./AssistantPanel";
import VersionHistoryPanel from "./VersionHistoryPanel";
import ExportMenu from "./ExportMenu";
import PublishBar from "./PublishBar";
import { ResizeHandle } from "@cvgood/ui";
import { useStore } from "../store/useStore";
import { useResizableColumn } from "../columns";
import { t } from "../i18n";

/** The main document's working formats, shown in the editor toolbar row. */
const MAIN_FORMATS: { value: DocFormat; label: string }[] = [
  { value: "markdown", label: "MD" },
  { value: "latex", label: "LaTeX" },
  { value: "html", label: "HTML" },
];

/** Page at "/project/:id" — Explorer + editor/preview + AI assistant. */
export default function WorkspaceView() {
  const { id } = useParams<"id">();
  const current = useStore((s) => s.current);
  const user = useStore((s) => s.user);
  const currentLoading = useStore((s) => s.currentLoading);
  const loadProject = useStore((s) => s.loadProject);
  const openFile = useStore((s) => s.openFile);
  const updateMeta = useStore((s) => s.updateMeta);
  const saveStatus = useStore((s) => s.saveStatus);
  const dirty = useStore((s) => s.dirty);

  const [tab, setTab] = useState<"editor" | "preview">("editor");
  /* The AI panel toggle only shows/hides the right-hand assistant column —
     the Explorer (sources) stays visible. */
  const [assistantOpen, setAssistantOpen] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [switchingFormat, setSwitchingFormat] = useState(false);
  const switchFormat = useStore((s) => s.switchFormat);
  const [name, setName] = useState("");
  /* A diff from source control shows in the editor window — make sure the
     editor tab is the active one so it's visible. */
  const diff = useStore((s) => s.diff);
  useEffect(() => {
    if (diff) setTab("editor");
  }, [diff]);
  /* Same for the published document opened from a publish line. */
  const publishedView = useStore((s) => s.publishedView);
  useEffect(() => {
    if (publishedView) setTab("editor");
  }, [publishedView]);
  /* Same for a binary asset (image / original PDF) opened from the files tab. */
  const assetView = useStore((s) => s.assetView);
  useEffect(() => {
    if (assetView) setTab("editor");
  }, [assetView]);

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

  const saveLabel = dirty
    ? t("Unsaved changes")
    : saveStatus === "saving"
      ? t("Saving…")
      : saveStatus === "error"
        ? t("Save error")
        : t("Saved");

  const onSwitchFormat = async (format: DocFormat) => {
    if (switchingFormat) return;
    setSwitchingFormat(true);
    await switchFormat(format);
    setSwitchingFormat(false);
  };

  return (
    <div className="workspace">
      <header className="ws-topbar">
        {/* Left cell: exactly the Explorer column's width — the document name
            aligns with the file sections below it. */}
        <div className="ws-topbar-left" style={explorer.width != null ? { width: explorer.width } : undefined}>
          <Link to="/" className="btn btn-sm" title={t("Back to projects")}>
            ←
          </Link>
          <input
            className="ws-name"
            value={name}
            placeholder={t("Project name")}
            onChange={(e) => setName(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
          <span className={`save-indicator save-${saveStatus}`}>{saveLabel}</span>
        </div>

        {/* Right cell: starts exactly at the editor/preview column's left edge. */}
        <div className="ws-topbar-right">
          {/* Editor | Preview | Export — one segmented block (like VS Code tabs). */}
          <div className="ws-tabs" role="tablist" aria-label="Workspace view">
          <button
            className={`ws-tab ${tab === "editor" ? "ws-tab-active" : ""}`}
            role="tab"
            aria-selected={tab === "editor"}
            onClick={() => setTab("editor")}
          >
            {t("Editor")}
          </button>
          <button
            className={`ws-tab ${tab === "preview" ? "ws-tab-active" : ""}`}
            role="tab"
            aria-selected={tab === "preview"}
            onClick={() => setTab("preview")}
          >
            {t("Preview")}
          </button>
          {current && <ExportMenu projectId={current.meta.id} variant="tab" />}
        </div>

        {/* Publish directly from the header — no need to switch views. */}
        {current && user && <PublishBar project={current.meta} user={user} variant="topbar" />}
        <button className="btn btn-sm" onClick={() => setHistoryOpen(true)} title={t("Version history")}>
          {t("History")}
        </button>

        {/* Working format of the main document — aligned with the editor
            window's right end (margin-right = AI panel width), the switcher
            converts the main file in place. */}
        <div
          className="format-switch"
          role="group"
          aria-label={t("Format")}
          style={assistantOpen && assistant.width != null ? { marginRight: assistant.width } : undefined}
        >
          {MAIN_FORMATS.map((f) => (
            <button
              key={f.value}
              className={`format-switch-btn ${current?.meta.format === f.value ? "format-switch-active" : ""}`}
              onClick={() => void onSwitchFormat(f.value)}
              disabled={switchingFormat || current?.meta.format === f.value}
              title={f.label}
              aria-pressed={current?.meta.format === f.value}
            >
              {f.label}
            </button>
          ))}
        </div>
        <button
          className={`btn btn-sm panel-toggle ${assistantOpen ? "" : "btn-active"}`}
          onClick={() => setAssistantOpen((v) => !v)}
          title={assistantOpen ? t("Collapse AI panel") : t("Expand AI panel")}
          aria-label="Toggle AI panel"
          aria-pressed={assistantOpen}
        >
          <span className="panel-toggle-glyph">{assistantOpen ? ">" : "<"}</span>
        </button>
        </div>
      </header>

      <div className="ws-body">
        <Explorer width={explorer.width} />
        <ResizeHandle {...explorer.handleProps} />
        <main className="ws-main">
          {currentLoading && !current ? (
            <div className="pane-empty">
              <p>{t("Loading project…")}</p>
            </div>
          ) : !current ? (
            <div className="pane-empty">
              <p>{t("Project not found.")}</p>
              <Link to="/" className="btn btn-sm">
                {t("Back to projects")}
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
