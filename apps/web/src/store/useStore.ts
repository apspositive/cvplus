/**
 * Central zustand store for the CV Plus web app.
 * All server communication goes through src/api/client.ts.
 */
import { create } from "zustand";
import {
  renderDocumentPreviewHtml,
  splitDocumentIntoBlocks,
  renderBlockAs,
  insertRenderedBlock,
  removeBlock,
  moveBlockInContent,
  duplicateBlockInContent,
  blockEditProblem,
  blockInsertProblem,
  styleForDestination,
} from "@cvgood/shared";
import type { BlockFormat, DocBlock } from "@cvgood/shared";
import { t as translate } from "../i18n";
import type {
  ActivityEntry,
  AiSettings,
  AiSettingsPublic,
  AuditEntry,
  BundleImportResult,
  ChatMessage,
  ChatRequest,
  CloudStatus,
  ConversationSummary,
  DocVersionSummary,
  FileChange,
  FileInfo,
  Message,
  ParseResult,
  LicenseStatusResponse,
  ProfilePatch,
  ProjectMeta,
  PublishStatus,
  SectionNode,
  ShareLink,
  TemplateInfo,
  User,
} from "@cvgood/shared";
import * as client from "../api/client";
import type { ProjectDetail } from "../api/client";
import { getPrompts, type AiToolId } from "../aiPrompts";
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

/** A content block copied from one document, paste-able into another. */
export interface BlockClipboard {
  title: string;
  text: string;
  index: number;
  level: number;
  kind: DocBlock["kind"];
  sourceFormat: BlockFormat;
  sourceDocName: string;
}

export interface PageAssistState {
  targetPages: number;
  status: "idle" | "loading" | "ready" | "unavailable" | "error";
  /** Suggested full document text (only applied on explicit user action). */
  suggestion: string | null;
  /** Short explanation / honest unavailable or error message. */
  message: string | null;
}

export interface RenderedPagesState {
  status: "idle" | "measuring" | "ready" | "unavailable";
  pages: number | null;
  message: string | null;
}

const BLOCK_CLIPBOARD_KEY = "cvgood.clipboardBlock";

