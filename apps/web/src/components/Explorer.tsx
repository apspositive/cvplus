import { useEffect, useMemo, useRef, useState } from "react";
import type { FileInfo, SectionKind, SectionNode } from "@cvgood/shared";
import { useStore } from "../store/useStore";
import {
  createFile,
  deleteFile,
  isBinaryPath,
  isImagePath,
  renameFile,
  uploadImage,
} from "../api/client";
import { droppedFiles, splitDroppedFiles } from "../assets";
import { importDroppedDocuments } from "../dropImport";
import { pieceForSection } from "../splitDoc";
import SourceControlPanel from "./SourceControlPanel";
import { t } from "../i18n";

const KIND_ICONS: Record<SectionKind, string> = {
  root: "🗂",
  preamble: "📄",
  part: "Ⅰ",
  chapter: "📖",
  section: "§",
  subsection: "§",
  subsubsection: "§",
  paragraph: "¶",
  cvsection: "§",
  cvsubsection: "§",
  cvsubsubsection: "§",
  /* Clean text badges — the raw heading syntax (#, ##, ...) was too noisy. */
  h1: "H1",
  h2: "H2",
  h3: "H3",
  h4: "H4",
  h5: "H5",
  h6: "H6",
};

/* ------------------------------- Files ------------------------------- */

function FileRow({ file, isMain }: { file: FileInfo; isMain: boolean }) {
  const currentFile = useStore((s) => s.currentFile);
  const assetView = useStore((s) => s.assetView);
  const openFile = useStore((s) => s.openFile);
  const openAsset = useStore((s) => s.openAsset);
  const refreshFiles = useStore((s) => s.refreshFiles);
  const addToast = useStore((s) => s.addToast);
  const current = useStore((s) => s.current);
  const active = currentFile?.path === file.path || assetView?.path === file.path;

  const onRename = async () => {
    if (!current) return;
    const name = window.prompt(t("Rename file"), file.name);
    if (!name || name === file.name) return;
    try {
      await renameFile(current.meta.id, file.path, name);
      const dir = file.path.slice(0, file.path.lastIndexOf("/") + 1);
      await refreshFiles(dir + name);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("Failed to rename file"));
    }
  };

  const onDelete = async () => {
    if (!current) return;
    if (!window.confirm(t('Delete file "{name}"?', { name: file.name }))) return;
    try {
      await deleteFile(current.meta.id, file.path);
      await refreshFiles();
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("Failed to delete file"));
    }
  };

  const binary = isBinaryPath(file.path);
  return (
    <li className={`file-row ${active ? "file-row-active" : ""} ${binary ? "file-row-binary" : ""}`}>
      <span className="file-icon">{isImagePath(file.path) ? "🖼" : "🗎"}</span>
      <button
        className="file-name"
        onClick={() => void (binary ? openAsset(file.path) : openFile(file.path))}
        title={binary ? `${file.path} — preview in the editor` : file.path}
      >
        {file.name}
      </button>
      {binary && <span className="badge badge-muted">{isImagePath(file.path) ? "img" : "orig"}</span>}
      {isMain && <span className="badge badge-main">main</span>}
      <span className="row-actions">
        <button className="icon-btn" onClick={() => void onRename()} title={t("Rename file")}>
          ✎
        </button>
        <button className="icon-btn" onClick={() => void onDelete()} title={t("Delete file")}>
          ✕
        </button>
      </span>
    </li>
  );
}

/* ------------------------------ Sections ------------------------------ */

interface SectionRowProps {
  node: SectionNode;
  depth: number;
  onSelect: (node: SectionNode) => void;
  /** During search the tree is fully expanded and matches are highlighted. */
  forceExpanded?: boolean;
  highlight?: string;
}

/** Case-insensitive <mark> highlight of the first query occurrence. */
function Highlight({ text, q }: { text: string; q: string }) {
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark>{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  );
}

