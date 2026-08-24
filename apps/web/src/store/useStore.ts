/**
 * Central zustand store for the CVgood web app.
 * All server communication goes through src/api/client.ts.
 */
import { create } from "zustand";
import type {
  ActivityEntry,
  AiSettings,
  AiSettingsPublic,
  AuditEntry,
  ChatMessage,
  ChatRequest,
  CloudStatus,
  ConversationSummary,
  CostRating,
  DocFormat,
  DocVersionSummary,
  FileChange,
  FileInfo,
  LabelColor,
  Message,
  ParseResult,
  ProfilePatch,
  ProjectMeta,
  PublishStatus,
  Refs,
  SalaryExpectation,
  SectionNode,
  User,
} from "@cvgood/shared";
import * as client from "../api/client";
import type { ProjectDetail } from "../api/client";
import { getPrompts, type AiToolId } from "../aiPrompts";
import { t } from "../i18n";
import { logger } from "../logger";
import { getCvTemplate } from "../cvTemplate";
import { getExportOptions } from "../exportOptions";
import { exportTheme, getPreviewSkin } from "../previewSkin";
import { getResolvedTheme } from "../theme";

export interface ToastItem {
  id: number;
  kind: "success" | "error" | "info";
  text: string;
}

export interface ConfirmState {
  message: string;
  onConfirm: () => void;
}

export type SaveStatus = "saved" | "saving" | "error";

/** A diff rendered in the editor window (source control → editor). */
export interface FileDiff {
  filePath: string;
  /** Label for the left (older) side, e.g. "#a1b2c3d4" or "(new file)". */
  fromLabel: string;
  /** Label for the right (newer) side, e.g. "#e5f6a7b8" or "working tree". */
  toLabel: string;
  from: string;
  to: string;
}

/** The published document + its metadata — what the editor window shows when
 *  a publish line is selected (instead of the raw source diff). */
export interface PublishedView {
  title: string;
  format: DocFormat;
  content: string;
  versionId: string;
  publishedAt: string;
  salary: SalaryExpectation | null;
  costRating: CostRating | null;
  /** Document tags frozen in the published snapshot. */
  tags: string[];
}

/* Monotonic counter for `historyFocus.seq` — each jump from the history
   modal gets a fresh id so repeated jumps to the same version re-fire. */
let historyFocusSeq = 0;

/** Build the "outline" text passed to the AI as document context. */
function structureOutline(nodes: SectionNode[]): string {
  const lines: string[] = [];
  const walk = (node: SectionNode) => {
    if (node.kind !== "root") {
      lines.push(`${"  ".repeat(Math.max(0, node.level - 1))}${node.title}`);
    }
    for (const child of node.children) walk(child);
  };
  for (const node of nodes) walk(node);
  return lines.join("\n");
}

interface CVgoodStore {
  /* ----------------------------- projects ----------------------------- */
  projects: ProjectMeta[];
  archivedProjects: ProjectMeta[];
  projectsLoading: boolean;
  loadProjects: () => Promise<void>;

  /* ------------------------------- auth ------------------------------ */
  user: User | null;
  authLoaded: boolean;
  /** Last failed sign-in/registration message (shown inline on the login page). */
  authError: string | null;
  login: (email: string, password: string) => Promise<boolean>;
  register: (email: string, password: string, name?: string) => Promise<boolean>;
  logout: () => Promise<void>;
  loadMe: () => Promise<void>;
  updateProfile: (patch: ProfilePatch) => Promise<boolean>;

  /* --------------------------- explorer view -------------------------- */
  /** Left-panel (Explorer) tab — lifted to the store so the history modal can switch it. */
  explorerView: "project" | "history";
  setExplorerView: (view: "project" | "history") => void;
  /**
   * Jump target from the version-history modal: switch the left panel to its
   * History tab and select the given version there (like clicking its row).
   * `seq` increments per jump so repeated jumps to the same version re-fire.
   */
  historyFocus: { projectId: string; versionId: string; seq: number } | null;
  focusHistoryItem: (projectId: string, versionId: string) => void;
  clearHistoryFocus: () => void;

  /* --------------------------- versioning --------------------------- */
  history: DocVersionSummary[] | null;
  auditEntries: AuditEntry[] | null;
  refs: Refs | null;
  loadHistory: (projectId: string) => Promise<void>;
  loadRefs: (projectId: string) => Promise<void>;
  loadAudit: (projectId: string) => Promise<void>;
  restoreVersion: (projectId: string, versionId: string) => Promise<boolean>;
  checkoutRef: (projectId: string, body: { branch?: string; versionId?: string }) => Promise<boolean>;

