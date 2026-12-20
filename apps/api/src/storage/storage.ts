import fs from "node:fs";
import path from "node:path";
import archiver from "archiver";
import type { CommitMode, DocFormat, FileInfo, ParseResult, ProjectMeta } from "@cvgood/shared";
import { DATA_DIR } from "../config";
import { converterClient } from "../converter";
import { HttpError } from "../utils/errors";
import { newId } from "../utils/ids";

export const PROJECTS_DIR = path.join(DATA_DIR, "projects");

export const FORMAT_EXTENSION: Record<string, string> = {
  markdown: ".md",
  latex: ".tex",
  html: ".html",
  pdf: ".pdf",
};

export interface FileContent extends FileInfo {
  content: string;
}

/* ------------------------------------------------------------------ */
/* Path / id validation                                                */
/* ------------------------------------------------------------------ */

export function validateId(id: string): string {
  if (!id || typeof id !== "string") throw new HttpError(404, "Project not found");
  if (id.includes("/") || id.includes("\\") || id.includes("\0") || id.includes("..")) {
    throw new HttpError(404, "Project not found");
  }
  return id;
}

/** Validate a project-relative file path; returns the normalized path. */
export function validateRelPath(p: string): string {
  if (typeof p !== "string" || p.trim() === "") throw new HttpError(400, "Path is required");
  if (p.includes("\0")) throw new HttpError(400, "Invalid path: NUL byte");
  if (path.isAbsolute(p) || path.win32.isAbsolute(p)) throw new HttpError(400, "Invalid path: absolute paths are not allowed");
  const segments = p.split("/").filter((s) => s !== "" && s !== ".");
  if (segments.some((s) => s === "..")) throw new HttpError(400, "Invalid path: '..' is not allowed");
  if (segments.length === 0) throw new HttpError(400, "Path is required");
  return segments.join("/");
}

export function projectDir(id: string): string {
  return path.join(PROJECTS_DIR, validateId(id));
}

function resolveProjectPath(id: string, relPath: string): string {
  const root = path.resolve(projectDir(id), "files");
  const full = path.resolve(root, relPath);
  if (full !== root && !full.startsWith(root + path.sep)) throw new HttpError(400, "Invalid path");
  return full;
}

/* ------------------------------------------------------------------ */
/* Metadata                                                            */
/* ------------------------------------------------------------------ */

function normalizeMeta(raw: Partial<ProjectMeta>): ProjectMeta {
  return {
    ...(raw as ProjectMeta),
    ownerId: raw.ownerId ?? "",
    tags: raw.tags ?? [],
    published: raw.published === true,
    publishedAt: raw.publishedAt ?? null,
    starred: raw.starred === true,
    folder: normalizeFolder(raw.folder),
    templateId: raw.templateId ?? null,
    trashedAt: raw.trashedAt ?? null,
    shareToken: raw.shareToken ?? null,
    sharedAt: raw.sharedAt ?? null,
  };
}

/** Normalize a document folder path ("Work/2026"); empty/null means root. */
export function normalizeFolder(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const segments = value
    .replace(/\\/g, "/")
    .split("/")
    .map((s) => s.trim().slice(0, 64))
    .filter((s) => s !== "" && s !== "." && s !== ".." && !s.includes("\0"));
  if (segments.length === 0) return null;
  return segments.slice(0, 8).join("/");
}

export function loadProjectMeta(id: string): ProjectMeta {
  const metaPath = path.join(projectDir(id), "project.json");
  if (!fs.existsSync(metaPath)) throw new HttpError(404, `Project not found: ${id}`);
  try {
    const raw = JSON.parse(fs.readFileSync(metaPath, "utf8")) as Partial<ProjectMeta>;
    // Defaults for legacy projects created before auth/ownership existed.
    return normalizeMeta(raw);
  } catch {
    throw new HttpError(500, `Corrupt project metadata for ${id}`);
  }
}

