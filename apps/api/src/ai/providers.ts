import type {
  AiProviderId,
  AiSettings,
  ChatDocumentContext,
  ChatMessage,
} from "@cvgood/shared";
import { configFor, defaultBrowserSettings, type InternalAiSettings } from "./settings";
import { DEFAULT_SYSTEM_PROMPT, PROVIDER_META } from "./providerMeta";
import { route as internalRoute } from "./internal";
import { probeBrowser, runBrowserPrompt } from "./browserProvider";

export interface ChatStreamOptions {
  provider: AiProviderId;
  model?: string;
  messages: ChatMessage[];
  /** Single-document context (legacy). */
  document?: ChatDocumentContext;
  /** Up to four open documents attached as context. */
  documents?: ChatDocumentContext[];
  /** Override the system prompt (used by background AI tasks). */
  systemPrompt?: string;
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
const MAX_DOCUMENTS = 4;
const MAX_TOKENS = 4096;

function resolveDocuments(opts: { document?: ChatDocumentContext; documents?: ChatDocumentContext[] }): ChatDocumentContext[] {
  if (opts.documents && opts.documents.length > 0) return opts.documents.slice(0, MAX_DOCUMENTS);
  if (opts.document) return [opts.document];
  return [];
}

function buildSystemPrompt(documents: ChatDocumentContext[], customSystemPrompt?: string): string {
  const base = customSystemPrompt?.trim() ? customSystemPrompt.trim() : DEFAULT_SYSTEM_PROMPT;
  if (documents.length === 0) return base;
  const blocks = documents.map((doc, index) => {
    const content = (doc.content ?? "").slice(0, MAX_DOCUMENT_CHARS);
    const label = documents.length > 1 ? `Document ${index + 1}: ${doc.name ?? "Untitled"} (${doc.format ?? "markdown"})` : `Document: ${doc.name ?? "Untitled"} (${doc.format ?? "markdown"})`;
    return `<document>\n${label}\n\n---\n${content}\n---\n\nOutline:\n${doc.structure ?? ""}\n</document>`;
  });
  return `${base}\n\nAttached document context (${documents.length} document${documents.length === 1 ? "" : "s"}):\n\n${blocks.join("\n\n")}`;
}

/** Parse an SSE stream, calling onDelta for every extracted text fragment. */
async function readSSE(
  res: Response,
  onDelta: (d: string) => void,
  extract: (obj: any) => string | undefined,
  onEvent?: (obj: any) => string | undefined,
): Promise<void> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let errorMessage: string | undefined;
  const handleLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    try {
      const obj = JSON.parse(payload);
      if (onEvent) {
        const eventError = onEvent(obj);
        if (eventError) {
          errorMessage = eventError;
          return;
        }
      }
      const delta = extract(obj);
      if (delta) onDelta(delta);
    } catch {
      // skip malformed SSE payloads
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      handleLine(line);
      if (errorMessage) throw new Error(errorMessage);
    }
  }
  if (buffer.trim()) {
    handleLine(buffer);
    if (errorMessage) throw new Error(errorMessage);
  }
}

function isLocalEndpointHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") return true;
  if (host.endsWith(".local") || host.endsWith(".localhost")) return true;
  const parts = host.split(".").map((p) => Number(p));
  if (parts.length === 4 && parts.every((p) => Number.isInteger(p) && p >= 0 && p <= 255)) {
    if (parts[0] === 10 || parts[0] === 127) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
  }
  return false;
}

/**
 * Validate a user-entered base URL and append `/chat/completions`.
 * Rejects non-HTTP schemes, embedded credentials, query strings/fragments and
 * plaintext remote endpoints so an API key is never sent insecurely by mistake.
 */
