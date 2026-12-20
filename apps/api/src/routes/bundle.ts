import { Router } from "express";
import multer from "multer";
import { requireAuth, type AuthUser } from "../auth/middleware";
import { buildMigrationBundle, importMigrationBundle } from "../storage/bundle";
import { asyncHandler, HttpError } from "../utils/errors";

/**
 * Migration bundle routes — export/import EVERYTHING the signed-in user owns
 * (documents, files, version history, folders) as one portable archive, to
 * move a CV Plus workspace to another device.
 *
 *   GET  /api/bundle/export  → download `cvplus-bundle-<timestamp>.cvplus.zip`
 *   POST /api/bundle/import  → multipart `file` (the bundle) → restored projects
 *
 * Import always creates new projects (fresh ids) owned by the importing user;
 * existing documents are never overwritten and public share/publish artifacts
 * are not carried across devices.
 */
const router = Router();

/** Bundles can hold every document the user owns; allow up to 256 MB. */
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 256 * 1024 * 1024 } });

router.get(
  "/bundle/export",
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = req.user as AuthUser;
    const { buffer, filename, manifest } = await buildMigrationBundle(me.id);
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("X-Bundle-Projects", String(manifest.projects.length));
    res.setHeader("X-Bundle-Folders", String(manifest.folders.length));
    res.send(buffer);
  }),
);

router.post(
  "/bundle/import",
  requireAuth,
  upload.single("file"),
  asyncHandler(async (req, res) => {
    const me = req.user as AuthUser;
    if (!req.file) throw new HttpError(400, "No bundle uploaded (field 'file')");
    if (req.file.buffer.length === 0) throw new HttpError(400, "The uploaded bundle is empty");
    const result = await importMigrationBundle(me.id, req.file.buffer);
    res.json(result);
  }),
);

export default router;
