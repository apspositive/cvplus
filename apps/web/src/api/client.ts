/**
 * Thin typed fetch wrapper for the CVgood Node.js API.
 * Every endpoint from docs/api-contract.md ("Node.js API — endpoints")
 * is exposed as a typed function below.
 */
import { exportTheme } from "../previewSkin";
import { getCvTemplate } from "../cvTemplate";
import { logger } from "../logger";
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
  CostRating,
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
  LabelColor,
  Message,
  OAuthProvidersResponse,
  PageOrientation,
  ParseResult,
  PaperSize,
  ProfilePatch,
  PrintOptions,
  ProjectMeta,
  PublishStatus,
  Refs,
  SalaryExpectation,
  SectionOperation,
  SplitInfo,
  ToolsInfo,
  User,
  UserRole,
} from "@cvgood/shared";
import { LABEL_COLORS } from "@cvgood/shared";
export type { LabelColor };
export { LABEL_COLORS };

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

export type ExportFormat = "zip" | "pdf" | "md" | "latex" | "html" | "json";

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

/* ------------------------------------------------------------------ */
/* Bounded requests                                                    */
/* ------------------------------------------------------------------ */

/** Default timeout for a single API request. Generous, but a hung server
 *  must not leave the UI spinning forever. */
const DEFAULT_TIMEOUT_MS = 25_000;
/** Longer budget for slow operations (document conversion, big downloads). */
const LONG_TIMEOUT_MS = 120_000;
/** A streaming chat that sends no data for this long is treated as dead. */
const STREAM_STALE_MS = 60_000;

class TimeoutError extends Error {
  constructor() {
    super("Request timed out — the server took too long to respond");
    this.name = "TimeoutError";
  }
}

/**
 * A fetch that gives up after `ms`: an internal AbortController combines an
 * optional external signal (caller aborts) with a timer (timeouts). A timeout
 * rejects with `TimeoutError`; a caller abort rethrows the original
 * AbortError so callers can distinguish the two.
 */
async function fetchWithTimeout(input: string, init: RequestInit, ms: number): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (init.signal) init.signal.addEventListener("abort", onExternalAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut) throw new TimeoutError();
    throw err;
  } finally {
    clearTimeout(timer);
    if (init.signal) init.signal.removeEventListener("abort", onExternalAbort);
  }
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
  /** Override the default timeout (ms) for slow operations (e.g. conversion). */
  timeoutMs?: number;
}

/**
 * Perform a JSON request.
 *
 * Error handling:
 * - network failures (server down, offline) become a friendly message instead
 *   of the browser's raw "Failed to fetch";
 * - non-2xx responses throw the `error`/`detail`/`message` from the body;
 * - 2xx responses with an unexpected (non-JSON) body throw a clear error.
 */
export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const { json, timeoutMs, ...init } = opts;
  const headers = new Headers(init.headers);
  let body = init.body;
  if (json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(json);
  }
  let res: Response;
  try {
    res = await fetchWithTimeout(normalize(path), { ...init, headers, body }, timeoutMs ?? DEFAULT_TIMEOUT_MS);
  } catch (err) {
    // fetch rejects on network errors, CORS failures and aborts (timeout or caller).
    if (err instanceof TimeoutError) throw err; // keep the clear timeout message
    const aborted = err instanceof DOMException && err.name === "AbortError";
    throw new Error(aborted ? "Request aborted" : "Network error — check your connection");
  }
  const text = await res.text().catch(() => "");
  if (!res.ok) {
    // Log every failed request with its URL — a console 404 on its own is
    // hard to attribute (the browser only shows the status line).
    logger.warn(`API ${init.method ?? "GET"} ${path} → ${res.status}`, new Error(text.trim() ? text.slice(0, 200) : undefined));
    handleUnauthorized(res, path);
    throw new Error(errorMessageFromText(text, res.status));
  }
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Unexpected server response (HTTP ${res.status})`);
  }
}

function errorMessageFromText(text: string, status: number): string {
  try {
    const body = JSON.parse(text) as Record<string, unknown>;
    if (typeof body.error === "string") return body.error;
    if (typeof body.detail === "string") return body.detail;
    if (typeof body.message === "string") return body.message;
  } catch {
    // body was not JSON — fall through
  }
  return text.trim() ? `Request failed (HTTP ${status})` : `Request failed with status ${status}`;
}

/** Response-typed variant for callers that use `fetch` directly (uploads, SSE). */
async function errorMessage(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  return errorMessageFromText(text, res.status);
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
  /** Replace the manual document tags (auto-generated ones are merged on auto-tag). */
  tags?: string[];
  /** Personal star rating 1..5; null clears it. */
  rating?: number | null;
  /** Color label from the shared palette; null clears it. Independent of the rating. */
  color?: LabelColor | null;
  /** Switch the main document's working format (converts the main file in place). */
  format?: DocFormat;
}

export function updateProject(id: string, patch: UpdateProjectInput): Promise<ProjectMeta> {
  return request<ProjectMeta>(`/projects/${encodeURIComponent(id)}`, {
    method: "PATCH",
    json: patch,
  });
}

/** Extract the main document's top keywords and merge them into the project's tags. */
export function autoTag(id: string): Promise<{ tags: string[] }> {
  return request<{ tags: string[] }>(`/projects/${encodeURIComponent(id)}/auto-tags`, { method: "POST" });
}

export function deleteProject(id: string): Promise<OkResult> {
  return request<OkResult>(`/projects/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** URL for the GET download endpoint (zip / md / latex / html). */