export function openAIEndpoint(baseURL: string, providerName: string): string {
  const trimmed = (baseURL ?? "").trim();
  if (!trimmed) throw new Error(`${providerName} base URL is not valid.`);
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error(`${providerName} base URL is not valid.`);
  }
  const scheme = url.protocol.replace(/:$/, "").toLowerCase();
  if ((scheme !== "http" && scheme !== "https") || !url.hostname) {
    throw new Error(`${providerName} base URL is not valid.`);
  }
  if (url.username || url.password) {
    throw new Error(`${providerName} base URL must not contain embedded credentials.`);
  }
  if (url.search || url.hash) {
    throw new Error(`${providerName} base URL must not contain a query or fragment.`);
  }
  if (scheme === "http" && !isLocalEndpointHost(url.hostname)) {
    throw new Error(`${providerName} base URL must use https for remote endpoints.`);
  }
  let path = url.pathname.replace(/\/+$/, "");
  if (!path.endsWith("/chat/completions")) path += "/chat/completions";
  url.pathname = path;
  url.search = "";
  url.hash = "";
  return url.toString();
}

function isReasoningModel(id: AiProviderId, model: string): boolean {
  const m = model.toLowerCase();
  if (id === "deepseek") return m.includes("reasoner");
  if (id === "openai") {
    const first = m[0];
    const second = m[1];
    return first === "o" && !!second && /[0-9]/.test(second);
  }
  return false;
}

function timeoutSignal(signal: AbortSignal | undefined, timeoutMs: number): {
  controller: AbortController;
  timedOut: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let didTimeout = false;
  const timer = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  return {
    controller,
    timedOut: () => didTimeout,
    cleanup: () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    },
  };
}

function reportError(err: unknown, opts: ChatStreamOptions, controller: AbortController, timedOut: boolean, label: string, cb: ChatCallbacks) {
  if (opts.signal?.aborted) return; // client disconnected
  if (timedOut || controller.signal.aborted) {
    cb.onError(`${label} request timed out after ${Math.round(TIMEOUT_MS / 1000)}s.`);
  } else {
    cb.onError(`${label} error: ${(err as Error)?.message ?? String(err)}`);
  }
}

async function streamOpenAICompatible(
  opts: ChatStreamOptions,
  system: string,
  cb: ChatCallbacks,
): Promise<void> {
  const meta = PROVIDER_META[opts.provider];
  const cfg = configFor(opts.settings, opts.provider);
  if (meta.requiresKey && !cfg.apiKey.trim()) {
    cb.onError(`Provider not configured: ${meta.name} API key is missing. Set it in AI settings.`);
    return;
  }
  const endpoint = openAIEndpoint(cfg.baseUrl, meta.name);
  const model = opts.model || cfg.model || meta.defaultModel;
  const chatMessages: ChatMessage[] = opts.messages.filter((m) => m.role !== "system");
  const body: Record<string, unknown> = {
    model,
    messages: [{ role: "system", content: system }, ...chatMessages],
    stream: true,
  };
  if (!isReasoningModel(opts.provider, model)) {
    body.temperature = 0.3;
    body.max_tokens = MAX_TOKENS;
  } else if (opts.provider === "openai") {
    body.max_completion_tokens = MAX_TOKENS;
  }

  const { controller, timedOut, cleanup } = timeoutSignal(opts.signal, TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (cfg.apiKey.trim()) headers.authorization = `Bearer ${cfg.apiKey.trim()}`;
    if (opts.provider === "openrouter") headers["X-Title"] = "CV Plus";
    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      cb.onError(`${meta.name} returned ${res.status}: ${text.slice(0, 200)}`);
      return;
    }
    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("text/event-stream")) {
      await readSSE(
        res,
        cb.onDelta,
        (obj) => obj?.choices?.[0]?.delta?.content,
        (obj) => (obj?.error ? String(obj.error.message ?? obj.error) : undefined),
      );
    } else {
      // Some local servers ignore `stream: true` and return a single JSON body.
      const data = (await res.json()) as any;
      const text = data?.choices?.[0]?.message?.content ?? data?.choices?.[0]?.text;
      if (typeof text === "string" && text) cb.onDelta(text);
      else if (data?.error) {
        cb.onError(String(data.error.message ?? data.error));
        return;
      }
    }
    cb.onDone();
  } catch (err) {
    reportError(err, opts, controller, timedOut(), meta.name, cb);
  } finally {
    cleanup();
  }
}

