/**
 * Thin typed fetch wrapper for the CVgood Node.js API.
 * Every endpoint from docs/api-contract.md ("Node.js API — endpoints")
 * is exposed as a typed function below.
 */
import { exportTheme } from "../previewSkin";
import type {
  AiSettings,
  AiSettingsPublic,
  ActivityEntry,
  AuditEntry,
  AuthResponse,
  ChatChunk,
  ChatRequest,
  CloudStatus,
  CommitMode,
  CommitResult,
  ConversationSummary,
  ConversionRequest,
  ConversionResult,
  DocFormat,
  DocVersion,
  DocVersionSummary,
  ExtractTextRequest,
  ExtractTextResult,
  FileChange,
  FileInfo,
  HealthResponse,
  HrCandidateDetail,
  HrCandidateItem,
  HrNote,
  HrSearchResult,
  Message,
  OAuthProvidersResponse,
  PageOrientation,
  ParseResult,
  PaperSize,
  ProfilePatch,
  PrintOptions,
  ProjectMeta,
  PublishStatus,
  SectionOperation,
  SplitInfo,
  ToolsInfo,
  User,
  UserRole,
} from "@cvgood/shared";

/** Shape returned by GET /api/projects/:id (and by import). */
export interface ProjectDetail {
  meta: ProjectMeta;
  files: FileInfo[];
  structure: ParseResult;
  /** Present when the document is divided into section pieces. */
  split?: SplitInfo | null;
}

export interface OkResult {
  ok: boolean;
}

export type ExportFormat = "zip" | "pdf" | "md" | "latex" | "html";

/** Print-optimized export settings for a single-format download. */
export interface PrintExportOptions {
  enabled: boolean;
  paperSize: PrintOptions["paperSize"];
  orientation: PrintOptions["orientation"];
  pages: number;
}

export const DEFAULT_PRINT: PrintExportOptions = {
  enabled: false,
  paperSize: "a4",
  orientation: "portrait",
  pages: 1,
};

/** Strip a leading "/api" from a path, just in case a caller passes a full one. */
function normalize(path: string): string {
  return path.startsWith("/api") ? path : `/api${path}`;
}

/**
 * Registered by the auth slice: called on any 401 so the app can redirect to
 * the login page (except for the initial /auth/me probe).
 */
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn;
}

export function clearUnauthorizedHandler(): void {
  onUnauthorized = null;
}

function handleUnauthorized(res: Response, path: string): void {
  if (res.status === 401 && !path.startsWith("/auth/me") && onUnauthorized) onUnauthorized();
}

interface RequestOptions extends RequestInit {
  /** Include JSON body (stringified for you). */
  json?: unknown;
}

/**
 * Perform a JSON request. Throws `Error` with the `error` field from the
 * response body on any non-2xx status (falls back to `detail`/`message`).
 */
export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const { json, ...init } = opts;
  const headers = new Headers(init.headers);
  let body = init.body;
  if (json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(json);
  }
  const res = await fetch(normalize(path), { ...init, headers, body });
  if (!res.ok) {
    handleUnauthorized(res, path);
    throw new Error(await errorMessage(res));
  }
  return (await res.json()) as T;
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as Record<string, unknown>;
    if (typeof body.error === "string") return body.error;
    if (typeof body.detail === "string") return body.detail;
    if (typeof body.message === "string") return body.message;
  } catch {
    // body was not JSON — fall through
  }
  return `Request failed with status ${res.status}`;
}

function encodePath(path: string): string {
  return encodeURIComponent(path);
}

/* ------------------------------------------------------------------ */
/* Health                                                              */
/* ------------------------------------------------------------------ */

export function getHealth(): Promise<HealthResponse> {
  return request<HealthResponse>("/health");
}

/* ------------------------------------------------------------------ */
/* Projects                                                            */
/* ------------------------------------------------------------------ */

export function listProjects(archived = false): Promise<ProjectMeta[]> {
  return request<ProjectMeta[]>(`/projects?archived=${archived}`);
}

export interface CreateProjectInput {
  name: string;
  format?: "markdown" | "latex" | "html";
}

export function createProject(input: CreateProjectInput): Promise<ProjectMeta> {
  return request<ProjectMeta>("/projects", { method: "POST", json: input });
}

export function getProject(id: string): Promise<ProjectDetail> {
  return request<ProjectDetail>(`/projects/${encodeURIComponent(id)}`);
}

export interface UpdateProjectInput {
  name?: string;
  description?: string;
  archived?: boolean;
  commitMode?: CommitMode;
}

