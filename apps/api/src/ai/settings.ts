import fs from "node:fs";
import path from "node:path";
import type {
  AiBrowserConfig,
  AiProviderConfig,
  AiProviderConfigPublic,
  AiProviderId,
  AiProviderInfo,
  AiSettings,
  AiSettingsPublic,
} from "@cvgood/shared";
import { DATA_DIR } from "../config";
import {
  AI_PROVIDER_IDS,
  DEFAULT_BROWSER_CHAT_URL,
  DEFAULT_SYSTEM_PROMPT,
  PROVIDER_META,
  envPrefix,
  isAiProviderId,
} from "./providerMeta";

const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");

interface ProviderSecrets {
  baseUrl: string;
  apiKey: string;
  model: string;
}

type ProviderMap = Record<AiProviderId, ProviderSecrets>;

export interface BrowserSettings {
  chatUrl: string;
  automation: boolean;
  background: boolean;
  includeImage: boolean;
  autoOpen: boolean;
  executablePath: string;
}

/** Internal settings shape used by the provider clients. */
export interface InternalAiSettings extends AiSettings {
  providers: Partial<Record<AiProviderId, ProviderSecrets>>;
  browser: BrowserSettings;
  customSystemPrompt?: string;
}

export function defaultBrowserSettings(): BrowserSettings {
  return {
    chatUrl: DEFAULT_BROWSER_CHAT_URL,
    automation: true,
    background: true,
    includeImage: true,
    autoOpen: false,
    executablePath: "",
  };
}

function sanitizeBrowser(input: Partial<AiBrowserConfig> | undefined, base: BrowserSettings): BrowserSettings {
  if (!input || typeof input !== "object") return base;
  return {
    chatUrl: typeof input.chatUrl === "string" && input.chatUrl.trim() ? input.chatUrl.trim() : base.chatUrl,
    automation: typeof input.automation === "boolean" ? input.automation : base.automation,
    background: typeof input.background === "boolean" ? input.background : base.background,
    includeImage: typeof input.includeImage === "boolean" ? input.includeImage : base.includeImage,
    autoOpen: typeof input.autoOpen === "boolean" ? input.autoOpen : base.autoOpen,
    executablePath: typeof input.executablePath === "string" ? input.executablePath.trim() : base.executablePath,
  };
}

function defaultsFor(id: AiProviderId): ProviderSecrets {
  const meta = PROVIDER_META[id];
  const prefix = envPrefix(id);
  return {
    baseUrl: process.env[`${prefix}_BASE_URL`] ?? meta.defaultBaseUrl ?? "",
    apiKey: process.env[`${prefix}_API_KEY`] ?? "",
    model: process.env[`${prefix}_MODEL`] ?? meta.defaultModel,
  };
}

function defaults(): ProviderMap {
  const map = {} as ProviderMap;
  for (const id of AI_PROVIDER_IDS) map[id] = defaultsFor(id);
  return map;
}

export interface SettingsPatch {
  activeProvider?: AiProviderId;
  openai?: { baseUrl?: string; apiKey?: string; model?: string };
  gemini?: { apiKey?: string; model?: string };
  providers?: Partial<Record<AiProviderId, AiProviderConfig>>;
  browser?: AiBrowserConfig;
  customSystemPrompt?: string;
}

let cached: InternalAiSettings | null = null;

function sanitizeProvider(id: AiProviderId, input: Partial<ProviderSecrets> | undefined, base: ProviderSecrets): ProviderSecrets {
  const meta = PROVIDER_META[id];
  const baseUrl = input?.baseUrl !== undefined && input.baseUrl !== "" ? input.baseUrl : base.baseUrl;
  const apiKey = input?.apiKey !== undefined && input.apiKey !== "" ? input.apiKey : base.apiKey;
  const model = input?.model !== undefined && input.model !== "" ? input.model : base.model || meta.defaultModel;
  return { baseUrl, apiKey, model };
}

function toInternal(
  map: ProviderMap,
  activeProvider: AiProviderId,
  customSystemPrompt: string,
  browser: BrowserSettings,
): InternalAiSettings {
  return {
    activeProvider,
    // Legacy top-level mirrors (backward compatibility with older clients).
    openai: { baseUrl: map.openai.baseUrl, apiKey: map.openai.apiKey, model: map.openai.model },
    gemini: { apiKey: map.gemini.apiKey, model: map.gemini.model },
    providers: map,
    browser,
    customSystemPrompt,
  };
}

export function loadSettings(): InternalAiSettings {
  if (cached) return cached;
  const baseMap = defaults();
  let activeProvider: AiProviderId = "internal";
  let customSystemPrompt = "";
  let browser = defaultBrowserSettings();
  try {
    const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")) as Partial<AiSettings>;
    if (isAiProviderId(raw.activeProvider)) activeProvider = raw.activeProvider;
    customSystemPrompt = typeof raw.customSystemPrompt === "string" ? raw.customSystemPrompt : "";
    browser = sanitizeBrowser(raw.browser, browser);

    // Legacy top-level entries first, then the extended providers map.
    if (raw.openai) {
      baseMap.openai = sanitizeProvider("openai", raw.openai, baseMap.openai);
    }
    if (raw.gemini) {
      baseMap.gemini = sanitizeProvider("gemini", raw.gemini, baseMap.gemini);
    }
    if (raw.providers && typeof raw.providers === "object") {
      for (const id of AI_PROVIDER_IDS) {
        const entry = raw.providers[id];
        if (entry && typeof entry === "object") {
          baseMap[id] = sanitizeProvider(id, entry, id === "openai" ? baseMap.openai : id === "gemini" ? baseMap.gemini : baseMap[id]);
        }
      }
    }
  } catch {
    // missing or corrupt settings file — use defaults
  }
  cached = toInternal(baseMap, activeProvider, customSystemPrompt, browser);
  return cached;
}

