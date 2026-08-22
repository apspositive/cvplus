import { Router } from "express";
import { z } from "zod";
import type { DocVersionSummary } from "@cvgood/shared";
import { requireAuth, assertOwner, type AuthUser } from "../auth/middleware";
import { getProject, readFile } from "../storage/storage";
import { appendVersion, toSummary } from "../storage/history";
import { listChanges } from "../storage/changes";
import { appendAudit } from "../storage/audit";
import { appendActivity } from "../storage/activity";
import { asyncHandler, HttpError, zodMessage } from "../utils/errors";

const router = Router();

const commitSchema = z.object({
  message: z.string({ required_error: "Commit message is required" }).max(200, "Commit message is too long"),
  /** Optional subset of changed files to commit (default: all changes). */
  files: z.array(z.string().min(1)).optional(),
});

function access(req: import("express").Request, actor: AuthUser) {
  const meta = getProject(req.params.id);
  assertOwner(meta.ownerId, actor, "project");
  return meta;
}

/**
 * Git-style source control for a project.
 *
 * - `GET /changes` — working-tree changes vs the last commit (HEAD): files
 *   that were added or modified since their latest version, with ± line
 *   counts. This is what the Source control panel shows as uncommitted.
 * - `POST /commit` — append one version per changed file with the given
 *   message (git commit). Committing is the only way history grows in
 *   manual commit mode; in auto mode saves already append versions.
 */
router.get(
  "/projects/:id/changes",
  requireAuth,
  asyncHandler(async (req, res) => {
    access(req, req.user as AuthUser);
    res.json({ changes: listChanges(req.params.id) });
  }),
);

router.post(
  "/projects/:id/commit",
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = commitSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    const meta = access(req, req.user as AuthUser);
    const actor = (req.user as { id: string }).id;
    const message = parsed.data.message.trim();
    if (!message) throw new HttpError(400, "Commit message is required");

    let changes = listChanges(meta.id);
    if (parsed.data.files && parsed.data.files.length > 0) {
      const wanted = new Set(parsed.data.files);
      changes = changes.filter((c) => wanted.has(c.path));
    }
    if (changes.length === 0) {
      throw new HttpError(400, "Nothing to commit — the working tree matches the last commit");
    }

    const committed: DocVersionSummary[] = [];
    for (const change of changes) {
      const { content } = readFile(meta.id, change.path);
      const version = appendVersion({
        projectId: meta.id,
        filePath: change.path,
        content,
        message,
        authorId: actor,
      });
      committed.push(toSummary(version));
    }
    appendAudit(meta.id, actor, "commit", `${committed.length} file(s): ${message}`);
    appendActivity({
      actorId: actor,
      action: "version.committed",
      detail: `${committed.length} file(s) — ${message}`,
      projectId: meta.id,
      projectName: meta.name,
    });
    res.json({ committed, message });
  }),
);

export default router;