export function updateProject(id: string, patch: UpdateProjectInput): Promise<ProjectMeta> {
  return request<ProjectMeta>(`/projects/${encodeURIComponent(id)}`, {
    method: "PATCH",
    json: patch,
  });
}

export function deleteProject(id: string): Promise<OkResult> {
  return request<OkResult>(`/projects/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** URL for the GET download endpoint (zip / md / latex / html). */
export function exportUrl(id: string, format: ExportFormat, print?: PrintExportOptions): string {
  // Exports follow the *preview skin* the user chose (white "paper" by
  // default, sepia, dark, or the app theme), so the download matches the
  // preview exactly.
  let url = `/api/projects/${encodeURIComponent(id)}/export?format=${format}&theme=${exportTheme()}`;
  if (print?.enabled) {
    url += `&print=true&paper=${print.paperSize}&orientation=${print.orientation}&pages=${print.pages}`;
  }
  return url;
}

/**
 * Trigger an export download. Non-PDF formats are plain GET downloads and
 * work fine via `window.open`; PDF is fetched to a blob and saved locally.
 */
export function exportProject(id: string, format: ExportFormat, print?: PrintExportOptions): void {
  if (format === "pdf") {
    void downloadFile(exportUrl(id, format, print));
    return;
  }
  window.open(exportUrl(id, format, print), "_blank", "noopener");
}

/**
 * Import one or more files into a project. Images are stored as dependency
 * files under `images/`; the first document goes through the import pipeline.
 */
export async function importFile(
  id: string,
  file: File | File[],
  targetFormat?: "markdown" | "latex" | "html" | "pdf",
): Promise<ProjectDetail> {
  const files = Array.isArray(file) ? file : [file];
  const form = new FormData();
  for (const f of files) form.append("files", f);
  if (targetFormat) form.append("targetFormat", targetFormat);
  const res = await fetch(normalize(`/projects/${encodeURIComponent(id)}/import`), {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    throw new Error(await errorMessage(res));
  }
  return (await res.json()) as ProjectDetail;
}

/**
 * Upload a single image into a project (stored under `images/` by default,
 * or the given `dir`). Returns the stored file info for insertion.
 */
export async function uploadImage(id: string, file: File, dir?: string): Promise<{ file: FileInfo }> {
  const form = new FormData();
  form.append("file", file);
  if (dir) form.append("dir", dir);
  const res = await fetch(normalize(`/projects/${encodeURIComponent(id)}/files/upload`), {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    throw new Error(await errorMessage(res));
  }
  return (await res.json()) as { file: FileInfo };
}

export function exportToCloud(id: string): Promise<{ key: string }> {
  return request<{ key: string }>(`/projects/${encodeURIComponent(id)}/export/cloud`, {
    method: "POST",
  });
}

/* ------------------------------------------------------------------ */
/* Files                                                               */
/* ------------------------------------------------------------------ */

export interface FileContent {
  path: string;
  name: string;
  content: string;
  size: number;
  updatedAt: string;
}

export function getFile(id: string, path: string): Promise<FileContent> {
  return request<FileContent>(`/projects/${encodeURIComponent(id)}/files/${encodePath(path)}`);
}

export function saveFile(id: string, path: string, content: string): Promise<FileInfo> {
  return request<FileInfo>(`/projects/${encodeURIComponent(id)}/files/${encodePath(path)}`, {
    method: "PUT",
    json: { content },
  });
}

export function createFile(id: string, input: { name: string; parentDir?: string }): Promise<FileInfo> {
  return request<FileInfo>(`/projects/${encodeURIComponent(id)}/files`, {
    method: "POST",
    json: input,
  });
}

export function deleteFile(id: string, path: string): Promise<OkResult> {
  return request<OkResult>(`/projects/${encodeURIComponent(id)}/files/${encodePath(path)}`, {
    method: "DELETE",
  });
}

export function renameFile(id: string, path: string, name: string): Promise<FileInfo> {
  return request<FileInfo>(
    `/projects/${encodeURIComponent(id)}/files/${encodePath(path)}/rename`,
    { method: "POST", json: { name } },
  );
}

/* ------------------------------------------------------------------ */
/* Structure                                                           */
/* ------------------------------------------------------------------ */

export function getStructure(id: string, file?: string): Promise<ParseResult> {
  const query = file ? `?file=${encodeURIComponent(file)}` : "";
  return request<ParseResult>(`/projects/${encodeURIComponent(id)}/structure${query}`);
}

export interface ApplySectionsResponse {
  content: string;
  structure: ParseResult;
}

export function applySections(
  id: string,
  operations: SectionOperation[],
  file?: string,
): Promise<ApplySectionsResponse> {
  return request<ApplySectionsResponse>(
    `/projects/${encodeURIComponent(id)}/structure/sections`,
    { method: "POST", json: { operations, ...(file ? { file } : {}) } },
  );
}

/**
 * Divide the main document into separate section files (`sections/`); the
 * main file stays the merged view. Re-posting re-splits from current content.
 */
export function splitDocument(id: string): Promise<ProjectDetail> {
  return request<ProjectDetail>(`/projects/${encodeURIComponent(id)}/structure/split`, { method: "POST" });
}

/* ------------------------------------------------------------------ */
/* Conversion                                                          */
/* ------------------------------------------------------------------ */

export function convertTo(req: ConversionRequest): Promise<ConversionResult> {
  return request<ConversionResult>("/convert/to", { method: "POST", json: req });
}

export function extractText(req: ExtractTextRequest): Promise<ExtractTextResult> {
  return request<ExtractTextResult>("/convert/extract-text", { method: "POST", json: req });
}

export function getConvertTools(): Promise<ToolsInfo> {
  return request<ToolsInfo>("/convert/tools");
}

/* ------------------------------------------------------------------ */
/* AI assistant                                                        */
/* ------------------------------------------------------------------ */

export function getAiProviders(): Promise<AiSettingsPublic> {
  return request<AiSettingsPublic>("/ai/providers");
}

export function putAiSettings(settings: AiSettings): Promise<AiSettingsPublic> {
  return request<AiSettingsPublic>("/ai/settings", { method: "PUT", json: settings });
}

/**
 * Stream a chat completion over SSE (`POST /api/ai/chat`).
 * Calls `onChunk` for every parsed `ChatChunk`, resolves once a `done: true`
 * chunk arrives and rejects if an `error` chunk is received or the request fails.
 */
export async function streamChat(
  body: ChatRequest,
  onChunk: (chunk: ChatChunk) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(normalize("/ai/chat"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    throw new Error(await errorMessage(res));
  }
  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error("Streaming is not supported by this browser");
  }
  const decoder = new TextDecoder();
  let buffer = "";
  const processEvent = (raw: string): boolean => {
    for (const line of raw.split("\n")) {
      if (!line.startsWith("data: ")) continue;
      let chunk: ChatChunk;
      try {
        chunk = JSON.parse(line.slice(6)) as ChatChunk;
      } catch {
        continue; // malformed event — skip
      }
      if (chunk.error) throw new Error(chunk.error);
      onChunk(chunk);
      if (chunk.done) return true;
    }
    return false;
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    buffer = buffer.replace(/\r\n/g, "\n");
    let sep: number;
    while ((sep = buffer.indexOf("\n\n")) !== -1) {
      const raw = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      if (processEvent(raw)) return;
    }
  }
  // Flush any trailing event without a trailing blank line.
  if (buffer.trim().length > 0) {
    processEvent(buffer);
  }
}

/* ------------------------------------------------------------------ */
/* Cloud                                                               */
/* ------------------------------------------------------------------ */

export function getCloudStatus(): Promise<CloudStatus> {
  return request<CloudStatus>("/cloud/status");
}

export function cloudPush(projectId: string): Promise<{ key: string }> {
  return request<{ key: string }>("/cloud/push", { method: "POST", json: { projectId } });
}

export function cloudPull(key: string): Promise<ProjectMeta> {
  return request<ProjectMeta>("/cloud/pull", { method: "POST", json: { key } });
}

/* ------------------------------------------------------------------ */
/* Download helper                                                     */
/* ------------------------------------------------------------------ */

/** Fetch a GET download endpoint, save the response as a file via blob + anchor. */
export async function downloadFile(path: string, filename?: string): Promise<void> {
  const res = await fetch(normalize(path));
  if (!res.ok) {
    throw new Error(await errorMessage(res));
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  if (filename) a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* ------------------------------------------------------------------ */
/* Small format helpers                                                */
/* ------------------------------------------------------------------ */

const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".avif"];

/** True when the path points at an image file (binary, not editable text). */
export function isImagePath(path: string): boolean {
  const lower = path.toLowerCase();
  return IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * True for non-editable binary assets kept in the project (images, original
 * PDFs) — they are reference files, included in exports, not editable text.
 */
export function isBinaryPath(path: string): boolean {
  return isImagePath(path) || path.toLowerCase().endsWith(".pdf");
}

/** URL that serves a project image as raw bytes (for <img> / preview). */
export function imageRawUrl(projectId: string, path: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(path)}/raw`;
}

/**
 * Rewrite relative local image references in a rendered document to point at
 * the raw file endpoint, so the preview iframe can load project images.
 * External URLs, data URIs, fragments and absolute paths are left alone.
 */
export function rewriteImageSrcs(html: string, projectId: string): string {
  return html.replace(/<img\b[^>]*\bsrc=("([^"]+)"|'([^']+)')[^>]*>/gi, (tag, _all, dq?: string, sq?: string) => {
    const src = dq ?? sq;
    if (!src) return tag;
    if (/^(https?:|data:|#|\/)/i.test(src)) return tag;
    if (!isImagePath(src)) return tag;
    return tag.replace(src, imageRawUrl(projectId, src));
  });
}

/** Map a file path to the primary editable format. */
export function formatOfPath(path: string): DocFormat {
  const lower = path.toLowerCase();
  if (lower.endsWith(".tex")) return "latex";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  return "markdown";
}

/** Map an extension to a converter-facing format (for imports). */
export function formatOfImportTarget(path: string): "markdown" | "latex" | "html" | "pdf" {
  const lower = path.toLowerCase();
  if (lower.endsWith(".tex")) return "latex";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  if (lower.endsWith(".pdf")) return "pdf";
  return "markdown";
}

/* ------------------------------------------------------------------ */
/* Auth & profile                                                      */
/* ------------------------------------------------------------------ */

export function register(input: { email: string; password: string; name?: string }): Promise<AuthResponse> {
  return request<AuthResponse>("/auth/register", { method: "POST", json: input });
}

export function login(input: { email: string; password: string }): Promise<AuthResponse> {
  return request<AuthResponse>("/auth/login", { method: "POST", json: input });
}

export function logout(): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>("/auth/logout", { method: "POST" });
}

