/**
 * AI slice — provider settings, the streaming chat thread, and the two
 * "use the last result" actions (save as a version / create a new document).
 * `buildDocumentContext` grounds the request in the open file; the newest
 * non-empty assistant reply feeds the result actions.
 */
import type { AiSettings, AiSettingsPublic, ChatMessage, ChatRequest, ProjectMeta, SectionNode } from "@cvgood/shared";
import * as client from "../../api/client";
import { getPrompts, type AiToolId } from "../../aiPrompts";
import { t } from "../../i18n";
import type { CVgoodStore, StoreSlice } from "./types";

interface AiSlice {
  aiSettings: AiSettingsPublic | null;
  messages: ChatMessage[];
  streaming: boolean;
  /** Append a "output as a complete {format} document" instruction. */
  matchFormat: boolean;
  setMatchFormat: (value: boolean) => void;
  loadAiSettings: () => Promise<void>;
  saveAiSettings: (settings: AiSettings) => Promise<void>;
  sendMessage: (text: string) => Promise<void>;
  stopStreaming: () => void;
  quickPrompt: (label: AiToolId) => string;
  /** Save the last assistant result as a new version of the open file. */
  saveResultAsVersion: () => Promise<boolean>;
  /** Create a new document (project) from the last assistant result. */
  newDocumentFromResult: (name: string) => Promise<ProjectMeta | null>;
}

/* In-flight streaming request — `stopStreaming` aborts it. */
let chatAbort: AbortController | null = null;

export const aiSlice: StoreSlice<AiSlice> = (set, get) => ({
  aiSettings: null,
  messages: [],
  streaming: false,
  loadAiSettings: async () => {
    try {
      const settings = await client.getAiProviders();
      set({ aiSettings: settings });
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to load AI settings"));
    }
  },
  saveAiSettings: async (settings) => {
    try {
      const updated = await client.putAiSettings(settings);
      set({ aiSettings: updated });
      get().addToast("success", t("AI settings saved"));
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to save AI settings"));
    }
  },
  sendMessage: async (text) => {
    const trimmed = text.trim();
    const { streaming, aiSettings } = get();
    if (!trimmed || streaming) return;
    // "Match document format": ask the model to output a complete document
    // in the open file's format, so the result can be saved as-is.
    let userText = trimmed;
    if (get().matchFormat) {
      const cf = get().currentFile;
      const fmt = cf ? client.formatOfPath(cf.path) : null;
      if (fmt) {
        const label = fmt === "latex" ? "LaTeX" : fmt === "html" ? "HTML" : "Markdown";
        userText = `${trimmed}\n\nOutput the result as a complete ${label} document — no introductory or concluding commentary.`;
      }
    }
    const userMessage: ChatMessage = { role: "user", content: userText };
    const messages = [...get().messages, userMessage];
    const assistantIndex = messages.length;
    set({ messages, streaming: true });

    const document = buildDocumentContext(get);

    const provider = aiSettings?.activeProvider ?? "internal";
    const body = {
      provider,
      messages: messages.slice(-20), // keep the request bounded
      document,
    };

    chatAbort = new AbortController();
    try {
      await client.streamChat(
        body,
        (chunk) => {
          if (chunk.delta) {
            const cur = get().messages;
            const next = [...cur];
            const existing = next[assistantIndex];
            if (existing && existing.role === "assistant") {
              next[assistantIndex] = { ...existing, content: existing.content + chunk.delta };
            } else {
              next.splice(assistantIndex, 0, { role: "assistant", content: chunk.delta });
            }
            set({ messages: next });
          }
        },
        chatAbort.signal,
      );
      // Ensure an empty assistant bubble exists if the model replied with nothing.
      const msgs = get().messages;
      const last = msgs[msgs.length - 1];
      if (last && last.role === "user") {
        set({ messages: [...msgs, { role: "assistant", content: "" }] });
      }
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === "AbortError";
      if (!aborted) {
        const message = err instanceof Error ? err.message : "AI request failed";
        const msgs = get().messages;
        const last = msgs[msgs.length - 1];
        const next: ChatMessage[] =
          last && last.role === "assistant"
            ? [...msgs.slice(0, -1), { ...last, content: `${last.content}\n\n⚠ ${message}` }]
            : [...msgs, { role: "assistant", content: `⚠ ${message}` }];
        set({ messages: next });
      }
    } finally {
      chatAbort = null;
      set({ streaming: false });
    }
  },
  stopStreaming: () => {
    chatAbort?.abort();
  },
  quickPrompt: (label) => getPrompts()[label],
  matchFormat: true,
  setMatchFormat: (value) => set({ matchFormat: value }),
  saveResultAsVersion: async () => {
    const result = lastAssistantContent(get);
    const cf = get().currentFile;
    if (!result || !cf) {
      if (!result) get().addToast("info", t("Nothing to save yet — ask the assistant first."));
      else get().addToast("info", t("Open a document to save the result as a version."));
      return false;
    }
    try {
      // Every save is a version (append-only history) — writing the result
      // through the normal save path adds it as a new, restorable version.
      set({ content: result, dirty: true });
      await get().saveFile();
      get().addToast("success", t("Saved as a new version — see History."));
      return true;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to save the result as a version"));
      return false;
    }
  },
  newDocumentFromResult: async (name) => {
    const result = lastAssistantContent(get);
    if (!result) {
      get().addToast("info", t("Nothing to create yet — ask the assistant first."));
      return null;
    }
    try {
      const cur = get().current;
      const format = cur?.meta.format === "latex" ? "latex" : cur?.meta.format === "html" ? "html" : "markdown";
      const meta = await client.createProject({ name: name.trim() || "AI result", format });
      await client.saveFile(meta.id, meta.mainFile, result);
      await get().loadProjects();
      get().addToast("success", `Created "${meta.name}" from the AI result.`);
      return meta;
    } catch (err) {
      get().addToast("error", err instanceof Error ? err.message : t("Failed to create the document"));
      return null;
    }
  },
});

/** Build the "outline" text passed to the AI as document context. */
function structureOutline(nodes: SectionNode[]): string {
  const lines: string[] = [];
  const walk = (node: SectionNode) => {
    if (node.kind !== "root") {
      lines.push(`${"  ".repeat(Math.max(0, node.level - 1))}${node.title}`);
    }
    for (const child of node.children) walk(child);
  };
  for (const node of nodes) walk(node);
  return lines.join("\n");
}

/** Build the `document` field of a ChatRequest from the current editor state. */
function buildDocumentContext(get: () => CVgoodStore): ChatRequest["document"] {
  const { current, currentFile, content } = get();
  if (!current || !currentFile) return undefined;
  return {
    name: current.meta.name,
    format: client.formatOfPath(currentFile.path),
    content: content.slice(0, 30000),
    structure: structureOutline(current.structure.nodes),
  };
}

/** The newest non-empty assistant reply (used by save/new-document actions). */
function lastAssistantContent(get: () => CVgoodStore): string | null {
  const messages = get().messages;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "assistant" && m.content.trim()) return m.content;
  }
  return null;
}
