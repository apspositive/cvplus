import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/middleware";
import { listUsers, setUserRole } from "../storage/users";
import { asyncHandler, HttpError } from "../utils/errors";

const router = Router();

const roleSchema = z.object({ role: z.enum(["candidate", "hr", "admin"]) });

/** Admin: list all users. */
router.get(
  "/admin/users",
  requireAuth,
  requireRole("admin"),
  asyncHandler(async (_req, res) => {
    res.json({ users: listUsers() });
  }),
);

/** Admin: change a user's role (e.g. promote a candidate to HR). */
router.patch(
  "/admin/users/:id",
  requireAuth,
  requireRole("admin"),
  asyncHandler(async (req, res) => {
    const parsed = roleSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, "role must be candidate, hr or admin");
    if (parsed.data.role !== "admin" && req.params.id === (req.user as { id: string }).id) {
      throw new HttpError(400, "Admins cannot demote themselves");
    }
    res.json({ user: setUserRole(req.params.id, parsed.data.role) });
  }),
);

export default router;
