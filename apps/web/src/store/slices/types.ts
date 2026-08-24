/**
 * Store-wide types shared by every slice.
 *
 * Each slice in this folder owns one domain; `../useStore.ts` merges them into
 * a single zustand store. `set`/`get` in every slice are typed against the
 * **full** `CVgoodStore`, so slices may cross-call each other safely (e.g. the
 * editor slice calls `loadChanges` from the source-control slice) — the merge
 * happens before any action ever runs.
 */
import type { StateCreator } from "zustand";
import type {
  ActivityEntry,
  AiSettings,
  AiSettingsPublic,
  AuditEntry,
  ChatMessage,
  CloudStatus,
  ConversationSummary,
  CostRating,
  DocFormat,
  DocVersionSummary,
  FileChange,
  FileInfo,
  LabelColor,
  Message,
  ProfilePatch,
  ProjectMeta,
  PublishStatus,
  Refs,
  SalaryExpectation,
  User,
} from "@cvgood/shared";
import type { ProjectDetail } from "../../api/client";
import type { AiToolId } from "../../aiPrompts";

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

/** The complete store shape — the union of every slice. */
export interface CVgoodStore {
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

/**
 * A store slice: `(set, get) => sliceState`. `set`/`get` are typed against the
 * full `CVgoodStore` so slices can read/write each other's state — the merge in
 * `useStore.ts` guarantees every field exists by the time any action runs.
 */
export type StoreSlice<T> = StateCreator<CVgoodStore, [], [], T>;
