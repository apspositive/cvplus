import { Router } from "express";
import { z } from "zod";
import type { AiProviderId, ChatChunk, ChatRequest } from "@cvgood/shared";
import { chatStream, testProvider } from "../ai/providers";
import { AI_PROVIDER_IDS, isAiProviderId } from "../ai/providerMeta";
import { configFor, defaultBrowserSettings, loadSettings, toPublic, updateSettings } from "../ai/settings";
import { browserStatus, installChromium, openBrowserForSignIn } from "../ai/browserProvider";
import { asyncHandler, HttpError, zodMessage } from "../utils/errors";

const router = Router();

const providerIds = AI_PROVIDER_IDS as [AiProviderId, ...AiProviderId[]];
const providerConfigSchema = z.object({
  baseUrl: z.string().optional(),
  apiKey: z.string().optional(),
  model: z.string().optional(),
});

const browserConfigSchema = z.object({
  chatUrl: z.string().optional(),
  automation: z.boolean().optional(),
  background: z.boolean().optional(),
  includeImage: z.boolean().optional(),
  autoOpen: z.boolean().optional(),
  executablePath: z.string().optional(),
});

const settingsSchema = z.object({
  activeProvider: z.enum(providerIds).optional(),
  openai: providerConfigSchema.optional(),
  gemini: z.object({ apiKey: z.string().optional(), model: z.string().optional() }).optional(),
  providers: z.record(z.string(), providerConfigSchema).optional(),
  browser: browserConfigSchema.optional(),
  customSystemPrompt: z.string().optional(),
});

const documentSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  format: z.enum(["latex", "markdown", "html", "pdf"]).optional(),
  content: z.string().optional(),
  structure: z.string().optional(),
});

const chatSchema = z.object({
  provider: z.enum(providerIds).optional(),
  model: z.string().optional(),
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant", "system"]), content: z.string() }))
    .min(1, "messages must not be empty"),
  document: documentSchema.optional(),
  documents: z.array(documentSchema).max(4, "At most 4 documents can be attached").optional(),
});

const testSchema = z.object({
  provider: z.enum(providerIds).optional(),
  model: z.string().optional(),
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
    const patch = parsed.data;
    // Ignore unknown provider keys in the providers map (validation is by id).
    const providers: Record<string, { baseUrl?: string; apiKey?: string; model?: string }> = {};
    if (patch.providers) {
      for (const [id, cfg] of Object.entries(patch.providers)) {
        if (isAiProviderId(id)) providers[id] = cfg;
      }
    }
    res.json(
      toPublic(
        updateSettings({
          activeProvider: patch.activeProvider,
          openai: patch.openai,
          gemini: patch.gemini,
          providers,
          browser: patch.browser,
          customSystemPrompt: patch.customSystemPrompt,
        }),
      ),
    );
  }),
);

router.get(
  "/ai/browser/status",
  asyncHandler(async (_req, res) => {
    const browser = loadSettings().browser ?? defaultBrowserSettings();
    res.json(browserStatus(browser.executablePath));
  }),
);

router.post(
  "/ai/browser/install",
  asyncHandler(async (_req, res) => {
    try {
      res.json(await installChromium());
    } catch (err) {
      res.json({ ok: false, error: (err as Error)?.message ?? String(err) });
    }
  }),
);

router.post(
  "/ai/browser/open",
  asyncHandler(async (_req, res) => {
    const browser = loadSettings().browser ?? defaultBrowserSettings();
    try {
      const message = await openBrowserForSignIn(browser);
      res.json({ ok: true, message });
    } catch (err) {
      res.json({ ok: false, error: (err as Error)?.message ?? String(err) });
    }
  }),
);

router.post(
  "/ai/test",
  asyncHandler(async (req, res) => {
    const parsed = testSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    const settings = loadSettings();
    const provider: AiProviderId = parsed.data.provider ?? settings.activeProvider;
    const model = parsed.data.model ?? configFor(settings, provider).model;
    const result = await testProvider({ provider, model, settings });
    res.json({ ...result, provider, model });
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
    const model = body.model ?? configFor(settings, provider).model;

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
        {
          provider,
          model,
          messages: body.messages,
          document: body.document,
          documents: body.documents,
          settings,
          signal: controller.signal,
        },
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
