import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import { z } from "zod";
import type { DocFormat, ProjectMeta } from "@cvgood/shared";
import { assertOwner, requireAuth, type AuthUser } from "../auth/middleware";
import { getCloudStorage } from "../storage/cloud";
import {
  PROJECTS_DIR,
  createProjectZip,
  getProject,
  listFiles,
  recomputeStats,
  saveProjectMeta,
  validateRelPath,
} from "../storage/storage";
import { newId } from "../utils/ids";
import { asyncHandler, HttpError, zodMessage } from "../utils/errors";
import { readZip } from "../utils/unzip";
import { buildMigrationBundle, importMigrationBundle, isBundleArchive } from "../storage/bundle";

const router = Router();

const pushSchema = z.object({ projectId: z.string().min(1, "projectId is required") });
const pullSchema = z.object({ key: z.string().min(1, "key is required") });

router.get(
  "/cloud/status",
  requireAuth,
  asyncHandler(async (_req, res) => {
    res.json(await getCloudStorage().status());
  }),
);

router.post(
  "/cloud/push",
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = pushSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    const meta = getProject(parsed.data.projectId);
    assertOwner(meta.ownerId, req.user as AuthUser, "project");
    const zip = await createProjectZip(meta.id);
    const key = await getCloudStorage().push(zip, meta.name);
    res.json({ key });
  }),
);

router.post(
  "/cloud/pull",
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = req.user as { id: string };
    const parsed = pullSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    const buf = await getCloudStorage().pull(parsed.data.key);
    let entries: ReturnType<typeof readZip>;
    try {
      entries = readZip(buf);
    } catch (err) {
      throw new HttpError(400, `Invalid archive: ${(err as Error)?.message ?? String(err)}`);
    }

    // Create a brand-new project directory from the archive contents.
    const id = newId();
    const dir = path.join(PROJECTS_DIR, id);
    const filesDir = path.join(dir, "files");
    fs.mkdirSync(filesDir, { recursive: true });

    let zipMeta: Partial<ProjectMeta> = {};
    let firstFile = "";
    for (const [rawPath, content] of entries) {
      let rel = rawPath;
      if (rel.startsWith("files/")) rel = rel.slice("files/".length);
      if (rel === "project.json") {
        try {
          zipMeta = JSON.parse(content.toString("utf8"));
        } catch {
          // ignore malformed metadata
        }
        continue;
      }
      if (!rel) continue;
      const safe = validateRelPath(rel);
      const full = path.resolve(filesDir, safe);
      if (full !== filesDir && !full.startsWith(filesDir + path.sep)) {
        throw new HttpError(400, `Invalid path in archive: ${rawPath}`);
      }
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
      if (!firstFile) firstFile = safe;
    }

    const files = listFiles(id);
    if (files.length === 0) throw new HttpError(400, "Archive contains no files");

    const validFormat = (f: unknown): f is DocFormat =>
      f === "markdown" || f === "latex" || f === "html" || f === "pdf";
    const now = new Date().toISOString();
    const meta: ProjectMeta = {
      id,
      name: typeof zipMeta.name === "string" && zipMeta.name.trim() ? zipMeta.name : parsed.data.key,
      description: typeof zipMeta.description === "string" ? zipMeta.description : "",
      mainFile:
        typeof zipMeta.mainFile === "string" && files.some((f) => f.path === zipMeta.mainFile)
          ? zipMeta.mainFile
          : firstFile,
      format: validFormat(zipMeta.format) ? zipMeta.format : "markdown",
      archived: false,
      ownerId: me.id,
      tags: Array.isArray(zipMeta.tags) ? zipMeta.tags.filter((t): t is string => typeof t === "string") : [],
      published: false,
      publishedAt: null,
      createdAt: now,
      updatedAt: now,
      stats: null,
    };
    saveProjectMeta(meta);
    await recomputeStats(meta.id);

    res.status(201).json(meta);
  }),
);

/* ------------------------------------------------------------------ */
/* Migration bundles in the cloud (backup / move to another device)    */
/* ------------------------------------------------------------------ */

/**
 * Push the signed-in user's entire workspace (all documents, files, history,
 * folders) to cloud storage as one migration bundle.
 */
router.post(
  "/cloud/push-bundle",
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = req.user as { id: string };
    const { buffer, manifest } = await buildMigrationBundle(me.id);
    const key = await getCloudStorage().push(buffer, `cvplus-bundle-${manifest.exportedAt.slice(0, 10)}`);
    res.json({ key, projects: manifest.projects.length, folders: manifest.folders.length, size: buffer.length });
  }),
);

/**
 * Restore a migration bundle from cloud storage into the signed-in user's
 * workspace (fresh project ids; nothing existing is overwritten).
 */
router.post(
  "/cloud/pull-bundle",
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = req.user as { id: string };
    const parsed = pullSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    const buf = await getCloudStorage().pull(parsed.data.key);
    if (!isBundleArchive(buf)) {
      throw new HttpError(
        400,
        "This cloud item is not a migration bundle (it is a single-document ZIP). Use “Pull” on it instead, or back up a bundle first.",
      );
    }
    const result = await importMigrationBundle(me.id, buf);
    res.status(201).json(result);
  }),
);

export default router;