export function getMe(): Promise<AuthResponse> {
  return request<AuthResponse>("/auth/me");
}

export function getOAuthProviders(): Promise<OAuthProvidersResponse> {
  return request<OAuthProvidersResponse>("/auth/oauth/providers");
}

export function oauthStartUrl(provider: string, redirect?: string): string {
  const q = redirect ? `?redirect=${encodeURIComponent(redirect)}` : "";
  return `/api/auth/oauth/${encodeURIComponent(provider)}/start${q}`;
}

export function updateProfile(patch: ProfilePatch): Promise<AuthResponse> {
  return request<AuthResponse>("/me", { method: "PATCH", json: patch });
}

export function listAdminUsers(): Promise<{ users: User[] }> {
  return request<{ users: User[] }>("/admin/users");
}

export function setUserRole(id: string, role: UserRole): Promise<{ user: User }> {
  return request<{ user: User }>("/admin/users/${encodeURIComponent(id)}", { method: "PATCH", json: { role } });
}

/* ------------------------------------------------------------------ */
/* Versioning & publishing                                             */
/* ------------------------------------------------------------------ */

/** Version history of a project; optionally filtered to a single file. */
export function getHistory(id: string, file?: string): Promise<{ versions: DocVersionSummary[] }> {
  const qs = file ? `?file=${encodeURIComponent(file)}` : "";
  return request<{ versions: DocVersionSummary[] }>(`/projects/${encodeURIComponent(id)}/history${qs}`);
}

