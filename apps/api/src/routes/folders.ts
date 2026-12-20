import { Router } from "express";
import { z } from "zod";
import { requireAuth, type AuthUser } from "../auth/middleware";
import { appendActivity } from "../storage/activity";
import { createFolder, deleteFolder, listAllFolders, renameFolder } from "../storage/folders";
import { asyncHandler, HttpError, zodMessage } from "../utils/errors";

const router = Router();

const createSchema = z.object({ path: z.string().min(1, "Folder path is required") });
const renameSchema = z.object({
  from: z.string().min(1, "Source folder is required"),
  to: z.string().min(1, "New folder name is required"),
});

router.get(
  "/folders",
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = req.user as AuthUser;
    res.json({ folders: listAllFolders(me.id) });
  }),
);

router.post(
  "/folders",
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = createSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    const me = req.user as AuthUser;
    const folders = createFolder(me.id, parsed.data.path);
    appendActivity({
      actorId: me.id,
      action: "folder.created",
      detail: parsed.data.path,
      projectId: null,
      projectName: "",
    });
    res.status(201).json({ folders });
  }),
);

router.patch(
  "/folders",
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = renameSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    const me = req.user as AuthUser;
    const folders = renameFolder(me.id, parsed.data.from, parsed.data.to);
    appendActivity({
      actorId: me.id,
      action: "folder.renamed",
      detail: `${parsed.data.from} → ${parsed.data.to}`,
      projectId: null,
      projectName: "",
    });
    res.json({ folders });
  }),
);

router.delete(
  "/folders",
  requireAuth,
  asyncHandler(async (req, res) => {
    const folder = String(req.query.path ?? "");
    if (!folder.trim()) throw new HttpError(400, "Folder path is required");
    const me = req.user as AuthUser;
    const result = deleteFolder(me.id, folder);
    appendActivity({
      actorId: me.id,
      action: "folder.deleted",
      detail: `${folder}${result.trashedCount ? ` (${result.trashedCount} to trash)` : ""}`,
      projectId: null,
      projectName: "",
    });
    res.json(result);
  }),
);

export default router;
