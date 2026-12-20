import { Router } from "express";
import type { Request } from "express";
import { requireAuth, assertOwner, type AuthUser } from "../auth/middleware";
import { getProject, recomputeStats, saveProjectMeta, writeFile } from "../storage/storage";
import { syncSplitAfterChange } from "../storage/split";
import type { DocFormat } from "@cvgood/shared";
import { getVersion, listVersions, restoreVersion, toSummary } from "../storage/history";
import { listAudit, appendAudit } from "../storage/audit";
import { appendActivity } from "../storage/activity";
import { asyncHandler, HttpError } from "../utils/errors";

const router = Router();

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
    const source = getVersion(meta.id, req.params.versionId);
    if (!source) throw new HttpError(404, "Version not found");
    // Previously written template snapshots did not carry primary-file metadata.
    let legacyFormat: DocFormat | undefined;
    if (/^(Applied template|Before applying template) /.test(source.message)) {
      if (/\.html?$/i.test(source.filePath)) legacyFormat = "html";
      else if (/\.(tex|latex)$/i.test(source.filePath)) legacyFormat = "latex";
      else if (/\.(md|markdown)$/i.test(source.filePath)) legacyFormat = "markdown";
    }
    const restored = restoreVersion(meta.id, source.id, actor, legacyFormat);
    writeFile(meta.id, restored.filePath, restored.content);
    const switchedMain = !!restored.primaryFormat && restored.filePath !== meta.mainFile;
    if (switchedMain && restored.primaryFormat) {
      const current = getProject(meta.id);
      saveProjectMeta({ ...current, mainFile: restored.filePath, format: restored.primaryFormat });
    }
    await syncSplitAfterChange(meta.id, restored.filePath);
    await recomputeStats(meta.id);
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
    res.json({ version: toSummary(version), content: version.content, ...(switchedMain ? { mainFile: restored.filePath } : {}) });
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