export function exportUrl(id: string, format: ExportFormat, print?: PrintExportOptions): string {
  // Exports follow the *preview skin* the user chose (white "paper" by
  // default, sepia, dark, or the app theme), so the download matches the
  // preview exactly. The selected CV template (if any) travels along.
  let url = `/api/projects/${encodeURIComponent(id)}/export?format=${format}&theme=${exportTheme()}`;
  const template = getCvTemplate();
  if (template) url += `&template=${template}`;
  if (print?.enabled) {
    url += `&print=true&paper=${print.paperSize}&orientation=${print.orientation}&pages=${print.pages}`;
  }
  return url;
}

/**
 * Trigger an export download. Every format is fetched as a blob and saved via
 * a download anchor — the file is downloaded to disk (never opened in a tab),
 * with the server-provided filename from `Content-Disposition`.
 */
export function exportProject(id: string, format: ExportFormat, print?: PrintExportOptions): void {
  void downloadFile(exportUrl(id, format, print));
}

/* ------------------------------------------------------------------ */
/* Refs (branches / tags)                                             */
/* ------------------------------------------------------------------ */

export function getRefs(id: string): Promise<{ refs: Refs }> {
  return request<{ refs: Refs }>(`/projects/${encodeURIComponent(id)}/refs`);
}

export function checkoutRef(id: string, body: { branch?: string; versionId?: string }): Promise<{ version: DocVersionSummary; content: string }> {
  return request<{ version: DocVersionSummary; content: string }>(`/projects/${encodeURIComponent(id)}/refs/checkout`, {
    method: "POST",
    json: body,
  });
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
  // Imports run a full conversion pipeline — long budget.
  const res = await fetchWithTimeout(
    normalize(`/projects/${encodeURIComponent(id)}/import`),
    {
      method: "POST",
      body: form,
    },
    LONG_TIMEOUT_MS,
  );
  if (!res.ok) {
    throw new Error(await errorMessage(res));
  }
  return (await res.json()) as ProjectDetail;
}

/**
 * Upload a single image into a project (stored under `assets/` by default,
 * or the given `dir`). Returns the stored file info for insertion.
 */
