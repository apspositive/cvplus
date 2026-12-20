import fs from "node:fs";
import path from "node:path";
import archiver from "archiver";
import type { BundleImportResult, BundleManifest, BundleProjectSummary, DocFormat, ProjectMeta } from "@cvgood/shared";
import { BUNDLE_FORMAT, BUNDLE_VERSION } from "@cvgood/shared";
import { HttpError } from "../utils/errors";
import { newId } from "../utils/ids";
import { readZip } from "../utils/unzip";
import { ensureFolder, listAllFolders } from "./folders";
import { PROJECTS_DIR, getProject, listFiles, listProjects, normalizeFolder, projectDir, recomputeStats, validateRelPath } from "./storage";

/**
 * Migration bundle: a self-contained archive of ALL of a user's documents
 * (files, metadata, version history and per-project audit log) plus their
 * catalogue folders — so a CV Plus workspace can be moved to another device
 * (or backed up to cloud storage) and restored there.
 *
 * Layout of `*.cvplus.zip`:
 *   bundle.json                  manifest (format, version, project list, folders)
 *   folders.json                 the user's folders
 *   projects/<oldId>/project.json  project metadata (share/publish flags stripped)
 *   projects/<oldId>/files/...     the document files (incl. images/ and originals/)
 *   projects/<oldId>/history.jsonl version history
 *   projects/<oldId>/audit.jsonl   per-project audit log
 *
 * Import never overwrites anything: every project is recreated under a fresh
 * id owned by the importing user. Public artifacts (share tokens, published HR
 * snapshots) are NOT carried over — consent is device/account specific.
 */

const BUNDLE_FILE = "bundle.json";
const FOLDERS_FILE = "folders.json";
const PROJECTS_PREFIX = "projects/";
const APP_NAME = "CV Plus";

/** Metadata carried in a bundle's `projects/<id>/project.json` (sanitized). */
function sanitizeMetaForBundle(meta: ProjectMeta): ProjectMeta {
  return {
    ...meta,
    // Public artifacts are tied to this device/server and must not travel.
    sharedAt: null,
    shareToken: null,
    published: false,
    publishedAt: null,
    trashedAt: null,
    // HR-side state is not part of the user's own data.
    stats: null,
  };
}

function collectFiles(dir: string, rel: string, out: { rel: string; full: string }[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) collectFiles(full, nextRel, out);
    else if (entry.isFile()) out.push({ rel: nextRel, full });
  }
}

/**
 * Build the migration bundle for one user (all non-trashed documents: active
 * and archived). Returns the zip buffer, a suggested file name and the manifest.
 */
export async function buildMigrationBundle(
  ownerId: string,
): Promise<{ buffer: Buffer; filename: string; manifest: BundleManifest }> {
  const projects: ProjectMeta[] = [];
  for (const archived of [false, true]) {
    for (const meta of listOwnedProjects(ownerId, archived)) projects.push(meta);
  }

  const exportedAt = new Date().toISOString();
  const manifest: BundleManifest = {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    app: APP_NAME,
    exportedAt,
    projects: projects.map<BundleProjectSummary>((p) => ({
      id: p.id,
      name: p.name,
      format: p.format,
      folder: p.folder ?? null,
      starred: p.starred === true,
      archived: p.archived === true,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    })),
    folders: listAllFolders(ownerId),
  };

  const chunks: Buffer[] = [];
  const archive = archiver("zip", { zlib: { level: 9 } });
  const done = new Promise<Buffer>((resolve, reject) => {
    archive.on("error", reject);
    archive.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    archive.on("end", () => resolve(Buffer.concat(chunks)));
  });

  archive.append(JSON.stringify(manifest, null, 2), { name: BUNDLE_FILE });
  archive.append(JSON.stringify({ folders: manifest.folders }, null, 2), { name: FOLDERS_FILE });

  for (const meta of projects) {
    const dir = projectDir(meta.id);
    const base = `${PROJECTS_PREFIX}${meta.id}/`;
    archive.append(JSON.stringify(sanitizeMetaForBundle(meta), null, 2), { name: `${base}project.json` });
    for (const extra of ["history.jsonl", "audit.jsonl"]) {
      const file = path.join(dir, extra);
      if (fs.existsSync(file)) archive.append(fs.readFileSync(file), { name: `${base}${extra}` });
    }
    const filesDir = path.join(dir, "files");
    const files: { rel: string; full: string }[] = [];
    collectFiles(filesDir, "", files);
    for (const f of files) archive.append(fs.readFileSync(f.full), { name: `${base}files/${f.rel}` });
  }

  archive.finalize();
  const buffer = await done;
  const stamp = exportedAt.replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
  return { buffer, filename: `cvplus-bundle-${stamp}.cvplus.zip`, manifest };
}