function readBlockClipboard(): BlockClipboard | null {
  try {
    const raw = localStorage.getItem(BLOCK_CLIPBOARD_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BlockClipboard;
    if (!parsed || typeof parsed.text !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeBlockClipboard(value: BlockClipboard | null): void {
  try {
    if (value) localStorage.setItem(BLOCK_CLIPBOARD_KEY, JSON.stringify(value));
    else localStorage.removeItem(BLOCK_CLIPBOARD_KEY);
  } catch {
    // storage unavailable — the clipboard still works for this session
  }
}

/** Maximum number of documents that can be open in the workspace at once. */
export const MAX_OPEN_DOCUMENTS = 4;

export interface OpenDocument {
  id: string;
  name: string;
  format: ProjectDetail["meta"]["format"];
}

/** Live editable state of one document shown in a pane of the 2×2 workspace. */
export interface PaneState {
  detail: ProjectDetail;
  currentFile: FileInfo | null;
  content: string;
  dirty: boolean;
  saveStatus: SaveStatus;
  previewHtml: string | null;
  loading: boolean;
}

/** In-memory snapshot of a document's workspace state when it is not active. */
interface DocSnapshot {
  detail: ProjectDetail;
  currentFile: FileInfo | null;
  content: string;
  dirty: boolean;
  saveStatus: SaveStatus;
  previewHtml: string | null;
  previewError: string | null;
  selectedSectionId: string | null;
}

const docSnapshots = new Map<string, DocSnapshot>();

/** Per-pane save bookkeeping: content revision, in-flight save, re-save request. */
const paneRevisions = new Map<string, number>();
const paneSaveInFlight = new Map<string, Promise<boolean>>();
const paneSaveAgain = new Set<string>();

/** True when any 2×2 pane has unsaved edits. */
export function hasDirtyPanes(panes: Record<string, PaneState>): string[] {
  return Object.keys(panes).filter((id) => panes[id]?.dirty || panes[id]?.saveStatus === "error");
}

const CLIPBOARD_KEY = "cvgood.clipboardDoc";

function readClipboardDoc(): string | null {
  try {
    return localStorage.getItem(CLIPBOARD_KEY);
  } catch {
    return null;
  }
}

function writeClipboardDoc(id: string | null): void {
  try {
    if (id) localStorage.setItem(CLIPBOARD_KEY, id);
    else localStorage.removeItem(CLIPBOARD_KEY);
  } catch {
    // storage unavailable — clipboard still works for this session
  }
}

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

interface CVPlusStore {
  /* ----------------------------- projects ----------------------------- */
  projects: ProjectMeta[];
  archivedProjects: ProjectMeta[];
  trashProjects: ProjectMeta[];
  /** First-class document folders (paths like "Work/2026"). */
  folders: string[];
  projectsLoading: boolean;
  loadProjects: () => Promise<void>;
  loadTrash: () => Promise<void>;
  loadFolders: () => Promise<void>;
  createFolder: (path: string) => Promise<boolean>;
  renameFolder: (from: string, to: string) => Promise<boolean>;
  deleteFolder: (path: string) => Promise<boolean>;
  /** Document being moved via the Move-to-folder dialog. */
  moveDialogProjectId: string | null;
  openMoveDialog: (id: string) => void;
  closeMoveDialog: () => void;
  /** Document copied via "Copy" (paste creates a duplicate). */
  clipboardDocId: string | null;
  copyDocument: (id: string) => void;
  pasteDocument: (folder?: string | null) => Promise<ProjectMeta | null>;
  copyProject: (id: string, options?: { name?: string; folder?: string | null }) => Promise<ProjectMeta | null>;
  trashProject: (id: string) => Promise<void>;
  restoreProject: (id: string) => Promise<void>;
  /** Opens/switches to a document and marks it as the AI target. */
  selectDocumentForAi: (id: string) => Promise<boolean>;
  shareProjectId: string | null;
  openShareDialog: (id: string) => void;
  closeShareDialog: () => void;
  shareProject: (id: string) => Promise<ShareLink | null>;
  unshareProject: (id: string) => Promise<boolean>;

  /* ------------------------------- auth ------------------------------ */
  user: User | null;
  authLoaded: boolean;
  /** Last sign-in / registration error, shown inline on the login card. */
  authError: string | null;
  clearAuthError: () => void;
  login: (email: string, password: string) => Promise<boolean>;
  register: (email: string, password: string, name?: string) => Promise<boolean>;
  logout: () => Promise<void>;
  loadMe: () => Promise<void>;
  updateProfile: (patch: ProfilePatch) => Promise<boolean>;

  /* --------------------------- versioning --------------------------- */
  history: DocVersionSummary[] | null;
  auditEntries: AuditEntry[] | null;
  loadHistory: (projectId: string) => Promise<void>;
  loadAudit: (projectId: string) => Promise<void>;
  restoreVersion: (projectId: string, versionId: string) => Promise<boolean>;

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
  publishProject: (projectId: string) => Promise<boolean>;
  unpublishProject: (projectId: string) => Promise<boolean>;

  /* ----------------------------- messaging --------------------------- */
  conversations: ConversationSummary[];
  thread: { conversation: { id: string; participants: string[]; createdAt: string }; messages: Message[] } | null;
  loadConversations: () => Promise<void>;
  openThread: (conversationId: string) => Promise<void>;
  sendReplyMessage: (conversationId: string, text: string) => Promise<boolean>;
  startConversation: (recipientId: string, text: string) => Promise<string | null>;

  /* ------------------------------ current ------------------------------ */
  current: ProjectDetail | null;
  currentLoading: boolean;
  /** Documents currently open in the workspace (max 4). */
  openDocs: OpenDocument[];
  activeDocId: string | null;
  /**
   * 2×2 simultaneous workspace: each open document gets its own visible,
   * independently editable pane. `panes` holds the live state per document.
   */
  multiPane: boolean;
  panes: Record<string, PaneState>;
  setMultiPane: (on: boolean) => Promise<void>;
  /** Load a document (detail + its main file) into its pane. */
  loadPane: (id: string) => Promise<void>;
  /** Edit a pane's document content (marks it dirty; autosaved by the pane). */
  setPaneContent: (id: string, content: string) => void;
  /** Save a pane's document; resolves true when persisted (serialized + revision-guarded). */
  savePane: (id: string) => Promise<boolean>;
  /** Make a pane the focused document (drives Explorer / AI context). */
  focusPane: (id: string) => void;
  /** Copy a block of a pane's document to the shared block clipboard. */
  copyPaneBlock: (id: string, index: number) => boolean;
  /** Paste the block clipboard into a pane's document, adopting its style. */
  pastePaneBlock: (id: string) => boolean;
  loadProject: (id: string) => Promise<boolean>;
  switchDocument: (id: string) => Promise<void>;
  closeDocument: (id: string) => Promise<void>;
  updateMeta: (
    id: string,
    patch: {
      name?: string;
      description?: string;
      archived?: boolean;
      commitMode?: "auto" | "manual";
      starred?: boolean;
      folder?: string | null;
      trashed?: boolean;
    },
  ) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  refreshFiles: (renamedToPath?: string) => Promise<void>;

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
  selectedSectionId: string | null;
  addChildSection: (parentId: string | null, title: string) => Promise<void>;
  renameSection: (id: string, title: string) => Promise<void>;
  deleteSection: (id: string) => Promise<void>;
  selectSection: (id: string | null) => void;
  /** Divide the main document into separate section files (sections/). */
  splitProject: (id: string) => Promise<boolean>;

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

  templates: TemplateInfo[];
  loadTemplates: () => Promise<void>;
  /** Save the last assistant result as a new version of the open file. */
  saveResultAsVersion: () => Promise<boolean>;
  /** Create a new document (project) from the last assistant result. */
  newDocumentFromResult: (name: string) => Promise<ProjectMeta | null>;

  /* -------------------------- content blocks -------------------------- */
  /** A block copied from a document (in memory + localStorage). */
  clipboardBlock: BlockClipboard | null;
  /** Blocks parsed from the active file's current content. */
  blocks: DocBlock[];
  /** Refresh the block list from the current content/format. */
  refreshBlocks: () => void;
  /** Copy one block of the active document to the block clipboard. */
  copyBlock: (index: number) => boolean;
  /** Paste the block clipboard into the active document, adopting its style. */
  pasteBlock: (where?: "append" | "prepend") => boolean;
  /** Delete one block from the active document. */
  deleteBlock: (index: number) => void;
  /** Move a block up (-1) or down (+1). */
  moveBlock: (index: number, delta: -1 | 1) => void;
  /** Duplicate a block right after itself. */
  duplicateBlock: (index: number) => void;
  /**
   * Applying a template to the current document (non-destructive). Pass the
   * `sourceHash` (and `content` buffer) from the preview the user reviewed so
   * a stale preview is refused rather than applied. Returns false on refusal
   * or failure; the reason is surfaced as an error toast.
   */
  applyTemplateToCurrent: (
    templateId: string,
    reviewed?: { sourceHash?: string; content?: string },
  ) => Promise<boolean>;
  /**
   * Why the last apply was refused because the document changed since the
   * reviewed preview (409 from the server), or null. The dialog clears its
   * stale preview and requires a fresh preview when this is set.
   */
  templateApplyConflict: string | null;
  /** Page-count assist: suggestion state for the target page-count workflow. */
  pageAssist: PageAssistState;
  setPageAssist: (patch: Partial<PageAssistState>) => void;
  /** Ask the AI for a compact/expand suggestion for a target page count. */
  requestPageSuggestion: (targetPages: number) => Promise<void>;
  /** Apply the pending page suggestion as a new version (explicit action). */
  applyPageSuggestion: () => Promise<boolean>;
  /** Rendered page count of the current document (measured via PDF render). */
  renderedPages: RenderedPagesState;
  measureRenderedPages: () => Promise<void>;

  /* ------------------------- desktop license ------------------------- */
  /** Null until the first check completes (or in non-desktop builds). */
  license: LicenseStatusResponse | null;
  loadLicense: () => Promise<void>;
  activateLicense: (key: string) => Promise<LicenseStatusResponse>;
  deactivateLicense: () => Promise<void>;
  retryLicense: () => Promise<void>;

  /* ------------------------------- cloud ------------------------------- */
  cloudStatus: CloudStatus | null;
  loadCloudStatus: () => Promise<void>;
  cloudPush: (projectId: string) => Promise<void>;
  cloudPull: (key: string) => Promise<ProjectMeta | null>;

  /* --------------------- migration bundle (backup) --------------------- */
  /** Download every document as one portable bundle; returns its file name. */
  exportBundle: () => Promise<{ filename: string; projects: number; folders: number } | null>;
  /** Restore a bundle archive into this workspace (new documents; never overwrites). */
  importBundle: (file: File | Blob, filename?: string) => Promise<BundleImportResult | null>;
  /** Back up the whole workspace to cloud storage as a bundle. */
  cloudPushBundle: () => Promise<{ key: string; projects: number } | null>;
  /** Restore the whole workspace from a cloud bundle (new documents; never overwrites). */
  cloudPullBundle: (key: string) => Promise<BundleImportResult | null>;

  /* -------------------------------- ui --------------------------------- */
  settingsOpen: boolean;
  /** Tab requested when opening Settings (e.g. "cloud" from the bundle dialog). */
  settingsTab: "providers" | "cloud" | "license" | null;
  confirm: ConfirmState | null;
  toasts: ToastItem[];
  openSettings: (tab?: "providers" | "cloud" | "license") => void;
  closeSettings: () => void;
  requestConfirm: (message: string, onConfirm: () => void) => void;
  cancelConfirm: () => void;
  addToast: (kind: ToastItem["kind"], text: string) => void;
  removeToast: (id: number) => void;
}

let toastId = 0;
let pendingSave = false;
let chatAbort: AbortController | null = null;

export const useStore = create<CVPlusStore>((set, get) => ({
  /* ----------------------------- projects ----------------------------- */
  projects: [],
  archivedProjects: [],
  trashProjects: [],
  folders: [],
  clipboardDocId: readClipboardDoc(),
  shareProjectId: null,
  moveDialogProjectId: null,
  projectsLoading: false,
  loadFolders: async () => {
    try {
      const res = typeof client.listFolders === "function" ? await client.listFolders() : { folders: [] };
      set({ folders: res.folders ?? [] });
    } catch {
      // Folder listing is best-effort — derived folders still show docs.
    }
  },
  createFolder: async (path) => {
    try {
      const res = await client.createFolder(path);
      set({ folders: res.folders });
      get().addToast("success", `Created folder "${path}"`);
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to create folder");
      return false;
    }
  },
  renameFolder: async (from, to) => {
    try {
      const res = await client.renameFolder(from, to);
      set({ folders: res.folders });
      get().addToast("success", `Renamed folder to "${to}"`);
      await get().loadProjects();
      void get().loadTrash();
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to rename folder");
      return false;
    }
  },
  deleteFolder: async (path) => {
    try {
      const res = await client.deleteFolder(path);
      set({ folders: res.folders });
      get().addToast(
        "success",
        res.trashedCount
          ? `Deleted folder "${path}" — ${res.trashedCount} document${res.trashedCount === 1 ? "" : "s"} moved to trash`
          : `Deleted folder "${path}"`,
      );
      await get().loadProjects();
      void get().loadTrash();
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to delete folder");
      return false;
    }
  },
  openMoveDialog: (id) => set({ moveDialogProjectId: id }),
  closeMoveDialog: () => set({ moveDialogProjectId: null }),
  loadTrash: async () => {
    try {
      const list = typeof client.listTrash === "function" ? await client.listTrash() : [];
      set({ trashProjects: list });
    } catch {
      // Trash is best-effort — the catalogue still works if it fails.
    }
  },
  loadProjects: async () => {
    set({ projectsLoading: true });
    try {
      const [active, archived] = await Promise.all([
        client.listProjects(false),
        client.listProjects(true),
      ]);
      set({ projects: active, archivedProjects: archived });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to load projects");
    } finally {
      set({ projectsLoading: false });
    }
  },

  /* ------------------------------ current ------------------------------ */
  current: null,
  templateApplyConflict: null,
  currentLoading: false,
  openDocs: [],
  activeDocId: null,
  /* ----------------------- 2×2 simultaneous panes ----------------------- */
  multiPane: false,
  panes: {},
  setMultiPane: async (on) => {
    if (on) {
      const st = get();
      // Seed the active document from live editor state so unsaved edits carry over.
      const panes: Record<string, PaneState> = { ...st.panes };
      // Seed the active document from live editor state so unsaved edits carry
      // over. Only when a file is actually open: an active doc with no file
      // yet (just loaded, main file still opening) is fetched by loadPane below
      // instead of becoming an empty, unsaveable pane.
      if (st.activeDocId && st.current && st.currentFile && !panes[st.activeDocId]) {
        panes[st.activeDocId] = {
          detail: st.current,
          currentFile: st.currentFile,
          content: st.content,
          dirty: st.dirty,
          saveStatus: st.saveStatus,
          previewHtml: st.previewHtml,
          loading: false,
        };
      }
      set({ multiPane: true, panes });
      // Load every other open document into its own pane (in parallel).
      await Promise.all(get().openDocs.map((d) => get().loadPane(d.id)));
    } else {
      // Leaving the 2×2 workspace: protect unsaved edits in every pane first.
      const st = get();
      const dirty = hasDirtyPanes(st.panes);
      for (const docId of dirty) {
        const saved = await get().savePane(docId);
        if (!saved) {
          get().addToast("error", "Could not save all panes — staying in the 2×2 workspace so no edits are lost.");
          return;
        }
      }
      const pane = st.activeDocId ? get().panes[st.activeDocId] : undefined;
      if (pane) {
        set({
          current: pane.detail,
          currentFile: pane.currentFile,
          content: pane.content,
          dirty: pane.dirty,
          saveStatus: pane.saveStatus,
          previewHtml: pane.previewHtml,
          previewError: null,
          multiPane: false,
          panes: {},
        });
      } else {
        set({ multiPane: false, panes: {} });
      }
    }
  },
  loadPane: async (id) => {
    if (get().panes[id]) return;
    if (get().openDocs.length === 0 || !get().openDocs.some((d) => d.id === id)) {
      // Not in openDocs: nothing to show.
      return;
    }
    set({ panes: { ...get().panes, [id]: placeholderPane(id) } });
    try {
      const detail = await client.getProject(id);
      const file = detail.meta.mainFile;
      let content = "";
      let info: FileInfo | null = detail.files.find((f) => f.path === file) ?? null;
      if (file && !/\.pdf$/i.test(file) && !client.isBinaryPath(file)) {
        try {
          const f = await client.getFile(id, file);
          content = f.content;
          info = { path: f.path, name: f.name, size: f.size, updatedAt: f.updatedAt };
        } catch {
          content = "";
        }
      }
      const pane: PaneState = {
        detail,
        currentFile: info,
        content,
        dirty: false,
        saveStatus: "saved",
        previewHtml: null,
        loading: false,
      };
      set({ panes: { ...get().panes, [id]: pane } });
      // Mirror into the live fields when this pane is the focused document.
      if (get().activeDocId === id) {
        set({ current: detail, currentFile: info, content, dirty: false, saveStatus: "saved" });
      }
    } catch {
      set({ panes: { ...get().panes, [id]: { ...placeholderPane(id), loading: false } } });
    }
  },
  setPaneContent: (id, content) => {
    const pane = get().panes[id];
    if (!pane) return;
    // Bump the pane's revision so an older in-flight save cannot clear this edit.
    paneRevisions.set(id, (paneRevisions.get(id) ?? 0) + 1);
    set({ panes: { ...get().panes, [id]: { ...pane, content, dirty: true } } });
    if (get().activeDocId === id) {
      set({ content, dirty: true });
      get().refreshBlocks();
    }
  },
  savePane: async (id) => {
    const pane = get().panes[id];
    if (!pane || !pane.currentFile) return false;
    if (!pane.dirty && pane.saveStatus !== "error") return true;
    // Serialize saves per pane: an in-flight save records that newer edits
    // exist and re-saves once it finishes, so an older response can never
    // clear or overwrite newer edits.
    if (paneSaveInFlight.has(id)) {
      paneSaveAgain.add(id);
      const inFlight = paneSaveInFlight.get(id) as Promise<boolean>;
      await inFlight;
      const latest = get().panes[id];
      return Boolean(latest && !latest.dirty && latest.saveStatus !== "error");
    }
    const run = (async (): Promise<boolean> => {
      let ok = true;
      for (;;) {
        const current = get().panes[id];
        if (!current || !current.currentFile) return ok;
        if (!current.dirty && current.saveStatus !== "error") return ok;
        const content = current.content;
        const rev = paneRevisions.get(id) ?? 0;
        // Also protect the focused document's top-level dirty flag.
        set({
          panes: { ...get().panes, [id]: { ...current, saveStatus: "saving" } },
        });
        if (get().activeDocId === id) set({ saveStatus: "saving" });
        try {
          const info = await client.saveFile(id, current.currentFile.path, content);
          const latest = get().panes[id] ?? current;
          const latestRev = paneRevisions.get(id) ?? 0;
          // Revision guard: only clear dirty when no newer edit arrived while saving.
          const unchanged = latestRev === rev && latest.content === content;
          set({
            panes: {
              ...get().panes,
              [id]: {
                ...latest,
                currentFile: { path: info.path, name: info.name, size: info.size, updatedAt: info.updatedAt },
                dirty: unchanged ? false : latest.dirty,
                saveStatus: unchanged ? "saved" : "saving",
              },
            },
          });
          if (get().activeDocId === id) set({ saveStatus: unchanged ? "saved" : "saving", dirty: unchanged ? false : get().dirty });
          ok = true;
          const again = paneSaveAgain.delete(id);
          if (unchanged && !again) return true;
          if (unchanged) return true;
          // Newer edits arrived during the save — loop to persist them.
          continue;
        } catch (err) {
          const latest = get().panes[id] ?? current;
          set({ panes: { ...get().panes, [id]: { ...latest, saveStatus: "error" } }, ...(get().activeDocId === id ? { saveStatus: "error" as const } : {}) });
          get().addToast("error", err instanceof Error ? err.message : "Failed to save file");
          paneSaveAgain.delete(id);
          return false;
        }
      }
    })();
    paneSaveInFlight.set(id, run);
    try {
      return await run;
    } finally {
      paneSaveInFlight.delete(id);
    }
  },
  focusPane: (id) => {
    const pane = get().panes[id];
    if (!pane || get().activeDocId === id) return;
    set({
      activeDocId: id,
      current: pane.detail,
      currentFile: pane.currentFile,
      content: pane.content,
      dirty: pane.dirty,
      saveStatus: pane.saveStatus,
      previewHtml: pane.previewHtml,
      previewError: null,
      selectedSectionId: null,
    });
    get().refreshBlocks();
    void get().loadChanges(id);
  },
  copyPaneBlock: (id, index) => {
    const pane = get().panes[id];
    if (!pane || !pane.currentFile) return false;
    const format = client.formatOfPath(pane.currentFile.path) as BlockFormat;
    const block = splitDocumentIntoBlocks(pane.content, format).find((b) => b.index === index);
    if (!block) return false;
    const clip: BlockClipboard = {
      title: block.title,
      text: block.text,
      index: block.index,
      level: block.level,
      kind: block.kind,
      sourceFormat: format,
      sourceDocName: pane.detail.meta.name,
    };
    writeBlockClipboard(clip);
    set({ clipboardBlock: clip });
    get().addToast("success", `Copied block${block.title ? ` “${block.title}”` : ""}`);
    return true;
  },
  pastePaneBlock: (id) => {
    const clip = get().clipboardBlock;
    const pane = get().panes[id];
    if (!clip) {
      get().addToast("info", "Copy a block first, then paste it here.");
      return false;
    }
    if (!pane || !pane.currentFile) return false;
    const format = client.formatOfPath(pane.currentFile.path) as BlockFormat;
    const problem = blockInsertProblem(pane.content, format);
    if (problem) {
      get().addToast("error", problem);
      return false;
    }
    const style = styleForDestination(pane.content, format);
    const rendered = renderBlockAs(
      { index: clip.index, title: clip.title, text: clip.text, level: clip.level, kind: clip.kind, start: 0, end: 0 },
      clip.sourceFormat,
      format,
      style,
    );
    const next = insertRenderedBlock(pane.content, format, rendered, "append");
    if (next === pane.content) return false;
    set({ panes: { ...get().panes, [id]: { ...pane, content: next, dirty: true } } });
    if (get().activeDocId === id) {
      set({ content: next, dirty: true });
      get().refreshBlocks();
    }
    void get().savePane(id);
    get().addToast(
      "success",
      `Pasted block${clip.title ? ` “${clip.title}”` : ""} into ${pane.detail.meta.name} (adapted to its ${format === "html" ? "style" : format === "latex" ? "LaTeX" : "Markdown"})`,
    );
    return true;
  },
  /**
   * Open a document in the workspace. Up to `MAX_OPEN_DOCUMENTS` (4) documents
   * can be open at once; opening an already-open document switches to it and
   * preserves its unsaved editor state.
   */
  loadProject: async (id) => {
    const st = get();
    // Already open: switch to it without refetching (keeps unsaved edits).
    if (st.openDocs.some((d) => d.id === id)) {
      if (st.activeDocId !== id) await get().switchDocument(id);
      return true;
    }
    let openDocs = st.openDocs;
    // Adopt an untracked active document (e.g. seeded in tests) before adding another.
    if (st.current && !openDocs.some((d) => d.id === st.current!.meta.id)) {
      const cur = st.current;
      docSnapshots.set(cur.meta.id, captureDocSnapshot(get()));
      openDocs = [...openDocs, { id: cur.meta.id, name: cur.meta.name, format: cur.meta.format }];
      set({ openDocs, activeDocId: st.activeDocId ?? cur.meta.id });
    }
    if (openDocs.length >= MAX_OPEN_DOCUMENTS) {
      get().addToast(
        "error",
        `Up to ${MAX_OPEN_DOCUMENTS} documents can be open at once. Close one before opening another.`,
      );
      return false;
    }
    set({ currentLoading: true });
    try {
      const detail = await client.getProject(id);
      if (get().activeDocId && get().current) {
        docSnapshots.set(get().activeDocId as string, captureDocSnapshot(get()));
      }
      const nextOpen = [
        ...openDocs,
        { id: detail.meta.id, name: detail.meta.name, format: detail.meta.format },
      ];
      set({
        openDocs: nextOpen,
        activeDocId: id,
        current: detail,
        currentFile: null,
        content: "",
        dirty: false,
        saveStatus: "saved",
        previewHtml: null,
        previewError: null,
        previewLoading: false,
        selectedSectionId: null,
      });
      // The Source control panel needs the working-tree state right away.
      void get().loadChanges(id);
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to load project");
      return false;
    } finally {
      set({ currentLoading: false });
    }
  },
  switchDocument: async (id) => {
    const st = get();
    if (st.activeDocId === id) return;
    if (!st.openDocs.some((d) => d.id === id)) {
      await get().loadProject(id);
      return;
    }
    if (st.activeDocId && st.current) {
      docSnapshots.set(st.activeDocId, captureDocSnapshot(get()));
    }
    const snap = docSnapshots.get(id);
    if (!snap) {
      // Tab exists but was never loaded — fetch it fresh.
      set({ openDocs: st.openDocs.filter((d) => d.id !== id) });
      await get().loadProject(id);
      return;
    }
    set({
      activeDocId: id,
      current: snap.detail,
      currentFile: snap.currentFile,
      content: snap.content,
      dirty: snap.dirty,
      saveStatus: snap.saveStatus,
      previewHtml: snap.previewHtml,
      previewError: snap.previewError,
      previewLoading: false,
      selectedSectionId: snap.selectedSectionId,
      currentLoading: false,
    });
    void get().loadChanges(id);
  },
  closeDocument: async (id) => {
    const st = get();
    const remaining = st.openDocs.filter((d) => d.id !== id);
    // Protect unsaved edits in the closing document's 2×2 pane (if any): save
    // first and keep the pane/tab open when the save fails.
    if (st.panes[id] && (st.panes[id].dirty || st.panes[id].saveStatus === "error")) {
      const saved = await get().savePane(id);
      if (!saved) {
        get().addToast("error", "Could not save this document — it was kept open so no edits are lost.");
        return;
      }
    }
    // Drop the document's 2×2 pane (if any) along with the tab (after saving).
    if (get().panes[id]) {
      const nextPanes = { ...get().panes };
      delete nextPanes[id];
      set({ panes: nextPanes });
    }
    if (id === st.activeDocId) {
      if (st.dirty) {
        await get().saveFile();
        // Don't discard unsaved edits if the save failed — keep the tab open.
        if (get().saveStatus === "error") return;
      }
      docSnapshots.delete(id);
      if (remaining.length === 0) {
        set({
          openDocs: [],
          activeDocId: null,
          current: null,
          currentFile: null,
          content: "",
          dirty: false,
          saveStatus: "saved",
          previewHtml: null,
          previewError: null,
          selectedSectionId: null,
        });
        return;
      }
      const nextId = remaining[remaining.length - 1].id;
      const snap = docSnapshots.get(nextId);
      set({ openDocs: remaining });
      if (snap) {
        set({
          activeDocId: nextId,
          current: snap.detail,
          currentFile: snap.currentFile,
          content: snap.content,
          dirty: snap.dirty,
          saveStatus: snap.saveStatus,
          previewHtml: snap.previewHtml,
          previewError: snap.previewError,
          previewLoading: false,
          selectedSectionId: snap.selectedSectionId,
        });
        void get().loadChanges(nextId);
      } else {
        set({ activeDocId: null, current: null, currentFile: null, content: "", dirty: false, saveStatus: "saved" });
        await get().loadProject(nextId);
      }
    } else {
      docSnapshots.delete(id);
      set({ openDocs: remaining });
    }
  },
  updateMeta: async (id, patch) => {
    try {
      const meta = await client.updateProject(id, patch);
      const cur = get().current;
      if (cur && cur.meta.id === id) {
        set({ current: { ...cur, meta } });
      }
      const snap = docSnapshots.get(id);
      if (snap) docSnapshots.set(id, { ...snap, detail: { ...snap.detail, meta } });
      const replace = (list: ProjectMeta[]) => list.map((p) => (p.id === id ? { ...p, ...meta } : p));
      set({
        projects: replace(get().projects),
        archivedProjects: replace(get().archivedProjects),
        trashProjects: replace(get().trashProjects),
        openDocs: get().openDocs.map((d) =>
          d.id === id ? { ...d, name: meta.name, format: meta.format } : d,
        ),
      });
      if (patch.trashed === undefined && patch.archived === undefined) {
        await get().loadProjects();
      }
      if ("folder" in patch) {
        void get().loadFolders();
      }
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to update project");
    }
  },
  deleteProject: async (id) => {
    try {
      await client.deleteProject(id);
      docSnapshots.delete(id);
      const cur = get().current;
      if (cur && cur.meta.id === id) {
        const remaining = get().openDocs.filter((d) => d.id !== id);
        if (remaining.length === 0) {
          set({
            openDocs: [],
            activeDocId: null,
            current: null,
            currentFile: null,
            content: "",
            dirty: false,
            saveStatus: "saved",
          });
        } else {
          const nextId = remaining[remaining.length - 1].id;
          const snap = docSnapshots.get(nextId);
          set({ openDocs: remaining, activeDocId: nextId });
          if (snap) {
            set({
              current: snap.detail,
              currentFile: snap.currentFile,
              content: snap.content,
              dirty: snap.dirty,
              saveStatus: snap.saveStatus,
              previewHtml: snap.previewHtml,
              previewError: snap.previewError,
              selectedSectionId: snap.selectedSectionId,
            });
          } else {
            set({ current: null, currentFile: null, content: "", dirty: false, saveStatus: "saved" });
          }
        }
      } else {
        set({ openDocs: get().openDocs.filter((d) => d.id !== id) });
      }
      set({ trashProjects: get().trashProjects.filter((p) => p.id !== id) });
      await get().loadProjects();
      void get().loadTrash();
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to delete project");
    }
  },
  copyProject: async (id, options = {}) => {
    try {
      const meta = await client.copyProject(id, options);
      set({ projects: [meta, ...get().projects] });
      get().addToast("success", `Copied document "${meta.name}"`);
      await get().loadProjects();
      void get().loadFolders();
      return meta;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to copy document");
      return null;
    }
  },
  copyDocument: (id) => {
    writeClipboardDoc(id);
    set({ clipboardDocId: id });
    get().addToast("info", "Copied — use Paste to create a duplicate.");
  },
  pasteDocument: async (folder) => {
    const id = get().clipboardDocId;
    if (!id) {
      get().addToast("info", "Nothing copied — use Copy on a document first.");
      return null;
    }
    return get().copyProject(id, { folder: folder ?? null });
  },
  trashProject: async (id) => {
    try {
      const meta = await client.updateProject(id, { trashed: true });
      const name = get().projects.find((p) => p.id === id)?.name ?? meta?.name ?? "Document";
      // Remove from open tabs without saving after trash.
      docSnapshots.delete(id);
      const wasOpen = get().openDocs.some((d) => d.id === id);
      if (wasOpen) {
        const remaining = get().openDocs.filter((d) => d.id !== id);
        if (get().activeDocId === id) {
          if (remaining.length === 0) {
            set({
              openDocs: [],
              activeDocId: null,
              current: null,
              currentFile: null,
              content: "",
              dirty: false,
              saveStatus: "saved",
              previewHtml: null,
              previewError: null,
              selectedSectionId: null,
            });
          } else {
            const nextId = remaining[remaining.length - 1].id;
            const snap = docSnapshots.get(nextId);
            set({ openDocs: remaining, activeDocId: nextId });
            if (snap) {
              set({
                current: snap.detail,
                currentFile: snap.currentFile,
                content: snap.content,
                dirty: snap.dirty,
                saveStatus: snap.saveStatus,
                previewHtml: snap.previewHtml,
                previewError: snap.previewError,
                selectedSectionId: snap.selectedSectionId,
              });
            } else {
              set({ current: null, currentFile: null, content: "", dirty: false, saveStatus: "saved" });
            }
          }
        } else {
          set({ openDocs: remaining });
        }
      }
      set({
        projects: get().projects.filter((p) => p.id !== id),
        archivedProjects: get().archivedProjects.filter((p) => p.id !== id),
        trashProjects: meta ? [meta, ...get().trashProjects.filter((p) => p.id !== id)] : get().trashProjects,
      });
      get().addToast("success", `Moved "${name}" to trash`);
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to move to trash");
    }
  },
  restoreProject: async (id) => {
    try {
      const meta = await client.updateProject(id, { trashed: false });
      const existing = get().projects.some((p) => p.id === id) || get().archivedProjects.some((p) => p.id === id);
      set({
        trashProjects: get().trashProjects.filter((p) => p.id !== id),
        ...(meta && !existing
          ? meta.archived
            ? { archivedProjects: [meta, ...get().archivedProjects] }
            : { projects: [meta, ...get().projects] }
          : {}),
      });
      get().addToast("success", "Restored from trash");
      await get().loadProjects();
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to restore document");
    }
  },
  selectDocumentForAi: async (id) => {
    const ok = await get().loadProject(id);
    if (!ok) return false;
    const st = get();
    if (st.current?.meta.id === id && !st.currentFile) {
      await st.openFile(st.current.meta.mainFile);
    }
    const name = get().current?.meta.name ?? "Document";
    get().addToast("success", `"${name}" selected for AI operations`);
    return true;
  },
  openShareDialog: (id) => set({ shareProjectId: id }),
  closeShareDialog: () => set({ shareProjectId: null }),
  shareProject: async (id) => {
    try {
      const link = await client.shareProject(id);
      const patch = (list: ProjectMeta[]) =>
        list.map((p) => (p.id === id ? { ...p, shareToken: link.token, sharedAt: link.sharedAt } : p));
      set({
        projects: patch(get().projects),
        archivedProjects: patch(get().archivedProjects),
      });
      return link;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to create share link");
      return null;
    }
  },
  unshareProject: async (id) => {
    try {
      await client.unshareProject(id);
      const patch = (list: ProjectMeta[]) =>
        list.map((p) => (p.id === id ? { ...p, shareToken: null, sharedAt: null } : p));
      set({ projects: patch(get().projects), archivedProjects: patch(get().archivedProjects) });
      get().addToast("success", "Share link revoked");
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to revoke share link");
      return false;
    }
  },
  refreshFiles: async (renamedToPath) => {
    const cur = get().current;
    if (!cur) return;
    const detail = await client.getProject(cur.meta.id);
    const cf = get().currentFile;
    const effectivePath = renamedToPath && cf ? renamedToPath : cf?.path;
    const nextFile = effectivePath ? detail.files.find((f) => f.path === effectivePath) : null;
    set({
      current: detail,
      previewHtml: null,
      previewError: null,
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
    // in exports) — they can't be edited as text. Images are inserted into
    // documents with the editor's Insert image button; PDFs open in the
    // read-only preview pane.
    const isPdf = path.toLowerCase().endsWith(".pdf");
    if (client.isBinaryPath(path) && !isPdf) {
      get().addToast(
        "info",
        "This is a binary file (image or original PDF) kept in the project and included in exports — it isn't editable text.",
      );
      return;
    }
    if (isPdf) {
      const info = cur.files.find((f) => f.path === path);
      if (!info) {
        get().addToast("error", "PDF file not found");
        return;
      }
      set({
        currentFile: { path: info.path, name: info.name, size: info.size, updatedAt: info.updatedAt },
        content: "",
        dirty: false,
        saveStatus: "saved",
        previewHtml: null,
        previewError: null,
        previewLoading: false,
        selectedSectionId: null,
        blocks: [],
        pageAssist: { targetPages: 1, status: "idle", suggestion: null, message: null },
        renderedPages: { status: "idle", pages: null, message: null },
        current: { ...cur, structure: { ...cur.structure, nodes: [] } },
      });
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
        pageAssist: { targetPages: 1, status: "idle", suggestion: null, message: null },
        renderedPages: { status: "idle", pages: null, message: null },
      });
      get().refreshBlocks();
      // The outline follows the open file (Overleaf-style File outline).
      void get().refreshStructure();
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to open file");
    }
  },
  setContent: (content) => {
    set({ content, dirty: true });
    get().refreshBlocks();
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
      get().addToast("error", err instanceof Error ? err.message : "Failed to save file");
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
    } catch {
      // Structure refresh is best-effort — ignore failures.
    }
  },

  /* -------------------------- content blocks -------------------------- */
  clipboardBlock: readBlockClipboard(),
  blocks: [],
  refreshBlocks: () => {
    const cf = get().currentFile;
    if (!cf || /[.](pdf|png|jpe?g|gif|webp|svg)$/i.test(cf.path)) {
      set({ blocks: [] });
      return;
    }
    const format = client.formatOfPath(cf.path) as BlockFormat;
    set({ blocks: splitDocumentIntoBlocks(get().content, format) });
  },
  copyBlock: (index) => {
    const cf = get().currentFile;
    const cur = get().current;
    if (!cf || !cur) return false;
    const format = client.formatOfPath(cf.path) as BlockFormat;
    const block = splitDocumentIntoBlocks(get().content, format).find((b) => b.index === index);
    if (!block) return false;
    const clip: BlockClipboard = {
      title: block.title,
      text: block.text,
      index: block.index,
      level: block.level,
      kind: block.kind,
      sourceFormat: format,
      sourceDocName: cur.meta.name,
    };
    writeBlockClipboard(clip);
    set({ clipboardBlock: clip });
    get().addToast("success", `Copied block${block.title ? ` “${block.title}”` : ""}`);
    return true;
  },
  pasteBlock: (where = "append") => {
    const clip = get().clipboardBlock;
    const cf = get().currentFile;
    const cur = get().current;
    if (!clip) {
      get().addToast("info", "Copy a block first, then paste it here.");
      return false;
    }
    if (!cf || !cur) return false;
    const format = client.formatOfPath(cf.path) as BlockFormat;
    const content = get().content;
    // Refuse unsafe transformations rather than corrupting a malformed document.
    const problem = blockInsertProblem(content, format);
    if (problem) {
      get().addToast("error", problem);
      return false;
    }
    const style = styleForDestination(content, format);
    const rendered = renderBlockAs(
      { index: clip.index, title: clip.title, text: clip.text, level: clip.level, kind: clip.kind, start: 0, end: 0 },
      clip.sourceFormat,
      format,
      style,
    );
    const next = insertRenderedBlock(content, format, rendered, where);
    if (next === content) return false;
    set({ content: next, dirty: true });
    get().refreshBlocks();
    // Persist immediately: Tools/block actions can run while the document is
    // in Preview mode (HTML/PDF), where the editor's debounced autosave is not mounted.
    void get().saveFile();
    const sameDoc = cur.meta.name === clip.sourceDocName && clip.sourceFormat === format;
    get().addToast(
      "success",
      `Pasted block${clip.title ? ` “${clip.title}”` : ""}${sameDoc ? "" : ` into ${cur.meta.name} (adapted to its ${format === "html" ? "style" : format === "latex" ? "LaTeX" : "Markdown"})`}`,
    );
    return true;
  },
  deleteBlock: (index) => {
    const cf = get().currentFile;
    if (!cf) return;
    const format = client.formatOfPath(cf.path) as BlockFormat;
    const content = get().content;
    const problem = blockEditProblem(content, format, index);
    if (problem) {
      get().addToast("info", problem);
      return;
    }
    const next = removeBlock(content, format, index);
    if (next === content) return;
    set({ content: next, dirty: true });
    get().refreshBlocks();
    void get().saveFile();
  },
  moveBlock: (index, delta) => {
    const cf = get().currentFile;
    if (!cf) return;
    const format = client.formatOfPath(cf.path) as BlockFormat;
    const moved = moveBlockInContent(get().content, format, index, delta);
    if (!moved) return;
    set({ content: moved.content, dirty: true });
    get().refreshBlocks();
    void get().saveFile();
  },
  duplicateBlock: (index) => {
    const cf = get().currentFile;
    if (!cf) return;
    const format = client.formatOfPath(cf.path) as BlockFormat;
    const content = get().content;
    const problem = blockEditProblem(content, format, index);
    if (problem) {
      get().addToast("info", problem);
      return;
    }
    const next = duplicateBlockInContent(content, format, index);
    if (next === content) return;
    set({ content: next, dirty: true });
    get().refreshBlocks();
    void get().saveFile();
  },
  applyTemplateToCurrent: async (templateId, reviewed) => {
    const cur = get().current;
    if (!cur) return false;
    const docId = cur.meta.id;
    set({ templateApplyConflict: null });
    try {
      // Flush unsaved edits first so the stored main file matches the buffer.
      if (!(await get().ensureSaved())) {
        get().addToast("error", "Could not save the document — the template was not applied so no edits are lost.");
        return false;
      }
      // The buffer is the main file's content only while the main file is the
      // open file; when a sub-file is open the template applies to the stored
      // main file (still hash-guarded by `sourceHash`).
      const liveBuffer = get().currentFile?.path === cur.meta.mainFile ? get().content : undefined;
      const detail = await client.applyTemplate(docId, templateId, {
        ...(liveBuffer !== undefined ? { content: liveBuffer } : {}),
        ...(reviewed?.sourceHash ? { sourceHash: reviewed.sourceHash } : {}),
      });
      // Update the top-level workspace and, in the 2×2 workspace, the pane
      // showing this document so every view stays consistent.
      const pane = get().panes[docId];
      if (pane) {
        set({
          panes: {
            ...get().panes,
            [docId]: {
              detail,
              currentFile: detail.files.find((f) => f.path === detail.meta.mainFile) ?? null,
              content: "",
              dirty: false,
              saveStatus: "saved",
              previewHtml: null,
              loading: false,
            },
          },
        });
      }
      set({
        current: detail,
        content: "",
        currentFile: null,
        dirty: false,
        previewHtml: null,
        previewError: null,
      });
      await get().openFile(detail.meta.mainFile);
      if (get().panes[docId] && get().activeDocId === docId && get().currentFile) {
        set({
          panes: {
            ...get().panes,
            [docId]: {
              ...get().panes[docId],
              currentFile: get().currentFile,
              content: get().content,
              dirty: false,
              saveStatus: "saved",
            },
          },
        });
      }
      await get().loadProjects();
      get().addToast("success", "Applied the template — the previous version is kept in History.");
      return true;
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      const message = err instanceof Error ? err.message : "Failed to apply the template";
      if (status === 409) set({ templateApplyConflict: message });
      get().addToast("error", message);
      return false;
    }
  },
  pageAssist: { targetPages: 1, status: "idle", suggestion: null, message: null },
  setPageAssist: (patch) => set({ pageAssist: { ...get().pageAssist, ...patch } }),
  requestPageSuggestion: async (targetPages) => {
    const cur = get().current;
    const cf = get().currentFile;
    if (!cur || !cf) return;
    set({ pageAssist: { targetPages, status: "loading", suggestion: null, message: null } });
    try {
      const res = await client.pageAssist(cur.meta.id, cf.path, targetPages);
      if (res.available === false || !res.suggestion) {
        set({
          pageAssist: {
            targetPages,
            status: "unavailable",
            suggestion: null,
            message: res.message || "AI suggestions are not available — configure a provider in Settings.",
          },
        });
        return;
      }
      set({
        pageAssist: { targetPages, status: "ready", suggestion: res.suggestion, message: res.message ?? null },
      });
    } catch (err) {
      set({
        pageAssist: {
          targetPages,
          status: "error",
          suggestion: null,
          message: err instanceof Error ? err.message : "The AI request failed.",
        },
      });
    }
  },
  applyPageSuggestion: async () => {
    const { pageAssist, currentFile } = get();
    if (!pageAssist.suggestion || !currentFile) return false;
    set({ content: pageAssist.suggestion, dirty: true, pageAssist: { ...pageAssist, status: "idle", suggestion: null, message: null } });
    await get().saveFile();
    get().addToast("success", "Applied the suggestion as a new version — previous versions stay in History.");
    return true;
  },
  renderedPages: { status: "idle", pages: null, message: null },
  measureRenderedPages: async () => {
    const cur = get().current;
    const cf = get().currentFile;
    if (!cur || !cf) return;
    set({ renderedPages: { status: "measuring", pages: null, message: null } });
    try {
      const res = await client.measurePages(cur.meta.id, cf.path);
      if (res.available === false || typeof res.pages !== "number") {
        set({
          renderedPages: {
            status: "unavailable",
            pages: null,
            message: res.message || "The rendered page count is not available right now.",
          },
        });
        return;
      }
      set({ renderedPages: { status: "ready", pages: res.pages, message: null } });
    } catch (err) {
      set({
        renderedPages: {
          status: "unavailable",
          pages: null,
          message: err instanceof Error ? err.message : "Could not render the document to count pages.",
        },
      });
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
    const from = client.formatOfPath(currentFile.path);
    try {
      let html = content;
      if (from === "html") {
        // Export view for HTML/templates must show the exact exported document
        // (inlined images + print page settings), not just the raw source.
        if (get().previewExport && typeof client.fetchExportHtml === "function") {
          try {
            html = await client.fetchExportHtml(current.meta.id, getExportOptions());
          } catch {
            html = content;
          }
        }
      } else {
        // Standalone: the converter returns a full document styled like the
        // app (current theme), so the preview looks exactly like the export.
        const options: Record<string, unknown> = {
          standalone: true,
          // Export view shows exactly what the export produces — the theme
          // follows the preview skin (white "paper" by default).
          theme: get().previewExport ? exportTheme() : getResolvedTheme(),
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
        const result = await client.convertTo({ from, to: "html", content, options });
        html = result.content ?? "";
      }
      // Local image references (images/x.png) are served from the raw file
      // endpoint so the preview iframe can render them.
      html = client.rewriteImageSrcs(html, current.meta.id);
      set({ previewHtml: html });
    } catch (err) {
      // Converter unavailable: render the document locally so the Preview pane
      // still shows a formatted document instead of raw text or an error.
      try {
        const fallback =
          from === "html" ? content : renderDocumentPreviewHtml(current.meta.name, from, content);
        if (fallback.trim()) {
          set({ previewHtml: fallback, previewError: null });
        } else {
          set({ previewError: err instanceof Error ? err.message : "Preview failed" });
        }
      } catch {
        set({ previewError: err instanceof Error ? err.message : "Preview failed" });
      }
    } finally {
      set({ previewLoading: false });
    }
  },

  /* ------------------------------ sections ----------------------------- */
  selectedSectionId: null,
  addChildSection: async (parentId, title) => {
    const cur = get().current;
    if (!cur) return;
    if (!(await get().ensureSaved())) return;
    try {
      const res = await client.applySections(
        cur.meta.id,
        [{ op: "insert", title, parentId: parentId ?? null }],
        get().currentFile?.path,
      );
      await applyStructureResponse(get, set, res);
      get().addToast("success", "Section added");
      void get().loadChanges(cur.meta.id);
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to add section");
    }
  },
  renameSection: async (id, title) => {
    const cur = get().current;
    if (!cur) return;
    if (!(await get().ensureSaved())) return;
    try {
      const res = await client.applySections(
        cur.meta.id,
        [{ op: "rename", id, title }],
        get().currentFile?.path,
      );
      await applyStructureResponse(get, set, res);
      get().addToast("success", "Section renamed");
      void get().loadChanges(cur.meta.id);
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to rename section");
    }
  },
  deleteSection: async (id) => {
    const cur = get().current;
    if (!cur) return;
    if (!(await get().ensureSaved())) return;
    try {
      const res = await client.applySections(
        cur.meta.id,
        [{ op: "delete", id }],
        get().currentFile?.path,
      );
      await applyStructureResponse(get, set, res);
      set({ selectedSectionId: null });
      get().addToast("success", "Section deleted");
      void get().loadChanges(cur.meta.id);
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to delete section");
    }
  },
  selectSection: (id) => set({ selectedSectionId: id }),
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
          : "Document split",
      );
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to split document");
      return false;
    }
  },

  /* -------------------------------- ai --------------------------------- */
  templates: [],
  loadTemplates: async () => {
    try {
      const { templates } = await client.getTemplates();
      set({ templates });
    } catch {
      // Templates are optional — the assistant works without them.
    }
  },
  aiSettings: null,
  messages: [],
  streaming: false,
  loadAiSettings: async () => {
    try {
      const settings = await client.getAiProviders();
      set({ aiSettings: settings });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to load AI settings");
    }
  },
  saveAiSettings: async (settings) => {
    try {
      const updated = await client.putAiSettings(settings);
      set({ aiSettings: updated });
      get().addToast("success", "AI settings saved");
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to save AI settings");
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
        userText = `${trimmed}\n\n${translate("ai.match-format-suffix", { format: label })}`;
      }
    }
    const userMessage: ChatMessage = { role: "user", content: userText };
    const messages = [...get().messages, userMessage];
    const assistantIndex = messages.length;
    set({ messages, streaming: true });

    const document = buildDocumentContext(get);
    const documents = buildDocumentContexts(get);

    const provider = aiSettings?.activeProvider ?? "internal";
    const body = {
      provider,
      messages: messages.slice(-20), // keep the request bounded
      document,
      documents,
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
      if (!result) get().addToast("info", "Nothing to save yet — ask the assistant first.");
      else get().addToast("info", "Open a document to save the result as a version.");
      return false;
    }
    try {
      // Every save is a version (append-only history) — writing the result
      // through the normal save path adds it as a new, restorable version.
      set({ content: result, dirty: true });
      await get().saveFile();
      get().addToast("success", "Saved as a new version — see History.");
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to save the result as a version");
      return false;
    }
  },
  newDocumentFromResult: async (name) => {
    const result = lastAssistantContent(get);
    if (!result) {
      get().addToast("info", "Nothing to create yet — ask the assistant first.");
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
      get().addToast("error", err instanceof Error ? err.message : "Failed to create the document");
      return null;
    }
  },

  /* ------------------------- desktop license ------------------------- */
  license: null,
  loadLicense: async () => {
    try {
      if (typeof client.getLicenseStatus !== "function") return;
      const status = await client.getLicenseStatus();
      set({ license: status });
    } catch {
      // The status endpoint is best-effort; the gate stays closed until known.
    }
  },
  activateLicense: async (key) => {
    const status = await client.activateLicense(key);
    set({ license: status });
    return status;
  },
  deactivateLicense: async () => {
    try {
      const status = await client.deactivateLicense();
      set({ license: status });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Could not deactivate the license");
    }
  },
  retryLicense: async () => {
    try {
      const status = await client.retryLicense();
      set({ license: status });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Could not retry the license");
    }
  },

  /* ------------------------------- cloud ------------------------------- */
  cloudStatus: null,
  loadCloudStatus: async () => {
    try {
      const status = await client.getCloudStatus();
      set({ cloudStatus: status });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to load cloud status");
    }
  },
  cloudPush: async (projectId) => {
    try {
      const { key } = await client.cloudPush(projectId);
      get().addToast("success", `Pushed to cloud: ${key}`);
      await get().loadCloudStatus();
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to push to cloud");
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
      get().addToast("error", err instanceof Error ? err.message : "Failed to pull from cloud");
      return null;
    }
  },

  /* --------------------- migration bundle (backup) --------------------- */
  exportBundle: async () => {
    try {
      const info = await client.exportBundle();
      get().addToast(
        "success",
        translate("bundle.exported", { projects: info.projects, folders: info.folders, filename: info.filename }),
      );
      return info;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : translate("bundle.export-failed"));
      return null;
    }
  },
  importBundle: async (file, filename) => {
    try {
      const result = await client.importBundle(file, filename);
      const failed = result.errors.length;
      get().addToast(
        failed ? "info" : "success",
        failed
          ? translate("bundle.imported-partial", { count: result.imported.length, failed })
          : translate("bundle.imported", { count: result.imported.length }),
      );
      await get().loadProjects();
      await get().loadFolders();
      return result;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : translate("bundle.import-failed"));
      return null;
    }
  },
  cloudPushBundle: async () => {
    try {
      const info = await client.cloudPushBundle();
      get().addToast("success", translate("bundle.cloud-pushed", { projects: info.projects }));
      await get().loadCloudStatus();
      return { key: info.key, projects: info.projects };
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : translate("bundle.cloud-push-failed"));
      return null;
    }
  },
  cloudPullBundle: async (key) => {
    try {
      const result = await client.cloudPullBundle(key);
      const failed = result.errors.length;
      get().addToast(
        failed ? "info" : "success",
        failed
          ? translate("bundle.imported-partial", { count: result.imported.length, failed })
          : translate("bundle.cloud-pulled", { count: result.imported.length }),
      );
      await get().loadProjects();
      await get().loadFolders();
      await get().loadCloudStatus();
      return result;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : translate("bundle.cloud-pull-failed"));
      return null;
    }
  },

  /* ------------------------------- auth --------------------------------- */
  user: null,
  authLoaded: false,
  authError: null,
  clearAuthError: () => set({ authError: null }),
  login: async (email, password) => {
    set({ authError: null });
    try {
      const { user } = await client.login({ email, password });
      set({ user, authLoaded: true, authError: null });
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Login failed";
      get().addToast("error", message);
      set({ authLoaded: true, authError: message });
      return false;
    }
  },
  register: async (email, password, name) => {
    set({ authError: null });
    try {
      const { user } = await client.register({ email, password, name });
      set({ user, authLoaded: true, authError: null });
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Registration failed";
      get().addToast("error", message);
      set({ authLoaded: true, authError: message });
      return false;
    }
  },
  logout: async () => {
    // Protect unsaved edits in every 2×2 pane (and the focused document)
    // before clearing the workspace — never discard edits silently.
    const stBefore = get();
    const dirtyPanes = hasDirtyPanes(stBefore.panes);
    for (const docId of dirtyPanes) {
      const saved = await get().savePane(docId);
      if (!saved) {
        get().addToast("error", "Could not save unsaved pane edits — log-out was cancelled so no edits are lost.");
        return;
      }
    }
    if (stBefore.dirty && stBefore.currentFile) {
      await get().saveFile();
      if (get().saveStatus === "error") {
        get().addToast("error", "Could not save unsaved edits — log-out was cancelled so no edits are lost.");
        return;
      }
    }
    try {
      await client.logout();
    } catch {
      // the server session may already be gone — local logout still applies
    }
    docSnapshots.clear();
    paneRevisions.clear();
    paneSaveInFlight.clear();
    paneSaveAgain.clear();
    writeClipboardDoc(null);
    set({
      user: null,
      authError: null,
      conversations: [],
      thread: null,
      clipboardDocId: null,
      trashProjects: [],
      folders: [],
      moveDialogProjectId: null,
      shareProjectId: null,
      openDocs: [],
      activeDocId: null,
      multiPane: false,
      panes: {},
      current: null,
      currentFile: null,
      content: "",
      dirty: false,
      saveStatus: "saved",
    });
  },
  loadMe: async () => {
    try {
      const { user } = await client.getMe();
      set({ user, authLoaded: true });
    } catch {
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
      get().addToast("error", err instanceof Error ? err.message : "Failed to update profile");
      return false;
    }
  },

  /* --------------------------- versioning --------------------------- */
  history: null,
  auditEntries: null,
  loadHistory: async (projectId) => {
    try {
      const { versions } = await client.getHistory(projectId);
      set({ history: versions });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to load history");
    }
  },
  loadAudit: async (projectId) => {
    try {
      const { entries } = await client.getAudit(projectId);
      set({ auditEntries: entries });
    } catch {
      // audit is best-effort
    }
  },
  /* Global activity feed (git-reflog view) — best-effort, never blocks UI. */
  activity: null,
  loadActivity: async () => {
    try {
      const { entries } = await client.getActivity();
      set({ activity: entries });
    } catch {
      // activity is best-effort
    }
  },
  restoreVersion: async (projectId, versionId) => {
    try {
      if (get().current?.meta.id === projectId && !(await get().ensureSaved())) return false;
      const res = await client.restoreVersion(projectId, versionId);
      if (get().current?.meta.id === projectId) {
        const detail = await client.getProject(projectId);
        if (get().current?.meta.id === projectId) {
          const path = res.mainFile ?? get().currentFile?.path ?? detail.meta.mainFile;
          set({
            current: detail,
            openDocs: get().openDocs.map((doc) => doc.id === projectId ? { ...doc, format: detail.meta.format } : doc),
          });
          await get().openFile(detail.files.some((f) => f.path === path) ? path : detail.meta.mainFile);
          const pane = get().panes[projectId];
          if (pane && get().current?.meta.id === projectId) {
            set({ panes: { ...get().panes, [projectId]: {
              ...pane, detail, currentFile: get().currentFile, content: get().content,
              dirty: false, saveStatus: "saved", previewHtml: null,
            } } });
          }
        }
      }
      await get().loadHistory(projectId);
      void get().loadChanges(projectId);
      get().addToast("success", "Version restored");
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to restore version");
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
    } catch {
      // Best-effort — the Source control panel degrades to "no changes".
      // Never surface a toast here: this runs on every save.
      set({ changes: [] });
    }
  },
  commitChanges: async (projectId, message, files) => {
    try {
      const res = await client.commitChanges(projectId, message, files);
      get().addToast(
        "success",
        `Committed ${res.committed.length} file${res.committed.length === 1 ? "" : "s"} — "${res.message}"`,
      );
      await get().loadHistory(projectId);
      await get().loadChanges(projectId);
      void get().loadAudit(projectId);
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to commit changes");
      return false;
    }
  },

  /* ----------------------------- publishing ----------------------------- */
  publishStatus: null,
  loadPublishStatus: async (projectId) => {
    try {
      const status = await client.getPublishStatus(projectId);
      set({ publishStatus: status });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to load publish status");
    }
  },
  publishProject: async (projectId) => {
    try {
      await client.publish(projectId);
      await get().loadPublishStatus(projectId);
      await get().loadHistory(projectId); // a publish is a version too
      void get().loadChanges(projectId);
      get().addToast("success", "Published — your CV is now searchable by HRs");
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to publish");
      return false;
    }
  },
  unpublishProject: async (projectId) => {
    try {
      await client.unpublish(projectId);
      await get().loadPublishStatus(projectId);
      get().addToast("success", "Unpublished — removed from HR search");
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to unpublish");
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
      get().addToast("error", err instanceof Error ? err.message : "Failed to load conversations");
    }
  },
  openThread: async (conversationId) => {
    try {
      const thread = await client.getThread(conversationId);
      set({ thread });
      await get().loadConversations();
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to open conversation");
    }
  },
  sendReplyMessage: async (conversationId, text) => {
    try {
      await client.sendReply(conversationId, text);
      await get().openThread(conversationId);
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to send message");
      return false;
    }
  },
  startConversation: async (recipientId, text) => {
    try {
      const { conversationId } = await client.startConversation(recipientId, text);
      await get().loadConversations();
      return conversationId;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : "Failed to start conversation");
      return null;
    }
  },

  /* -------------------------------- ui --------------------------------- */
  settingsOpen: false,
  settingsTab: null,
  confirm: null,
  toasts: [],
  openSettings: (tab) => set({ settingsOpen: true, settingsTab: tab ?? null }),
  closeSettings: () => set({ settingsOpen: false, settingsTab: null }),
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
  get: () => CVPlusStore,
  set: (partial: Partial<CVPlusStore>) => void,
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