export function getVersion(id: string, versionId: string): Promise<{ version: DocVersion }> {
  return request<{ version: DocVersion }>(`/projects/${encodeURIComponent(id)}/history/${encodeURIComponent(versionId)}`);
}

export function restoreVersion(id: string, versionId: string): Promise<{ version: DocVersionSummary; content: string }> {
  return request<{ version: DocVersionSummary; content: string }>(
    `/projects/${encodeURIComponent(id)}/history/${encodeURIComponent(versionId)}/restore`,
    { method: "POST" },
  );
}

export function getAudit(id: string): Promise<{ entries: AuditEntry[] }> {
  return request<{ entries: AuditEntry[] }>(`/projects/${encodeURIComponent(id)}/audit`);
}

/** Global activity feed (git-reflog view); admins see the whole system. */
export function getActivity(): Promise<{ entries: ActivityEntry[] }> {
  return request<{ entries: ActivityEntry[] }>("/activity");
}

export function getPublishStatus(id: string): Promise<PublishStatus> {
  return request<PublishStatus>(`/projects/${encodeURIComponent(id)}/publish-status`);
}

export function publish(id: string): Promise<{ status: PublishStatus; snapshot: { versionId: string; publishedAt: string } }> {
  return request<{ status: PublishStatus; snapshot: { versionId: string; publishedAt: string } }>(
    `/projects/${encodeURIComponent(id)}/publish`,
    { method: "POST" },
  );
}

