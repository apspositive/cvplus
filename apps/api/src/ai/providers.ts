import type { AiProviderId, AiSettings, ChatMessage } from "@cvgood/shared";
import { route as internalRoute } from "./internal";

export interface ChatDocument {
  name?: string;
  format?: string;
  content?: string;
  structure?: string;
}

export interface ChatStreamOptions {
  provider: AiProviderId;
  model?: string;
  messages: ChatMessage[];
  document?: ChatDocument;
  settings: AiSettings;
  /** External abort signal (e.g. client disconnect). */
  signal?: AbortSignal;
}

export interface ChatCallbacks {
  onDelta: (delta: string) => void;
  onError: (error: string) => void;
  onDone: () => void;
}

const TIMEOUT_MS = 120_000;
const MAX_DOCUMENT_CHARS = 30_000;

function buildSystemPrompt(document?: ChatDocument): string {
  let prompt = "You are an assistant for a document editing workspace.\n";
  if (document) {
    const content = (document.content ?? "").slice(0, MAX_DOCUMENT_CHARS);
    prompt += `Document: ${document.name ?? "Untitled"} (${document.format ?? "markdown"})\n\n---\n${content}\n---\n\nOutline:\n${document.structure ?? ""}\n`;
  }
  return prompt;
}

/** Parse an SSE stream, calling onDelta for every extracted text fragment. */
async function readSSE(
  res: Response,
  onDelta: (d: string) => void,
  extract: (obj: any) => string | undefined,
): Promise<void> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const obj = JSON.parse(payload);
        const delta = extract(obj);
        if (delta) onDelta(delta);
      } catch {
        // skip malformed SSE payloads
      }
    }
  }
}

function onAbortOrTimeout(opts: ChatStreamOptions, controller: AbortController, callback: () => void): void {
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    callback();
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}

/**
 * Stream a chat completion from the chosen provider, invoking callbacks for
 * deltas, errors and completion. Never throws — errors are reported through
 * onError so the HTTP layer can emit `{error}` then `{done:true}`.
 */
export async function chatStream(opts: ChatStreamOptions, cb: ChatCallbacks): Promise<void> {
  const { provider, model, messages, document, settings } = opts;
  try {
    if (provider === "internal") {
      const lastUser =
        [...messages].reverse().find((m) => m.role === "user")?.content ?? messages.map((m) => m.content).join("\n");
      cb.onDelta(internalRoute(lastUser, document));
      cb.onDone();
      return;
    }

    if (provider === "openai") {
      if (!settings.openai.apiKey) {
        cb.onError("Provider not configured: OpenAI API key is missing. Set it in AI settings.");
        return;
      }
      const controller = new AbortController();
      await new Promise<void>((resolve) => {
        onAbortOrTimeout(opts, controller, async () => {
          try {
            const res = await fetch(`${settings.openai.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                authorization: `Bearer ${settings.openai.apiKey}`,
              },
              body: JSON.stringify({
                model: model ?? settings.openai.model,
                messages: [{ role: "system", content: buildSystemPrompt(document) }, ...messages],
                stream: true,
              }),
              signal: controller.signal,
            });
            if (!res.ok) {
              const body = await res.text().catch(() => "");
              cb.onError(`OpenAI provider returned ${res.status}: ${body.slice(0, 200)}`);
              return;
            }
            await readSSE(res, cb.onDelta, (obj) => obj?.choices?.[0]?.delta?.content);
            cb.onDone();
          } catch (err) {
            if (opts.signal?.aborted) return; // client disconnected
            if (controller.signal.aborted) cb.onError("Provider request timed out after 120s.");
            else cb.onError(`OpenAI provider error: ${(err as Error)?.message ?? String(err)}`);
          } finally {
            resolve();
          }
        });
      });
      return;
    }

    if (provider === "gemini") {
      if (!settings.gemini.apiKey) {
        cb.onError("Provider not configured: Gemini API key is missing. Set it in AI settings.");
        return;
      }
      const controller = new AbortController();
      await new Promise<void>((resolve) => {
        onAbortOrTimeout(opts, controller, async () => {
          try {
            const url =
              `https://generativelanguage.googleapis.com/v1beta/models/${model ?? settings.gemini.model}` +
              `:streamGenerateContent?alt=sse&key=${encodeURIComponent(settings.gemini.apiKey)}`;
            const systemPrompt = buildSystemPrompt(document);
            const body: Record<string, unknown> = {
              contents: messages.map((m) => ({
                role: m.role === "assistant" ? "model" : "user",
                parts: [{ text: m.content }],
              })),
            };
            if (systemPrompt) body.systemInstruction = { parts: [{ text: systemPrompt }] };
            const res = await fetch(url, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
              signal: controller.signal,
            });
            if (!res.ok) {
              const bodyText = await res.text().catch(() => "");
              cb.onError(`Gemini provider returned ${res.status}: ${bodyText.slice(0, 200)}`);
              return;
            }
            await readSSE(res, cb.onDelta, (obj) =>
              (obj?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p?.text ?? "").join(""),
            );
            cb.onDone();
          } catch (err) {
            if (opts.signal?.aborted) return; // client disconnected
            if (controller.signal.aborted) cb.onError("Provider request timed out after 120s.");
            else cb.onError(`Gemini provider error: ${(err as Error)?.message ?? String(err)}`);
          } finally {
            resolve();
          }
        });
      });
      return;
    }

    cb.onError(`Unknown provider: ${provider}`);
  } catch (err) {
    cb.onError(`Chat error: ${(err as Error)?.message ?? String(err)}`);
  }
}
