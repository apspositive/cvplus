import { Router } from "express";
import multer from "multer";
import mime from "mime-types";
import { z } from "zod";
import type { Request } from "express";
import type { DocFormat } from "@cvgood/shared";
import { converterClient } from "../converter";
import { assertOwner, requireAuth, type AuthUser } from "../auth/middleware";
import { getCloudStorage } from "../storage/cloud";
import { appendActivity } from "../storage/activity";
import { appendVersion } from "../storage/history";
import {
  FORMAT_EXTENSION,
  createProject,
  createProjectZip,
  deleteFile,
  deleteProject,
  getProject,
  listFiles,
  listProjects,
  parseProjectStructure,
  readFile,
  recomputeStats,
  saveProjectMeta,
  uniquePath,
  updateProject,
  writeFile,
} from "../storage/storage";
import { inlineProjectImages, isImageFilename, safeFileName } from "../utils/images";
import { splitInfo } from "../storage/split";
import { asyncHandler, HttpError, zodMessage } from "../utils/errors";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 } });

const createSchema = z.object({
  name: z.string().min(1, "Name is required"),
  format: z.enum(["markdown", "latex", "html"]).optional(),
});
const patchSchema = z.object({
  name: z.string().min(1, "Name cannot be empty").optional(),
  description: z.string().optional(),
  archived: z.boolean().optional(),
  commitMode: z.enum(["auto", "manual"]).optional(),
});
const importSchema = z.object({ targetFormat: z.enum(["markdown", "latex", "html", "pdf"]).optional() });

function slugify(name: string): string {
  const slug = (name ?? "project").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || "project";
}

async function projectDetail(id: string) {
  const meta = getProject(id);
  const structure = await parseProjectStructure(meta);
  return { meta, files: listFiles(id), structure, split: splitInfo(id) };
}

/** Load a project and assert the current user may access it. */
function access(req: Request, user: AuthUser) {
  const meta = getProject(req.params.id);
  assertOwner(meta.ownerId, user, "project");
  return meta;
}

/* ------------------------------------------------------------------ */
/* Project CRUD                                                        */
/* ------------------------------------------------------------------ */

router.get(
  "/projects",
  requireAuth,
  asyncHandler(async (req, res) => {
    let archived: boolean | undefined;
    if (req.query.archived === "true") archived = true;
    else if (req.query.archived === "false") archived = false;
    const me = req.user as AuthUser;
    // Candidates/HRs see their own projects; admins see everything.
    const ownerId = me.role === "admin" ? undefined : me.id;
    res.json(listProjects(archived, ownerId));
  }),
);

router.post(
  "/projects",
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = createSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    const me = req.user as { id: string };
    const meta = createProject({ name: parsed.data.name, format: parsed.data.format, ownerId: me.id });
    appendActivity({
      actorId: me.id,
      action: "project.created",
      detail: meta.name,
      projectId: meta.id,
      projectName: meta.name,
    });
    await recomputeStats(meta.id);
    res.status(201).json(getProject(meta.id));
  }),
);

router.get(
  "/projects/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    access(req, req.user as AuthUser);
    res.json(await projectDetail(req.params.id));
  }),
);

router.patch(
  "/projects/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = patchSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    access(req, req.user as AuthUser);
    const before = getProject(req.params.id);
    const after = updateProject(req.params.id, parsed.data);
    const actor = (req.user as { id: string }).id;
    if (before.name !== after.name) {
      appendActivity({
        actorId: actor,
        action: "project.renamed",
        detail: `${before.name} → ${after.name}`,
        projectId: after.id,
        projectName: after.name,
      });
    }
    if (before.archived !== after.archived) {
      appendActivity({
        actorId: actor,
        action: after.archived ? "project.archived" : "project.unarchived",
        detail: after.name,
        projectId: after.id,
        projectName: after.name,
      });
    }
    res.json(after);
  }),
);