  /* --------------------- source control (git-style) ------------------ */
  /** Working-tree changes vs the last commit (null = not loaded yet). */
  changes: FileChange[] | null;
  loadChanges: (projectId: string) => Promise<void>;
  /** Commit all (or the given) working-tree changes with a message. */
  commitChanges: (projectId: string, message: string, files?: string[]) => Promise<boolean>;

  /* ------------------------- global activity ------------------------- */
  activity: ActivityEntry[] | null;
  loadActivity: () => Promise<void>;

  /* ---------------------------- publishing --------------------------- */
  publishStatus: PublishStatus | null;
  loadPublishStatus: (projectId: string) => Promise<void>;
  publishProject: (projectId: string, salary: SalaryExpectation) => Promise<boolean>;
  unpublishProject: (projectId: string) => Promise<boolean>;

  /* ----------------------------- messaging --------------------------- */
  conversations: ConversationSummary[];
  thread: { conversation: { id: string; participants: string[]; createdAt: string }; messages: Message[] } | null;
  loadConversations: () => Promise<void>;
  openThread: (conversationId: string) => Promise<void>;
  sendReplyMessage: (conversationId: string, text: string) => Promise<boolean>;
  startConversation: (recipientId: string, text: string) => Promise<string | null>;

  /* ------------------------------ current ------------------------------ */
  current: ProjectDetail | null,
  currentLoading: boolean,
  loadProject: (id: string) => Promise<void>;
  updateMeta: (id: string, patch: { name?: string; description?: string; archived?: boolean; commitMode?: "auto" | "manual"; tags?: string[]; rating?: number | null; color?: LabelColor | null }) => Promise<void>;
  /** Switch the main document's working format (converts the main file in place). */
  switchFormat: (format: DocFormat) => Promise<boolean>;
  deleteProject: (id: string) => Promise<void>;
  refreshFiles: (renamedToPath?: string) => Promise<void>;

  /* ----------------------------- file diff ----------------------------- */
  /** Diff shown in the editor window (source control → editor, VS Code style). */
  diff: FileDiff | null;
  openDiff: (diff: FileDiff) => void;
  closeDiff: () => void;

  /* -------------------------- published view --------------------------- */
  /** The published document + metadata, shown when a publish line is selected. */
  publishedView: PublishedView | null;
  openPublishedView: (view: PublishedView) => void;
  closePublishedView: () => void;

  /* ---------------------------- asset viewer --------------------------- */
  /** Binary asset (image / original PDF) previewed read-only in the editor. */
  assetView: { path: string; name: string; size: number } | null;
  openAsset: (path: string) => void;
  closeAsset: () => void;

  /* ------------------------------ editor ------------------------------- */
  currentFile: FileInfo | null;
  content: string;
  dirty: boolean;
  saveStatus: SaveStatus;
  openFile: (path: string) => Promise<void>;
  setContent: (content: string) => void;
  ensureSaved: () => Promise<boolean>;
  saveFile: () => Promise<void>;
  refreshStructure: () => Promise<void>;

  /* ------------------------------ preview ------------------------------ */
  previewHtml: string | null;
  previewLoading: boolean;
  previewError: string | null;
  /** "Export view": preview renders exactly what the export produces. */
  previewExport: boolean;
  setPreviewExport: (value: boolean) => void;
  refreshPreview: () => Promise<void>;

  /* ------------------------------ sections ----------------------------- */
  /** Jump target picked in the outline (tree click → editor scrolls there). */
  selectedSectionId: string | null;
  /** Section under the editor cursor — tracked live for highlight + outline sync. */
  currentSectionId: string | null;
  /** True while a section add/rename/delete round-trips to the API. */
  sectionsBusy: boolean;
  addChildSection: (parentId: string | null, title: string) => Promise<void>;
  renameSection: (id: string, title: string) => Promise<void>;
  deleteSection: (id: string) => Promise<void>;
  selectSection: (id: string | null) => void;
  setCurrentSection: (id: string | null) => void;
  /** Divide the main document into separate section files (sections/). */
  splitProject: (id: string) => Promise<boolean>;

  /* -------------------------------- tags ------------------------------- */
  /** Auto-generate tags from the main document and merge them into the meta. */
  autoTagProject: (projectId: string) => Promise<boolean>;

  /* -------------------------------- ai --------------------------------- */
  aiSettings: AiSettingsPublic | null;
  messages: ChatMessage[];
  streaming: boolean;
  /** Append a "output as a complete {format} document" instruction. */
  matchFormat: boolean;
  setMatchFormat: (value: boolean) => void;
  loadAiSettings: () => Promise<void>;
  saveAiSettings: (settings: AiSettings) => Promise<void>;
  sendMessage: (text: string) => Promise<void>;
  stopStreaming: () => void;
  quickPrompt: (label: AiToolId) => string;
  /** Save the last assistant result as a new version of the open file. */
  saveResultAsVersion: () => Promise<boolean>;
  /** Create a new document (project) from the last assistant result. */
  newDocumentFromResult: (name: string) => Promise<ProjectMeta | null>;