export function saveProjectMeta(meta: ProjectMeta): void {
  fs.mkdirSync(projectDir(meta.id), { recursive: true });
  fs.writeFileSync(path.join(projectDir(meta.id), "project.json"), JSON.stringify(meta, null, 2));
}

function touchProject(id: string, meta?: ProjectMeta): void {
  const m = meta ?? getProject(id);
  m.updatedAt = new Date().toISOString();
  saveProjectMeta(m);
}

/* ------------------------------------------------------------------ */
/* Project CRUD                                                        */
/* ------------------------------------------------------------------ */

export function listProjects(archived?: boolean, ownerId?: string, trashed = false): ProjectMeta[] {
  if (!fs.existsSync(PROJECTS_DIR)) return [];
  const out: ProjectMeta[] = [];
  for (const entry of fs.readdirSync(PROJECTS_DIR)) {
    const metaPath = path.join(PROJECTS_DIR, entry, "project.json");
    if (!fs.existsSync(metaPath)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(metaPath, "utf8")) as Partial<ProjectMeta>;
      const meta = normalizeMeta(raw);
      if (ownerId && meta.ownerId !== ownerId) continue;
      if (trashed) {
        // Trash view: every soft-deleted document, regardless of archive state.
        if (meta.trashedAt) out.push(meta);
      } else {
        if (meta.trashedAt) continue;
        if (archived === undefined || meta.archived === archived) out.push(meta);
      }
    } catch {
      // skip corrupt project dirs
    }
  }
  out.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return out;
}

export function getProject(id: string): ProjectMeta {
  return loadProjectMeta(id);
}

export function normalizeFormat(format?: string): DocFormat {
  if (format === "markdown" || format === "latex" || format === "html") return format;
  if (format === undefined) return "markdown";
  if (format === "pdf") throw new HttpError(400, "Projects cannot be created in PDF format");
  throw new HttpError(400, `Unsupported format: ${format}`);
}

function templateMainFile(format: DocFormat, name: string, customContent?: string): { mainFile: string; content: string } {
  switch (format) {
    case "latex":
      return {
        mainFile: "main.tex",
        content:
          customContent ?? "\\documentclass{article}\n\\begin{document}\n\\section{Introduction}\nHello.\n\\end{document}\n",
      };
    case "html":
      return {
        mainFile: "index.html",
        content:
          customContent ??
          (`<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <title>${name}</title>\n` +
            `  <style>\n` +
            `    @page { size: A4; margin: 15mm; }\n` +
            `    body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; font-size: 10.5pt; line-height: 1.5; color: #1f2937; background: #fff; }\n` +
            `    h1 { margin: 0 0 0.25rem; font-size: 22pt; color: #0f172a; }\n` +
            `    h2 { margin: 1rem 0 0.4rem; padding-bottom: 0.2rem; border-bottom: 1px solid #cbd5e1; font-size: 10.5pt; text-transform: uppercase; letter-spacing: 0.08em; color: #334155; }\n` +
            `    p { margin: 0.4rem 0; }\n` +
            `    ul { margin: 0.25rem 0 0; padding-left: 1.15rem; }\n` +
            `    li { margin: 0.12rem 0; }\n` +
            `  </style>\n` +
            `</head>\n<body>\n  <h1>${name}</h1>\n  <p>Start writing your document here.</p>\n</body>\n</html>\n`),
      };
    default:
      return { mainFile: "main.md", content: customContent ?? `# ${name}\n\nStart writing your document here.\n` };
  }
}

