import { Router } from "express";
import { requireAuth, assertOwner, type AuthUser } from "../auth/middleware";
import { getProject } from "../storage/storage";
import { appendActivity } from "../storage/activity";
import { publishProject, publishStatus, unpublishProject } from "../storage/publishing";
import { asyncHandler, HttpError } from "../utils/errors";

const router = Router();

/**
 * Publish / unpublish a CV. Publishing is the candidate's explicit consent to
 * be searchable by HRs; unpublishing withdraws it immediately.
 */
router.get(
  "/projects/:id/publish-status",
  requireAuth,
  asyncHandler(async (req, res) => {
    const meta = getProject(req.params.id);
    assertOwner(meta.ownerId, req.user as AuthUser, "project");
    res.json(publishStatus(meta.id));
  }),
);

router.post(
  "/projects/:id/publish",
  requireAuth,
  asyncHandler(async (req, res) => {
    const meta = getProject(req.params.id);
    const actor = req.user as AuthUser;
    assertOwner(meta.ownerId, actor, "project");
    if (!meta.mainFile) throw new HttpError(400, "Project has no main file");
    const snapshot = publishProject(meta.id, actor.id);
    appendActivity({
      actorId: actor.id,
      action: "project.published",
      detail: meta.name,
      projectId: meta.id,
      projectName: meta.name,
    });
    res.json({ status: publishStatus(meta.id), snapshot: { versionId: snapshot.versionId, publishedAt: snapshot.publishedAt } });
  }),
);

router.post(
  "/projects/:id/unpublish",
  requireAuth,
  asyncHandler(async (req, res) => {
    const meta = getProject(req.params.id);
    const actor = req.user as AuthUser;
    assertOwner(meta.ownerId, actor, "project");
    unpublishProject(meta.id, actor.id);
    appendActivity({
      actorId: actor.id,
      action: "project.unpublished",
      detail: meta.name,
      projectId: meta.id,
      projectName: meta.name,
    });
    res.json({ status: publishStatus(meta.id) });
  }),
);

export default router;
