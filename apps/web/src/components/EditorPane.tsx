import { useEffect, useMemo, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { EditorView, keymap, Decoration, type DecorationSet } from "@codemirror/view";
import { RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { MergeView } from "@codemirror/merge";
import { StreamLanguage } from "@codemirror/language";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import { markdown } from "@codemirror/lang-markdown";
import { html } from "@codemirror/lang-html";
import { openSearchPanel } from "@codemirror/search";
import type { SectionNode } from "@cvgood/shared";
import { useStore } from "../store/useStore";
import PublishedView from "./PublishedView";
import ImageEditor from "./ImageEditor";
import { formatOfPath, imageRawUrl, isImagePath, uploadImage } from "../api/client";
import { droppedFiles, imageMarkdown, splitDroppedFiles } from "../assets";
import { importDroppedDocuments } from "../dropImport";
import { useTheme } from "../theme";
import { sectionScrollTop } from "../editorScroll";
import { imageAtomicRanges, imageWidgetField } from "../editorImages";
import { t } from "../i18n";

/** Editor theme driven by the app's CSS variables so it works in both themes. */
/* ---- current-section highlight -------------------------------------------
   The line range of the section under the cursor gets a subtle tint, so the
   active code block stands out while the rest of the document stays normal
   ("selected block highlighted"). Tracked live from the cursor position. */
const sectionActiveLine = Decoration.line({ class: "cm-section-active" });

const setSectionHighlight = StateEffect.define<DecorationSet>();

const sectionHighlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) {
      if (e.is(setSectionHighlight)) return e.value;
    }
    return deco.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

function sectionDecorations(view: EditorView, node: SectionNode | null): DecorationSet {
  if (!node) return Decoration.none;
  const builder = new RangeSetBuilder<Decoration>();
  const last = view.state.doc.lines;
  const from = Math.max(1, Math.min(node.startLine, last));
  const to = Math.min(last, Math.max(node.endLine, node.startLine));
  for (let ln = from; ln <= to; ln++) {
    const line = view.state.doc.line(ln);
    builder.add(line.from, line.from, sectionActiveLine);
  }
  return builder.finish();
}

const editorTheme = EditorView.theme(
  {
    "&": {
      height: "100%",
      fontSize: "14px",
      backgroundColor: "var(--bg-panel)",
      color: "var(--text)",
    },
    ".cm-scroller": {
      fontFamily: "'SF Mono', 'Fira Code', Menlo, Consolas, monospace",
      lineHeight: "1.8",
    },
    ".cm-content": {
      padding: "16px 20px 16px 8px",
      caretColor: "var(--accent)",
    },
    ".cm-gutters": {
      backgroundColor: "transparent",
      color: "var(--muted)",
      border: "none",
      paddingRight: "10px",
    },
    "&.cm-focused": { outline: "none" },
    ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
      backgroundColor: "var(--accent-dim) !important",
    },
    ".cm-activeLine": { backgroundColor: "var(--bg-hover)" },
    ".cm-activeLineGutter": { backgroundColor: "var(--bg-hover)" },
    ".cm-cursor": { borderLeftColor: "var(--accent)" },
  },
  { dark: true },
);

function findNodeById(nodes: SectionNode[], id: string): SectionNode | null {
  for (const node of nodes) {
    if (node.id === id) return node;
    const found = findNodeById(node.children, id);
    if (found) return found;
  }
  return null;
}

function findSectionAtLine(nodes: SectionNode[], line: number): SectionNode | null {
  for (const node of nodes) {
    if (node.kind === "root") {
      const inner = findSectionAtLine(node.children, line);
      if (inner) return inner;
      continue;
    }
    if (line >= node.startLine && line <= node.endLine) {
      return findSectionAtLine(node.children, line) ?? node;
    }
  }
  return null;
}

const SAVE_LABELS = { saved: "Saved", saving: "Saving…", error: "Save error" } as const;

/**
 * Small images (≤ this many bytes) are embedded into the markdown as data
 * URIs — "if it's possible for md, do it". Larger ones become a relative
 * link to the dependency file (`images/name.png`), which exports include.
 */
const MAX_INLINE_IMAGE_BYTES = 256 * 1024;

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error(t("Failed to read image")));
    reader.readAsDataURL(file);
  });
}

