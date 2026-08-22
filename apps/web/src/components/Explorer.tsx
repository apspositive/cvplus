import { useMemo, useRef, useState } from "react";
import type { FileInfo, SectionKind, SectionNode } from "@cvgood/shared";
import { useStore } from "../store/useStore";
import { createFile, deleteFile, isBinaryPath, isImagePath, renameFile, uploadImage } from "../api/client";
import { pieceForSection } from "../splitDoc";
import SourceControlPanel from "./SourceControlPanel";

const KIND_ICONS: Record<SectionKind, string> = {
  root: "🗂",
  preamble: "📄",
  part: "Ⅰ",
  chapter: "📖",
  section: "#",
  subsection: "##",
  subsubsection: "###",
  paragraph: "¶",
  h1: "#",
  h2: "##",
  h3: "###",
  h4: "####",
  h5: "#####",
  h6: "######",
};

/* ------------------------------- Files ------------------------------- */

function FileRow({ file, isMain }: { file: FileInfo; isMain: boolean }) {
  const currentFile = useStore((s) => s.currentFile);
  const openFile = useStore((s) => s.openFile);
  const refreshFiles = useStore((s) => s.refreshFiles);
  const addToast = useStore((s) => s.addToast);
  const current = useStore((s) => s.current);
  const active = currentFile?.path === file.path;

  const onRename = async () => {
    if (!current) return;
    const name = window.prompt("Rename file", file.name);
    if (!name || name === file.name) return;
    try {
      await renameFile(current.meta.id, file.path, name);
      const dir = file.path.slice(0, file.path.lastIndexOf("/") + 1);
      await refreshFiles(dir + name);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : "Failed to rename file");
    }
  };

  const onDelete = async () => {
    if (!current) return;
    if (!window.confirm(`Delete file "${file.name}"?`)) return;
    try {
      await deleteFile(current.meta.id, file.path);
      await refreshFiles();
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : "Failed to delete file");
    }
  };

  const binary = isBinaryPath(file.path);
  return (
    <li className={`file-row ${active ? "file-row-active" : ""} ${binary ? "file-row-binary" : ""}`}>
      <span className="file-icon">{isImagePath(file.path) ? "🖼" : "🗎"}</span>
      <button className="file-name" onClick={() => void openFile(file.path)} title={file.path}>
        {file.name}
      </button>
      {binary && <span className="badge badge-muted">{isImagePath(file.path) ? "img" : "orig"}</span>}
      {isMain && <span className="badge badge-main">main</span>}
      <span className="row-actions">
        <button className="icon-btn" onClick={() => void onRename()} title="Rename file">
          ✎
        </button>
        <button className="icon-btn" onClick={() => void onDelete()} title="Delete file">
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
}

function SectionRow({ node, depth, onSelect }: SectionRowProps) {
  const selectedSectionId = useStore((s) => s.selectedSectionId);
  const addChildSection = useStore((s) => s.addChildSection);
  const renameSection = useStore((s) => s.renameSection);
  const deleteSection = useStore((s) => s.deleteSection);
  const [expanded, setExpanded] = useState(true);
  const selected = selectedSectionId === node.id;

  const onAddChild = () => {
    const title = window.prompt("New section title");
    if (title) void addChildSection(node.id, title.trim());
  };

  const onRename = () => {
    const title = window.prompt("Rename section", node.title);
    if (title && title.trim() !== node.title) void renameSection(node.id, title.trim());
  };

  const onDelete = () => {
    if (!window.confirm(`Delete section "${node.title}" and its content?`)) return;
    void deleteSection(node.id);
  };

  return (
    <div className="tree-branch">
      <div
        className={`tree-row ${selected ? "tree-row-selected" : ""}`}
        style={{ paddingLeft: `${8 + depth * 14}px` }}
      >
        {node.children.length > 0 ? (
          <button
            className="tree-chevron"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? "Collapse" : "Expand"}
          >
            {expanded ? "▾" : "▸"}
          </button>
        ) : (
          <span className="tree-chevron tree-chevron-empty" />
        )}
        <span className="tree-kind" title={node.kind}>
          {KIND_ICONS[node.kind]}
        </span>
        <button className="tree-title" onClick={() => onSelect(node)}>
          {node.title}
        </button>
        <span className="row-actions">
          <button className="icon-btn" onClick={onAddChild} title="Add child section">
            +
          </button>
          <button className="icon-btn" onClick={onRename} title="Rename section">
            ✎
          </button>
          <button className="icon-btn" onClick={onDelete} title="Delete section">
            ✕
          </button>
        </span>
      </div>
      {expanded &&
        node.children.map((child) => <SectionRow key={child.id} node={child} depth={depth + 1} onSelect={onSelect} />)}
    </div>
  );
}

