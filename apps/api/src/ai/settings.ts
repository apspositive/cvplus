import fs from "node:fs";
import path from "node:path";
import type { AiProviderId, AiProviderInfo, AiSettings, AiSettingsPublic } from "@cvgood/shared";
import { DATA_DIR } from "../config";
import { atomicWriteFileSync } from "../utils/atomic";

const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");
const PROVIDER_IDS: AiProviderId[] = ["internal", "openai", "gemini"];

function defaults(): AiSettings {
  return {
    activeProvider: "internal",
    openai: {
      baseUrl: process.env.AI_OPENAI_BASE_URL ?? "https://api.openai.com/v1",
      apiKey: process.env.AI_OPENAI_API_KEY ?? "",
      model: process.env.AI_OPENAI_MODEL ?? "gpt-4o-mini",
    },
    gemini: {
      apiKey: process.env.AI_GEMINI_API_KEY ?? "",
      model: process.env.AI_GEMINI_MODEL ?? "gemini-1.5-flash",
    },
  };
}

export interface SettingsPatch {
  activeProvider?: AiProviderId;
  openai?: { baseUrl?: string; apiKey?: string; model?: string };
  gemini?: { apiKey?: string; model?: string };
}

let cached: AiSettings | null = null;

export function loadSettings(): AiSettings {
  if (cached) return cached;
  const base = defaults();
  try {
    const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")) as Partial<AiSettings>;
    cached = {
      activeProvider: PROVIDER_IDS.includes(raw.activeProvider as AiProviderId)
        ? (raw.activeProvider as AiProviderId)
        : base.activeProvider,
      openai: {
        baseUrl: raw.openai?.baseUrl || base.openai.baseUrl,
        apiKey: raw.openai?.apiKey || base.openai.apiKey,
        model: raw.openai?.model || base.openai.model,
      },
      gemini: {
        apiKey: raw.gemini?.apiKey || base.gemini.apiKey,
        model: raw.gemini?.model || base.gemini.model,
      },
    };
  } catch {
    cached = base;
  }
  return cached;
}

/**
 * Persist settings. An empty `apiKey` string means "keep the existing key".
 * Falls back to env/defaults for missing fields.
 */
export function updateSettings(patch: SettingsPatch): AiSettings {
  const current = loadSettings();
  const next: AiSettings = {
    activeProvider: patch.activeProvider && PROVIDER_IDS.includes(patch.activeProvider)
      ? patch.activeProvider
      : current.activeProvider,
    openai: {
      baseUrl: patch.openai?.baseUrl !== undefined && patch.openai.baseUrl !== "" ? patch.openai.baseUrl : current.openai.baseUrl,
      apiKey: patch.openai?.apiKey !== undefined && patch.openai.apiKey !== "" ? patch.openai.apiKey : current.openai.apiKey,
      model: patch.openai?.model !== undefined && patch.openai.model !== "" ? patch.openai.model : current.openai.model,
    },
    gemini: {
      apiKey: patch.gemini?.apiKey !== undefined && patch.gemini.apiKey !== "" ? patch.gemini.apiKey : current.gemini.apiKey,
      model: patch.gemini?.model !== undefined && patch.gemini.model !== "" ? patch.gemini.model : current.gemini.model,
    },
  };
  cached = next;
  atomicWriteFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2));
  return next;
}

/** Public view of the settings — API keys are replaced with a boolean flag. */
export function toPublic(s: AiSettings): AiSettingsPublic {
  const providers: AiProviderInfo[] = [
    {
      id: "internal",
      name: "Internal (offline)",
      description: "Built-in local analysis, no API key required.",
      requiresKey: false,
      configured: true,
      defaultModel: "internal",
      supportsStreaming: true,
    },
    {
      id: "openai",
      name: "OpenAI-compatible",
      description: "OpenAI, Ollama, LM Studio, vLLM, ...",
      requiresKey: true,
      configured: s.openai.apiKey !== "",
      defaultModel: s.openai.model,
      supportsStreaming: true,
    },
    {
      id: "gemini",
      name: "Google Gemini",
      description: "Google Generative Language API",
      requiresKey: true,
      configured: s.gemini.apiKey !== "",
      defaultModel: s.gemini.model,
      supportsStreaming: true,
    },
  ];
  return {
    activeProvider: s.activeProvider,
    openai: { baseUrl: s.openai.baseUrl, model: s.openai.model, apiKeySet: s.openai.apiKey !== "" },
    gemini: { model: s.gemini.model, apiKeySet: s.gemini.apiKey !== "" },
    providers,
  };
}
