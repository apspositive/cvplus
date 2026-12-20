import { Router } from "express";
import multer from "multer";
import path from "node:path";
import mime from "mime-types";
import { z } from "zod";
import type { Request } from "express";
import { assertOwner, requireAuth, type AuthUser } from "../auth/middleware";
import { appendActivity } from "../storage/activity";
import { appendVersion, latestVersion } from "../storage/history";
import {
  createFile,
  deleteFile,
  getProject,
  listFiles,
  readFile,
  readFileBuffer,
  recomputeStats,
  renameFile,
  uniquePath,
  validateRelPath,
  writeFile,
} from "../storage/storage";
import { isBinaryFilename, isImageFilename, safeFileName } from "../utils/images";
import { syncSplitAfterChange } from "../storage/split";
import { asyncHandler, HttpError, zodMessage } from "../utils/errors";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

const putSchema = z.object({
  content: z.string({ required_error: "content is required" }),
  revision: z.object({ expected: z.string().max(200_000), label: z.string().min(1).max(100) }).optional(),
});
const createSchema = z.object({
  name: z.string().min(1, "Name is required"),
  parentDir: z.string().optional(),
});
const renameSchema = z.object({ name: z.string().min(1, "Name is required") });

/** Load the project and assert the current user may access it. */
function access(req: Request, user: AuthUser) {
  const meta = getProject(req.params.id);
  assertOwner(meta.ownerId, user, "project");
  return meta;
}

function fileInfo(f: { path: string; name: string; size: number; updatedAt: string }) {
  return { path: f.path, name: f.name, size: f.size, updatedAt: f.updatedAt };
}

/**
 * Read the wildcard path segment (req.params[0]).
 * Express already URL-decodes route params, so only a defensive decode is
 * attempted — double-decoding would corrupt file names containing a literal
 * "%" (e.g. "100%_done.md").
 */
function wildcardPath(req: import("express").Request): string {
  const raw = req.params[0] ?? "";
  let decoded = raw;
  if (raw.includes("%")) {
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      // not valid %-encoding — keep the raw value, storage validates it
    }
  }
  if (!decoded) throw new HttpError(400, "Path is required");
  return decoded;
}

// Create a file (no wildcard) — must be registered before the generic wildcards.
router.post(
  "/projects/:id/files",
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = createSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    access(req, req.user as AuthUser);
    const file = createFile(req.params.id, parsed.data.name, parsed.data.parentDir);
    appendActivity({
      actorId: (req.user as { id: string }).id,
      action: "file.created",
      detail: file.path,
      projectId: req.params.id,
      projectName: getProject(req.params.id).name,
    });
    res.status(201).json(fileInfo(file));
  }),
);

// Rename — must be registered before the generic POST wildcard handlers.
router.post(
  "/projects/:id/files/*/rename",
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = renameSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    access(req, req.user as AuthUser);
    const rel = wildcardPath(req);
    const file = renameFile(req.params.id, rel, parsed.data.name);
    appendActivity({
      actorId: (req.user as { id: string }).id,
      action: "file.renamed",
      detail: `${rel} → ${file.path}`,
      projectId: req.params.id,
      projectName: getProject(req.params.id).name,
    });
    await recomputeStats(req.params.id);
    await syncSplitAfterChange(req.params.id, file.path);
    res.json(fileInfo(file));
  }),
);

/**
 * Upload an image into the project (default folder `images/`), so it can be
 * referenced from documents (`![alt](images/x.png)`) and included in exports.
 * Returns the stored file info — the caller inserts the reference.
 */
router.post(
  "/projects/:id/files/upload",
  requireAuth,
  upload.single("file"),
  asyncHandler(async (req, res) => {
    access(req, req.user as AuthUser);
    if (!req.file) throw new HttpError(400, "No file uploaded (field 'file')");
    if (!isImageFilename(req.file.originalname)) {
      throw new HttpError(400, "Only image files are supported (png / jpg / jpeg / gif / webp / svg / bmp / avif)");
    }
    const name = safeFileName(req.file.originalname);
    const dir = typeof req.body?.dir === "string" && req.body.dir.trim() ? validateRelPath(req.body.dir.trim()) : "images";
    const rel = uniquePath(getProject(req.params.id), `${dir}/${name}`);
    await writeFile(req.params.id, rel, req.file.buffer);
    appendActivity({
      actorId: (req.user as { id: string }).id,
      action: "file.created",
      detail: rel,
      projectId: req.params.id,
      projectName: getProject(req.params.id).name,
    });
    const info = listFiles(req.params.id).find((f) => f.path === rel);
    if (!info) throw new HttpError(500, "Uploaded file not found");
    res.status(201).json({ file: fileInfo(info) });
  }),
);