export function unpublish(id: string): Promise<{ status: PublishStatus }> {
  return request<{ status: PublishStatus }>(`/projects/${encodeURIComponent(id)}/unpublish`, { method: "POST" });
}

/* ------------------------------------------------------------------ */
/* Source control (git-style changes & commits)                         */
/* ------------------------------------------------------------------ */

/** Working-tree changes vs the last commit (HEAD): added/modified files. */
export function getChanges(id: string): Promise<{ changes: FileChange[] }> {
  return request<{ changes: FileChange[] }>(`/projects/${encodeURIComponent(id)}/changes`);
}

/**
 * Commit working-tree changes as versions with one message (git commit).
 * `files` optionally limits the commit to a subset of the changed files.
 */
export function commitChanges(id: string, message: string, files?: string[]): Promise<CommitResult> {
  return request<CommitResult>(`/projects/${encodeURIComponent(id)}/commit`, {
    method: "POST",
    json: { message, files },
  });
}

/* ------------------------------------------------------------------ */
/* HR workspace                                                        */
/* ------------------------------------------------------------------ */

export function searchCandidates(params: {
  q?: string;
  format?: DocFormat;
  skills?: string;
  location?: string;
  tags?: string;
  sort?: "recent" | "name" | "relevance";
  page?: number;
  pageSize?: number;
}): Promise<HrSearchResult> {
  const query = new URLSearchParams();
  if (params.q) query.set("q", params.q);
  if (params.format && params.format !== "pdf") query.set("format", params.format);
  if (params.skills) query.set("skills", params.skills);
  if (params.location) query.set("location", params.location);
  if (params.tags) query.set("tags", params.tags);
  if (params.sort) query.set("sort", params.sort);
  if (params.page) query.set("page", String(params.page));
  if (params.pageSize) query.set("pageSize", String(params.pageSize));
  const qs = query.toString();
  return request<HrSearchResult>(`/hr/candidates${qs ? `?${qs}` : ""}`);
}

export function getCandidateDetail(projectId: string): Promise<HrCandidateDetail> {
  return request<HrCandidateDetail>(`/hr/candidates/${encodeURIComponent(projectId)}`);
}

export function getMyNotes(projectId: string): Promise<{ notes: HrNote[] }> {
  return request<{ notes: HrNote[] }>(`/hr/notes?projectId=${encodeURIComponent(projectId)}`);
}

export function addNote(projectId: string, text: string): Promise<{ note: HrNote }> {
  return request<{ note: HrNote }>("/hr/notes", { method: "POST", json: { projectId, text } });
}

export function deleteNote(projectId: string, noteId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/hr/notes/${encodeURIComponent(noteId)}?projectId=${encodeURIComponent(projectId)}`, {
    method: "DELETE",
  });
}

export function getSavedCandidates(): Promise<{ items: HrCandidateItem[] }> {
  return request<{ items: HrCandidateItem[] }>("/hr/saved");
}

export function saveCandidate(projectId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>("/hr/saved", { method: "POST", json: { projectId } });
}

export function unsaveCandidate(projectId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/hr/saved/${encodeURIComponent(projectId)}`, { method: "DELETE" });
}

/* ------------------------------------------------------------------ */
/* Messaging                                                           */
/* ------------------------------------------------------------------ */

export function startConversation(recipientId: string, text: string): Promise<{ conversationId: string; message: Message }> {
  return request<{ conversationId: string; message: Message }>("/messages", {
    method: "POST",
    json: { recipientId, text },
  });
}

export function getConversations(): Promise<{ conversations: ConversationSummary[] }> {
  return request<{ conversations: ConversationSummary[] }>("/messages/conversations");
}

export function getThread(conversationId: string): Promise<{
  conversation: { id: string; participants: string[]; createdAt: string };
  messages: Message[];
}> {
  return request<{
    conversation: { id: string; participants: string[]; createdAt: string };
    messages: Message[];
  }>(`/messages/${encodeURIComponent(conversationId)}`);
}

export function sendReply(conversationId: string, text: string): Promise<{ message: Message }> {
  return request<{ message: Message }>(`/messages/${encodeURIComponent(conversationId)}`, {
    method: "POST",
    json: { text },
  });
}
