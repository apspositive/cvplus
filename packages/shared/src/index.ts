/**
 * CVgood shared types — the single source of truth for the API contracts
 * used by the React frontend (apps/web), the Node.js API (apps/api) and
 * mirrored by the Python converter service (services/converter).
 */

export type DocFormat = "latex" | "markdown" | "html" | "pdf";

export type SectionKind =
  | "root"
  | "preamble"
  | "part"
  | "chapter"
  | "section"
  | "subsection"
  | "subsubsection"
  | "paragraph"
  | "h1"
  | "h2"
  | "h3"
  | "h4"
  | "h5"
  | "h6";

export interface ProjectStats {
  words: number;
  chars: number;
  lines: number;
  sections: number;
}

/** One node of the parsed document outline (section / subsection / ...). */
export interface SectionNode {
  /** Deterministic id, stable as long as the text position does not change. */
  id: string;
  kind: SectionKind;
  title: string;
  /** 0 = root, 1..6 heading depth. */
  level: number;
  /** Project-relative path of the file this section lives in. */
  filePath: string;
  /** 1-based, inclusive. */
  startLine: number;
  /** 1-based, inclusive. */
  endLine: number;
  children: SectionNode[];
}

export interface ParseResult {
  format: DocFormat;
  nodes: SectionNode[];
  stats: ProjectStats;
  warnings: string[];
}

export interface FileInfo {
  path: string;
  name: string;
  size: number;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Split documents (document = folder of section pieces)               */
/* ------------------------------------------------------------------ */

/**
 * A document that was divided into separate section files.
 *
 * The project's main file stays the *merged* document (the whole document
 * with all sections — what the folder/root view edits). Section pieces live
 * in `folder` (`sections/`), ordered by file name. Selecting a piece in the
 * editor shows only that section; selecting the folder or the root document
 * shows everything.
 */
export interface SplitInfo {
  /** Folder holding the section pieces, e.g. "sections". */
  folder: string;
  /** Piece files (project-relative paths), sorted in document order. */
  pieces: string[];
  /** The merged document file — the whole document with all sections. */
  mainFile: string;
}

export interface ProjectMeta {
  id: string;
  name: string;
  description: string;
  mainFile: string;
  /** Primary editable format. Never "pdf" — PDFs are imported by extraction. */
  format: DocFormat;
  archived: boolean;
  /** Owning user id. Projects are private to their owner by default. */
  ownerId: string;
  /** Auto-generated keywords from the main document (see POST /convert/tags). */
  tags: string[];
  /** Publish = explicit consent; makes the CV searchable by HRs. */
  published: boolean;
  publishedAt: string | null;
  /** "Add to quick select": starred documents appear in the quick-select menu. */
  starred?: boolean;
  /** Document folder in the catalogue (null/absent = root, "/"-separated). */
  folder?: string | null;
  /** Template this document was created from (pre-installed Templates folder). */
  templateId?: string | null;
  /** Soft-delete timestamp; trashed documents live in Trash until restored/purged. */
  trashedAt?: string | null;
  /** Read-only share link token (snapshot of the main file). */
  shareToken?: string | null;
  sharedAt?: string | null;
  /**
   * Git-style commit mode (default "auto"):
   * - `auto` — saves, section edits and imports are committed automatically
   *   (a version is appended for every real content change),
   * - `manual` — content writes stay uncommitted until the user commits them
   *   from the Source control panel.
   */
  commitMode?: CommitMode;
  createdAt: string;
  updatedAt: string;
  stats: ProjectStats | null;
}

export type CommitMode = "auto" | "manual";

/* ------------------------------------------------------------------ */
/* Users, auth & social                                                 */
/* ------------------------------------------------------------------ */

export type UserRole = "candidate" | "hr" | "admin";

export interface CandidateProfile {
  headline: string;
  skills: string[];
  location: string;
  tags: string[];
  bio: string;
}

/** Public user record — never includes the password hash. */
export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
  profile: CandidateProfile;
}

export interface AuthResponse {
  user: User;
}

