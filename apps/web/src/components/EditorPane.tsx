import { useEffect, useMemo, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { EditorView, keymap } from "@codemirror/view";
import { StreamLanguage } from "@codemirror/language";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import { markdown } from "@codemirror/lang-markdown";
import { html } from "@codemirror/lang-html";
import type { SectionNode } from "@cvgood/shared";
import { Icon } from "@cvgood/ui";
import { useStore } from "../store/useStore";
import { useI18n } from "../i18n";
import { formatOfPath, uploadImage } from "../api/client";
import { useTheme } from "../theme";

/** Editor theme driven by the app's CSS variables so it works in both themes. */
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
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read image"));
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
  const { resolved: resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  const addToast = useStore((s) => s.addToast);
  const { t } = useI18n();

  /*
   * Upload an image (dependency file under images/) and insert a reference at
   * the cursor: data URI when small (inline embedding), otherwise a relative
   * link — exports include the file either way.
   */
  const onInsertImage = async (file: File) => {
    if (!current || !currentFile || !viewRef.current) return;
    setInserting(true);
    try {
      const { file: info } = await uploadImage(current.meta.id, file);
      const alt = info.name.replace(/\.[^.]+$/, "") || "image";
      const snippet =
        file.size <= MAX_INLINE_IMAGE_BYTES
          ? `![${alt}](${await fileToDataUrl(file)})`
          : `![${alt}](${info.path})`;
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
        snippet.startsWith("![" + alt + "](data:")
          ? t("editor.image-embedded", { name: info.name })
          : t("editor.image-linked", { path: info.path }),
      );
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("editor.upload-failed"));
    } finally {
      setInserting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const fmt = currentFile ? formatOfPath(currentFile.path) : "markdown";
  const isMainFile = Boolean(current && currentFile && currentFile.path === current.meta.mainFile);
  const structure = current?.structure.nodes ?? [];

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
      EditorView.theme({}, { dark: isDark }),
    ];
  }, [fmt, isDark]);

  /* Debounced autosave (1.2 s of inactivity). */
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => {
      void useStore.getState().saveFile();
    }, 1200);
    return () => clearTimeout(t);
  }, [content, dirty]);

  /* Scroll to the selected section (from the Explorer tree). */
  useEffect(() => {
    if (!selectedSectionId || !viewRef.current || !isMainFile) return;
    const node = findNodeById(structure, selectedSectionId);
    const view = viewRef.current;
    if (!node) return;
    try {
      const line = view.state.doc.line(node.startLine);
      view.dispatch({
        selection: { anchor: line.from },
        scrollIntoView: true,
      });
      setBreadcrumb(node.title);
    } catch {
      // Line may not exist yet if the doc is shorter than expected — ignore.
    }
  }, [selectedSectionId, structure, isMainFile]);

  const updateBreadcrumb = (view: EditorView) => {
    if (!isMainFile) {
      setBreadcrumb(null);
      return;
    }
    const line = view.state.doc.lineAt(view.state.selection.main.head).number;
    const node = findSectionAtLine(structure, line);
    setBreadcrumb(node ? node.title : null);
  };

  if (!currentFile) {
    return (
      <div className="pane-empty">
        <p>{t("editor.no-file")}</p>
      </div>
    );
  }

  return (
    <div className="editor-pane">
      <div className="editor-toolbar">
        <span className="editor-filename" title={currentFile.path}>
          {currentFile.path}
        </span>
        <button
          className="btn btn-xs"
          onClick={() => fileInputRef.current?.click()}
          disabled={inserting}
          title={t("editor.insert-image-title")}
        >
          {inserting ? (
            t("editor.uploading")
          ) : (
            <>
              <Icon name="image" size={14} />
              {t("editor.insert-image")}
            </>
          )}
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
      <div className="cm-wrap">
        <CodeMirror
          value={content}
          height="100%"
          theme={isDark ? "dark" : "light"}
          extensions={extensions}
          onChange={(value) => setContent(value)}
          onCreateEditor={(view) => {
            viewRef.current = view;
            updateBreadcrumb(view);
          }}
          onUpdate={(vu) => {
            if (vu.selectionSet || vu.docChanged) updateBreadcrumb(vu.view);
          }}
        />
      </div>
      <footer className="editor-status">
        <span className="editor-breadcrumb" title={t("editor.cursor-section")}>
          {breadcrumb ?? "—"}
        </span>
        <span className={`save-indicator save-${saveStatus}`}>
          {dirty ? t("ws.unsaved-label") : saveStatus === "saved" ? t("common.saved") : saveStatus === "saving" ? t("common.saving") : t("ws.save-error")}
        </span>
      </footer>
    </div>
  );
}