router.delete(
  "/projects/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const meta = access(req, req.user as AuthUser);
    // Record the deletion *before* the project directory (and its audit log)
    // is removed — the global activity feed survives the project itself.
    appendActivity({
      actorId: (req.user as { id: string }).id,
      action: "project.deleted",
      detail: meta.name,
      projectId: meta.id,
      projectName: meta.name,
    });
    deleteProject(req.params.id);
    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Export (zip / pdf / md / latex / html)                              */
/* ------------------------------------------------------------------ */

const exportHandler = asyncHandler(async (req, res) => {
  const meta = access(req, req.user as AuthUser);
  const format = String(req.query.format ?? "zip");

  if (format === "zip") {
    const buf = await createProjectZip(meta.id);
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${slugify(meta.name)}.zip"`);
    res.send(buf);
    return;
  }

  const target: DocFormat | undefined =
    format === "pdf" ? "pdf" : format === "md" ? "markdown" : format === "latex" ? "latex" : format === "html" ? "html" : undefined;
  if (!target) throw new HttpError(400, `Unsupported export format: ${format}`);
  if (!meta.mainFile) throw new HttpError(400, "Project has no main file");

  const { content } = readFile(meta.id, meta.mainFile);
  const ext = FORMAT_EXTENSION[target];

  // Same text format — send the file content directly, no converter needed.
  if (target !== "pdf" && target === meta.format) {
    res.setHeader("Content-Type", mime.lookup(meta.mainFile) || "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${slugify(meta.name)}${ext}"`);
    res.send(content);
    return;
  }

  // Standalone HTML/PDF exports inline local images (data URIs) so the
  // exported document renders them without the project folder. Other targets
  // keep the relative references — their dependencies travel with the ZIP.
  const exportContent = target === "html" || target === "pdf" ? inlineProjectImages(meta.id, content) : content;

  const result = await converterClient.convert({
    from: meta.format,
    to: target,
    content: exportContent,
    // Export files should keep the visuals: HTML gets an embedded stylesheet
    // and LaTeX a compilable preamble with page layout — both tinted with the
    // app theme the user is currently viewing. `?print=true` adds the print
    // options (paper size / orientation / target pages) for print-optimized
    // output with auto-scaled fonts.
    options: buildExportOptions(target, req),
  });
  if (target === "pdf") {
    let buf = Buffer.from(result.base64 ?? "", "base64");
    if (buf.length === 0 && result.content) buf = Buffer.from(result.content, "utf8");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${slugify(meta.name)}.pdf"`);
    res.send(buf);
  } else {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${slugify(meta.name)}${ext}"`);
    res.send(result.content ?? content);
  }
});

router.get("/projects/:id/export", requireAuth, exportHandler);
router.post("/projects/:id/export", requireAuth, exportHandler);

router.post(
  "/projects/:id/export/cloud",
  requireAuth,
  asyncHandler(async (req, res) => {
    const meta = access(req, req.user as AuthUser);
    const zip = await createProjectZip(meta.id);
    const key = await getCloudStorage().push(zip, meta.name);
    appendActivity({
      actorId: (req.user as { id: string }).id,
      action: "cloud.pushed",
      detail: meta.name,
      projectId: meta.id,
      projectName: meta.name,
    });
    res.json({ key });
  }),
);

/* ------------------------------------------------------------------ */
/* Import (multipart upload)                                           */
/* ------------------------------------------------------------------ */

function detectSourceFormat(filename: string): "pdf" | "markdown" | "latex" | "html" {
  const ext = (filename || "").toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") return "pdf";
  if (ext === "tex" || ext === "latex") return "latex";
  if (ext === "html" || ext === "htm") return "html";
  return "markdown";
}

function sanitizeBaseName(filename: string): string {
  const base = filename.split("/").pop() ?? "imported";
  return base.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9._ -]/g, "-").trim() || "imported";
}

/** True when the main file is still the untouched creation template. */
function isUneditedTemplate(content: string, format: DocFormat): boolean {
  if (format === "latex") return content.includes("\\documentclass{article}");
  return content.includes("Start writing your document here");
}

const PAPER_SIZES = ["a4", "a5", "letter", "legal"] as const;

/**
 * Build the converter `options` for a single-format export: standalone styled
 * documents (html/latex), the current app theme, and — when `?print=true` —
 * the print-optimized settings (paper size, orientation, target pages).
 */