/** Capture the active document's editor/workspace state for tab switching. */
/** Loading placeholder for a 2×2 pane before its document is fetched. */
function placeholderPane(id: string): PaneState {
  return {
    detail: {
      meta: {
        id,
        name: "Loading…",
        description: "",
        mainFile: "",
        format: "markdown",
        archived: false,
        ownerId: "",
        tags: [],
        published: false,
        publishedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        stats: null,
      },
      files: [],
      structure: { format: "markdown", nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] },
    },
    currentFile: null,
    content: "",
    dirty: false,
    saveStatus: "saved",
    previewHtml: null,
    loading: true,
  };
}

function captureDocSnapshot(s: CVPlusStore): DocSnapshot {
  return {
    detail: s.current as ProjectDetail,
    currentFile: s.currentFile,
    content: s.content,
    dirty: s.dirty,
    saveStatus: s.saveStatus,
    previewHtml: s.previewHtml,
    previewError: s.previewError,
    selectedSectionId: s.selectedSectionId,
  };
}

/** Build the `document` field of a ChatRequest from the current editor state. */
function buildDocumentContext(get: () => CVPlusStore): ChatRequest["document"] {
  const ctxs = buildDocumentContexts(get);
  return ctxs[0];
}

/**
 * Build the `documents` context list (up to 4): the active document from live
 * editor state, plus the other open documents from their tab snapshots.
 */