export function createProject(input: {
  name: string;
  format?: string;
  ownerId: string;
  /** Optional catalogue folder path (null/empty = root). */
  folder?: string | null;
  /** Optional template content/format (e.g. a CV template from templates.ts). */
  template?: { format: DocFormat; content: string };
  /** Pre-installed template id this project was created from. */
  templateId?: string | null;
}): ProjectMeta {
  const name = (input.name ?? "").trim();
  if (!name) throw new HttpError(400, "Project name is required");
  const format = input.template ? input.template.format : normalizeFormat(input.format);
  const id = newId();
  const dir = projectDir(id);
  fs.mkdirSync(path.join(dir, "files"), { recursive: true });
  const template = templateMainFile(format, name, input.template?.content);
  fs.writeFileSync(path.join(dir, "files", template.mainFile), template.content);
  const now = new Date().toISOString();
  const meta: ProjectMeta = {
    id,
    name,
    description: "",
    mainFile: template.mainFile,
    format,
    archived: false,
    ownerId: input.ownerId,
    tags: [],
    published: false,
    publishedAt: null,
    starred: false,
    folder: normalizeFolder(input.folder),
    templateId: input.templateId ?? null,
    trashedAt: null,
    shareToken: null,
    sharedAt: null,
    createdAt: now,
    updatedAt: now,
    stats: null,
  };
  saveProjectMeta(meta);
  return meta;
}

export interface UpdateProjectPatch {
  name?: string;
  description?: string;
  archived?: boolean;
  commitMode?: CommitMode;
  starred?: boolean;
  folder?: string | null;
  /** Soft-delete toggle: true moves to Trash, false restores from Trash. */
  trashed?: boolean;
}

export function updateProject(id: string, patch: UpdateProjectPatch): ProjectMeta {
  const meta = getProject(id);
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) throw new HttpError(400, "Project name cannot be empty");
    meta.name = name;
  }
  if (patch.description !== undefined) meta.description = patch.description;
  if (patch.archived !== undefined) meta.archived = patch.archived;
  if (patch.commitMode !== undefined) meta.commitMode = patch.commitMode;
  if (patch.starred !== undefined) meta.starred = patch.starred;
  if (patch.folder !== undefined) meta.folder = normalizeFolder(patch.folder);
  if (patch.trashed !== undefined) {
    meta.trashedAt = patch.trashed ? meta.trashedAt ?? new Date().toISOString() : null;
  }
  meta.updatedAt = new Date().toISOString();
  saveProjectMeta(meta);
  return meta;
}

export function deleteProject(id: string): void {
  const dir = projectDir(id);
  if (!fs.existsSync(dir)) throw new HttpError(404, `Project not found: ${id}`);
  fs.rmSync(dir, { recursive: true, force: true });
}

/**
 * Duplicate a document (files only — not history/publish/share state) into a
 * new project owned by `actorId`, optionally in a target folder.
 */
export function copyProject(
  id: string,
  actorId: string,
  options: { name?: string; folder?: string | null } = {},
): ProjectMeta {
  const source = getProject(id);
  const newProjectId = newId();
  const dstDir = projectDir(newProjectId);
  fs.mkdirSync(path.join(dstDir, "files"), { recursive: true });
  const srcFiles = path.join(projectDir(id), "files");
  if (fs.existsSync(srcFiles)) {
    fs.cpSync(srcFiles, path.join(dstDir, "files"), { recursive: true });
  }
  const now = new Date().toISOString();
  const copy: ProjectMeta = {
    ...source,
    id: newProjectId,
    name: (options.name ?? "").trim() || `${source.name} (copy)`,
    ownerId: actorId,
    folder: options.folder !== undefined ? normalizeFolder(options.folder) : normalizeFolder(source.folder),
    starred: false,
    trashedAt: null,
    archived: false,
    published: false,
    publishedAt: null,
    shareToken: null,
    sharedAt: null,
    tags: [...(source.tags ?? [])],
    createdAt: now,
    updatedAt: now,
    stats: source.stats ?? null,
  };
  saveProjectMeta(copy);
  return copy;
}

export function setMainFile(id: string, relPath: string): ProjectMeta {
  const meta = getProject(id);
  const safe = validateRelPath(relPath);
  const full = resolveProjectPath(id, safe);
  if (!fs.existsSync(full)) throw new HttpError(404, `File not found: ${safe}`);
  meta.mainFile = safe;
  touchProject(id, meta);
  return meta;
}