function buildExportOptions(target: DocFormat, req: Request): Record<string, unknown> | undefined {
  // The theme mirrors the *preview skin* the user chose (white "paper" by
  // default, plus sepia/dark/color-paper, or the app theme via "light"/"dark").
  const theme = ["light", "dark", "paper", "sepia", "color-paper"].includes(String(req.query.theme))
    ? String(req.query.theme)
    : "dark";
  const base: Record<string, unknown> = { theme };
  if (target === "html" || target === "latex") base["standalone"] = true;

  if (req.query.print === "true") {
    const paper = PAPER_SIZES.includes(String(req.query.paper) as (typeof PAPER_SIZES)[number])
      ? String(req.query.paper)
      : "a4";
    const orientation = req.query.orientation === "landscape" ? "landscape" : "portrait";
    const pages = Math.min(4, Math.max(1, Number(req.query.pages) || 1));
    base["print"] = { paperSize: paper, orientation, pages };
  }
  return base;
}

/** Merge two tag lists, keeping order and dropping duplicates. */
function mergeTags(existing: string[] = [], fresh: string[] = []): string[] {
  const seen = new Set(existing);
  const merged = [...existing];
  for (const tag of fresh) {
    const clean = tag.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      merged.push(clean);
    }
  }
  return merged;
}

/** Auto-tag imported content. Never throws — tags are best-effort metadata. */
async function autoTags(content: string): Promise<string[]> {
  try {
    const result = await converterClient.tags(content);
    return Array.isArray(result.tags) ? result.tags : [];
  } catch {
    return [];
  }
}

/** Merge the two accepted multipart field names into one upload list. */
function uploadedFiles(req: Request): Express.Multer.File[] {
  const byField = (req.files as Record<string, Express.Multer.File[]> | undefined) ?? {};
  return [...(byField["files"] ?? []), ...(byField["file"] ?? [])];
}

/** Store an uploaded image into the project's `images/` folder. */
async function storeAsset(projectId: string, file: Express.Multer.File, actorId: string): Promise<string> {
  const rel = uniquePath(getProject(projectId), `images/${safeFileName(file.originalname || "image")}`);
  await writeFile(projectId, rel, file.buffer);
  appendActivity({ actorId, action: "file.created", detail: rel, projectId, projectName: getProject(projectId).name });
  return rel;
}

/**
 * Keep the original uploaded file as part of the project (under `originals/`),
 * so imports never lose the source document — PDFs are always kept, and text
 * formats keep their source when a conversion changed the content.
 */
async function keepOriginal(projectId: string, originalName: string, buffer: Buffer, actorId: string): Promise<string> {
  const rel = uniquePath(getProject(projectId), `originals/${safeFileName(originalName || "original")}`);
  await writeFile(projectId, rel, buffer);
  appendActivity({ actorId, action: "file.created", detail: rel, projectId, projectName: getProject(projectId).name });
  return rel;
}

/**
 * Import one or more files. Images are stored as dependency files under
 * `images/` (referenced from documents, included in ZIP exports and inlined
 * into HTML/PDF exports); the first non-image file goes through the full
 * import pipeline (PDF extract, conversion, main-file adoption, auto-tags)
 * and any further documents are stored as additional files.
 */
