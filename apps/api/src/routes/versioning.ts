import { Router } from "express";
import type { Request } from "express";
import { requireAuth, assertOwner, type AuthUser } from "../auth/middleware";
import { getProject, writeFile } from "../storage/storage";
import { getVersion, listVersions, restoreVersion, toSummary } from "../storage/history";
import { listAudit, appendAudit } from "../storage/audit";
import { appendActivity } from "../storage/activity";
import { asyncHandler, HttpError } from "../utils/errors";
import { loadRefs, setHeadBranch, listBranches, listTags, createTag } from "../storage/refs";
import { isBinaryFilename } from "../utils/images";

const router = Router();

/** Version payload for a file: binary paths store base64, text stores UTF-8. */
function versionPayload(filePath: string, content: string): string | Buffer {
  return isBinaryFilename(filePath) ? Buffer.from(content, "base64") : content;
}

function access(req: Request, actor: AuthUser) {
  const meta = getProject(req.params.id);
  assertOwner(meta.ownerId, actor, "project");
  return meta;
}

/** Version history of a project (owner/admin only — HRs never see it).
 *  Optional `?file=` query filters the history to a single file. */
router.get(
  "/projects/:id/history",
  requireAuth,
  asyncHandler(async (req, res) => {
    access(req, req.user as AuthUser);
    const file = typeof req.query.file === "string" && req.query.file ? String(req.query.file) : undefined;
    res.json({ versions: listVersions(req.params.id, file).map(toSummary) });
  }),
);

/** List refs (branches + tags + head) */
router.get(
  "/projects/:id/refs",
  requireAuth,
  asyncHandler(async (req, res) => {
    access(req, req.user as AuthUser);
    const refs = loadRefs(req.params.id);
    res.json({ refs });
  }),
);

/** Checkout a branch or versionId: restores version and optionally sets head branch. */
router.post(
  "/projects/:id/refs/checkout",
  requireAuth,
  asyncHandler(async (req, res) => {
    const meta = access(req, req.user as AuthUser);
    const actor = (req.user as { id: string }).id;
    const body = req.body ?? {};
    const branch = typeof body.branch === "string" && body.branch ? String(body.branch) : undefined;
    const versionId = typeof body.versionId === "string" && body.versionId ? String(body.versionId) : undefined;
    if (!branch && !versionId) throw new HttpError(400, "branch or versionId is required");

    let targetVersionId = versionId;
    if (branch) {
      const branches = listBranches(meta.id);
      if (!branches[branch]) throw new HttpError(404, `Branch not found: ${branch}`);
      targetVersionId = branches[branch];
    }
    if (!targetVersionId) {
      // A branch can exist without any committed version yet (created when the
      // head was set on an empty project) — say so instead of a bare 404.
      throw new HttpError(
        branch ? 400 : 404,
        branch ? `Branch "${branch}" has no committed version yet — save or commit first` : "Target version not found",
      );
    }

    // Restore (append new version) and write file
    const restored = restoreVersion(meta.id, targetVersionId, actor);
    writeFile(meta.id, restored.filePath, versionPayload(restored.filePath, restored.content));
    appendAudit(meta.id, actor, "checkout", `${restored.filePath} <- ${targetVersionId}`);
    appendActivity({ actorId: actor, action: "version.checked-out", detail: `${restored.filePath} <- ${targetVersionId.slice(0,8)}`, projectId: meta.id, projectName: meta.name });

    // If branch specified, set head
    if (branch) setHeadBranch(meta.id, branch);

    const version = getVersion(meta.id, restored.id);
    if (!version) throw new HttpError(500, "Restored version not found");
    res.json({ version: toSummary(version), content: version.content });
  }),
);

/** Full content of a specific version. */
router.get(
  "/projects/:id/history/:versionId",
  requireAuth,
  asyncHandler(async (req, res) => {
    access(req, req.user as AuthUser);
    const version = getVersion(req.params.id, req.params.versionId);
    if (!version) throw new HttpError(404, `Version not found: ${req.params.versionId}`);
    res.json({ version });
  }),
);

/**
 * Restore a version: writes its content as a brand-new version of the file
 * (append-only — history is never rewritten) and returns the new content.
 */
router.post(
  "/projects/:id/history/:versionId/restore",
  requireAuth,
  asyncHandler(async (req, res) => {
    const meta = access(req, req.user as AuthUser);
    const actor = (req.user as { id: string }).id;
    const restored = restoreVersion(meta.id, req.params.versionId, actor);
    writeFile(meta.id, restored.filePath, versionPayload(restored.filePath, restored.content));
    appendAudit(meta.id, actor, "restore", `${restored.filePath} <- ${req.params.versionId}`);
    appendActivity({
      actorId: actor,
      action: "version.restored",
      detail: `${restored.filePath} <- ${req.params.versionId.slice(0, 8)}`,
      projectId: meta.id,
      projectName: meta.name,
    });
    const version = getVersion(meta.id, restored.id);
    if (!version) throw new HttpError(500, "Restored version not found");
    res.json({ version: toSummary(version), content: version.content });
  }),
);

/** Audit trail (publish/unpublish/restore events) — owner/admin only. */
router.get(
  "/projects/:id/audit",
  requireAuth,
  asyncHandler(async (req, res) => {
    access(req, req.user as AuthUser);
    res.json({ entries: listAudit(req.params.id) });
  }),
);

export default router;