/* ------------------------------------------------------------------ */
/* File CRUD                                                           */
/* ------------------------------------------------------------------ */

export function listFiles(id: string): FileInfo[] {
  const filesDir = path.join(projectDir(id), "files");
  if (!fs.existsSync(filesDir)) return [];
  const out: FileInfo[] = [];
  const walk = (dir: string, base: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = base ? `${base}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, rel);
      else if (entry.isFile()) {
        const stat = fs.statSync(full);
        out.push({ path: rel, name: entry.name, size: stat.size, updatedAt: stat.mtime.toISOString() });
      }
    }
  };
  walk(filesDir, "");
  out.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}

export function readFile(id: string, relPath: string): FileContent {
  getProject(id);
  const safe = validateRelPath(relPath);
  const full = resolveProjectPath(id, safe);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(full);
  } catch {
    throw new HttpError(404, `File not found: ${safe}`);
  }
  if (!stat.isFile()) throw new HttpError(400, `Not a file: ${safe}`);
  const content = fs.readFileSync(full, "utf8");
  return { path: safe, name: path.basename(safe), content, size: stat.size, updatedAt: stat.mtime.toISOString() };
}

/** Raw bytes of a project file (for binary assets like images). */
export function readFileBuffer(id: string, relPath: string): { path: string; buffer: Buffer; size: number } {
  getProject(id);
  const safe = validateRelPath(relPath);
  const full = resolveProjectPath(id, safe);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(full);
  } catch {
    throw new HttpError(404, `File not found: ${safe}`);
  }
  if (!stat.isFile()) throw new HttpError(400, `Not a file: ${safe}`);
  return { path: safe, buffer: fs.readFileSync(full), size: stat.size };
}

/** True when the (validated) relative path resolves to an existing file. */
export function fileExists(id: string, relPath: string): boolean {
  try {
    const safe = validateRelPath(relPath);
    const full = resolveProjectPath(id, safe);
    return fs.existsSync(full) && fs.statSync(full).isFile();
  } catch {
    return false;
  }
}

/** Next free file path for `name` (appends `-2`, `-3`, … until free). */
export function uniquePath(meta: ProjectMeta, name: string): string {
  const existing = new Set(listFiles(meta.id).map((f) => f.path));
  if (!existing.has(name)) return name;
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let n = 2;
  while (existing.has(`${stem}-${n}${ext}`)) n++;
  return `${stem}-${n}${ext}`;
}

export function writeFile(id: string, relPath: string, content: string | Buffer): FileContent {
  getProject(id);
  const safe = validateRelPath(relPath);
  const full = resolveProjectPath(id, safe);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  touchProject(id);
  return readFile(id, safe);
}

function headerCommentFor(name: string): string {
  const ext = path.extname(name).toLowerCase();
  if (ext === ".md" || ext === ".markdown") return `<!-- ${name} -->\n`;
  if (ext === ".tex" || ext === ".latex" || ext === ".bib" || ext === ".sty") return `% ${name}\n`;
  if (ext === ".html" || ext === ".htm") return `<!-- ${name} -->\n`;
  if (ext === ".css") return `/* ${name} */\n`;
  if (ext === ".js" || ext === ".mjs" || ext === ".cjs" || ext === ".ts" || ext === ".tsx" || ext === ".jsx") {
    return `// ${name}\n`;
  }
  if (ext === ".py") return `# ${name}\n`;
  return "";
}

export function createFile(id: string, name: string, parentDir?: string): FileContent {
  getProject(id);
  if (!name || !name.trim()) throw new HttpError(400, "Name is required");
  const rel = parentDir ? `${parentDir}/${name}` : name;
  const safe = validateRelPath(rel);
  const full = resolveProjectPath(id, safe);
  if (fs.existsSync(full)) throw new HttpError(409, `File already exists: ${safe}`);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, headerCommentFor(path.basename(safe)));
  touchProject(id);
  return readFile(id, safe);
}