router.post(
  "/projects/:id/import",
  requireAuth,
  upload.fields([
    { name: "files", maxCount: 25 },
    { name: "file", maxCount: 1 },
  ]),
  asyncHandler(async (req, res) => {
    const me = req.user as { id: string };
    access(req, req.user as AuthUser);
    const uploads = uploadedFiles(req);
    if (uploads.length === 0) throw new HttpError(400, "No file uploaded (field 'file' or 'files')");
    const parsed = importSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    const targetFormat = parsed.data.targetFormat ?? "markdown";

    const assets = uploads.filter((f) => isImageFilename(f.originalname));
    const docs = uploads.filter((f) => !isImageFilename(f.originalname));
    for (const asset of assets) await storeAsset(req.params.id, asset, me.id);

    for (const [index, doc] of docs.entries()) {
      const originalName = doc.originalname || "imported";
      const sourceFormat = detectSourceFormat(originalName);
      const baseName = sanitizeBaseName(originalName);

      let finalContent: string | Buffer;
      let finalFormat: DocFormat;

      if (sourceFormat === "pdf") {
        // PDFs are always text-extracted first, then turned into structured
        // markdown (heuristic headings) so the CV gets a usable section tree.
        const extracted = await converterClient.extractText({
          base64: doc.buffer.toString("base64"),
          filename: originalName,
        });
        const structured = await converterClient.textToMarkdown(extracted.text);
        if (targetFormat === "pdf" || targetFormat === "markdown") {
          finalContent = structured.content;
          finalFormat = "markdown";
        } else {
          const conv = await converterClient.convert({ from: "markdown", to: targetFormat, content: structured.content });
          finalContent = conv.content ?? structured.content;
          finalFormat = targetFormat;
        }
      } else {
        const text = doc.buffer.toString("utf8");
        if (targetFormat === "pdf") {
          const conv = await converterClient.convert({ from: sourceFormat, to: "pdf", content: text });
          finalContent = Buffer.from(conv.base64 ?? "", "base64");
          finalFormat = sourceFormat; // project format stays a text format
        } else if (targetFormat !== sourceFormat) {
          const conv = await converterClient.convert({ from: sourceFormat, to: targetFormat, content: text });
          finalContent = conv.content ?? text;
          finalFormat = targetFormat;
        } else {
          finalContent = text;
          finalFormat = sourceFormat;
        }
      }

      const name = `${baseName}${FORMAT_EXTENSION[finalFormat] ?? ".md"}`;
      const rel = uniquePath(getProject(req.params.id), name);
      await writeFile(req.params.id, rel, finalContent);

      // The first document drives main-file adoption, versioning and tags;
      // extra documents are stored alongside it.
      if (index === 0) {
        // Imports are content writes: committed automatically in auto mode,
        // left uncommitted in manual mode (Source control panel).
        const projectMeta = getProject(req.params.id);
        if (typeof finalContent === "string" && projectMeta.commitMode !== "manual") {
          appendVersion({
            projectId: req.params.id,
            filePath: rel,
            content: finalContent,
            message: `Imported ${originalName}`,
            authorId: me.id,
          });
        }

        // A project counts as empty when it has no *editable* files yet
        // (uploaded images and kept originals don't prevent the imported doc
        // from becoming the main file).
        const existing = listFiles(req.params.id).filter(
          (f) => !isImageFilename(f.path) && !f.path.startsWith("originals/"),
        );
        const isFirst = existing.length <= 1;
        const matchesMain = /^main\.(md|tex|html)$/i.test(rel);
        const meta = getProject(req.params.id);

        // Automatic tagging: the top keywords of the imported document become
        // project tags (fail-safe — the converter being down is not fatal).
        if (typeof finalContent === "string") {
          const tags = await autoTags(finalContent);
          if (tags.length > 0) {
            meta.tags = mergeTags(meta.tags ?? [], tags);
            saveProjectMeta(meta);
          }
        }

        const previousMain = meta.mainFile;
        const previousFormat = meta.format;
        const templateStillMain =
          !isFirst && !matchesMain && isUneditedTemplate(readFile(meta.id, previousMain).content, previousFormat);
        if (isFirst || matchesMain || templateStillMain) {
          meta.mainFile = rel;
          meta.format = finalFormat;
          meta.updatedAt = new Date().toISOString();
          saveProjectMeta(meta);

          // A fresh import adopted the main file — drop the untouched creation
          // template (the "main.md — Start writing your document here"
          // placeholder) so importing doesn't leave a confusing leftover file.
          // An *edited* template is kept: it may hold the user's own content.
          try {
            if (previousMain !== rel && isUneditedTemplate(readFile(meta.id, previousMain).content, previousFormat)) {
              deleteFile(meta.id, previousMain);
            }
          } catch {
            // best-effort cleanup — never fail the import over it
          }
        }
      }

      // Keep the original uploaded bytes as part of the project: PDFs are
      // always preserved (the extraction loses them), and text sources are
      // kept when a conversion changed the stored content.
      const originalIsKept = sourceFormat === "pdf" || finalFormat !== sourceFormat || targetFormat === "pdf";
      if (originalIsKept) await keepOriginal(req.params.id, originalName, doc.buffer, me.id);
    }

    if (docs.length > 0) {
      await recomputeStats(req.params.id);
      appendActivity({
        actorId: me.id,
        action: "project.imported",
        detail: `${docs[0].originalname}${docs.length > 1 ? ` +${docs.length - 1} more` : ""}`,
        projectId: req.params.id,
        projectName: getProject(req.params.id).name,
      });
    }

    res.status(201).json(await projectDetail(req.params.id));
  }),
);

export default router;