function SectionRow({ node, depth, onSelect, forceExpanded, highlight }: SectionRowProps) {
  const selectedSectionId = useStore((s) => s.selectedSectionId);
  /* The outline follows the editor cursor: the block under the cursor is
     highlighted (tree click selection is the fallback before any edit). */
  const currentSectionId = useStore((s) => s.currentSectionId);
  const sectionsBusy = useStore((s) => s.sectionsBusy);
  const addChildSection = useStore((s) => s.addChildSection);
  const renameSection = useStore((s) => s.renameSection);
  const deleteSection = useStore((s) => s.deleteSection);
  const [expanded, setExpanded] = useState(true);
  const selected = (currentSectionId ?? selectedSectionId) === node.id;
  const isExpanded = forceExpanded || expanded;

  const onAddChild = () => {
    const title = window.prompt(t("New section title"));
    if (title) void addChildSection(node.id, title.trim());
  };

  const onRename = () => {
    const title = window.prompt(t("Rename section"), node.title);
    if (title && title.trim() !== node.title) void renameSection(node.id, title.trim());
  };

  const onDelete = () => {
    if (!window.confirm(t('Delete section "{title}" and its content?', { title: node.title }))) return;
    void deleteSection(node.id);
  };

  return (
    <div className="tree-branch">
      <div
        className={`tree-row ${selected ? "tree-row-selected" : ""}`}
        data-section-id={node.id}
        style={{ paddingLeft: `${8 + depth * 14}px` }}
      >
        {node.children.length > 0 ? (
          <button
            className="tree-chevron"
            onClick={() => setExpanded((v) => !v)}
            aria-label={isExpanded ? t("Collapse") : t("Expand")}
          >
            {isExpanded ? "▾" : "▸"}
          </button>
        ) : (
          <span className="tree-chevron tree-chevron-empty" />
        )}
        <span className="tree-kind" title={node.kind}>
          {KIND_ICONS[node.kind]}
        </span>
        <button className="tree-title" onClick={() => onSelect(node)}>
          {highlight ? <Highlight text={node.title} q={highlight} /> : node.title}
        </button>
        <span className="row-actions">
          <button className="icon-btn" onClick={onAddChild} title={t("Add child section")} disabled={sectionsBusy}>
            +
          </button>
          <button className="icon-btn" onClick={onRename} title={t("Rename section")} disabled={sectionsBusy}>
            ✎
          </button>
          <button className="icon-btn" onClick={onDelete} title={t("Delete section")} disabled={sectionsBusy}>
            ✕
          </button>
        </span>
      </div>
      {isExpanded &&
        node.children.map((child) => (
          <SectionRow key={child.id} node={child} depth={depth + 1} onSelect={onSelect} forceExpanded={forceExpanded} highlight={highlight} />
        ))}
    </div>
  );
}

/* ------------------------------- Panel -------------------------------- */

