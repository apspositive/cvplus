import { Router } from "express";
import { z } from "zod";
import type { SectionOperation } from "@cvgood/shared";
import { assertOwner, requireAuth, type AuthUser } from "../auth/middleware";
import { converterClient } from "../converter";
import { appendActivity } from "../storage/activity";
import { appendVersion } from "../storage/history";
import { splitDocument, syncSplitAfterChange } from "../storage/split";
import { getProject, parseProjectStructure, readFile, recomputeStats, writeFile } from "../storage/storage";
import { asyncHandler, HttpError, zodMessage } from "../utils/errors";

const router = Router();

const operationSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("insert"),
    title: z.string().min(1, "title is required"),
    level: z.number().int().min(1).max(6).optional(),
    parentId: z.string().nullable().optional(),
    afterId: z.string().nullable().optional(),
  }),
  z.object({ op: z.literal("rename"), id: z.string().min(1), title: z.string().min(1) }),
  z.object({ op: z.literal("delete"), id: z.string().min(1) }),
]);

const sectionsSchema = z.object({
  operations: z.array(operationSchema),
  /** Target file path; defaults to the project main file. */
  file: z.string().optional(),
});

router.get(
  "/projects/:id/structure",
  requireAuth,
  asyncHandler(async (req, res) => {
    const meta = getProject(req.params.id);
    assertOwner(meta.ownerId, req.user as AuthUser, "project");
    const file = typeof req.query.file === "string" && req.query.file ? String(req.query.file) : undefined;
    res.json(await parseProjectStructure(meta, file));
  }),
);

router.post(
  "/projects/:id/structure/sections",
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = sectionsSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    const meta = getProject(req.params.id);
    assertOwner(meta.ownerId, req.user as AuthUser, "project");
    const file = parsed.data.file ?? meta.mainFile;
    if (!file) throw new HttpError(400, "Project has no main file");
    const content = readFile(meta.id, file).content;
    const operations = parsed.data.operations as SectionOperation[];
    const result = await converterClient.applySections(meta.format, content, operations);
    await writeFile(meta.id, file, result.content);
    // Section edits are content writes: committed automatically in auto
    // mode, left uncommitted in manual mode (Source control panel).
    if (meta.commitMode !== "manual") {
      appendVersion({
        projectId: meta.id,
        filePath: file,
        content: result.content,
        message: "Section change",
        authorId: (req.user as { id: string }).id,
      });
    }
    appendActivity({
      actorId: (req.user as { id: string }).id,
      action: "section.changed",
      detail: `${file} · ${operations.length} operation(s)`,
      projectId: meta.id,
      projectName: meta.name,
    });
    await recomputeStats(meta.id);
    // A section op on the merged main file changes the document — re-split.
    await syncSplitAfterChange(meta.id, file);
    const structure = await parseProjectStructure(meta, file);
    res.json({ content: result.content, structure });
  }),
);

/**
 * Divide the main document into separate section files (`sections/`). The
 * main file stays the merged view (folder/root editing); selecting a section
 * in the tree opens its piece. Re-splitting regenerates the pieces.
 */
router.post(
  "/projects/:id/structure/split",
  requireAuth,
  asyncHandler(async (req, res) => {
    const meta = getProject(req.params.id);
    assertOwner(meta.ownerId, req.user as AuthUser, "project");
    const actor = (req.user as { id: string }).id;
    const split = await splitDocument(meta.id, meta);
    appendActivity({
      actorId: actor,
      action: "document.split",
      detail: `${split.pieces.length} section file(s) in ${split.folder}/`,
      projectId: meta.id,
      projectName: meta.name,
    });
    res.json({ split, ...(await parseProjectStructure(meta)) });
  }),
);

export default router;