async function streamAnthropic(opts: ChatStreamOptions, system: string, cb: ChatCallbacks): Promise<void> {
  const meta = PROVIDER_META.anthropic;
  const cfg = configFor(opts.settings, "anthropic");
  if (!cfg.apiKey.trim()) {
    cb.onError("Provider not configured: Anthropic API key is missing. Set it in AI settings.");
    return;
  }
  const model = opts.model || cfg.model || meta.defaultModel;
  // Anthropic takes system separately and expects alternating user/assistant roles.
  const systemParts: string[] = [system];
  const messages: ChatMessage[] = [];
  for (const m of opts.messages) {
    if (m.role === "system") {
      if (m.content.trim()) systemParts.push(m.content);
      continue;
    }
    const prev = messages[messages.length - 1];
    if (prev && prev.role === m.role) prev.content += `\n\n${m.content}`;
    else messages.push({ role: m.role, content: m.content });
  }
  if (messages.length === 0) messages.push({ role: "user", content: "Hello" });
  const body = {
    model,
    max_tokens: MAX_TOKENS,
    temperature: 0.3,
    system: systemParts.join("\n\n"),
    messages,
    stream: true,
  };
  const { controller, timedOut, cleanup } = timeoutSignal(opts.signal, TIMEOUT_MS);
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": cfg.apiKey.trim(),
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      cb.onError(`Anthropic returned ${res.status}: ${text.slice(0, 200)}`);
      return;
    }
    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("text/event-stream")) {
      await readSSE(
        res,
        cb.onDelta,
        (obj) => (obj?.type === "content_block_delta" && obj?.delta?.type === "text_delta" ? obj.delta.text : undefined),
        (obj) => (obj?.type === "error" ? String(obj?.error?.message ?? "Anthropic stream error") : undefined),
      );
    } else {
      const data = (await res.json()) as any;
      const text = (data?.content ?? []).map((p: any) => (p?.type === "text" ? p.text : "")).join("");
      if (text) cb.onDelta(text);
    }
    cb.onDone();
  } catch (err) {
    reportError(err, opts, controller, timedOut(), "Anthropic", cb);
  } finally {
    cleanup();
  }
}

