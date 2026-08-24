/**
 * CVgood shared types — the single source of truth for the API contracts
 * used by the React frontend (apps/web), the Node.js API (apps/api) and
 * mirrored by the Python converter service (services/converter).
 */

export type DocFormat = "latex" | "markdown" | "html" | "pdf";

import type { CostRating, SalaryExpectation } from "./salary";

export type SectionKind =
  | "root"
  | "preamble"
  | "part"
  | "chapter"
  | "section"
  | "subsection"
  | "subsubsection"
  | "paragraph"
  | "cvsection"
  | "cvsubsection"
  | "cvsubsubsection"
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

/* ------------------------------------------------------------------ */
/* JSON document snapshot (import / export as JSON)                     */
/* ------------------------------------------------------------------ */

/** Marker in a JSON export that identifies it as a CVgood document snapshot. */
export const DOCUMENT_JSON_TYPE = "cvgood-document" as const;
/** Bump on breaking changes to the snapshot shape (imports reject newer versions). */
export const DOCUMENT_JSON_VERSION = 1 as const;

/**
 * The JSON snapshot produced by `GET /projects/:id/export?format=json` and
 * accepted back by the import route. A self-contained copy of the document:
 * content, format, best-effort section tree and the tags frozen at export
 * time. Local image references are inlined as data URIs on export, so the
 * snapshot renders (and round-trips) without the project folder.
 */
export interface DocumentJson {
  type: typeof DOCUMENT_JSON_TYPE;
  version: number;
  /** Project name at export time (informational — imports don't rename). */
  name: string;
  format: DocFormat;
  content: string;
  /** Best-effort section tree; re-derived from `content` on import. */
  sections?: SectionNode[];
  /** Project tags frozen at export time (merged on import). */
  tags?: string[];
  exportedAt: string;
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
  /**
   * Git-style commit mode (default "auto"):
   * - `auto` — saves, section edits and imports are committed automatically
   *   (a version is appended for every real content change),
   * - `manual` — content writes stay uncommitted until the user commits them
   *   from the Source control panel.
   */
  commitMode?: CommitMode;
  /**
   * Personal star rating (1..5; null = unrated). Independent from `color` —
   * shown as gold stars in the catalogue.
   */
  rating?: number | null;
  /**
   * User-picked color label (independent of the star rating). The catalogue
   * tints the whole tile with it. null = no label.
   */
  color?: LabelColor | null;
  createdAt: string;
  updatedAt: string;
  stats: ProjectStats | null;
}

export type CommitMode = "auto" | "manual";

/** The color-label palette (6 basic colors; a null color = no label). */
export const LABEL_COLORS = ["red", "orange", "yellow", "green", "blue", "purple"] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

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
  /** Last salary the user submitted when publishing — prefilled in the publish form. */
  lastSalary?: SalaryExpectation | null;
}

export interface AuthResponse {
  user: User;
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

/* ------------------------------------------------------------------ */
/* CV templates                                                         */
/* ------------------------------------------------------------------ */

/**
 * Popular CV template styles (Overleaf-style) selectable in the preview /
 * export. Each template restyles the converted document's layout and
 * typography; the preview skin still controls the color scheme. The empty
 * string means "no template — the app's own layout".
 */
export type CvTemplateId =
  | "classic"
  | "deedy"
  | "altacv"
  | "fancy"
  | "academic"
  | "twocolumn"
  | "engineering"
  | "minimal"
  | "serif"
  | "creative";

export const CV_TEMPLATE_IDS: readonly CvTemplateId[] = [
  "classic",
  "deedy",
  "altacv",
  "fancy",
  "academic",
  "twocolumn",
  "engineering",
  "minimal",
  "serif",
  "creative",
];

export type CvTemplate = CvTemplateId | "";

export interface ProfilePatch {
  name?: string;
  headline?: string;
  skills?: string[];
  location?: string;
  tags?: string[];
  bio?: string;
}

/* ------------------------------------------------------------------ */
/* Git-style refs (branches & tags)                                     */
/* ------------------------------------------------------------------ */

/** One git-style tag: a named pointer to a version. */
export interface TagInfo {
  versionId: string;
  createdAt: string;
  authorId: string;
  message?: string;
}

/** All refs of a project: the head branch, branches and tags. */
export interface Refs {
  /** The checked-out branch name (default "main"). */
  head: string;
  /** Branch name → version id the branch points at. */
  branches: Record<string, string>;
  /** Tag name → tag info (target version + metadata). */
  tags: Record<string, TagInfo>;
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
  | "project.format-changed"
  | "file.saved"
  | "file.created"
  | "file.edited"
  | "file.renamed"
  | "file.deleted"
  | "section.changed"
  | "version.committed"
  | "document.split"
  | "version.restored"
  | "version.checked-out"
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
  /** Salary expectation attached at publish time (mandatory). */
  salary: SalaryExpectation | null;
  /** Internal 1..5 cost rating derived from the salary expectation. */
  costRating: CostRating | null;
  /** Document tags (auto-generated + manual) frozen at publish time. */
  tags: string[];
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
  /** Salary expectation the candidate attached when publishing. */
  salary: SalaryExpectation | null;
  /** Internal cost rating (1 = low … 5 = high) used by HR to compare. */
  costRating: CostRating | null;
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

export type AiProviderId = "internal" | "openai" | "gemini";

export interface AiProviderInfo {
  id: AiProviderId;
  name: string;
  description: string;
  requiresKey: boolean;
  configured: boolean;
  defaultModel: string;
  supportsStreaming: boolean;
}

export interface AiSettings {
  activeProvider: AiProviderId;
  openai: { baseUrl: string; apiKey: string; model: string };
  gemini: { apiKey: string; model: string };
}

/** Settings as returned to the UI — API keys are never sent back, only a flag. */
export interface AiSettingsPublic {
  activeProvider: AiProviderId;
  openai: { baseUrl: string; model: string; apiKeySet: boolean };
  gemini: { model: string; apiKeySet: boolean };
  providers: AiProviderInfo[];
}

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface ChatRequest {
  provider?: AiProviderId;
  model?: string;
  messages: ChatMessage[];
  document?: {
    name?: string;
    format?: DocFormat;
    content?: string;
    structure?: string;
  };
}

/** One SSE event emitted by POST /api/ai/chat. */
export interface ChatChunk {
  delta?: string;
  done?: boolean;
  error?: string;
  provider: AiProviderId;
  model?: string;
}

export interface CloudItem {
  key: string;
  name: string;
  size: number;
  updatedAt: string;
}

export interface CloudStatus {
  configured: boolean;
  provider: "local" | "s3" | "none";
  location: string;
  items: CloudItem[];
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

/* ------------------------------------------------------------------ */
/* Salary expectations & internal cost rating                            */
/* ------------------------------------------------------------------ */

export {
  SALARY_RATES,
  CURRENCIES,
  WORK_DAYS_PER_YEAR,
  WORK_HOURS_PER_YEAR,
  annualizeSalary,
  costRating,
  formatSalary,
} from "./salary";
export type { SalaryRate, SalaryExpectation, CostRating } from "./salary";
