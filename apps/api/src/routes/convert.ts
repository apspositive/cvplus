import { Router } from "express";
import { z } from "zod";
import type { ConversionRequest, ExtractTextRequest } from "@cvgood/shared";
import { converterClient } from "../converter";
import { asyncHandler, HttpError, zodMessage } from "../utils/errors";

const router = Router();

const convertSchema = z.object({
  from: z.enum(["latex", "markdown", "html", "pdf"]),
  to: z.enum(["latex", "markdown", "html", "pdf"]),
  content: z.string().optional(),
  base64: z.string().optional(),
  filename: z.string().optional(),
  options: z.record(z.unknown()).optional(),
});

const extractSchema = z.object({
  base64: z.string().min(1, "base64 is required"),
  filename: z.string().optional(),
});

/** Propagate the converter's status code and body ({detail}) through the proxy. */
function sendConverterError(res: import("express").Response, err: unknown): void {
  if (err instanceof HttpError) {
    const body = err.detail;
    if (body && typeof body === "object" && !Array.isArray(body)) {
      const b = body as Record<string, unknown>;
      const detail = b["detail"] ?? b["error"];
      if (typeof detail === "string") {
        res.status(err.status).json({ detail });
        return;
      }
    }
    res.status(err.status).json({ detail: err.message });
    return;
  }
  res.status(502).json({ detail: String((err as Error)?.message ?? err) });
}

router.post(
  "/convert/to",
  asyncHandler(async (req, res) => {
    const parsed = convertSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    try {
      const result = await converterClient.convert(parsed.data as ConversionRequest);
      res.json(result);
    } catch (err) {
      sendConverterError(res, err);
    }
  }),
);

router.post(
  "/convert/extract-text",
  asyncHandler(async (req, res) => {
    const parsed = extractSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    try {
      const result = await converterClient.extractText(parsed.data as ExtractTextRequest);
      res.json(result);
    } catch (err) {
      sendConverterError(res, err);
    }
  }),
);

router.get(
  "/convert/tools",
  asyncHandler(async (_req, res) => {
    try {
      res.json(await converterClient.tools());
    } catch (err) {
      sendConverterError(res, err);
    }
  }),
);

export default router;
