import { Router } from "express";
import type { Request } from "express";
import { requireAuth, type AuthUser } from "../auth/middleware";
import { listActivity } from "../storage/activity";
import { asyncHandler } from "../utils/errors";

const router = Router();

/**
 * Global activity feed — the git-reflog view of the whole workspace.
 * Regular users see their own events; admins see the entire system.
 */
router.get(
  "/activity",
  requireAuth,
  asyncHandler(async (req: Request, res) => {
    const me = req.user as AuthUser;
    const actorId = me.role === "admin" ? undefined : me.id;
    res.json({ entries: listActivity(actorId) });
  }),
);

export default router;
