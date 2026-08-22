import { Router } from "express";
import { z } from "zod";
import type { AiProviderId, ChatChunk, ChatRequest } from "@cvgood/shared";
import { chatStream } from "../ai/providers";
import { loadSettings, toPublic, updateSettings } from "../ai/settings";
import { asyncHandler, HttpError, zodMessage } from "../utils/errors";

const router = Router();

const settingsSchema = z.object({
  activeProvider: z.enum(["internal", "openai", "gemini"]).optional(),
  openai: z.object({ baseUrl: z.string().optional(), apiKey: z.string().optional(), model: z.string().optional() }).optional(),
  gemini: z.object({ apiKey: z.string().optional(), model: z.string().optional() }).optional(),
});

const chatSchema = z.object({
  provider: z.enum(["internal", "openai", "gemini"]).optional(),
  model: z.string().optional(),
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant", "system"]), content: z.string() }))
    .min(1, "messages must not be empty"),
  document: z
    .object({
      name: z.string().optional(),
      format: z.enum(["latex", "markdown", "html", "pdf"]).optional(),
      content: z.string().optional(),
      structure: z.string().optional(),
    })
    .optional(),
});

router.get(
  "/ai/providers",
  asyncHandler(async (_req, res) => {
    res.json(toPublic(loadSettings()));
  }),
);

router.put(
  "/ai/settings",
  asyncHandler(async (req, res) => {
    const parsed = settingsSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    res.json(toPublic(updateSettings(parsed.data)));
  }),
);

router.post(
  "/ai/chat",
  asyncHandler(async (req, res) => {
    const parsed = chatSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    const body = parsed.data as ChatRequest;

    const settings = loadSettings();
    const provider: AiProviderId = body.provider ?? settings.activeProvider;
    const model =
      body.model ??
      (provider === "openai" ? settings.openai.model : provider === "gemini" ? settings.gemini.model : undefined);

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    const controller = new AbortController();
    req.on("close", () => controller.abort());

    const send = (chunk: ChatChunk) => {
      try {
        res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      } catch {
        // client disconnected — ignore
      }
    };

    try {
      await chatStream(
        { provider, model, messages: body.messages, document: body.document, settings, signal: controller.signal },
        {
          onDelta: (delta) => send({ delta, provider }),
          onError: (error) => {
            send({ error, provider });
            send({ delta: "", done: true, provider, model });
          },
          onDone: () => send({ delta: "", done: true, provider, model }),
        },
      );
    } catch (err) {
      send({ error: `Chat failed: ${(err as Error)?.message ?? String(err)}`, provider });
      send({ delta: "", done: true, provider, model });
    }

    try {
      res.end();
    } catch {
      // ignore
    }
  }),
);

export default router;