  /* ------------------------------- cloud ------------------------------- */
  cloudStatus: CloudStatus | null;
  loadCloudStatus: () => Promise<void>;
  cloudPush: (projectId: string) => Promise<void>;
  cloudPull: (key: string) => Promise<ProjectMeta | null>;

  /* -------------------------------- ui --------------------------------- */
  settingsOpen: boolean;
  confirm: ConfirmState | null;
  toasts: ToastItem[];
  openSettings: () => void;
  closeSettings: () => void;
  requestConfirm: (message: string, onConfirm: () => void) => void;
  cancelConfirm: () => void;
  addToast: (kind: ToastItem["kind"], text: string) => void;
  removeToast: (id: number) => void;
}

let toastId = 0;
let pendingSave = false;
let chatAbort: AbortController | null = null;

export const useStore = create<CVgoodStore>((set, get) => ({
  /* ----------------------------- projects ----------------------------- */
  projects: [],
  archivedProjects: [],
  projectsLoading: false,
  loadProjects: async () => {
    set({ projectsLoading: true });
    try {
      const [active, archived] = await Promise.all([
        client.listProjects(false),
        client.listProjects(true),
      ]);
      set({ projects: active, archivedProjects: archived });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to load projects"));
    } finally {
      set({ projectsLoading: false });
    }
  },

  /* ------------------------------ current ------------------------------ */
  current: null,
  currentLoading: false,
  loadProject: async (id) => {
    set({ currentLoading: true });
    try {
      const detail = await client.getProject(id);
      set({ current: detail, previewHtml: null, previewError: null, diff: null, publishedView: null });
      // The Source control panel needs the working-tree state right away.
      void get().loadChanges(id);
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to load project"));
    } finally {
      set({ currentLoading: false });
    }
  },
  updateMeta: async (id, patch) => {
    try {
      const meta = await client.updateProject(id, patch);
      const cur = get().current;
      if (cur && cur.meta.id === id) {
        set({ current: { ...cur, meta } });
      }
      // Patch the catalogue lists in place (no refetch): meta updates are
      // frequent (e.g. every tag add/remove) and the server already returned
      // the fresh ProjectMeta. Archived projects move between the two lists.
      const projects = get().projects.filter((p) => p.id !== id);
      const archivedProjects = get().archivedProjects.filter((p) => p.id !== id);
      set({
        projects: meta.archived ? projects : [...projects, meta],
        archivedProjects: meta.archived ? [...archivedProjects, meta] : archivedProjects,
      });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to update project"));
    }
  },
  deleteProject: async (id) => {
    try {
      await client.deleteProject(id);
      const cur = get().current;
      if (cur && cur.meta.id === id) {
        set({ current: null, currentFile: null, content: "", dirty: false, saveStatus: "saved", diff: null, publishedView: null });
      }
      await get().loadProjects();
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to delete project"));
    }
  },
  refreshFiles: async (renamedToPath) => {
    const cur = get().current;
    if (!cur) return;
    try {
      const detail = await client.getProject(cur.meta.id);
      const cf = get().currentFile;
      const effectivePath = renamedToPath && cf ? renamedToPath : cf?.path;
      const nextFile = effectivePath ? detail.files.find((f) => f.path === effectivePath) : null;
      set({
        current: { meta: detail.meta, files: detail.files, structure: detail.structure },
        previewHtml: null,
        previewError: null,
        diff: null,
        publishedView: null,
      });
      if (effectivePath && cf) {
        if (nextFile) {
          set({ currentFile: nextFile });
        } else {
          await get().openFile(detail.meta.mainFile);
        }
      }
    // detail.structure is the main file's outline; the explorer may be showing
    // a different file — refresh it against the open file.
    void get().refreshStructure();
    // File mutations (create/rename/delete) change the working tree.
    void get().loadChanges(cur.meta.id);
    } catch (err) {
      // A failed refresh must not reject: callers treat it as a side effect
      // (e.g. right after an upload), and a stale tree is better than a
      // misleading "upload failed" toast.
      logger.warn("file list refresh failed", err);
    }
  },

  /* ------------------------------ editor ------------------------------- */
  currentFile: null,
  content: "",
  dirty: false,
  saveStatus: "saved",
  openFile: async (path) => {
    const cur = get().current;
    if (!cur) return;
    // Don't discard unsaved edits when switching files.
    if (get().dirty && !(await get().ensureSaved())) return;
    // Images/PDFs are binary reference files (kept in the project, included
    // in exports) — they can't be edited as text, so show them read-only in
    // the editor window (images render; original PDFs show in an iframe).
    if (client.isBinaryPath(path)) {
      get().openAsset(path);
      return;
    }
    try {
      const file = await client.getFile(cur.meta.id, path);
      set({
        currentFile: { path: file.path, name: file.name, size: file.size, updatedAt: file.updatedAt },
        content: file.content,
        dirty: false,
        saveStatus: "saved",
        previewHtml: null,
        previewError: null,
        selectedSectionId: null,
        currentSectionId: null,
        diff: null,
        publishedView: null,
        assetView: null,
      });
      // The outline follows the open file (Overleaf-style File outline).
      void get().refreshStructure();
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to open file"));
    }
  },
  setContent: (content) => {
    set({ content, dirty: true });
  },
  /**
   * Flush unsaved edits before an action that would otherwise overwrite them
   * (switching files, section operations). Returns false when the save failed.
   */
  ensureSaved: async () => {
    while (get().saveStatus === "saving") {
      // a save is already in flight (possibly re-saving newer content via
      // pendingSave) — wait for it to settle before checking dirty again
      await new Promise((r) => setTimeout(r, 50));
    }
    if (get().dirty) await get().saveFile();
    return get().saveStatus !== "error";
  },
  saveFile: async () => {
    const { current, currentFile, content, saveStatus } = get();
    if (!current || !currentFile) return;
    if (saveStatus === "saving") {
      pendingSave = true;
      return;
    }
    set({ saveStatus: "saving" });
    try {
      const info = await client.saveFile(current.meta.id, currentFile.path, content);
      set({ saveStatus: "saved", dirty: false, currentFile: info });
      // Keep the section tree in sync with saved content (best-effort).
      void get().refreshStructure();
      // A save may create a commit (auto mode) or leave the change pending
      // (manual mode) — either way the working tree changed.
      void get().loadChanges(current.meta.id);
    } catch (err) {
      set({ saveStatus: "error" });
      get().addToast("error", err instanceof Error ? err.message : t("Failed to save file"));
    }
    if (pendingSave) {
      pendingSave = false;
      void get().saveFile();
    }
  },
  refreshStructure: async () => {
    const cur = get().current;
    if (!cur) return;
    try {
      const structure = await client.getStructure(cur.meta.id, get().currentFile?.path);
      if (structure) set({ current: { ...cur, structure } });
    } catch (err) {
      // Structure refresh is best-effort — never block editing over it, but
      // keep the failure visible in the console.
      logger.warn("structure refresh failed", err);
    }
  },

  /* ------------------------------ preview ------------------------------ */
  previewHtml: null,
  previewLoading: false,
  previewError: null,
  previewExport: false,
  setPreviewExport: (value) => set({ previewExport: value }),
  refreshPreview: async () => {
    const { current, currentFile, content } = get();
    if (!current || !currentFile) return;
    set({ previewLoading: true, previewError: null });
    try {
      const from = client.formatOfPath(currentFile.path);
      // Standalone: the converter returns a full document styled like the
      // app (current theme), so the preview looks exactly like the export.
      const options: Record<string, unknown> = {
        standalone: true,
        // Export view shows exactly what the export produces — the theme
        // follows the preview skin (white "paper" by default).
        theme: get().previewExport ? exportTheme() : getResolvedTheme(),
        // The selected CV template restyles the layout/typography — the
        // same template the export applies, so preview == export.
        template: getCvTemplate(),
      };
      // "Color paper" must render on a light surface so the document's
      // colors are visible — convert it with the color-paper theme (white
      // page + light-theme accent) instead of the app theme, then the skin
      // override keeps those colors.
      if (!get().previewExport && getPreviewSkin() === "color-paper") {
        options["theme"] = "color-paper";
      }
      // "Export view" reuses the exact print settings the export menu edits
      // (paper size / orientation / target pages) — the preview is linked
      // to the export, so what you see is what gets downloaded.
      if (get().previewExport) {
        const print = getExportOptions();
        if (print.enabled) {
          options["print"] = { paperSize: print.paperSize, orientation: print.orientation, pages: print.pages };
        }
      }
      let html = content;
      if (from !== "html") {
        const result = await client.convertTo({ from, to: "html", content, options });
        html = result.content ?? "";
      } else if (!/<html/i.test(content)) {
        // HTML main files are converted on the fly too: html→html passes the
        // fragment through and wraps it in the same themed standalone
        // document as markdown/latex. Complete documents (their own <head>/
        // styles) are left untouched.
        const result = await client.convertTo({ from: "html", to: "html", content, options });
        html = result.content ?? content;
      }
      // Local image references (assets/x.png) are served from the raw file
      // endpoint so the preview iframe can render them; references to files
      // that aren't in the project become an inline placeholder instead of a
      // 404 request (see rewriteImageSrcs).
      html = client.rewriteImageSrcs(html, current.meta.id, new Set(current.files.map((f) => f.path)));
      set({ previewHtml: html });
    } catch (err) {
      // Shown in the preview pane, but also keep a console trail for debugging.
      logger.warn("preview render failed", err);
      set({ previewError: err instanceof Error ? err.message : "Preview failed" });
    } finally {
      set({ previewLoading: false });
    }
  },

  /* ------------------------------ sections ----------------------------- */
  selectedSectionId: null,
  currentSectionId: null,
  /* True while a section add/rename/delete round-trips to the API — the
     Explorer shows a spinner and disables the section row actions. */
  sectionsBusy: false,

  /* ----------------------------- file diff ----------------------------- */
  diff: null,
  openDiff: (diff) => set({ diff, assetView: null, publishedView: null }),
  closeDiff: () => set({ diff: null }),

  /* -------------------------- published view --------------------------- */
  publishedView: null,
  openPublishedView: (view) => set({ publishedView: view, diff: null, assetView: null }),
  closePublishedView: () => set({ publishedView: null }),

  /* ---------------------------- asset viewer --------------------------- */
  assetView: null,
  openAsset: (path) => {
    const cur = get().current;
    if (!cur) return;
    const file = cur.files.find((f) => f.path === path);
    if (!file) return;
    // Viewing an asset is transient — the open text document stays as-is.
    set({
      assetView: { path: file.path, name: file.name, size: file.size },
      diff: null,
      publishedView: null,
      selectedSectionId: null,
      currentSectionId: null,
    });
  },
  closeAsset: () => set({ assetView: null }),
  addChildSection: async (parentId, title) => {
    const cur = get().current;
    if (!cur) return;
    if (!(await get().ensureSaved())) return;
    set({ sectionsBusy: true });
    try {
      const res = await client.applySections(
        cur.meta.id,
        [{ op: "insert", title, parentId: parentId ?? null }],
        get().currentFile?.path,
      );
      await applyStructureResponse(get, set, res);
      get().addToast("success", t("Section added"));
      void get().loadChanges(cur.meta.id);
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to add section"));
    } finally {
      set({ sectionsBusy: false });
    }
  },
  renameSection: async (id, title) => {
    const cur = get().current;
    if (!cur) return;
    if (!(await get().ensureSaved())) return;
    set({ sectionsBusy: true });
    try {
      const res = await client.applySections(
        cur.meta.id,
        [{ op: "rename", id, title }],
        get().currentFile?.path,
      );
      await applyStructureResponse(get, set, res);
      get().addToast("success", t("Section renamed"));
      void get().loadChanges(cur.meta.id);
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to rename section"));
    } finally {
      set({ sectionsBusy: false });
    }
  },
  deleteSection: async (id) => {
    const cur = get().current;
    if (!cur) return;
    if (!(await get().ensureSaved())) return;
    set({ sectionsBusy: true });
    try {
      const res = await client.applySections(
        cur.meta.id,
        [{ op: "delete", id }],
        get().currentFile?.path,
      );
      await applyStructureResponse(get, set, res);
      set({ selectedSectionId: null, currentSectionId: null });
      get().addToast("success", t("Section deleted"));
      void get().loadChanges(cur.meta.id);
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to delete section"));
    } finally {
      set({ sectionsBusy: false });
    }
  },
  selectSection: (id) =>
    // Selecting a section means "show me the document": leave the asset
    // viewer / diff / published view and return to the editor window.
    set({ selectedSectionId: id, assetView: null, diff: null, publishedView: null }),
  setCurrentSection: (id) => set({ currentSectionId: id }),
  splitProject: async (id) => {
    try {
      const detail = await client.splitDocument(id);
      set({ current: detail, previewHtml: null, previewError: null });
      await get().loadProjects();
      void get().loadChanges(id);
      get().addToast(
        "success",
        detail.split
          ? `Document divided into ${detail.split.pieces.length} section file(s) in ${detail.split.folder}/`
          : t("Document split"),
      );
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to split document"));
      return false;
    }
  },
  switchFormat: async (format) => {
    const cur = get().current;
    if (!cur || cur.meta.format === format) return true;
    // Never convert over unsaved edits — flush them first.
    if (get().dirty && !(await get().ensureSaved())) return false;
    try {
      await client.updateProject(cur.meta.id, { format });
      await get().loadProject(cur.meta.id);
      const st = get();
      if (st.current) await st.openFile(st.current.meta.mainFile);
      get().addToast("success", t("Switched to {format}", { format }));
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to switch format"));
      return false;
    }
  },

  /* -------------------------------- tags ------------------------------- */
  autoTagProject: async (projectId) => {
    try {
      const { tags } = await client.autoTag(projectId);
      const cur = get().current;
      if (cur && cur.meta.id === projectId) {
        set({ current: { ...cur, meta: { ...cur.meta, tags } } });
      }
      await get().loadProjects();
      get().addToast(
        "success",
        tags.length > 0 ? t("Auto-tagged: {tags}", { tags: tags.join(", ") }) : t("No new tags found"),
      );
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to auto-tag"));
      return false;
    }
  },

  /* -------------------------------- ai --------------------------------- */
  aiSettings: null,
  messages: [],
  streaming: false,
  loadAiSettings: async () => {
    try {
      const settings = await client.getAiProviders();
      set({ aiSettings: settings });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to load AI settings"));
    }
  },
  saveAiSettings: async (settings) => {
    try {
      const updated = await client.putAiSettings(settings);
      set({ aiSettings: updated });
      get().addToast("success", t("AI settings saved"));
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to save AI settings"));
    }
  },
  sendMessage: async (text) => {
    const trimmed = text.trim();
    const { streaming, aiSettings } = get();
    if (!trimmed || streaming) return;
    // "Match document format": ask the model to output a complete document
    // in the open file's format, so the result can be saved as-is.
    let userText = trimmed;
    if (get().matchFormat) {
      const cf = get().currentFile;
      const fmt = cf ? client.formatOfPath(cf.path) : null;
      if (fmt) {
        const label = fmt === "latex" ? "LaTeX" : fmt === "html" ? "HTML" : "Markdown";
        userText = `${trimmed}\n\nOutput the result as a complete ${label} document — no introductory or concluding commentary.`;
      }
    }
    const userMessage: ChatMessage = { role: "user", content: userText };
    const messages = [...get().messages, userMessage];
    const assistantIndex = messages.length;
    set({ messages, streaming: true });

    const document = buildDocumentContext(get);

    const provider = aiSettings?.activeProvider ?? "internal";
    const body = {
      provider,
      messages: messages.slice(-20), // keep the request bounded
      document,
    };

    chatAbort = new AbortController();
    try {
      await client.streamChat(
        body,
        (chunk) => {
          if (chunk.delta) {
            const cur = get().messages;
            const next = [...cur];
            const existing = next[assistantIndex];
            if (existing && existing.role === "assistant") {
              next[assistantIndex] = { ...existing, content: existing.content + chunk.delta };
            } else {
              next.splice(assistantIndex, 0, { role: "assistant", content: chunk.delta });
            }
            set({ messages: next });
          }
        },
        chatAbort.signal,
      );
      // Ensure an empty assistant bubble exists if the model replied with nothing.
      const msgs = get().messages;
      const last = msgs[msgs.length - 1];
      if (last && last.role === "user") {
        set({ messages: [...msgs, { role: "assistant", content: "" }] });
      }
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === "AbortError";
      if (!aborted) {
        const message = err instanceof Error ? err.message : "AI request failed";
        const msgs = get().messages;
        const last = msgs[msgs.length - 1];
        const next: ChatMessage[] =
          last && last.role === "assistant"
            ? [...msgs.slice(0, -1), { ...last, content: `${last.content}\n\n⚠ ${message}` }]
            : [...msgs, { role: "assistant", content: `⚠ ${message}` }];
        set({ messages: next });
      }
    } finally {
      chatAbort = null;
      set({ streaming: false });
    }
  },
  stopStreaming: () => {
    chatAbort?.abort();
  },
  quickPrompt: (label) => getPrompts()[label],
  matchFormat: true,
  setMatchFormat: (value) => set({ matchFormat: value }),
  saveResultAsVersion: async () => {
    const result = lastAssistantContent(get);
    const cf = get().currentFile;
    if (!result || !cf) {
      if (!result) get().addToast("info", t("Nothing to save yet — ask the assistant first."));
      else get().addToast("info", t("Open a document to save the result as a version."));
      return false;
    }
    try {
      // Every save is a version (append-only history) — writing the result
      // through the normal save path adds it as a new, restorable version.
      set({ content: result, dirty: true });
      await get().saveFile();
      get().addToast("success", t("Saved as a new version — see History."));
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to save the result as a version"));
      return false;
    }
  },
  newDocumentFromResult: async (name) => {
    const result = lastAssistantContent(get);
    if (!result) {
      get().addToast("info", t("Nothing to create yet — ask the assistant first."));
      return null;
    }
    try {
      const cur = get().current;
      const format = cur?.meta.format === "latex" ? "latex" : cur?.meta.format === "html" ? "html" : "markdown";
      const meta = await client.createProject({ name: name.trim() || "AI result", format });
      await client.saveFile(meta.id, meta.mainFile, result);
      await get().loadProjects();
      get().addToast("success", `Created "${meta.name}" from the AI result.`);
      return meta;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to create the document"));
      return null;
    }
  },

  /* ------------------------------- cloud ------------------------------- */
  cloudStatus: null,
  loadCloudStatus: async () => {
    try {
      const status = await client.getCloudStatus();
      set({ cloudStatus: status });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to load cloud status"));
    }
  },
  cloudPush: async (projectId) => {
    try {
      const { key } = await client.cloudPush(projectId);
      get().addToast("success", `Pushed to cloud: ${key}`);
      await get().loadCloudStatus();
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to push to cloud"));
    }
  },
  cloudPull: async (key) => {
    try {
      const meta = await client.cloudPull(key);
      get().addToast("success", `Pulled "${meta.name}" from cloud`);
      await get().loadProjects();
      await get().loadCloudStatus();
      return meta;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to pull from cloud"));
      return null;
    }
  },

  /* ------------------------------- auth --------------------------------- */
  user: null,
  authLoaded: false,
  authError: null,
  login: async (email, password) => {
    set({ authError: null });
    try {
      const { user } = await client.login({ email, password });
      set({ user, authLoaded: true });
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : t("Login failed");
      get().addToast("error", message);
      set({ authLoaded: true, authError: message });
      return false;
    }
  },
  register: async (email, password, name) => {
    set({ authError: null });
    try {
      const { user } = await client.register({ email, password, name });
      set({ user, authLoaded: true });
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : t("Registration failed");
      get().addToast("error", message);
      set({ authLoaded: true, authError: message });
      return false;
    }
  },
  logout: async () => {
    try {
      await client.logout();
    } catch (err) {
      // the server session may already be gone — local logout still applies
      logger.debug("server logout failed — continuing with local logout", err);
    }
    set({ user: null, conversations: [], thread: null });
  },
  loadMe: async () => {
    try {
      const { user } = await client.getMe();
      set({ user, authLoaded: true });
    } catch (err) {
      // Any failure (network, expired session, server down) degrades to guest.
      logger.debug("session restore failed — treating as guest", err);
      set({ user: null, authLoaded: true });
    }
  },
  updateProfile: async (patch) => {
    try {
      const { user } = await client.updateProfile(patch);
      set({ user });
      get().addToast("success", "Profile updated");
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to update profile"));
      return false;
    }
  },

  /* --------------------------- explorer view -------------------------- */
  explorerView: "project",
  setExplorerView: (explorerView) => set({ explorerView }),
  historyFocus: null,
  focusHistoryItem: (projectId, versionId) =>
    set({ explorerView: "history", historyFocus: { projectId, versionId, seq: ++historyFocusSeq } }),
  clearHistoryFocus: () => set({ historyFocus: null }),

  /* --------------------------- versioning --------------------------- */
  history: null,
  auditEntries: null,
  refs: null,
  loadHistory: async (projectId) => {
    // Never send an undefined id — that would 404 as `/projects/undefined/…`.
    if (!projectId) return;
    try {
      const { versions } = await client.getHistory(projectId);
      set({ history: versions });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to load history"));
    }
  },
  loadRefs: async (projectId) => {
    if (!projectId) return;
    try {
      const { refs } = await client.getRefs(projectId);
      set({ refs });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to load refs"));
    }
  },
  loadAudit: async (projectId) => {
    if (!projectId) return;
    try {
      const { entries } = await client.getAudit(projectId);
      set({ auditEntries: entries });
    } catch (err) {
      // audit is best-effort
      logger.debug("audit load failed", err);
    }
  },
  /* Global activity feed (git-reflog view) — best-effort, never blocks UI. */
  activity: null,
  loadActivity: async () => {
    try {
      const { entries } = await client.getActivity();
      set({ activity: entries });
    } catch (err) {
      // activity is best-effort
      logger.debug("activity load failed", err);
    }
  },
  restoreVersion: async (projectId, versionId) => {
    try {
      const res = await client.restoreVersion(projectId, versionId);
      // Update the editor with the restored content (the main file case).
      const cur = get().current;
      if (cur && cur.meta.mainFile) {
        const file = await client.getFile(projectId, cur.meta.mainFile);
        if (get().currentFile?.path === cur.meta.mainFile) {
          set({ content: file.content, dirty: false, saveStatus: "saved" });
        }
      }
      void get().refreshStructure();
      await get().loadHistory(projectId);
      void get().loadChanges(projectId);
      void get().loadRefs(projectId);
      get().addToast("success", t("Version restored"));
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to restore version"));
      return false;
    }
  },
  checkoutRef: async (projectId, body) => {
    try {
      const res = await client.checkoutRef(projectId, body);
      // After checkout, reload project state and refs
      await get().loadProject(projectId);
      await get().loadHistory(projectId);
      void get().loadChanges(projectId);
      await get().loadRefs(projectId);
      get().addToast("success", t("Checked out"));
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to checkout"));
      return false;
    }
  },

  /* --------------------- source control (git-style) ------------------ */
  changes: null,
  loadChanges: async (projectId) => {
    if (!projectId) return;
    try {
      const res = await client.getChanges(projectId);
      set({ changes: res.changes });
    } catch (err) {
      // Best-effort — the Source control panel degrades to "no changes".
      // Never surface a toast here: this runs on every save.
      logger.debug("loadChanges failed (degrading to clean tree)", err);
      set({ changes: [] });
    }
  },
  commitChanges: async (projectId, message, files) => {
    try {
      const res = await client.commitChanges(projectId, message, files);
      get().addToast(
        "success",
        t("Committed {count} file(s) — \"{message}\"", { count: res.committed.length, message: res.message }),
      );
      await get().loadHistory(projectId);
      await get().loadChanges(projectId);
      void get().loadAudit(projectId);
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to commit changes"));
      return false;
    }
  },

  /* ----------------------------- publishing ----------------------------- */
  publishStatus: null,
  loadPublishStatus: async (projectId) => {
    if (!projectId) return;
    try {
      const status = await client.getPublishStatus(projectId);
      set({ publishStatus: status });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to load publish status"));
    }
  },
  publishProject: async (projectId, salary) => {
    try {
      await client.publish(projectId, salary);
      await get().loadPublishStatus(projectId);
      await get().loadHistory(projectId); // a publish is a version too
      void get().loadChanges(projectId);
      await get().loadProjects(); // the catalogue tile flips to Published
      get().addToast("success", t("Published — your CV is now searchable by HRs"));
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to publish"));
      return false;
    }
  },
  unpublishProject: async (projectId) => {
    try {
      await client.unpublish(projectId);
      await get().loadPublishStatus(projectId);
      await get().loadProjects(); // the catalogue tile flips back to Private
      get().addToast("success", t("Unpublished — removed from HR search"));
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to unpublish"));
      return false;
    }
  },

  /* ----------------------------- messaging ------------------------------ */
  conversations: [],
  thread: null,
  loadConversations: async () => {
    try {
      const { conversations } = await client.getConversations();
      set({ conversations });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to load conversations"));
    }
  },
  openThread: async (conversationId) => {
    try {
      const thread = await client.getThread(conversationId);
      set({ thread });
      await get().loadConversations();
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to open conversation"));
    }
  },
  sendReplyMessage: async (conversationId, text) => {
    try {
      await client.sendReply(conversationId, text);
      await get().openThread(conversationId);
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to send message"));
      return false;
    }
  },
  startConversation: async (recipientId, text) => {
    try {
      const { conversationId } = await client.startConversation(recipientId, text);
      await get().loadConversations();
      return conversationId;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to start conversation"));
      return null;
    }
  },

  /* -------------------------------- ui --------------------------------- */
  settingsOpen: false,
  confirm: null,
  toasts: [],
  openSettings: () => set({ settingsOpen: true }),
  closeSettings: () => set({ settingsOpen: false }),
  requestConfirm: (message, onConfirm) => set({ confirm: { message, onConfirm } }),
  cancelConfirm: () => set({ confirm: null }),
  addToast: (kind, text) => {
    const id = ++toastId;
    set({ toasts: [...get().toasts, { id, kind, text }] });
    setTimeout(() => get().removeToast(id), 4000);
  },
  removeToast: (id) => {
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },
}));

/** Apply the result of a structure/sections operation to the store. */
async function applyStructureResponse(
  get: () => CVgoodStore,
  set: (partial: Partial<CVgoodStore>) => void,
  res: client.ApplySectionsResponse,
): Promise<void> {
  const { current, currentFile } = get();
  if (!current) return;
  set({ current: { ...current, structure: res.structure } });
  // Section operations always target the open file, so the editor content
  // follows whenever a file is open.
  if (currentFile) {
    set({ content: res.content, dirty: false, previewHtml: null, previewError: null });
  }
}

/** Build the `document` field of a ChatRequest from the current editor state. */
function buildDocumentContext(get: () => CVgoodStore): ChatRequest["document"] {
  const { current, currentFile, content } = get();
  if (!current || !currentFile) return undefined;
  return {
    name: current.meta.name,
    format: client.formatOfPath(currentFile.path),
    content: content.slice(0, 30000),
    structure: structureOutline(current.structure.nodes),
  };
}

/** The newest non-empty assistant reply (used by save/new-document actions). */
function lastAssistantContent(get: () => CVgoodStore): string | null {
  const messages = get().messages;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "assistant" && m.content.trim()) return m.content;
  }
  return null;
}