/** Own projects for one owner, archived flag, excluding trashed. */
function listOwnedProjects(ownerId: string, archived: boolean): ProjectMeta[] {
  // listProjects(archived?, ownerId, trashed=false) returns non-trashed docs.
  return listProjects(archived, ownerId, false);
}

/** Parse and validate a bundle archive (throws HttpError(400) on bad input). */
export function parseBundleZip(buffer: Buffer): {
  entries: Map<string, Buffer>;
  manifest: BundleManifest;
} {
  let entries: Map<string, Buffer>;
  try {
    entries = readZip(buffer);
  } catch (err) {
    throw new HttpError(400, `Invalid bundle archive: ${(err as Error)?.message ?? String(err)}`);
  }
  const manifestRaw = entries.get(BUNDLE_FILE);
  if (!manifestRaw) {
    throw new HttpError(400, "Not a CV Plus migration bundle: bundle.json is missing");
  }
  let manifest: BundleManifest;
  try {
    manifest = JSON.parse(manifestRaw.toString("utf8")) as BundleManifest;
  } catch {
    throw new HttpError(400, "Not a CV Plus migration bundle: bundle.json is not valid JSON");
  }
  if (!manifest || manifest.format !== BUNDLE_FORMAT) {
    throw new HttpError(400, "Not a CV Plus migration bundle: unknown format");
  }
  const version = Number(manifest.version);
  if (!Number.isInteger(version) || version < 1) {
    throw new HttpError(400, "Invalid bundle version");
  }
  if (version > BUNDLE_VERSION) {
    throw new HttpError(
      400,
      `This bundle was created by a newer CV Plus (bundle version ${version}); this version supports up to ${BUNDLE_VERSION}. Update CV Plus and try again.`,
    );
  }
  return { entries, manifest };
}

const VALID_FORMAT = (f: unknown): f is DocFormat =>
  f === "markdown" || f === "latex" || f === "html" || f === "pdf";

/**
 * Import a migration bundle into `ownerId`'s workspace. Each project in the
 * bundle becomes a NEW project (fresh id) owned by the importing user; nothing
 * existing is overwritten. Per-project failures are reported in `errors`
 * instead of aborting the whole import.
 */
export async function importMigrationBundle(ownerId: string, buffer: Buffer): Promise<BundleImportResult> {
  const { entries, manifest } = parseBundleZip(buffer);
  const result: BundleImportResult = {
    imported: [],
    folders: [],
    errors: [],
    total: Array.isArray(manifest.projects) ? manifest.projects.length : 0,
  };

  // Restore the user's folders first (so imported documents find their folders).
  const foldersRaw = entries.get(FOLDERS_FILE);
  const foldersFromManifest = Array.isArray(manifest.folders) ? manifest.folders : [];
  let folderPaths = foldersFromManifest;
  if (foldersRaw) {
    try {
      const parsed = JSON.parse(foldersRaw.toString("utf8")) as { folders?: unknown };
      if (Array.isArray(parsed.folders)) folderPaths = parsed.folders.filter((f): f is string => typeof f === "string");
    } catch {
      // manifest folders are the fallback
    }
  }
  for (const folder of folderPaths) {
    try {
      ensureFolder(ownerId, folder);
    } catch {
      // a reserved/invalid folder path is skipped — documents still import
    }
  }
  result.folders = listAllFolders(ownerId);

  // Group archive entries by project id.
  const projectDirs = new Map<string, Map<string, Buffer>>();
  for (const [rawPath, content] of entries) {
    if (!rawPath.startsWith(PROJECTS_PREFIX)) continue;
    const rest = rawPath.slice(PROJECTS_PREFIX.length);
    const slash = rest.indexOf("/");
    if (slash <= 0) continue;
    const oldId = rest.slice(0, slash);
    const rel = rest.slice(slash + 1);
    if (!rel) continue;
    if (oldId.includes("..") || oldId.includes("\\")) continue;
    const map = projectDirs.get(oldId) ?? new Map<string, Buffer>();
    map.set(rel, content);
    projectDirs.set(oldId, map);
  }

  // Import in the manifest's project order (plus any unlisted project dirs after).
  const orderedIds: string[] = [];
  for (const summary of Array.isArray(manifest.projects) ? manifest.projects : []) {
    if (summary && typeof summary.id === "string" && projectDirs.has(summary.id) && !orderedIds.includes(summary.id)) {
      orderedIds.push(summary.id);
    }
  }
  for (const oldId of projectDirs.keys()) if (!orderedIds.includes(oldId)) orderedIds.push(oldId);

  for (const oldId of orderedIds) {
    const files = projectDirs.get(oldId)!;
    let label = oldId;
    try {
      const metaRaw = files.get("project.json");
      let parsedMeta: Partial<ProjectMeta> = {};
      if (metaRaw) {
        try {
          parsedMeta = JSON.parse(metaRaw.toString("utf8")) as Partial<ProjectMeta>;
        } catch {
          throw new Error("project.json is not valid JSON");
        }
      }
      if (typeof parsedMeta.name === "string" && parsedMeta.name.trim()) label = parsedMeta.name;
      const created = await importOneProject(ownerId, parsedMeta, files);
      result.imported.push(created);
    } catch (err) {
      result.errors.push({ project: label, error: err instanceof Error ? err.message : String(err) });
    }
  }

  return result;
}