/** Left panel: file list (with folders) + parsed section tree. */
export default function Explorer({ width }: { width?: number | null }) {
  const current = useStore((s) => s.current);
  const currentFile = useStore((s) => s.currentFile);
  const content = useStore((s) => s.content);
  const refreshFiles = useStore((s) => s.refreshFiles);
  const addToast = useStore((s) => s.addToast);
  const openFile = useStore((s) => s.openFile);
  const selectSection = useStore((s) => s.selectSection);
  const currentSectionId = useStore((s) => s.currentSectionId);
  const sectionsBusy = useStore((s) => s.sectionsBusy);
  /* View switch (project content ↔ history) is lifted to the store so the
     version-history modal can jump the panel to a specific commit. */
  const explorerView = useStore((s) => s.explorerView);
  const setExplorerView = useStore((s) => s.setExplorerView);
  const historyFocus = useStore((s) => s.historyFocus);
  const [uploading, setUploading] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  /* Full-text search over the open document, grouped by section. */
  const [sectionQuery, setSectionQuery] = useState("");

  const groups = useMemo(() => {
    const root: FileInfo[] = [];
    const folders = new Map<string, FileInfo[]>();
    for (const f of current?.files ?? []) {
      const slash = f.path.indexOf("/");
      if (slash === -1) root.push(f);
      else {
        const folder = f.path.slice(0, slash);
        const list = folders.get(folder) ?? [];
        list.push(f);
        folders.set(folder, list);
      }
    }
    return { root, folders: [...folders.entries()].sort((a, b) => a[0].localeCompare(b[0])) };
  }, [current?.files]);

  /* Lines of the open document for full-text search — computed before the
     `current` guard so the hook order stays stable across renders. */
  const docLines = useMemo(() => content.split("\n"), [content]);

  /* The tree roots are derived from the parsed structure — memoized before
     the `current` guard (hook order must be identical every render) and
     stable between renders, which keeps re-renders cheap: the Explorer
     re-renders on every editor keystroke because it subscribes to `content`. */
  const roots = useMemo(
    () => (current?.structure.nodes ?? []).flatMap((n) => (n.kind === "root" ? n.children : [n])),
    [current?.structure.nodes],
  );

  /* ---- full-text search over the open document, grouped by section ----
     A section matches when the query appears in its title or anywhere in
     its line range of the open document. Matched sections keep all their
     children so the result is browsable like the normal outline. */
  const q = sectionQuery.trim();
  const qLower = q.toLowerCase();
  const sectionText = (node: SectionNode): string => {
    const start = Math.max(0, (node.startLine ?? 1) - 1);
    const end = Math.min(docLines.length, Math.max(node.startLine ?? 1, node.endLine ?? node.startLine ?? 1));
    return docLines.slice(start, end).join("\n").toLowerCase();
  };
  const sectionMatches = (node: SectionNode): boolean =>
    qLower.length > 0 && (node.title.toLowerCase().includes(qLower) || sectionText(node).includes(qLower));
  const filterTree = (nodes: SectionNode[]): SectionNode[] => {
    const out: SectionNode[] = [];
    for (const node of nodes) {
      const self = sectionMatches(node);
      const children = filterTree(node.children);
      if (self || children.length > 0) out.push({ ...node, children: self ? node.children : children });
    }
    return out;
  };
  const countMatches = (nodes: SectionNode[]): number =>
    nodes.reduce((acc, n) => acc + (sectionMatches(n) ? 1 : 0) + countMatches(n.children), 0);
  /* Only recompute the filtered tree when the query, the document text or the
     structure changed — not on every unrelated Explorer re-render. */
  const filteredRoots = useMemo(() => (qLower ? filterTree(roots) : roots), [qLower, roots, docLines]);
  const matchCount = useMemo(
    () => (qLower ? countMatches(roots) : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [qLower, roots, docLines],
  );

  /* Keep the block under the editor cursor visible in the outline. */
  useEffect(() => {
    if (!currentSectionId || !treeRef.current) return;
    const row = treeRef.current.querySelector<HTMLElement>(`[data-section-id="${CSS.escape(currentSectionId)}"]`);
    row?.scrollIntoView?.({ block: "nearest" });
  }, [currentSectionId]);

  if (!current) return null;

  const onNewFile = async () => {
    const name = window.prompt(t("New file name (e.g. notes.md)"));
    if (!name) return;
    try {
      await createFile(current.meta.id, { name: name.trim() });
      await refreshFiles();
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("Failed to create file"));
    }
  };

  /** Upload an image as a dependency file (assets/) — insert it into a
   *  document with the editor's 🖼 Insert image button. */
  const onUploadImage = async (file: File) => {
    if (!current) return;
    setUploading(true);
    try {
      const { file: info } = await uploadImage(current.meta.id, file);
      await refreshFiles();
      addToast("success", t("Image uploaded ({path}). Insert it with the editor's 🖼 button.", { path: info.path }));
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("Failed to upload image"));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  /*
   * Drop onto the files tab: images are uploaded to assets/, supported
   * documents are imported like the workspace's Import button (they become
   * project files, the first one may become the main file), and anything else
   * is skipped with a toast.
   */
  const onDropFiles = async (files: File[]) => {
    if (!current || files.length === 0) return;
    const { images, documents, unsupported } = splitDroppedFiles(files);
    if (unsupported.length > 0) {
      addToast(
        "info",
        t("Skipped {names} — not a supported document (PDF, Markdown, LaTeX, HTML or CVgood JSON).", {
          names: unsupported.map((f) => f.name).join(", "),
        }),
      );
    }
    if (images.length > 0) {
      setUploading(true);
      try {
        for (const file of images) await uploadImage(current.meta.id, file);
        await refreshFiles();
        addToast(
          "success",
          t("Uploaded {n} image(s) to assets/ — reference them with ![alt](assets/…)", { n: images.length }),
        );
      } catch (err) {
        addToast("error", err instanceof Error ? err.message : t("Failed to upload image"));
      } finally {
        setUploading(false);
      }
    }
    if (documents.length > 0) {
      try {
        await importDroppedDocuments(current.meta.id, documents);
        addToast("success", t(documents.length === 1 ? "Imported {count} file" : "Imported {count} files", { count: documents.length }));
        const st = useStore.getState();
        if (st.current) await st.openFile(st.current.meta.mainFile);
      } catch (err) {
        addToast("error", err instanceof Error ? err.message : t("Failed to import file"));
      }
    }
  };

  const onDragOver = (e: React.DragEvent) => {
    if (explorerView !== "project") return;
    e.preventDefault();
    setDragOver(true);
  };
  const onDragLeave = () => setDragOver(false);
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    void onDropFiles(droppedFiles(e));
  };

  /** Clicking the document folder opens the whole document (all sections). */
  const onOpenFolder = (folder: string) => {
    if (!current) return;
    if (current.split?.folder === folder) {
      void openFile(current.split.mainFile);
    } else {
      addToast("info", t("{folder}/ holds reference assets — open the main document to edit all sections.", { folder }));
    }
  };

  /**
   * Clicking a section: when the merged document is open and it is split,
   * open the piece file that contains the section (edit only that section);
   * otherwise select it in the editor as usual.
   */
  const onSelectSection = (node: SectionNode) => {
    if (current.split && currentFile?.path === current.meta.mainFile) {
      const piece = pieceForSection(node, current.structure.nodes, current.split);
      if (piece && current.files.some((f) => f.path === piece)) {
        void (async () => {
          await openFile(piece);
          selectSection(node.id);
        })();
        return;
      }
    }
    selectSection(node.id);
  };

  const toggleFolder = (folder: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(folder)) next.delete(folder);
      else next.add(folder);
      return next;
    });
  };

  return (
    <aside
      className={`explorer${dragOver ? " drop-active" : ""}`}
      style={width != null ? { width } : undefined}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="explorer-tabs" role="tablist" aria-label={t("Explorer view")}>
        <button
          className={`explorer-tab ${explorerView === "project" ? "explorer-tab-active" : ""}`}
          role="tab"
          aria-selected={explorerView === "project"}
          onClick={() => setExplorerView("project")}
        >
          {t("Project")}
        </button>
        <button
          className={`explorer-tab ${explorerView === "history" ? "explorer-tab-active" : ""}`}
          role="tab"
          aria-selected={explorerView === "history"}
          onClick={() => setExplorerView("history")}
        >
          {t("History")}
        </button>
      </div>

      <div className="explorer-scroll">
      {explorerView === "project" ? (
      <>
      <section className="explorer-section">
        <header className="explorer-header">
          <span className="explorer-title">{t("Files")}</span>
          <div className="explorer-header-actions">
            <button
              className="btn btn-xs"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              title={t("Upload an image")}
              aria-label={t("Upload image")}
            >
              {uploading ? "…" : "🖼"}
            </button>
            <button className="btn btn-xs" onClick={() => void onNewFile()}>
              {t("+ New file")}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              hidden
              accept="image/*"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void onUploadImage(file);
              }}
            />
          </div>
        </header>
        <ul className="file-list">
          {groups.root.map((file) => (
            <FileRow key={file.path} file={file} isMain={file.path === current.meta.mainFile} />
          ))}
          {groups.folders.map(([folder, files]) => {
            const isOpen = !collapsed.has(folder);
            const isDocFolder = current.split?.folder === folder;
            return (
              <li key={folder} className="folder-group">
                <div className="file-row folder-row">
                  <button
                    className="tree-chevron"
                    onClick={() => toggleFolder(folder)}
                    aria-label={isOpen ? t("Collapse") : t("Expand")}
                  >
                    {isOpen ? "▾" : "▸"}
                  </button>
                  <span className="file-icon">📁</span>
                  <button
                    className="file-name"
                    onClick={() => onOpenFolder(folder)}
                    title={isDocFolder ? t("Open the whole document (all sections)") : `${folder}/ holds reference assets`}
                  >
                    {folder}/
                  </button>
                  <span className="badge badge-muted">{files.length}</span>
                </div>
                {isOpen && (
                  <ul className="file-list file-list-nested">
                    {files.map((file) => (
                      <FileRow key={file.path} file={file} isMain={file.path === current.meta.mainFile} />
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="explorer-section">
        <header className="explorer-header">
          <span className="explorer-title">
            {t("Sections")}
            {sectionsBusy && (
              <span className="spinner spinner-xs" role="status" aria-label={t("Updating sections…")} />
            )}
          </span>
        </header>
        <input
          className="section-search"
          type="search"
          placeholder={t("Search sections…")}
          value={sectionQuery}
          onChange={(e) => setSectionQuery(e.target.value)}
          aria-label={t("Search sections and document text")}
        />
        {qLower.length > 0 && (
          <p className="sc-hint section-search-meta">
            {t(matchCount === 1 ? "{n} section matches" : "{n} sections match", { n: matchCount })}
          </p>
        )}
        <div className="section-tree" ref={treeRef}>
          {qLower.length === 0 && (
            <div className="tree-branch">
              <div className="tree-row tree-row-root">
                <span className="tree-chevron tree-chevron-empty" />
                <span className="tree-kind" title="root">
                  🗂
                </span>
                <button
                  className="tree-title"
                  onClick={() => void openFile(current.meta.mainFile)}
                  title={t("Whole document — edit all sections")}
                >
                  {t("Document")}
                </button>
                {current.split && <span className="badge badge-muted">{t("all sections")}</span>}
              </div>
            </div>
          )}
          {filteredRoots.length === 0 ? (
            <p className="empty-hint">
              {qLower ? t("No sections match your search.") : t("No sections — add headings to your main file.")}
            </p>
          ) : (
            filteredRoots.map((node) => (
              <SectionRow
                key={node.id}
                node={node}
                depth={0}
                onSelect={onSelectSection}
                forceExpanded={qLower.length > 0}
                highlight={q || undefined}
              />
            ))
          )}
        </div>
      </section>
      </>
      ) : (
        /* History is its own view now — hidden while files/sections show. */
        <SourceControlPanel
          focus={historyFocus && historyFocus.projectId === current.meta.id ? historyFocus : undefined}
        />
      )}
      </div>
    </aside>
  );
}
