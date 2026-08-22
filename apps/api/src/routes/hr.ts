import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/middleware";
import type { HrCandidateDetail, DocFormat } from "@cvgood/shared";
import { publishedCandidates, searchCandidates } from "../search";
import { publishedSnapshot } from "../storage/publishing";
import { findUser } from "../storage/users";
import { addNote, deleteNote, listNotes } from "../storage/notes";
import { savedProjectIds, saveProject, unsaveProject } from "../storage/saved";
import { appendAudit } from "../storage/audit";
import { getProject } from "../storage/storage";
import { asyncHandler, HttpError } from "../utils/errors";

const router = Router();

const FORMATS: DocFormat[] = ["markdown", "latex", "html", "pdf"];

const noteSchema = z.object({ projectId: z.string().min(1), text: z.string().max(4000) });
const saveSchema = z.object({ projectId: z.string().min(1) });

/** All /hr/* routes require the HR (or admin) role. */
router.use("/hr", requireAuth, requireRole("hr", "admin"));

/** Search published CVs with filters + pagination. */
router.get(
  "/hr/candidates",
  asyncHandler(async (req, res) => {
    const me = req.user as { id: string };
    const skills = typeof req.query.skills === "string" ? req.query.skills.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
    const tags = typeof req.query.tags === "string" ? req.query.tags.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
    const format = typeof req.query.format === "string" && FORMATS.includes(req.query.format as DocFormat)
      ? (req.query.format as DocFormat)
      : undefined;
    const sort = ["recent", "name", "relevance"].includes(String(req.query.sort)) ? (req.query.sort as "recent" | "name" | "relevance") : undefined;
    const page = Number(req.query.page) > 0 ? Number(req.query.page) : undefined;
    const pageSize = Number(req.query.pageSize) > 0 ? Number(req.query.pageSize) : undefined;

    const result = searchCandidates(
      {
        q: typeof req.query.q === "string" ? req.query.q : undefined,
        format,
        skills,
        tags,
        location: typeof req.query.location === "string" ? req.query.location : undefined,
        sort,
        page,
        pageSize,
      },
      me.id,
    );

    // Enrich with the HR's own shortlist state.
    const saved = new Set(savedProjectIds(me.id));
    res.json({ ...result, items: result.items.map((i) => ({ ...i, savedByMe: saved.has(i.projectId) })) });
  }),
);

/** Full published CV: snapshot content + candidate profile. */
router.get(
  "/hr/candidates/:projectId",
  asyncHandler(async (req, res) => {
    const me = req.user as { id: string };
    const snapshot = publishedSnapshot(req.params.projectId);
    const meta = getProject(req.params.projectId);
    if (!snapshot || meta.published !== true) throw new HttpError(404, "Candidate not found or not published");
    const owner = findUser(meta.ownerId);
    const profile = owner?.profile ?? { headline: "", skills: [], location: "", tags: [], bio: "" };
    const saved = savedProjectIds(me.id);
    const detail: HrCandidateDetail = {
      projectId: meta.id,
      title: meta.name,
      ownerId: meta.ownerId,
      ownerName: owner?.name ?? meta.ownerId.slice(0, 8),
      headline: profile.headline ?? "",
      skills: profile.skills ?? [],
      location: profile.location ?? "",
      tags: profile.tags ?? [],
      format: meta.format,
      words: snapshot.content.split(/\s+/).filter(Boolean).length,
      updatedAt: meta.updatedAt,
      publishedAt: snapshot.publishedAt,
      savedByMe: saved.includes(meta.id),
      notesCount: listNotes(meta.id, me.id).length,
      content: snapshot.content,
    };
    // Personal-data safety: record that an HR viewed this CV.
    appendAudit(meta.id, me.id, "hr-view", `HR ${me.id} viewed published CV`);
    res.json(detail);
  }),
);

/* ------------------------------ notes ------------------------------- */

/** The HR's own private notes on a CV. */
router.get(
  "/hr/notes",
  asyncHandler(async (req, res) => {
    const me = req.user as { id: string };
    const projectId = String(req.query.projectId ?? "");
    if (!projectId) throw new HttpError(400, "projectId is required");
    const snapshot = publishedSnapshot(projectId);
    const meta = getProject(projectId);
    if (!snapshot || meta.published !== true) throw new HttpError(404, "Candidate not found or not published");
    res.json({ notes: listNotes(projectId, me.id) });
  }),
);

router.post(
  "/hr/notes",
  asyncHandler(async (req, res) => {
    const me = req.user as { id: string };
    const parsed = noteSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, "projectId and text are required");
    const { projectId, text } = parsed.data;
    const snapshot = publishedSnapshot(projectId);
    const meta = getProject(projectId);
    if (!snapshot || meta.published !== true) throw new HttpError(404, "Candidate not found or not published");
    const note = addNote(projectId, me.id, text);
    appendAudit(projectId, me.id, "hr-note", `note ${note.id}`);
    res.status(201).json({ note });
  }),
);

router.delete(
  "/hr/notes/:noteId",
  asyncHandler(async (req, res) => {
    const me = req.user as { id: string };
    const projectId = String(req.query.projectId ?? "");
    if (!projectId) throw new HttpError(400, "projectId is required");
    deleteNote(projectId, me.id, req.params.noteId);
    appendAudit(projectId, me.id, "hr-note-delete", `note ${req.params.noteId}`);
    res.json({ ok: true });
  }),
);

/* ---------------------------- shortlist ----------------------------- */

router.get("/hr/saved", asyncHandler(async (req, res) => {
  const me = req.user as { id: string };
  const ids = new Set(savedProjectIds(me.id));
  const candidates = publishedCandidates().filter((c) => ids.has(c.meta.id));
  res.json({ items: candidates.map((c) => {
    const owner = findUser(c.meta.ownerId);
    return {
      projectId: c.meta.id,
      title: c.meta.name,
      ownerId: c.meta.ownerId,
      ownerName: owner?.name ?? c.meta.ownerId.slice(0, 8),
      headline: owner?.profile.headline ?? "",
      skills: owner?.profile.skills ?? [],
      location: owner?.profile.location ?? "",
      tags: owner?.profile.tags ?? [],
      format: c.meta.format,
      words: c.snapshot.content.split(/\s+/).filter(Boolean).length,
      updatedAt: c.meta.updatedAt,
      publishedAt: c.snapshot.publishedAt,
      savedByMe: true,
      notesCount: listNotes(c.meta.id, me.id).length,
    };
  }) });
}));

router.post(
  "/hr/saved",
  asyncHandler(async (req, res) => {
    const me = req.user as { id: string };
    const parsed = saveSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, "projectId is required");
    const meta = getProject(parsed.data.projectId);
    if (meta.published !== true) throw new HttpError(404, "Candidate not found or not published");
    saveProject(me.id, parsed.data.projectId);
    res.json({ ok: true });
  }),
);

router.delete(
  "/hr/saved/:projectId",
  asyncHandler(async (req, res) => {
    const me = req.user as { id: string };
    unsaveProject(me.id, req.params.projectId);
    res.json({ ok: true });
  }),
);

export default router;