async function streamGemini(opts: ChatStreamOptions, system: string, cb: ChatCallbacks): Promise<void> {
  const meta = PROVIDER_META.gemini;
  const cfg = configFor(opts.settings, "gemini");
  if (!cfg.apiKey.trim()) {
    cb.onError("Provider not configured: Gemini API key is missing. Set it in AI settings.");
    return;
  }
  const model = opts.model || cfg.model || meta.defaultModel;
  const systemParts: string[] = [system];
  const contents: { role: string; parts: { text: string }[] }[] = [];
  for (const m of opts.messages) {
    if (m.role === "system") {
      if (m.content.trim()) systemParts.push(m.content);
      continue;
    }
    const role = m.role === "assistant" ? "model" : "user";
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) prev.parts[0].text += `\n\n${m.content}`;
    else contents.push({ role, parts: [{ text: m.content }] });
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(cfg.apiKey.trim())}`;
  const body: Record<string, unknown> = {
    contents,
    systemInstruction: { parts: [{ text: systemParts.join("\n\n") }] },
    generationConfig: { temperature: 0.3, maxOutputTokens: MAX_TOKENS },
  };
  const { controller, timedOut, cleanup } = timeoutSignal(opts.signal, TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      cb.onError(`Gemini returned ${res.status}: ${text.slice(0, 200)}`);
      return;
    }
    const extract = (obj: any) => {
      const parts = obj?.candidates?.[0]?.content?.parts ?? [];
      const text = parts.map((p: any) => p?.text ?? "").join("");
      return text || undefined;
    };
    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("text/event-stream")) {
      await readSSE(
        res,
        cb.onDelta,
        extract,
        (obj) => (obj?.error ? String(obj.error.message ?? obj.error) : undefined),
      );
    } else {
      const data = (await res.json()) as any;
      const text = extract(data);
      if (text) cb.onDelta(text);
    }
    cb.onDone();
  } catch (err) {
    reportError(err, opts, controller, timedOut(), "Gemini", cb);
  } finally {
    cleanup();
  }
}

/**
 * Stream a chat completion from the chosen provider, invoking callbacks for
 * deltas, errors and completion. Never throws — errors are reported through
 * onError so the HTTP layer can emit `{error}` then `{done:true}`.
 */
export async function chatStream(opts: ChatStreamOptions, cb: ChatCallbacks): Promise<void> {
  const { provider } = opts;
  try {
    const documents = resolveDocuments(opts);
    const system = opts.systemPrompt?.trim()
      ? opts.systemPrompt.trim()
      : buildSystemPrompt(documents, opts.settings.customSystemPrompt);

    if (provider === "internal") {
      const lastUser =
        [...opts.messages].reverse().find((m) => m.role === "user")?.content ?? opts.messages.map((m) => m.content).join("\n");
      const combined = documents.length <= 1
        ? documents[0]
        : {
            content: documents.map((d, i) => `## Document ${i + 1}: ${d.name ?? "Untitled"}\n\n${d.content ?? ""}`).join("\n\n---\n\n"),
            structure: documents.map((d) => d.structure ?? "").filter(Boolean).join("\n\n"),
          };
      cb.onDelta(internalRoute(lastUser, combined));
      cb.onDone();
      return;
    }

    const meta = PROVIDER_META[provider];
    if (!meta) {
      cb.onError(`Unknown provider: ${provider}`);
      return;
    }
    if (provider === "anthropic") {
      await streamAnthropic(opts, system, cb);
      return;
    }
    if (provider === "gemini") {
      await streamGemini(opts, system, cb);
      return;
    }
    if (provider === "browser") {
      const browser = (opts.settings as InternalAiSettings).browser ?? defaultBrowserSettings();
      const userText = opts.messages
        .filter((m) => m.role !== "system")
        .map((m) => (m.role === "assistant" ? `Assistant: ${m.content}` : m.content))
        .join("\n\n");
      const prompt = system.trim() ? `${system}\n\n---\n\n${userText}` : userText;
      try {
        const answer = await runBrowserPrompt(prompt, browser, opts.signal);
        if (answer) cb.onDelta(answer);
        cb.onDone();
      } catch (err) {
        cb.onError(`Gemini web: ${(err as Error)?.message ?? String(err)}`);
      }
      return;
    }
    if (meta.openAICompatible) {
      await streamOpenAICompatible(opts, system, cb);
      return;
    }
    cb.onError(`Unknown provider: ${provider}`);
  } catch (err) {
    cb.onError(`Chat error: ${(err as Error)?.message ?? String(err)}`);
  }
}

/** Non-streaming round-trip used by the Settings "Test connection" button. */
export async function testProvider(opts: {
  provider: AiProviderId;
  model?: string;
  settings: AiSettings;
}): Promise<{ ok: boolean; reply?: string; error?: string }> {
  if (opts.provider === "internal") {
    return { ok: true, reply: "Internal provider ready (offline, no API key needed)." };
  }
  if (opts.provider === "browser") {
    const browser = (opts.settings as InternalAiSettings).browser ?? defaultBrowserSettings();
    return probeBrowser(browser);
  }
  let reply = "";
  let error: string | undefined;
  await chatStream(
    {
      provider: opts.provider,
      model: opts.model,
      settings: opts.settings,
      messages: [{ role: "user", content: "Reply with exactly: OK" }],
    },
    {
      onDelta: (delta) => {
        reply += delta;
      },
      onError: (msg) => {
        error = msg;
      },
      onDone: () => {},
    },
  );
  if (error) return { ok: false, error };
  return { ok: true, reply: reply.trim().slice(0, 400) };
}