/**
 * Raw binary serving for asset files (images, original PDFs) — used by the
 * document preview iframe, plain <img> tags and downloads. Must be registered
 * before the generic GET wildcard.
 */
router.get(
  "/projects/:id/files/*/raw",
  requireAuth,
  asyncHandler(async (req, res) => {
    access(req, req.user as AuthUser);
    const rel = wildcardPath(req);
    if (!isBinaryFilename(rel)) throw new HttpError(400, "Only binary asset files can be served raw");
    const { buffer } = readFileBuffer(req.params.id, rel);
    res.setHeader("Content-Type", mime.lookup(rel) || "application/octet-stream");
    res.setHeader("Content-Disposition", `inline; filename="${path.basename(rel)}"`);
    res.setHeader("Cache-Control", "private, max-age=300");
    res.send(buffer);
  }),
);

router.get(
  "/projects/:id/files/*",
  requireAuth,
  asyncHandler(async (req, res) => {
    access(req, req.user as AuthUser);
    const rel = wildcardPath(req);
    // Binary assets (images, PDFs) cannot be carried as JSON — use /raw.
    if (isBinaryFilename(rel)) throw new HttpError(415, "Binary files are served from the /raw endpoint");
    const file = readFile(req.params.id, rel);
    res.json({ path: file.path, name: file.name, content: file.content, size: file.size, updatedAt: file.updatedAt });
  }),
);

router.put(
  "/projects/:id/files/*",
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = putSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    const meta = access(req, req.user as AuthUser);
    const rel = wildcardPath(req);
    const revision = parsed.data.revision;
    if (revision) {
      if (isBinaryFilename(rel)) throw new HttpError(415, "Choose an editable CV file.");
      const previous = readFile(req.params.id, rel);
      if (previous.content !== revision.expected) {
        throw new HttpError(409, "The CV changed since this draft was generated. Reload the document and generate a new draft.");
      }
      const head = latestVersion(req.params.id, rel);
      if (previous.content !== parsed.data.content && head?.content !== previous.content) {
        appendVersion({
          projectId: req.params.id, filePath: rel, content: previous.content,
          message: "Before CV revision", authorId: (req.user as AuthUser).id,
          primaryFormat: rel === meta.mainFile ? meta.format : undefined,
        });
      }
    }
    const file = writeFile(req.params.id, rel, parsed.data.content);
    // Git-style commits: in auto mode (default) a save is committed
    // automatically — but only when the content actually changed (no no-op
    // commits). In manual mode saves stay uncommitted until the user commits
    // them from the Source control panel (POST /commit).
    if (revision || meta.commitMode !== "manual") {
      const head = latestVersion(req.params.id, rel);
      if (!head || head.content !== parsed.data.content) {
        appendVersion({
          projectId: req.params.id,
          filePath: rel,
          content: parsed.data.content,
          message: revision?.label ?? "Saved",
          primaryFormat: rel === meta.mainFile ? meta.format : undefined,
          authorId: (req.user as { id: string }).id,
        });
      }
    }
    appendActivity({
      actorId: (req.user as { id: string }).id,
      action: "file.saved",
      detail: rel,
      projectId: req.params.id,
      projectName: getProject(req.params.id).name,
    });
    await recomputeStats(req.params.id);
    // A split document stays in sync: saving a piece re-merges the whole
    // document; saving the main (merged) file re-splits the pieces.
    await syncSplitAfterChange(req.params.id, rel);
    res.json(fileInfo(file));
  }),
);

router.delete(
  "/projects/:id/files/*",
  requireAuth,
  asyncHandler(async (req, res) => {
    access(req, req.user as AuthUser);
    const rel = wildcardPath(req);
    deleteFile(req.params.id, rel);
    appendActivity({
      actorId: (req.user as { id: string }).id,
      action: "file.deleted",
      detail: rel,
      projectId: req.params.id,
      projectName: getProject(req.params.id).name,
    });
    await syncSplitAfterChange(req.params.id, rel);
    res.json({ ok: true });
  }),
);

export default router;
