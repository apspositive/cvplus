import type {
  AuditEntry,
  CloudStatus,
  ConversationSummary,
  ConversionRequest,
  ConversionResult,
  DocFormat,
  DocVersionSummary,
  FileInfo,
  HrCandidateDetail,
  HrCandidateItem,
  HrNote,
  HrSearchResult,
  Message,
  ParseResult,
  ProjectMeta,
  PublishStatus,
  SalaryExpectation,
  SectionOperation,
  User,
} from "@cvgood/shared";
import * as SecureStore from "expo-secure-store";

/**
 * Token-based API client for the mobile apps.
 *
 * The API accepts `Authorization: Bearer <token>` (see POST /auth/login?token=true),
 * so no cookies are involved — the token is stored in the OS keychain
 * (SecureStore → Keychain on iOS, Keystore on Android).
 */

const TOKEN_KEY = "cvgood_token";
const URL_KEY = "cvgood_api_url";

export const DEFAULT_API_URL = "http://localhost:4000/api";

let baseUrl = DEFAULT_API_URL;
let cachedToken: string | null = null;

/* ------------------------------ config ------------------------------ */

export function getBaseUrl(): string {
  return baseUrl;
}

export async function setBaseUrl(url: string): Promise<void> {
  baseUrl = (url || DEFAULT_API_URL).replace(/\/+$/, "");
  await SecureStore.setItemAsync(URL_KEY, baseUrl);
}

export async function initApi(): Promise<void> {
  const [storedUrl, storedToken] = await Promise.all([
    SecureStore.getItemAsync(URL_KEY),
    SecureStore.getItemAsync(TOKEN_KEY),
  ]);
  if (storedUrl) baseUrl = storedUrl.replace(/\/+$/, "");
  cachedToken = storedToken;
}

/* ------------------------------ token ------------------------------- */

export async function getToken(): Promise<string | null> {
  if (cachedToken === null) cachedToken = await SecureStore.getItemAsync(TOKEN_KEY);
  return cachedToken;
}

export async function setToken(token: string): Promise<void> {
  cachedToken = token;
  await SecureStore.setItemAsync(TOKEN_KEY, token);
}

export async function clearToken(): Promise<void> {
  cachedToken = null;
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}

/* ------------------------------ errors ------------------------------ */

/** Called when any API call returns 401 — the session is dead. */
let onSessionExpired: (() => void) | null = null;
export function setOnSessionExpired(fn: (() => void) | null): void {
  onSessionExpired = fn;
}

export class ApiError extends Error {}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as Record<string, unknown>;
    if (typeof body.error === "string") return body.error;
    if (typeof body.detail === "string") return body.detail;
    if (typeof body.message === "string") return body.message;
  } catch {
    // non-JSON body
  }
  return `Request failed with status ${res.status}`;
}

/* ------------------------------ request ----------------------------- */

interface RequestOptions {
  method?: string;
  json?: unknown;
  formData?: FormData;
  token?: boolean; // allow unauthenticated calls (login/register)
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  let body: BodyInit | undefined;
  if (opts.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.json);
  } else if (opts.formData) {
    body = opts.formData;
  }
  if (!opts.token) {
    const token = await getToken();
    if (token) headers["Authorization"] = `Bearer ${token}`;
  }
  const res = await fetch(`${baseUrl}${path}`, { method: opts.method ?? "GET", headers, body });
  if (!res.ok) {
    if (res.status === 401 && !opts.token && onSessionExpired) onSessionExpired();
    throw new ApiError(await errorMessage(res));
  }
  return (await res.json()) as T;
}

/* ------------------------------ auth -------------------------------- */

export interface LoginResult {
  user: User;
  token: string;
}

export function loginToken(email: string, password: string): Promise<LoginResult> {
  return request<LoginResult>("/auth/login?token=true", { method: "POST", json: { email, password }, token: true });
}

export function registerToken(email: string, password: string, name?: string): Promise<LoginResult> {
  return request<LoginResult>("/auth/register?token=true", { method: "POST", json: { email, password, name }, token: true });
}

export function getMe(): Promise<{ user: User }> {
  return request<{ user: User }>("/auth/me");
}

export function updateProfile(patch: {
  name?: string;
  headline?: string;
  skills?: string[];
  location?: string;
  tags?: string[];
  bio?: string;
}): Promise<{ user: User }> {
  return request<{ user: User }>("/me", { method: "PATCH", json: patch });
}

/* ----------------------------- projects ----------------------------- */

export function listProjects(archived = false): Promise<ProjectMeta[]> {
  return request<ProjectMeta[]>(`/projects?archived=${archived}`);
}

export function createProject(name: string, format?: "markdown" | "latex" | "html"): Promise<ProjectMeta> {
  return request<ProjectMeta>("/projects", { method: "POST", json: { name, format } });
}

