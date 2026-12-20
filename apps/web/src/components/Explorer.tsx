import { useMemo, useRef, useState } from "react";
import type { FileInfo, SectionKind, SectionNode } from "@cvgood/shared";
import { Icon, type IconName } from "@cvgood/ui";
import { useStore } from "../store/useStore";
import { createFile, deleteFile, isBinaryPath, isImagePath, renameFile, uploadImage } from "../api/client";
import { pieceForSection } from "../splitDoc";
import SourceControlPanel from "./SourceControlPanel";
import { useI18n } from "../i18n";

const KIND_ICONS: Partial<Record<SectionKind, IconName>> = {
  root: "layout",
  preamble: "file-text",
  chapter: "book",
};

const KIND_SYMBOLS: Partial<Record<SectionKind, string>> = {
  part: "Ⅰ",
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
  const { t } = useI18n();
  const active = currentFile?.path === file.path;

  const onRename = async () => {
    if (!current) return;
    const name = window.prompt(t("explorer.rename-file-prompt"), file.name);
    if (!name || name === file.name) return;
    try {
      await renameFile(current.meta.id, file.path, name);
      const dir = file.path.slice(0, file.path.lastIndexOf("/") + 1);
      await refreshFiles(dir + name);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("explorer.rename-failed"));
    }
  };

  const onDelete = async () => {
    if (!current) return;
    if (!window.confirm(t("explorer.delete-file-confirm", { name: file.name }))) return;
    try {
      await deleteFile(current.meta.id, file.path);
      await refreshFiles();
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("explorer.delete-failed"));
    }
  };

  const binary = isBinaryPath(file.path);
  const pdf = file.path.toLowerCase().endsWith(".pdf");
  return (
    <li className={`file-row ${active ? "file-row-active" : ""} ${binary ? "file-row-binary" : ""} ${pdf ? "file-row-pdf" : ""}`}>
      <span className="file-icon">
        <Icon name={isImagePath(file.path) ? "image" : pdf ? "file-text" : "file"} size={14} />
      </span>
      <button
        className="file-name"
        onClick={() => void openFile(file.path)}
        title={pdf ? t("explorer.preview-pdf", { path: file.path }) : file.path}
      >
        {file.name}
      </button>
      {binary && <span className="badge badge-muted">{isImagePath(file.path) ? "img" : pdf ? "PDF" : "orig"}</span>}
      {isMain && <span className="badge badge-main">main</span>}
      <span className="row-actions">
        <button className="icon-btn" onClick={() => void onRename()} title={t("explorer.rename-file")} aria-label={t("explorer.rename-file")}>
          <Icon name="edit" size={13} />
        </button>
        <button className="icon-btn" onClick={() => void onDelete()} title={t("explorer.delete-file")} aria-label={t("explorer.delete-file")}>
          <Icon name="x" size={13} />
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
  const { t } = useI18n();

  const onAddChild = () => {
    const title = window.prompt(t("explorer.new-section-title"));
    if (title) void addChildSection(node.id, title.trim());
  };

  const onRename = () => {
    const title = window.prompt(t("explorer.rename-section"), node.title);
    if (title && title.trim() !== node.title) void renameSection(node.id, title.trim());
  };

  const onDelete = () => {
    if (!window.confirm(t("explorer.delete-section-confirm", { title: node.title }))) return;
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
            aria-label={expanded ? t("catalogue.collapse") : t("catalogue.expand")}
          >
            <Icon name={expanded ? "chevron-down" : "chevron-right"} size={12} />
          </button>
        ) : (
          <span className="tree-chevron tree-chevron-empty" />
        )}
        <span className="tree-kind" title={node.kind}>
          {KIND_ICONS[node.kind] ? (
            <Icon name={KIND_ICONS[node.kind]!} size={13} />
          ) : (
            KIND_SYMBOLS[node.kind]
          )}
        </span>
        <button className="tree-title" onClick={() => onSelect(node)}>
          {node.title}
        </button>
        <span className="row-actions">
          <button className="icon-btn" onClick={onAddChild} title={t("explorer.add-child-section")} aria-label={t("explorer.add-child-section")}>
            <Icon name="plus" size={13} />
          </button>
          <button className="icon-btn" onClick={onRename} title={t("explorer.rename-section-aria")} aria-label={t("explorer.rename-section-aria")}>
            <Icon name="edit" size={13} />
          </button>
          <button className="icon-btn" onClick={onDelete} title={t("explorer.delete-section")} aria-label={t("explorer.delete-section")}>
            <Icon name="x" size={13} />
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
  const { t } = useI18n();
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
    const name = window.prompt(t("explorer.new-file-prompt"));
    if (!name) return;
    try {
      await createFile(current.meta.id, { name: name.trim() });
      await refreshFiles();
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("explorer.create-file-failed"));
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
      addToast("success", t("explorer.image-uploaded", { path: info.path }));
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("explorer.image-upload-failed"));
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
      addToast("info", t("explorer.reference-assets-hint", { folder }));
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
          <span className="explorer-title">{t("explorer.files")}</span>
          <div className="explorer-header-actions">
            <button
              className="btn btn-xs"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              title={t("explorer.upload-image")}
              aria-label={t("explorer.upload-image-aria")}
            >
              {uploading ? "…" : <Icon name="image" size={14} />}
            </button>
            <button className="btn btn-xs" onClick={() => void onNewFile()}>
              {t("explorer.new-file")}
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
                    aria-label={isOpen ? t("catalogue.collapse") : t("catalogue.expand")}
                  >
                    <Icon name={isOpen ? "chevron-down" : "chevron-right"} size={12} />
                  </button>
                  <span className="file-icon">
                    <Icon name="folder" size={14} />
                  </span>
                  <button
                    className="file-name"
                    onClick={() => onOpenFolder(folder)}
                    title={isDocFolder ? t("explorer.open-whole-document") : t("explorer.reference-assets", { folder })}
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
          <span className="explorer-title">{t("explorer.sections")}</span>
        </header>
        <div className="section-tree">
          <div className="tree-branch">
            <div className="tree-row tree-row-root">
              <span className="tree-chevron tree-chevron-empty" />
              <span className="tree-kind" title="root">
                <Icon name="layout" size={13} />
              </span>
              <button
                className="tree-title"
                onClick={() => void openFile(current.meta.mainFile)}
                title={t("explorer.whole-document")}
              >
                {t("explorer.document")}
              </button>
              {current.split && <span className="badge badge-muted">{t("explorer.all-sections")}</span>}
            </div>
          </div>
          {roots.length === 0 ? (
            <p className="empty-hint">{t("explorer.no-sections")}</p>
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