export interface DemoAccount {
  role: UserRole;
  name: string;
  email: string;
  password: string;
}

export interface DemoAccountsResponse {
  accounts: DemoAccount[];
}

export interface FoldersResponse {
  folders: string[];
}

/* ------------------------------------------------------------------ */
/* OAuth / social sign-in                                               */
/* ------------------------------------------------------------------ */

export type OAuthProviderId = "google" | "microsoft" | "apple";

export interface OAuthProviderInfo {
  id: OAuthProviderId;
  label: string;
  /** False when the provider is not configured on the server (no env vars). */
  configured: boolean;
}

export interface OAuthProvidersResponse {
  providers: OAuthProviderInfo[];
}

/* ------------------------------------------------------------------ */
/* Print-optimized export                                               */
/* ------------------------------------------------------------------ */

export type PaperSize = "a4" | "a5" | "letter" | "legal";

export type PageOrientation = "portrait" | "landscape";

/** Print-optimized export settings (paper, orientation, target page count). */
export interface PrintOptions {
  paperSize: PaperSize;
  orientation: PageOrientation;
  /** Target page count the layout auto-adjusts to (1..4). */
  pages: number;
}

export interface ProfilePatch {
  name?: string;
  headline?: string;
  skills?: string[];
  location?: string;
  tags?: string[];
  bio?: string;
}

/* ------------------------------------------------------------------ */
/* Versioning & publishing                                              */
/* ------------------------------------------------------------------ */

/** One immutable snapshot of a file's content at save time. */
export interface DocVersion {
  id: string;
  filePath: string;
  content: string;
  message: string;
  authorId: string;
  createdAt: string;
  size: number;
  /**
   * Id of the previous snapshot of the same file — a git-like commit chain.
   * Null for the first snapshot; absent in history written before this field
   * existed (legacy projects), so callers must treat it as optional.
   */
  /** Format when this snapshot represented the primary CV. */
  primaryFormat?: DocFormat;
  parentId?: string | null;
}

/* ------------------------------------------------------------------ */
/* Source control (git-style changes & commits)                        */
/* ------------------------------------------------------------------ */

/** Status of a working-tree file compared to the last commit (HEAD). */
export type FileChangeStatus = "added" | "modified";

/** One uncommitted change: a file whose content differs from HEAD. */
export interface FileChange {
  path: string;
  status: FileChangeStatus;
  /** Lines added vs the last committed version of the file. */
  additions: number;
  /** Lines removed vs the last committed version of the file. */
  deletions: number;
}

/** Result of committing working-tree changes (git commit). */
export interface CommitResult {
  committed: DocVersionSummary[];
  message: string;
}

/** Version metadata without the content (for cheap list calls). */
export interface DocVersionSummary {
  id: string;
  filePath: string;
  message: string;
  authorId: string;
  createdAt: string;
  size: number;
  /** Git-like chain: id of the previous snapshot of the same file. */
  primaryFormat?: DocFormat;
  parentId?: string | null;
}

/* ------------------------------------------------------------------ */
/* Global activity feed (git-style history across all projects)        */
/* ------------------------------------------------------------------ */

export type ActivityAction =
  | "project.created"
  | "project.deleted"
  | "project.archived"
  | "project.unarchived"
  | "project.renamed"
  | "project.imported"
  | "project.published"
  | "project.unpublished"
  | "project.trashed"
  | "project.restored"
  | "project.copied"
  | "project.moved"
  | "project.starred"
  | "project.unstarred"
  | "project.shared"
  | "project.unshared"
  | "folder.created"
  | "folder.renamed"
  | "folder.deleted"
  | "file.saved"
  | "file.created"
  | "file.renamed"
  | "file.deleted"
  | "section.changed"
  | "version.committed"
  | "document.split"
  | "version.restored"
  | "cloud.pushed";

/**
 * One entry in the system-wide activity log. Unlike the per-project audit
 * log it survives project deletion, so removals/imports/edits are always
 * traceable.
 */