/**
 * Persist settings. An empty `apiKey` string means "keep the existing key".
 * Falls back to env/defaults for missing fields.
 */
export function updateSettings(patch: SettingsPatch): InternalAiSettings {
  const current = loadSettings();
  const currentMap = current.providers as ProviderMap;
  const nextMap = {} as ProviderMap;
  for (const id of AI_PROVIDER_IDS) {
    let entry: Partial<ProviderSecrets> | undefined = patch.providers?.[id];
    if (id === "openai" && patch.openai) entry = { ...patch.openai, ...(entry ?? {}) };
    if (id === "gemini" && patch.gemini) entry = { ...patch.gemini, ...(entry ?? {}) };
    nextMap[id] = sanitizeProvider(id, entry, currentMap[id] ?? defaultsFor(id));
  }
  const activeProvider: AiProviderId = isAiProviderId(patch.activeProvider)
    ? patch.activeProvider
    : current.activeProvider;
  const customSystemPrompt =
    patch.customSystemPrompt !== undefined ? patch.customSystemPrompt : (current.customSystemPrompt ?? "");
  const browser = sanitizeBrowser(patch.browser, current.browser ?? defaultBrowserSettings());

  const next = toInternal(nextMap, activeProvider, customSystemPrompt, browser);
  // Ensure the legacy mirror fields stay in sync when reading old files.
  next.openai = { baseUrl: nextMap.openai.baseUrl, apiKey: nextMap.openai.apiKey, model: nextMap.openai.model };
  next.gemini = { apiKey: nextMap.gemini.apiKey, model: nextMap.gemini.model };
  cached = next;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(
    SETTINGS_FILE,
    JSON.stringify(
      {
        activeProvider: next.activeProvider,
        openai: next.openai,
        gemini: next.gemini,
        providers: nextMap,
        browser: next.browser,
        customSystemPrompt: next.customSystemPrompt ?? "",
      },
      null,
      2,
    ),
  );
  return next;
}

/** Resolved configuration for a single provider. */
export function configFor(settings: AiSettings, id: AiProviderId): ProviderSecrets {
  const providers = (settings as InternalAiSettings).providers;
  const meta = PROVIDER_META[id];
  if (providers?.[id]) {
    const cfg = providers[id] as ProviderSecrets;
    return {
      baseUrl: cfg.baseUrl || meta.defaultBaseUrl || "",
      apiKey: cfg.apiKey || "",
      model: cfg.model || meta.defaultModel,
    };
  }
  if (id === "openai") return { ...settings.openai };
  if (id === "gemini") return { baseUrl: "", apiKey: settings.gemini.apiKey, model: settings.gemini.model };
  return { baseUrl: meta.defaultBaseUrl ?? "", apiKey: "", model: meta.defaultModel };
}

/** Public view of the settings — API keys are replaced with a boolean flag. */
export function toPublic(s: AiSettings): AiSettingsPublic {
  const internal = s as InternalAiSettings;
  const providers: AiProviderInfo[] = AI_PROVIDER_IDS.map((id) => {
    const meta = PROVIDER_META[id];
    const cfg = configFor(s, id);
    const configured = id === "internal" ? true : meta.requiresKey ? cfg.apiKey !== "" : true;
    return {
      id,
      name: meta.name,
      description: meta.description,
      requiresKey: meta.requiresKey,
      configured,
      defaultModel: meta.defaultModel,
      supportsStreaming: true,
      suggestedModels: meta.suggestedModels,
      defaultBaseUrl: meta.defaultBaseUrl,
      apiKeyLabel: meta.apiKeyLabel,
      setupHint: meta.setupHint,
      supportsImage: meta.supportsImage,
      localOrCustom: meta.localOrCustom,
      category: meta.category,
      isBrowser: id === "browser",
    };
  });

  const providerConfigs: Partial<Record<AiProviderId, AiProviderConfigPublic>> = {};
  for (const id of AI_PROVIDER_IDS) {
    const cfg = configFor(s, id);
    providerConfigs[id] = {
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      apiKeySet: cfg.apiKey !== "",
    };
  }
  const openai = configFor(s, "openai");
  const gemini = configFor(s, "gemini");
  return {
    activeProvider: s.activeProvider,
    openai: { baseUrl: openai.baseUrl, model: openai.model, apiKeySet: openai.apiKey !== "" },
    gemini: { model: gemini.model, apiKeySet: gemini.apiKey !== "" },
    providers,
    providerConfigs,
    browser: internal.browser ?? defaultBrowserSettings(),
    customSystemPrompt: internal.customSystemPrompt ?? "",
    defaultSystemPrompt: DEFAULT_SYSTEM_PROMPT,
  };
}

/** Reset the in-memory cache (tests / settings import). */
export function clearSettingsCache(): void {
  cached = null;
}