export function deleteProject(id: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/projects/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function archiveProject(id: string, archived: boolean): Promise<ProjectMeta> {
  return request<ProjectMeta>(`/projects/${encodeURIComponent(id)}`, { method: "PATCH", json: { archived } });
}

export interface ProjectDetail {
  meta: ProjectMeta;
  files: FileInfo[];
  structure: ParseResult;
}

export function getProject(id: string): Promise<ProjectDetail> {
  return request<ProjectDetail>(`/projects/${encodeURIComponent(id)}`);
}

/* ------------------------------ files ------------------------------- */

export function getFile(id: string, path: string): Promise<{ content: string }> {
  return request<{ content: string }>(`/projects/${encodeURIComponent(id)}/files/${encodeURIComponent(path)}`);
}

export function saveFile(id: string, path: string, content: string): Promise<FileInfo> {
  return request<FileInfo>(`/projects/${encodeURIComponent(id)}/files/${encodeURIComponent(path)}`, {
    method: "PUT",
    json: { content },
  });
}

/* ---------------------------- structure ----------------------------- */

export function getStructure(id: string): Promise<ParseResult> {
  return request<ParseResult>(`/projects/${encodeURIComponent(id)}/structure`);
}

export interface ApplySectionsResponse {
  content: string;
  structure: ParseResult;
}

export function applySections(id: string, operations: SectionOperation[]): Promise<ApplySectionsResponse> {
  return request<ApplySectionsResponse>(`/projects/${encodeURIComponent(id)}/structure/sections`, {
    method: "POST",
    json: { operations },
  });
}

/* ---------------------------- publishing ---------------------------- */

export function getPublishStatus(id: string): Promise<PublishStatus> {
  return request<PublishStatus>(`/projects/${encodeURIComponent(id)}/publish-status`);
}

export function publishProject(id: string, salary: SalaryExpectation): Promise<{ status: PublishStatus }> {
  return request<{ status: PublishStatus }>(`/projects/${encodeURIComponent(id)}/publish`, {
    method: "POST",
    json: { salary },
  });
}

export function unpublishProject(id: string): Promise<{ status: PublishStatus }> {
  return request<{ status: PublishStatus }>(`/projects/${encodeURIComponent(id)}/unpublish`, { method: "POST" });
}

/* ---------------------------- history ------------------------------- */

export function getHistory(id: string): Promise<{ versions: DocVersionSummary[] }> {
  return request<{ versions: DocVersionSummary[] }>(`/projects/${encodeURIComponent(id)}/history`);
}

export function getAudit(id: string): Promise<{ entries: AuditEntry[] }> {
  return request<{ entries: AuditEntry[] }>(`/projects/${encodeURIComponent(id)}/audit`);
}

export function restoreVersion(id: string, versionId: string): Promise<{ content: string }> {
  return request<{ content: string }>(
    `/projects/${encodeURIComponent(id)}/history/${encodeURIComponent(versionId)}/restore`,
    { method: "POST" },
  );
}

/* ----------------------------- convert ------------------------------ */

export function convertTo(req: ConversionRequest): Promise<ConversionResult> {
  return request<ConversionResult>("/convert/to", { method: "POST", json: req });
}

/* ------------------------------ import ------------------------------ */

/** Upload a picked file (React Native FormData with {uri, name, type}). */
export async function importFile(id: string, file: { uri: string; name: string; type?: string }): Promise<ProjectDetail> {
  const formData = new FormData();
  formData.append("file", { uri: file.uri, name: file.name, type: file.type ?? "application/octet-stream" } as never);
  const token = await getToken();
  const res = await fetch(`${baseUrl}/projects/${encodeURIComponent(id)}/import`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: formData,
  });
  if (!res.ok) throw new ApiError(await errorMessage(res));
  return (await res.json()) as ProjectDetail;
}

/* ------------------------------- hr --------------------------------- */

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

export function saveCandidate(projectId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>("/hr/saved", { method: "POST", json: { projectId } });
}

export function unsaveCandidate(projectId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/hr/saved/${encodeURIComponent(projectId)}`, { method: "DELETE" });
}

/* ----------------------------- messages ----------------------------- */

export function getConversations(): Promise<{ conversations: ConversationSummary[] }> {
  return request<{ conversations: ConversationSummary[] }>("/messages/conversations");
}

export function getThread(conversationId: string): Promise<{ messages: Message[] }> {
  return request<{ messages: Message[] }>(`/messages/${encodeURIComponent(conversationId)}`);
}

export function startConversation(recipientId: string, text: string): Promise<{ conversationId: string; message: Message }> {
  return request<{ conversationId: string; message: Message }>("/messages", { method: "POST", json: { recipientId, text } });
}

export function sendReply(conversationId: string, text: string): Promise<{ message: Message }> {
  return request<{ message: Message }>(`/messages/${encodeURIComponent(conversationId)}`, { method: "POST", json: { text } });
}

/* ------------------------------ misc -------------------------------- */

export function getCloudStatus(): Promise<CloudStatus> {
  return request<CloudStatus>("/cloud/status");
}

export function formatOfPath(path: string): DocFormat {
  const lower = path.toLowerCase();
  if (lower.endsWith(".tex")) return "latex";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  return "markdown";
}

export interface HrCandidateListItem extends HrCandidateItem {
  savedByMe: boolean;
}
