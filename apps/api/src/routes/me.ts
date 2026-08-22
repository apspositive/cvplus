import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/middleware";
import { findUser, updateUser } from "../storage/users";
import { asyncHandler, HttpError } from "../utils/errors";

const router = Router();

const profileSchema = z.object({
  name: z.string().max(120).optional(),
  headline: z.string().max(200).optional(),
  skills: z.array(z.string().max(80)).max(60).optional(),
  location: z.string().max(120).optional(),
  tags: z.array(z.string().max(40)).max(30).optional(),
  bio: z.string().max(2000).optional(),
});

/**
 * Update the signed-in user's display name and candidate profile. The profile
 * is what HRs see in search results (only for published CVs).
 */
router.patch(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = profileSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid profile");
    const userId = (req.user as { id: string }).id;
    const user = updateUser(userId, {
      name: parsed.data.name,
      headline: parsed.data.headline,
      skills: parsed.data.skills,
      location: parsed.data.location,
      tags: parsed.data.tags,
      bio: parsed.data.bio,
    });
    res.json({ user });
  }),
);

/** Public profile of any user (no PII beyond curated profile fields). */
router.get(
  "/users/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = findUser(req.params.id);
    if (!user) throw new HttpError(404, "User not found");
    res.json({ user });
  }),
);

export default router;