/* ------------------------------- Panel -------------------------------- */

/** Left panel: file list (with folders) + parsed section tree. */
export default function Explorer({ width }: { width?: number | null }) {
  const current = useStore((s) => s.current);
  const currentFile = useStore((s) => s.currentFile);
  const refreshFiles = useStore((s) => s.refreshFiles);
  const addToast = useStore((s) => s.addToast);
  const openFile = useStore((s) => s.openFile);
  const selectSection = useStore((s) => s.selectSection);
  const [uploading, setUploading] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  if (!current) return null;

  const onNewFile = async () => {
    const name = window.prompt("New file name (e.g. notes.md)");
    if (!name) return;
    try {
      await createFile(current.meta.id, { name: name.trim() });
      await refreshFiles();
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : "Failed to create file");
    }
  };

  /** Upload an image as a dependency file (images/) — insert it into a
   *  document with the editor's 🖼 Insert image button. */
  const onUploadImage = async (file: File) => {
    if (!current) return;
    setUploading(true);
    try {
      const { file: info } = await uploadImage(current.meta.id, file);
      await refreshFiles();
      addToast("success", `Image uploaded (${info.path}). Insert it with the editor's 🖼 button.`);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : "Failed to upload image");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  /** Clicking the document folder opens the whole document (all sections). */
  const onOpenFolder = (folder: string) => {
    if (!current) return;
    if (current.split?.folder === folder) {
      void openFile(current.split.mainFile);
    } else {
      addToast("info", `${folder}/ holds reference assets — open the main document to edit all sections.`);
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

  const roots = current.structure.nodes.flatMap((n) => (n.kind === "root" ? n.children : [n]));

  return (
    <aside className="explorer" style={width != null ? { width } : undefined}>
      <section className="explorer-section">
        <header className="explorer-header">
          <span className="explorer-title">Files</span>
          <div className="explorer-header-actions">
            <button
              className="btn btn-xs"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              title="Upload an image"
              aria-label="Upload image"
            >
              {uploading ? "…" : "🖼"}
            </button>
            <button className="btn btn-xs" onClick={() => void onNewFile()}>
              + New file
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
                    aria-label={isOpen ? "Collapse" : "Expand"}
                  >
                    {isOpen ? "▾" : "▸"}
                  </button>
                  <span className="file-icon">📁</span>
                  <button
                    className="file-name"
                    onClick={() => onOpenFolder(folder)}
                    title={isDocFolder ? "Open the whole document (all sections)" : `${folder}/ holds reference assets`}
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
          <span className="explorer-title">Sections</span>
        </header>
        <div className="section-tree">
          <div className="tree-branch">
            <div className="tree-row tree-row-root">
              <span className="tree-chevron tree-chevron-empty" />
              <span className="tree-kind" title="root">
                🗂
              </span>
              <button
                className="tree-title"
                onClick={() => void openFile(current.meta.mainFile)}
                title="Whole document — edit all sections"
              >
                Document
              </button>
              {current.split && <span className="badge badge-muted">all sections</span>}
            </div>
          </div>
          {roots.length === 0 ? (
            <p className="empty-hint">No sections — add headings to your main file.</p>
          ) : (
            roots.map((node) => <SectionRow key={node.id} node={node} depth={0} onSelect={onSelectSection} />)
          )}
        </div>
      </section>

      {/* Git-style source control (changes / commit / push / history) —
          combined with the document tree, like VS Code's Source control. */}
      <SourceControlPanel />
    </aside>
  );
}