export interface ActivityEntry {
  id: string;
  actorId: string;
  action: ActivityAction;
  detail: string;
  /** Project the event belongs to (null for events without one). */
  projectId: string | null;
  /** Name of the project at event time (preserved even after deletion). */
  projectName: string;
  createdAt: string;
}

export interface PublishStatus {
  published: boolean;
  publishedAt: string | null;
  versionId: string | null;
}

/** Read-only share link for a document (snapshot of the main file). */
export interface ShareLink {
  token: string;
  path: string;
  sharedAt: string;
}

/** Public payload served by GET /api/shared/:token. */
export interface SharedDocument {
  name: string;
  format: DocFormat;
  content: string;
  sharedAt: string;
}

export interface AuditEntry {
  id: string;
  actorId: string;
  action: string;
  detail: string;
  createdAt: string;
}

/* ------------------------------------------------------------------ */
/* HR workspace: search, notes, shortlist, messaging                    */
/* ------------------------------------------------------------------ */

export interface HrCandidateItem {
  projectId: string;
  title: string;
  ownerId: string;
  ownerName: string;
  headline: string;
  skills: string[];
  location: string;
  tags: string[];
  format: DocFormat;
  words: number;
  updatedAt: string;
  publishedAt: string;
  /** Whether this HR has saved the candidate to their shortlist. */
  savedByMe: boolean;
  /** Number of notes this HR wrote on this CV. */
  notesCount: number;
}

export interface HrCandidateDetail extends HrCandidateItem {
  /** Rendered content of the published snapshot (main file at publish time). */
  content: string;
}

export interface HrSearchResult {
  total: number;
  page: number;
  pageSize: number;
  items: HrCandidateItem[];
}

export interface HrNote {
  id: string;
  projectId: string;
  text: string;
  authorId: string;
  createdAt: string;
}

export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  text: string;
  createdAt: string;
  readAt: string | null;
}

export interface ConversationSummary {
  id: string;
  participants: { id: string; name: string; role: UserRole }[];
  lastMessage: Message | null;
  unread: number;
  createdAt: string;
}

export type SectionOperation =
  | {
      op: "insert";
      title: string;
      level?: number;
      parentId?: string | null;
      afterId?: string | null;
    }
  | { op: "rename"; id: string; title: string }
  | { op: "delete"; id: string };

export interface ApplySectionsRequest {
  format: DocFormat;
  content: string;
  operations: SectionOperation[];
}

export interface ApplySectionsResult {
  content: string;
  warnings: string[];
}

export interface ConversionRequest {
  from: DocFormat;
  to: DocFormat;
  content?: string;
  /** Base64-encoded binary input (e.g. PDF). */
  base64?: string;
  filename?: string;
  options?: Record<string, unknown>;
}

export interface ConversionResult {
  format: DocFormat;
  content?: string;
  base64?: string;
  mime?: string;
  filename?: string;
  warnings: string[];
}

export interface ExtractTextRequest {
  base64: string;
  filename?: string;
}

export interface ExtractTextResult {
  text: string;
  warnings: string[];
}

export type AiProviderId =
  | "internal"
  | "deepseek"
  | "gemini"
  | "openai"
  | "anthropic"
  | "openrouter"
  | "groq"
  | "mistral"
  | "xai"
  | "ollama"
  | "lmstudio"
  | "custom"
  | "browser";

/** Provider grouping used by the Settings/Assistant pickers (mirrors Interview Assistant). */
export type AiProviderCategory = "internal" | "hosted" | "local" | "browser";

/** Browser (Gemini web) automation settings. */
export interface AiBrowserConfig {
  chatUrl?: string;
  automation?: boolean;
  background?: boolean;
  includeImage?: boolean;
  autoOpen?: boolean;
  executablePath?: string;
}

/** Result of GET /api/ai/browser/status — which Chromium the browser mode will drive. */
export interface AiBrowserStatus {
  available: boolean;
  name?: string;
  path?: string;
  /** True when it is the Playwright-managed Chromium (installable from Settings). */
  managed?: boolean;
}