export async function uploadImage(id: string, file: File, dir?: string): Promise<{ file: FileInfo }> {
  const form = new FormData();
  form.append("file", file);
  if (dir) form.append("dir", dir);
  const res = await fetchWithTimeout(
    normalize(`/projects/${encodeURIComponent(id)}/files/upload`),
    {
      method: "POST",
      body: form,
    },
    DEFAULT_TIMEOUT_MS,
  );
  if (!res.ok) {
    // Log the failure with its status so a silent upload regression is easy
    // to attribute (the browser only shows the bare status line).
    const text = await res.text().catch(() => "");
    logger.warn(`API POST /projects/${encodeURIComponent(id)}/files/upload → ${res.status}`, new Error(text.trim() ? text.slice(0, 200) : undefined));
    throw new Error(errorMessageFromText(text, res.status));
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

/**
 * Overwrite an existing binary asset with edited bytes (image editor). The
 * stored path stays the same, so document references keep working.
 */
export async function overwriteFile(id: string, path: string, blob: Blob, filename: string): Promise<{ ok: boolean }> {
  const form = new FormData();
  form.append("file", new File([blob], filename));
  const res = await fetchWithTimeout(
    normalize(`/projects/${encodeURIComponent(id)}/files/${encodePath(path)}/overwrite`),
    {
      method: "POST",
      body: form,
    },
    DEFAULT_TIMEOUT_MS,
  );
  if (!res.ok) {
    throw new Error(await errorMessage(res));
  }
  return (await res.json()) as { ok: boolean };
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
  // Conversions can legitimately take a while (large documents) — long budget.
  return request<ConversionResult>("/convert/to", { method: "POST", json: req, timeoutMs: LONG_TIMEOUT_MS });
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
  // A stalled stream (no bytes for STREAM_STALE_MS) is a dead connection:
  // abort it so the UI can't hang on a silent server. User aborts (the stop
  // button) keep working through the caller's signal.
  const controller = new AbortController();
  let stale = false;
  const onExternalAbort = () => controller.abort();
  if (signal) signal.addEventListener("abort", onExternalAbort, { once: true });
  let staleTimer: ReturnType<typeof setTimeout> | null = null;
  const armStale = () => {
    if (staleTimer) clearTimeout(staleTimer);
    staleTimer = setTimeout(() => {
      stale = true;
      controller.abort();
    }, STREAM_STALE_MS);
  };
  const disarm = () => {
    if (staleTimer) clearTimeout(staleTimer);
    if (signal) signal.removeEventListener("abort", onExternalAbort);
  };
  armStale();
  try {
    const res = await fetch(normalize("/ai/chat"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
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
      armStale(); // any activity (bytes or EOF) means the connection is alive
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
  } catch (err) {
    if (stale) throw new Error("The AI connection stalled — please try again");
    throw err;
  } finally {
    disarm();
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

/**
 * Fetch a GET download endpoint, save the response as a file via blob + anchor.
 * The saved filename comes from `Content-Disposition: attachment; filename=…`
 * when present (the export endpoint sends it); otherwise the anchor relies on
 * the URL, or `filename` is used directly.
 */
export async function downloadFile(path: string, filename?: string): Promise<void> {
  // Big exports (zips with images, PDFs) can take a while — long budget.
  const res = await fetchWithTimeout(normalize(path), {}, LONG_TIMEOUT_MS);
  if (!res.ok) {
    throw new Error(await errorMessage(res));
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const name = filename ?? filenameFromDisposition(res.headers.get("content-disposition"));
  if (name) a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Extract `filename="…"` from a Content-Disposition header value. */
export function filenameFromDisposition(value: string | null): string | undefined {
  if (!value) return undefined;
  const m = /filename\*?=(?:UTF-8'')?["']?([^";']+)["']?/i.exec(value);
  if (!m) return undefined;
  const name = m[1].trim();
  return name || undefined;
}

/* ------------------------------------------------------------------ */
/* Small format helpers                                                */
/* ------------------------------------------------------------------ */

const IMAGE_EXTENSIONS = [
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".bmp",
  ".ico",
  ".tif",
  ".tiff",
  ".avif",
  ".apng",
  ".jfif",
  ".heic",
  ".heif",
];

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

/* Inline placeholder for image references that point at files missing from
   the project — a small "picture" glyph on the panel background. Served as a
   data URI so the preview/editor never fire a 404 request for a stale
   reference (the author still sees that something is missing). */
export const MISSING_IMAGE_DATA_URI =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'>" +
      "<rect width='64' height='64' rx='6' fill='#1d2b2a'/>" +
      "<rect x='10' y='10' width='44' height='44' rx='4' fill='none' stroke='#9db0ad' stroke-width='2'/>" +
      "<path d='M18 46 L30 30 L38 40 L44 32 L52 46 Z' fill='#9db0ad' opacity='0.55'/>" +
      "</svg>",
  );

/**
 * Rewrite relative local image references in a rendered document to point at
 * the raw file endpoint, so the preview iframe can load project images.
 * External URLs, data URIs, fragments and absolute paths are left alone.
 *
 * When `knownPaths` (the project's file list) is supplied, references to
 * files that are *not* in the project are swapped for an inline placeholder
 * instead of a raw URL — a stale `assets/x.png` ref must not 404 in the
 * console on every preview render.
 */
export function rewriteImageSrcs(html: string, projectId: string, knownPaths?: ReadonlySet<string>): string {
  return html.replace(/<img\b[^>]*\bsrc=("([^"]+)"|'([^']+)')[^>]*>/gi, (tag, _all, dq?: string, sq?: string) => {
    const src = dq ?? sq;
    if (!src) return tag;
    if (/^(https?:|data:|#|\/)/i.test(src)) return tag;
    if (!isImagePath(src)) return tag;
    if (knownPaths && !knownPaths.has(src)) {
      return tag.replace(src, MISSING_IMAGE_DATA_URI);
    }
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

export interface ForgotPasswordResult {
  ok: boolean;
  message?: string;
  /** Present in non-production responses so the flow works without a mail server. */
  resetLink?: string;
}

export function forgotPassword(email: string): Promise<ForgotPasswordResult> {
  return request<ForgotPasswordResult>("/auth/forgot-password", { method: "POST", json: { email } });
}

export function resetPassword(token: string, password: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>("/auth/reset-password", { method: "POST", json: { token, password } });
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

export interface PublishResult {
  status: PublishStatus;
  snapshot: {
    versionId: string;
    publishedAt: string;
    salary: SalaryExpectation;
    costRating: CostRating;
    tags: string[];
  };
}

export function publish(id: string, salary: SalaryExpectation): Promise<PublishResult> {
  return request<PublishResult>(`/projects/${encodeURIComponent(id)}/publish`, { method: "POST", json: { salary } });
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