export function deleteFile(id: string, relPath: string): void {
  const meta = getProject(id);
  const safe = validateRelPath(relPath);
  const full = resolveProjectPath(id, safe);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(full);
  } catch {
    throw new HttpError(404, `File not found: ${safe}`);
  }
  if (!stat.isFile()) throw new HttpError(400, `Not a file: ${safe}`);
  if (safe === meta.mainFile) {
    const remaining = listFiles(id).filter((f) => f.path !== safe).length;
    if (remaining > 0) {
      throw new HttpError(409, "Cannot delete the main file while other files exist");
    }
    meta.mainFile = "";
  }
  fs.unlinkSync(full);
  touchProject(id, meta);
}

export function renameFile(id: string, relPath: string, newName: string): FileContent {
  const meta = getProject(id);
  const safe = validateRelPath(relPath);
  if (!newName || !newName.trim()) throw new HttpError(400, "New name is required");
  const target = validateRelPath(newName);
  const src = resolveProjectPath(id, safe);
  const dst = resolveProjectPath(id, target);
  if (!fs.existsSync(src)) throw new HttpError(404, `File not found: ${safe}`);
  if (fs.existsSync(dst)) throw new HttpError(409, `File already exists: ${target}`);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.renameSync(src, dst);
  if (meta.mainFile === safe) meta.mainFile = target;
  touchProject(id, meta);
  return readFile(id, target);
}

/* ------------------------------------------------------------------ */
/* Stats / structure                                                   */
/* ------------------------------------------------------------------ */

/**
 * Recompute project stats by parsing the main file via the converter.
 * Never throws: when the converter is offline or the main file is missing,
 * stats are reset to null so callers (file writes) never fail.
 */
export async function recomputeStats(id: string): Promise<void> {
  try {
    const meta = getProject(id);
    if (!meta.mainFile) {
      meta.stats = null;
      saveProjectMeta(meta);
      return;
    }
    const file = readFile(id, meta.mainFile);
    const parsed = await converterClient.parse(file.content, meta.format);
    const fresh = getProject(id);
    fresh.stats = parsed.stats ?? null;
    saveProjectMeta(fresh);
  } catch {
    // converter offline or project removed mid-flight — leave stats as-is
  }
}

/** Parse a project file's structure; degrades gracefully when the converter is down. */
export async function parseProjectStructure(meta: ProjectMeta, relPath?: string): Promise<ParseResult> {
  const empty = (warnings: string[]): ParseResult => ({
    format: meta.format,
    nodes: [],
    stats: { words: 0, chars: 0, lines: 0, sections: 0 },
    warnings,
  });
  const target = relPath ?? meta.mainFile;
  if (!target) return empty([]);
  let content: string;
  try {
    content = readFile(meta.id, target).content;
  } catch {
    return empty(["file not found"]);
  }
  try {
    return await converterClient.parse(content, meta.format);
  } catch {
    return empty(["converter offline"]);
  }
}

/* ------------------------------------------------------------------ */
/* ZIP export                                                          */
/* ------------------------------------------------------------------ */

/** Build a ZIP of the whole project (files/ + project.json). */
export function createProjectZip(id: string): Promise<Buffer> {
  getProject(id);
  const dir = projectDir(id);
  const chunks: Buffer[] = [];
  return new Promise((resolve, reject) => {
    const archive = archiver("zip", { zlib: { level: 9 } });
    archive.on("error", reject);
    archive.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    archive.on("end", () => resolve(Buffer.concat(chunks)));
    const filesDir = path.join(dir, "files");
    if (fs.existsSync(filesDir)) archive.directory(filesDir, "files");
    const metaFile = path.join(dir, "project.json");
    if (fs.existsSync(metaFile)) archive.file(metaFile, { name: "project.json" });
    archive.finalize();
  });
}