/** Result of POST /api/ai/browser/install. */
export interface AiBrowserInstallResult {
  ok: boolean;
  message?: string;
  error?: string;
  logTail?: string;
  status?: AiBrowserStatus;
}

export interface AiProviderInfo {
  id: AiProviderId;
  name: string;
  description: string;
  requiresKey: boolean;
  configured: boolean;
  defaultModel: string;
  supportsStreaming: boolean;
  /** Suggested models shown as quick picks in the settings UI. */
  suggestedModels?: string[];
  /** Default endpoint for OpenAI-compatible / local providers. */
  defaultBaseUrl?: string | null;
  apiKeyLabel?: string;
  setupHint?: string;
  supportsImage?: boolean;
  /** True for local servers and custom endpoints (base URL editable, key optional). */
  localOrCustom?: boolean;
  /** Grouping for the provider picker: hosted APIs, local/custom, browser, built-in. */
  category?: AiProviderCategory;
  /** True for the Browser (Gemini web) provider. */
  isBrowser?: boolean;
}

/** Per-provider configuration (API keys are never returned to the UI). */
export interface AiProviderConfig {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
}

export interface AiProviderConfigPublic {
  baseUrl: string;
  model: string;
  apiKeySet: boolean;
}

export interface AiSettings {
  activeProvider: AiProviderId;
  /** Legacy top-level fields kept for backward compatibility (mirror providers.openai/gemini). */
  openai: { baseUrl: string; apiKey: string; model: string };
  gemini: { apiKey: string; model: string };
  /** Extended per-provider configuration. */
  providers?: Partial<Record<AiProviderId, AiProviderConfig>>;
  /** Browser (Gemini web) settings. */
  browser?: AiBrowserConfig;
  /** Optional system prompt override; empty = built-in document-assistant prompt. */
  customSystemPrompt?: string;
}

/** Settings as returned to the UI — API keys are never sent back, only a flag. */
export interface AiSettingsPublic {
  activeProvider: AiProviderId;
  openai: { baseUrl: string; model: string; apiKeySet: boolean };
  gemini: { model: string; apiKeySet: boolean };
  providers: AiProviderInfo[];
  /** Extended per-provider public config (baseUrl, model, apiKeySet). */
  providerConfigs?: Partial<Record<AiProviderId, AiProviderConfigPublic>>;
  /** Browser (Gemini web) settings. */
  browser?: AiBrowserConfig;
  customSystemPrompt?: string;
  defaultSystemPrompt?: string;
}

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

/** One document attached to a chat request as context. */
export interface ChatDocumentContext {
  id?: string;
  name?: string;
  format?: DocFormat;
  content?: string;
  structure?: string;
}

export interface ChatRequest {
  provider?: AiProviderId;
  model?: string;
  messages: ChatMessage[];
  /** Single-document context (legacy; still honored). */
  document?: ChatDocumentContext;
  /** Up to four open documents attached as context at once. */
  documents?: ChatDocumentContext[];
}

/** Desktop license status (POST /api/license/status, desktop builds). */
export type LicenseGateStatus = "checking" | "unlicensed" | "activating" | "licensed" | "blocked";

export interface LicenseDetails {
  keyHint?: string;
  productName?: string;
  planName?: string;
  planCode?: string;
  expiresAt?: number | null;
}

export interface LicenseStatusResponse {
  /** False for browser/dev builds that are not license-gated. */
  gated: boolean;
  status: LicenseGateStatus;
  isLicensed: boolean;
  reason?: string | null;
  license?: LicenseDetails | null;
  serverUrl?: string;
  productSlug?: string;
  purchaseUrl?: string;
  portalUrl?: string;
  /** False when OS secure storage is unavailable and the key is memory-only. */
  keyPersisted?: boolean;
}

/** Result of POST /api/ai/test (provider round-trip). */
export interface AiTestResult {
  ok: boolean;
  reply?: string;
  error?: string;
  provider: AiProviderId;
  model?: string;
}

/** One SSE event emitted by POST /api/ai/chat. */
export interface ChatChunk {
  delta?: string;
  done?: boolean;
  error?: string;
  provider: AiProviderId;
  model?: string;
}