function buildDocumentContexts(get: () => CVPlusStore): NonNullable<ChatRequest["documents"]> {
  const { current, currentFile, content, openDocs, activeDocId } = get();
  const out: NonNullable<ChatRequest["documents"]> = [];
  if (current && currentFile) {
    out.push({
      id: current.meta.id,
      name: current.meta.name,
      format: client.formatOfPath(currentFile.path),
      content: content.slice(0, 30000),
      structure: structureOutline(current.structure.nodes),
    });
  }
  for (const doc of openDocs.slice(0, MAX_OPEN_DOCUMENTS)) {
    if (doc.id === activeDocId) continue;
    const snap = docSnapshots.get(doc.id);
    if (!snap) continue;
    const file = snap.currentFile;
    out.push({
      id: doc.id,
      name: snap.detail.meta.name,
      format: file ? client.formatOfPath(file.path) : snap.detail.meta.format,
      content: snap.content.slice(0, 30000),
      structure: structureOutline(snap.detail.structure.nodes),
    });
  }
  return out.slice(0, MAX_OPEN_DOCUMENTS);
}

/** The newest non-empty assistant reply (used by save/new-document actions). */
function lastAssistantContent(get: () => CVPlusStore): string | null {
  const messages = get().messages;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "assistant" && m.content.trim()) return m.content;
  }
  return null;
}
