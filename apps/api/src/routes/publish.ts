import { Router } from "express";
import { z } from "zod";
import type { SalaryExpectation, SalaryRate } from "@cvgood/shared";
import { SALARY_RATES } from "@cvgood/shared";
import { requireAuth, assertOwner, type AuthUser } from "../auth/middleware";
import { getProject } from "../storage/storage";
import { appendActivity } from "../storage/activity";
import { publishProject, publishStatus, unpublishProject } from "../storage/publishing";
import { setLastSalary } from "../storage/users";
import { asyncHandler, HttpError, zodMessage } from "../utils/errors";
import { logger } from "../utils/logger";

const router = Router();

/** Mandatory salary expectation — the internal cost rating is derived from it. */
const salarySchema = z.object({
  amount: z.number({ required_error: "Salary amount is required" }).positive("Salary amount must be positive"),
  currency: z.string({ required_error: "Salary currency is required" }).min(1).max(8),
  rate: z.enum(SALARY_RATES as unknown as [SalaryRate, ...SalaryRate[]], {
    required_error: "Salary rate (hour/day/month/year) is required",
  }),
});

const publishSchema = z.object({ salary: salarySchema });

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
    // Salary expectations are mandatory: publishing without them is a 400.
    const parsed = publishSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, `Salary expectations are required to publish: ${zodMessage(parsed.error)}`);
    const salary: SalaryExpectation = parsed.data.salary;
    const snapshot = publishProject(meta.id, actor.id, salary);
    // Remember the salary for next time — the publish form prefills from it.
    try {
      setLastSalary(actor.id, salary);
    } catch (err) {
      logger.warn(`Failed to remember last salary for user ${actor.id}`, err instanceof Error ? err.message : String(err));
    }
    // Create a timestamped tag for the published snapshot (like pushing to main).
    try {
      const now = new Date();
      const tagName = `published-${now.toISOString().replace(/[:.]/g, "-")}`;
      // avoid circular import at module top: require refs module here
      const { createTag } = await import("../storage/refs");
      createTag(meta.id, tagName, snapshot.versionId, actor.id, `Published ${snapshot.publishedAt}`);
    } catch (err) {
      // best-effort tagging; don't fail publish if tagging fails
      logger.warn(`Failed to create publish tag for project ${meta.id}`, err instanceof Error ? err.message : String(err));
    }
    appendActivity({
      actorId: actor.id,
      action: "project.published",
      detail: meta.name,
      projectId: meta.id,
      projectName: meta.name,
    });
    res.json({
      status: publishStatus(meta.id),
      snapshot: {
        versionId: snapshot.versionId,
        publishedAt: snapshot.publishedAt,
        salary: snapshot.salary,
        costRating: snapshot.costRating,
        tags: snapshot.tags,
      },
    });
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