async function importOneProject(
  ownerId: string,
  parsedMeta: Partial<ProjectMeta>,
  files: Map<string, Buffer>,
): Promise<ProjectMeta> {
  const id = newId();
  const dir = path.join(PROJECTS_DIR, id);
  const filesDir = path.join(dir, "files");
  fs.mkdirSync(filesDir, { recursive: true });

  try {
    let firstFile = "";
    for (const [rel, content] of files) {
      if (rel === "project.json") continue;
      if (rel === "history.jsonl" || rel === "audit.jsonl") {
        // Own metadata logs travel with the project.
        if (content.length > 0) fs.writeFileSync(path.join(dir, rel), content);
        continue;
      }
      if (!rel.startsWith("files/")) continue;
      const inner = rel.slice("files/".length);
      if (!inner) continue;
      let safe: string;
      try {
        safe = validateRelPath(inner);
      } catch {
        throw new Error(`unsafe file path in bundle: ${rel}`);
      }
      const full = path.resolve(filesDir, safe);
      if (full !== filesDir && !full.startsWith(filesDir + path.sep)) {
        throw new Error(`unsafe file path in bundle: ${rel}`);
      }
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
      if (!firstFile) firstFile = safe;
    }

    const stored = listFiles(id);
    if (stored.length === 0) throw new Error("contains no document files");

    const now = new Date().toISOString();
    const format: DocFormat = VALID_FORMAT(parsedMeta.format) ? parsedMeta.format : "markdown";
    const mainFile =
      typeof parsedMeta.mainFile === "string" && stored.some((f) => f.path === parsedMeta.mainFile)
        ? parsedMeta.mainFile
        : firstFile;
    const meta: ProjectMeta = {
      id,
      name: typeof parsedMeta.name === "string" && parsedMeta.name.trim() ? parsedMeta.name.trim() : "Imported document",
      description: typeof parsedMeta.description === "string" ? parsedMeta.description : "",
      mainFile,
      format,
      archived: parsedMeta.archived === true,
      ownerId,
      tags: Array.isArray(parsedMeta.tags) ? parsedMeta.tags.filter((t): t is string => typeof t === "string") : [],
      published: false,
      publishedAt: null,
      starred: parsedMeta.starred === true,
      folder: normalizeFolder(parsedMeta.folder ?? null),
      templateId: typeof parsedMeta.templateId === "string" ? parsedMeta.templateId : null,
      trashedAt: null,
      shareToken: null,
      sharedAt: null,
      createdAt: typeof parsedMeta.createdAt === "string" ? parsedMeta.createdAt : now,
      updatedAt: now,
      stats: null,
    };
    fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify(meta, null, 2));
  } catch (err) {
    // Roll back a partially written project so nothing half-imported remains.
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
    throw err;
  }

  try {
    await recomputeStats(id);
  } catch {
    // stats are best-effort (converter may be offline)
  }
  return getProject(id);
}

/** Count / inspect helper for tests and UI: is this archive a migration bundle? */
export function isBundleArchive(buffer: Buffer): boolean {
  try {
    const entries = readZip(buffer);
    return entries.has(BUNDLE_FILE);
  } catch {
    return false;
  }
}
