import { Router } from "express";
import { assertOwner, requireAuth, type AuthUser } from "../auth/middleware";
import { getProject } from "../storage/storage";
import { appendActivity } from "../storage/activity";
import { findShared, shareProject, unshareProject } from "../storage/share";
import { asyncHandler, HttpError } from "../utils/errors";

const router = Router();

/** Create/refresh a read-only share link (snapshot of the main file). */
router.post(
  "/projects/:id/share",
  requireAuth,
  asyncHandler(async (req, res) => {
    const actor = req.user as AuthUser;
    const meta = getProject(req.params.id);
    assertOwner(meta.ownerId, actor, "project");
    const link = shareProject(meta.id, actor.id);
    appendActivity({
      actorId: actor.id,
      action: "project.shared",
      detail: meta.name,
      projectId: meta.id,
      projectName: meta.name,
    });
    res.json(link);
  }),
);

/** Revoke the share link (the snapshot is deleted immediately). */
router.delete(
  "/projects/:id/share",
  requireAuth,
  asyncHandler(async (req, res) => {
    const actor = req.user as AuthUser;
    const meta = getProject(req.params.id);
    assertOwner(meta.ownerId, actor, "project");
    unshareProject(meta.id);
    appendActivity({
      actorId: actor.id,
      action: "project.unshared",
      detail: meta.name,
      projectId: meta.id,
      projectName: meta.name,
    });
    res.json({ ok: true });
  }),
);

/** Public read-only snapshot lookup — no auth required. */
router.get(
  "/shared/:token",
  asyncHandler(async (req, res) => {
    const doc = findShared(req.params.token);
    if (!doc) throw new HttpError(404, "Shared document not found or the link was revoked");
    res.json(doc);
  }),
);

export default router;