/** Center pane: CodeMirror editor with per-format language + autosave + section sync. */
export default function EditorPane() {
  const current = useStore((s) => s.current);
  const currentFile = useStore((s) => s.currentFile);
  const content = useStore((s) => s.content);
  const dirty = useStore((s) => s.dirty);
  const saveStatus = useStore((s) => s.saveStatus);
  const selectedSectionId = useStore((s) => s.selectedSectionId);
  const setContent = useStore((s) => s.setContent);
  const saveFile = useStore((s) => s.saveFile);

  const viewRef = useRef<EditorView | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [breadcrumb, setBreadcrumb] = useState<string | null>(null);
  const [inserting, setInserting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  /* Bumped on every image apply — remounts the inline editor (fresh bytes)
     and busts the raw-URL cache. */
  const [assetVersion, setAssetVersion] = useState(0);
  /* Bumped on every editor mount — re-runs the section-scroll effect when a
     section was selected while another window mode (asset viewer / diff /
     published view) was open, so the jump still happens after remount. */
  const [editorMount, setEditorMount] = useState(0);
  const { resolved: resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  const addToast = useStore((s) => s.addToast);
  const openFile = useStore((s) => s.openFile);
  const setCurrentSection = useStore((s) => s.setCurrentSection);
  const diff = useStore((s) => s.diff);
  const closeDiff = useStore((s) => s.closeDiff);
  const publishedView = useStore((s) => s.publishedView);
  const assetView = useStore((s) => s.assetView);
  const closeAsset = useStore((s) => s.closeAsset);
  const mergeRef = useRef<HTMLDivElement>(null);

  /* Source-control diffs render in the editor window (VS Code style): a
     read-only side-by-side CodeMirror merge view (old | new). */
  useEffect(() => {
    if (!diff || !mergeRef.current) return;
    const readOnly = [
      editorTheme,
      EditorView.theme({}, { dark: isDark }),
      EditorView.editable.of(false),
      EditorView.lineWrapping,
    ];
    const mv = new MergeView({
      a: { doc: diff.from, extensions: readOnly },
      b: { doc: diff.to, extensions: readOnly },
      parent: mergeRef.current,
      gutter: true,
      highlightChanges: true,
    });
    return () => mv.destroy();
  }, [diff, isDark]);
  /* Guards re-dispatching the highlight decoration on every update — only
     re-draw when the section (or its line range) actually changed. */
  const lastHighlightRef = useRef<string | null>(null);

  /*
   * Upload an image (dependency file under assets/) and insert a reference at
   * `pos` (or the cursor when null): data URI when small (inline embedding),
   * otherwise a relative link — exports include the file either way.
   * Returns the position after the inserted snippet (for chaining drops).
   */
  const insertImageAt = async (file: File, pos: number | null): Promise<number | null> => {
    if (!current || !currentFile || !viewRef.current) return null;
    const { file: info } = await uploadImage(current.meta.id, file);
    const alt = info.name.replace(/\.[^.]+$/, "") || "image";
    const snippet =
      file.size <= MAX_INLINE_IMAGE_BYTES ? `![${alt}](${await fileToDataUrl(file)})` : imageMarkdown(info);
    const view = viewRef.current;
    const at = pos ?? view.state.selection.main.head;
    view.dispatch({
      changes: { from: at, insert: `\n${snippet}\n` },
      selection: { anchor: at + snippet.length + 2 },
    });
    return at + snippet.length + 2;
  };

  const onInsertImage = async (file: File) => {
    if (!current || !currentFile || !viewRef.current) return;
    setInserting(true);
    try {
      const { file: info } = await uploadImage(current.meta.id, file);
      const snippet =
        file.size <= MAX_INLINE_IMAGE_BYTES ? `![${info.name.replace(/\.[^.]+$/, "") || "image"}](${await fileToDataUrl(file)})` : imageMarkdown(info);
      const view = viewRef.current;
      const cursor = view.state.selection.main.head;
      view.dispatch({
        changes: { from: cursor, insert: `\n${snippet}\n` },
        selection: { anchor: cursor + snippet.length + 2 },
      });
      // CodeMirror's onChange updates the store; refresh the file tree.
      void useStore.getState().refreshFiles();
      addToast(
        "success",
        snippet.startsWith("![" + (info.name.replace(/\.[^.]+$/, "") || "image") + "](data:")
          ? `Image embedded in the document (${info.name})`
          : `Image linked (${info.path}) — included in exports`,
      );
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("Failed to upload image"));
    } finally {
      setInserting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  /*
   * Drag & drop onto the editor window: images are uploaded to assets/ and
   * inserted as markdown at the drop position; supported documents are
   * imported into the project (like the files tab) and the first one opens
   * in the editor; anything else is skipped with a toast.
   */
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const files = droppedFiles(e);
    if (files.length === 0 || !current) return;
    const { images, documents, unsupported } = splitDroppedFiles(files);
    if (unsupported.length > 0) {
      addToast(
        "info",
        t("Skipped {names} — not a supported document (PDF, Markdown, LaTeX, HTML or CVgood JSON).", {
          names: unsupported.map((f) => f.name).join(", "),
        }),
      );
    }
    if (documents.length > 0) {
      setImporting(true);
      try {
        const imported = await importDroppedDocuments(current.meta.id, documents);
        addToast(
          "success",
          t(documents.length === 1 ? "Imported {count} file" : "Imported {count} files", { count: documents.length }),
        );
        if (imported[0]) await openFile(imported[0]);
      } catch (err) {
        addToast("error", err instanceof Error ? err.message : t("Failed to import file"));
      } finally {
        setImporting(false);
      }
    }
    if (images.length === 0 || !currentFile || !viewRef.current) return;
    setInserting(true);
    try {
      const view = viewRef.current;
      let pos: number | null = null;
      try {
        pos = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? null;
      } catch {
        pos = null; // no layout (jsdom / hidden) — fall back to the cursor
      }
      let at = pos ?? view.state.selection.main.head;
      for (const file of images) {
        const next = await insertImageAt(file, at);
        if (next !== null) at = next;
      }
      void useStore.getState().refreshFiles();
      addToast("success", `Inserted ${images.length} image${images.length === 1 ? "" : "s"} at the drop point`);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("Failed to upload image"));
    } finally {
      setInserting(false);
    }
  };

  const fmt = currentFile ? formatOfPath(currentFile.path) : "markdown";
  const isMainFile = Boolean(current && currentFile && currentFile.path === current.meta.mainFile);
  const structure = current?.structure.nodes ?? [];
  /* Images render inside the editor only for markdown files (the working
     format); their data-URI / asset markdown is hidden behind the widget. */
  const imagesEnabled = fmt === "markdown";
  const projectId = imagesEnabled ? (current?.meta.id ?? null) : null;
  /* Known project files — a ref to anything else becomes a placeholder widget
     instead of a 404 from the raw endpoint. Recomputed only when the file
     list changes (upload/delete/import), which also rebuilds the extensions. */
  const filePaths = useMemo(() => new Set((current?.files ?? []).map((f) => f.path)), [current?.files]);

  /* Language + keymap extensions, rebuilt only when the format changes. */
  const extensions = useMemo(() => {
    const language =
      fmt === "latex"
        ? StreamLanguage.define(stex)
        : fmt === "html"
          ? html()
          : markdown();
    return [
      EditorView.lineWrapping,
      keymap.of([
        {
          key: "Mod-s",
          run: () => {
            void useStore.getState().saveFile();
            return true;
          },
        },
      ]),
      language,
      editorTheme,
      sectionHighlightField,
      imageWidgetField(projectId, imagesEnabled, filePaths),
      // Deleting next to an image removes the whole resource (the widget's
      // markdown is atomic) instead of a single base64 character.
      EditorView.atomicRanges.of((view) => imageAtomicRanges(view.state.doc, projectId, imagesEnabled, filePaths)),
      EditorView.theme({}, { dark: isDark }),
    ];
  }, [fmt, isDark, projectId, imagesEnabled, filePaths]);

  /* Debounced autosave (1.2 s of inactivity). */
  useEffect(() => {
    if (!dirty) return;
    const timeoutId = setTimeout(() => {
      void useStore.getState().saveFile();
    }, 1200);
    return () => clearTimeout(timeoutId);
  }, [content, dirty]);

  /* Scroll to the selected section (from the Explorer tree): reveal it near
     the center of the editor instead of at the nearest edge — the heading is
     scrolled up with a few context lines left above it when possible. */
  useEffect(() => {
    if (!selectedSectionId || !viewRef.current || !isMainFile) return;
    const node = findNodeById(structure, selectedSectionId);
    const view = viewRef.current;
    if (!node) return;
    try {
      const line = view.state.doc.line(node.startLine);
      view.dispatch({ selection: { anchor: line.from } });
      const scroll = view.scrollDOM;
      scroll.scrollTop = sectionScrollTop(
        view.lineBlockAt(line.from).top,
        scroll.clientHeight,
        scroll.scrollHeight,
        scroll.scrollTop,
      );
      setBreadcrumb(node.title);
    } catch {
      // Line may not exist yet if the doc is shorter than expected — ignore.
    }
  }, [selectedSectionId, structure, isMainFile, editorMount]);

  /** Keep the breadcrumb, the editor block highlight and the outline in sync
   *  with the cursor: the section under the cursor is the "current block". */
  const trackSection = (view: EditorView) => {
    const line = view.state.doc.lineAt(view.state.selection.main.head).number;
    const node = findSectionAtLine(structure, line);
    setBreadcrumb(node ? node.title : null);
    const key = node ? `${node.id}:${node.startLine}:${node.endLine}` : null;
    if (key !== lastHighlightRef.current) {
      lastHighlightRef.current = key;
      view.dispatch({ effects: setSectionHighlight.of(sectionDecorations(view, node)) });
    }
    setCurrentSection(node ? node.id : null);
  };

  /* Binary assets in the editor window: images always open in the inline
     editor (no popup, no close button — leave via the file tree); original
     PDFs and other binaries stay read-only with a Close button. */
  if (assetView) {
    const projectId = current?.meta.id ?? "";
    /* `?v=` busts the raw endpoint's cache after an in-place edit. */
    const url = `${imageRawUrl(projectId, assetView.path)}?v=${assetVersion}`;
    const isPdf = assetView.path.toLowerCase().endsWith(".pdf");
    const isImage = isImagePath(assetView.path);
    const bytes = assetView.size >= 1024 * 1024
      ? `${(assetView.size / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(assetView.size / 1024))} KB`;
    return (
      <div className="editor-pane">
        <div className="editor-toolbar">
          <span className="editor-filename" title={assetView.path}>
            {assetView.path}
          </span>
          <span className="badge">{isPdf ? "pdf" : "image"}</span>
          <span className="muted">{bytes}</span>
          {!isImage && (
            <div className="editor-toolbar-actions">
              <button className="btn btn-xs" onClick={closeAsset} title={t("Close the preview and go back to editing")}>
                ✕ {t("Close")}
              </button>
            </div>
          )}
        </div>
        <div className="asset-viewer">
          {isImage ? (
            /* Always edit in place — keyed by version so each apply remounts
               with the freshly overwritten bytes. */
            <ImageEditor
              key={assetVersion}
              projectId={projectId}
              path={assetView.path}
              name={assetView.name}
              cacheKey={assetVersion}
              onApply={() => setAssetVersion((v) => v + 1)}
            />
          ) : isPdf ? (
            <iframe title={assetView.name} src={url} />
          ) : (
            <div className="asset-viewer-empty">
              <p className="muted">{t("This file type can't be previewed in the browser.")}</p>
              <a className="btn btn-sm" href={url} download={assetView.name}>
                ⬇ {t("Download")}
              </a>
            </div>
          )}
        </div>
      </div>
    );
  }

  /* Published document: a publish line selected in History shows the frozen
     snapshot + its metadata instead of the raw source diff. Rendered before
     the file guard so it works even when no file is open. */
  if (publishedView) {
    return <PublishedView />;
  }

  if (!currentFile) {
    return (
      <div className="pane-empty">
        <p>{t("No file open.")}</p>
      </div>
    );
  }

  /* Diff mode: the editor window shows old → new side by side. */
  if (diff) {
    return (
      <div className="editor-pane">
        <div className="editor-toolbar">
          <span className="editor-filename" title={diff.filePath}>
            {diff.filePath}
          </span>
          <span className="badge">diff</span>
          <span className="muted">
            {diff.fromLabel} → {diff.toLabel}
          </span>
          <div className="editor-toolbar-actions">
            <button className="btn btn-xs" onClick={closeDiff} title={t("Close the diff and go back to editing")}>
              ✕ {t("Close")} diff
            </button>
          </div>
        </div>
        <div className="merge-wrap" ref={mergeRef} />
      </div>
    );
  }

  return (
    <div
      className={`editor-pane${dragOver ? " drop-active" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => void onDrop(e)}
    >
      <div className="editor-toolbar">
        <span className="editor-filename" title={currentFile.path}>
          {/* The working format is shown by the toolbar switcher — the
              extension is redundant here. */}
          {currentFile.path.replace(/\.[^.]+$/, "")}
        </span>
        <div className="editor-toolbar-actions">
          <button
            className="btn btn-xs"
            onClick={() => viewRef.current && openSearchPanel(viewRef.current)}
            title={`${t("Find in this file")} (⌘F)`}
          >
            🔍 {t("Find")}
          </button>
          <button
            className="btn btn-xs"
            onClick={() => fileInputRef.current?.click()}
            disabled={inserting || importing}
            title="Upload an image and insert it at the cursor (embedded when small, linked otherwise)"
          >
            {inserting ? t("Uploading…") : `🖼 ${t("Insert image")}`}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            hidden
            accept="image/*"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void onInsertImage(file);
            }}
          />
        </div>
      </div>
      <div className="cm-wrap">
        <CodeMirror
          value={content}
          height="100%"
          theme={isDark ? "dark" : "light"}
          extensions={extensions}
          onChange={(value) => setContent(value)}
          onCreateEditor={(view) => {
            viewRef.current = view;
            trackSection(view);
            setEditorMount((n) => n + 1);
          }}
          onUpdate={(vu) => {
            if (vu.selectionSet || vu.docChanged) trackSection(vu.view);
          }}
        />
      </div>
      <footer className="editor-status">
        <span className="editor-breadcrumb" title={t("Section containing the cursor")}>
          {breadcrumb ?? "—"}
        </span>
        <span className={`save-indicator save-${saveStatus}`}>
          {dirty ? t("Unsaved changes") : t(SAVE_LABELS[saveStatus])}
        </span>
      </footer>
    </div>
  );
}
