import { Router } from "express";
import { getTemplate, listTemplates } from "../templates";
import { asyncHandler, HttpError } from "../utils/errors";

const router = Router();

router.get(
  "/templates",
  asyncHandler(async (_req, res) => {
    res.json({ templates: listTemplates() });
  }),
);

router.get(
  "/templates/:id",
  asyncHandler(async (req, res) => {
    const template = getTemplate(req.params.id);
    if (!template) throw new HttpError(404, `Template not found: ${req.params.id}`);
    res.json(template);
  }),
);

export default router;