/* ------------------------------------------------------------------ */
/* Document templates (CV / resume layouts)                            */
/* ------------------------------------------------------------------ */

export type TemplateCategory = "cv" | "resume" | "letter";

export interface TemplateInfo {
  id: string;
  name: string;
  description: string;
  format: "markdown" | "latex" | "html";
  category: TemplateCategory;
  /** Short style name shown on the template card. */
  style: string;
  /** Guidance passed to the AI when applying this template to an existing CV. */
  promptHint: string;
  /** Primary template colour (used for catalogue swatches). */
  accent?: string;
  /** Optional tags such as "popular" / "ats". */
  tags?: string[];
}

export interface TemplateDetail extends TemplateInfo {
  /** Starter document content. */
  content: string;
}

export interface CloudItem {
  key: string;
  name: string;
  size: number;
  updatedAt: string;
}

export interface CloudStatus {
  configured: boolean;
  provider: "local" | "s3" | "webdav" | "none";
  location: string;
  items: CloudItem[];
}

/* ------------------------------------------------------------------ */
/* Migration bundle (portable backup of all of a user's documents)      */
/* ------------------------------------------------------------------ */

/** Marker written to `bundle.json` inside a migration bundle archive. */
export const BUNDLE_FORMAT = "cvplus-bundle";
/** Current bundle schema version (bump on incompatible changes). */
export const BUNDLE_VERSION = 1;

export interface BundleProjectSummary {
  id: string;
  name: string;
  format: DocFormat;
  folder: string | null;
  starred: boolean;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

/** `bundle.json` at the root of a migration bundle archive. */
export interface BundleManifest {
  format: typeof BUNDLE_FORMAT;
  version: number;
  app: string;
  exportedAt: string;
  projects: BundleProjectSummary[];
  folders: string[];
}

/** Result of importing a migration bundle (`POST /api/bundle/import`). */
export interface BundleImportResult {
  /** Projects recreated on this device (fresh ids, owned by the importing user). */
  imported: ProjectMeta[];
  /** Folders restored in the importing user's catalogue. */
  folders: string[];
  /** Projects listed in the bundle but not imported, with the reason. */
  errors: { project: string; error: string }[];
  /** How many projects the bundle contained. */
  total: number;
}

export interface ToolsInfo {
  pandoc: string | null;
  pdflatex: string | null;
  xelatex: string | null;
  weasyprint: boolean;
  reportlab: boolean;
  pypdf: boolean;
  pdfminer: boolean;
}

export interface HealthResponse {
  status: "ok";
  version: string;
  services: {
    converter: { reachable: boolean; error?: string };
  };
}

export const FORMAT_EXTENSIONS: Record<DocFormat, string> = {
  latex: ".tex",
  markdown: ".md",
  html: ".html",
  pdf: ".pdf",
};

/* ------------------------------------------------------------------ */
/* Diff (git-style comparison of two snapshots)                        */
/* ------------------------------------------------------------------ */

export { diffLines, splitLines } from "./diff";
export type { DiffLine, DiffLineType } from "./diff";

/* Offline document preview fallback (Markdown/LaTeX → styled HTML). */
export {
  renderDocumentPreviewHtml,
  renderMarkdownPreview,
  renderLatexPreview,
} from "./previewFallback";
export type { PreviewSourceFormat } from "./previewFallback";

/* Content blocks: split / move / copy-paste between documents. */
export {
  splitDocumentIntoBlocks,
  removeBlock,
  replaceBlock,
  moveBlockInContent,
  duplicateBlockInContent,
  blockEditProblem,
  blockInsertProblem,
  isHtmlStructureSafe,
  tokenizeHtml,
  blockToPlain,
  renderBlockAs,
  insertRenderedBlock,
  detectHtmlSectionStyle,
  styleForDestination,
  detectAccent,
  escapeLatex,
} from "./blocks";
export type { BlockFormat, BlockStyle, DocBlock, HtmlStyle, HtmlToken } from "./blocks";
