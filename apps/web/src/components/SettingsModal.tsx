import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type {
  AiBrowserConfig,
  AiBrowserStatus,
  AiProviderId,
  AiProviderInfo,
  AiSettings,
  AiSettingsPublic,
  AiTestResult,
} from "@cvgood/shared";
import { Icon, type IconName } from "@cvgood/ui";
import Modal from "./Modal";
import BundleDialog from "./BundleDialog";
import { useI18n } from "../i18n";
import { useStore } from "../store/useStore";
import {
  getBrowserStatus,
  installBrowserChromium,
  openBrowserForSignIn,
  testAiConnection,
} from "../api/client";

type Tab = "providers" | "cloud" | "license";

interface ProviderFormEntry {
  baseUrl: string;
  apiKey: string;
  model: string;
}

type ProviderForm = Partial<Record<AiProviderId, ProviderFormEntry>>;

interface BrowserForm {
  chatUrl: string;
  automation: boolean;
  background: boolean;
  includeImage: boolean;
  autoOpen: boolean;
  executablePath: string;
}

const EMPTY_ENTRY: ProviderFormEntry = { baseUrl: "", apiKey: "", model: "" };
const DEFAULT_BROWSER_URL = "https://gemini.google.com/app";
const DEFAULT_BROWSER: BrowserForm = {
  chatUrl: DEFAULT_BROWSER_URL,
  automation: true,
  background: true,
  includeImage: true,
  autoOpen: false,
  executablePath: "",
};

const CATEGORY_ORDER: readonly { key: "internal" | "hosted" | "local" | "browser"; label: string }[] = [
  { key: "internal", label: "Built-in" },
  { key: "hosted", label: "Hosted APIs" },
  { key: "local", label: "Local / custom" },
  { key: "browser", label: "Browser" },
];

const PROVIDER_ICONS: Partial<Record<AiProviderId, IconName>> = {
  internal: "settings",
  deepseek: "sparkles",
  gemini: "globe",
  openai: "hexagon",
  anthropic: "book",
  openrouter: "shuffle",
  groq: "zap",
  mistral: "wind",
  xai: "x",
  ollama: "monitor",
  lmstudio: "sliders",
  custom: "box",
  browser: "globe",
};

const PROVIDER_LINKS: Partial<Record<AiProviderId, { title: string; url: string }>> = {
  deepseek: { title: "Get a DeepSeek API key", url: "https://platform.deepseek.com/api_keys" },
  gemini: { title: "Get a Gemini API key", url: "https://aistudio.google.com/app/apikey" },
  openai: { title: "Get an OpenAI API key", url: "https://platform.openai.com/api-keys" },
  anthropic: { title: "Get an Anthropic API key", url: "https://console.anthropic.com/settings/keys" },
  openrouter: { title: "Get an OpenRouter API key", url: "https://openrouter.ai/keys" },
  groq: { title: "Get a Groq API key", url: "https://console.groq.com/keys" },
  mistral: { title: "Get a Mistral API key", url: "https://console.mistral.ai/api-keys" },
  xai: { title: "Get an xAI API key", url: "https://console.x.ai" },
  ollama: { title: "Install Ollama", url: "https://ollama.com/download" },
  lmstudio: { title: "Download LM Studio", url: "https://lmstudio.ai" },
};

function providerCategory(p: AiProviderInfo): "internal" | "hosted" | "local" | "browser" {
  if (p.category) return p.category;
  if (p.id === "internal") return "internal";
  if (p.id === "browser") return "browser";
  if (p.id === "ollama" || p.id === "lmstudio" || p.id === "custom") return "local";
  return "hosted";
}

function browserFormFromPublic(cfg?: AiBrowserConfig): BrowserForm {
  return {
    chatUrl: cfg?.chatUrl?.trim() ? cfg.chatUrl : DEFAULT_BROWSER_URL,
    automation: cfg?.automation ?? DEFAULT_BROWSER.automation,
    background: cfg?.background ?? DEFAULT_BROWSER.background,
    includeImage: cfg?.includeImage ?? DEFAULT_BROWSER.includeImage,
    autoOpen: cfg?.autoOpen ?? DEFAULT_BROWSER.autoOpen,
    executablePath: cfg?.executablePath ?? "",
  };
}

/** Build editable form state from the public settings (empty apiKey = keep existing). */
function formFromPublic(pub: AiSettingsPublic): ProviderForm {
  const form: ProviderForm = {};
  for (const p of pub.providers) {
    const cfg = pub.providerConfigs?.[p.id];
    let baseUrl = cfg?.baseUrl || (p.localOrCustom ? p.defaultBaseUrl ?? "" : "");
    let model = cfg?.model || p.defaultModel;
    if (p.id === "openai" && !cfg) {
      baseUrl = pub.openai.baseUrl;
      model = pub.openai.model;
    }
    if (p.id === "gemini" && !cfg) model = pub.gemini.model;
    form[p.id] = { baseUrl, apiKey: "", model };
  }
  return form;
}

/** Settings modal — AI provider configuration (Interviews Assistant layout) + cloud push/pull. */
export default function SettingsModal({ currentProjectId }: { currentProjectId?: string | null }) {
  const navigate = useNavigate();
  const closeSettings = useStore((s) => s.closeSettings);
  const aiSettings = useStore((s) => s.aiSettings);
  const loadAiSettings = useStore((s) => s.loadAiSettings);
  const saveAiSettings = useStore((s) => s.saveAiSettings);
  const cloudStatus = useStore((s) => s.cloudStatus);
  const loadCloudStatus = useStore((s) => s.loadCloudStatus);
  const cloudPush = useStore((s) => s.cloudPush);
  const cloudPull = useStore((s) => s.cloudPull);
  const license = useStore((s) => s.license);
  const loadLicense = useStore((s) => s.loadLicense);
  const deactivateLicense = useStore((s) => s.deactivateLicense);
  const retryLicense = useStore((s) => s.retryLicense);

  const requestedTab = useStore((s) => s.settingsTab);
  const [tab, setTab] = useState<Tab>(requestedTab ?? "providers");
  const [bundleOpen, setBundleOpen] = useState(false);
  /* Opening Settings with a requested tab (e.g. from the bundle dialog) follows it. */
  useEffect(() => {
    if (requestedTab) setTab(requestedTab);
  }, [requestedTab]);
  const { t } = useI18n();
  const [active, setActive] = useState<AiProviderId>("internal");
  const [form, setForm] = useState<ProviderForm>({});
  const [browser, setBrowser] = useState<BrowserForm>(DEFAULT_BROWSER);
  const [customSystemPrompt, setCustomSystemPrompt] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<AiTestResult | null>(null);
  const [browserBusy, setBrowserBusy] = useState(false);
  const [browserNote, setBrowserNote] = useState<string | null>(null);
  const [browserStatus, setBrowserStatus] = useState<AiBrowserStatus | null>(null);
  const [browserInstalling, setBrowserInstalling] = useState(false);
  const [browserInstallLog, setBrowserInstallLog] = useState("");

  useEffect(() => {
    void loadAiSettings();
    void loadCloudStatus();
    void loadLicense();
  }, [loadAiSettings, loadCloudStatus, loadLicense]);

  /* Sync local form state with freshly loaded settings. */
  useEffect(() => {
    if (aiSettings) {
      setActive(aiSettings.activeProvider);
      setForm(formFromPublic(aiSettings));
      setBrowser(browserFormFromPublic(aiSettings.browser));
      setCustomSystemPrompt(aiSettings.customSystemPrompt ?? "");
    }
  }, [aiSettings]);

  const setField = (id: AiProviderId, field: keyof ProviderFormEntry, value: string) => {
    setForm((f) => ({ ...f, [id]: { ...(f[id] ?? EMPTY_ENTRY), [field]: value } }));
    setTestResult(null);
  };

  const refreshBrowserStatus = async () => {
    try {
      setBrowserStatus(await getBrowserStatus());
    } catch {
      setBrowserStatus(null);
    }
  };

  /* Probe which Chromium Browser (Gemini web) mode will drive. */
  useEffect(() => {
    if (active !== "browser") return;
    void refreshBrowserStatus();
  }, [active]);

  const setBrowserField = <K extends keyof BrowserForm>(field: K, value: BrowserForm[K]) => {
    setBrowser((b) => ({ ...b, [field]: value }));
    setTestResult(null);
    setBrowserNote(null);
  };

  const buildSettings = (): AiSettings => {
    const providers: NonNullable<AiSettings["providers"]> = {};
    for (const [id, entry] of Object.entries(form)) {
      providers[id as AiProviderId] = {
        baseUrl: entry?.baseUrl ?? "",
        apiKey: entry?.apiKey ?? "",
        model: entry?.model ?? "",
      };
    }
    const openai = providers.openai ?? { baseUrl: "", apiKey: "", model: "" };
    const gemini = providers.gemini ?? { apiKey: "", model: "" };
    return {
      activeProvider: active,
      openai: { baseUrl: openai.baseUrl ?? "", apiKey: openai.apiKey ?? "", model: openai.model ?? "" },
      gemini: { apiKey: gemini.apiKey ?? "", model: gemini.model ?? "" },
      providers,
      browser: { ...browser },
      customSystemPrompt,
    };
  };

  const onSave = async () => {
    setSaving(true);
    try {
      await saveAiSettings(buildSettings());
      if (active === "browser") await refreshBrowserStatus();
    } finally {
      setSaving(false);
    }
  };

  const onTest = async (provider: AiProviderId = active) => {
    setTesting(true);
    setTestResult(null);
    try {
      // Save first so the round-trip tests the values currently in the form.
      await saveAiSettings(buildSettings());
      const result = await testAiConnection({ provider, model: form[provider]?.model });
      setTestResult(result);
    } catch (err) {
      setTestResult({
        ok: false,
        error: err instanceof Error ? err.message : "Test failed",
        provider,
      });
    } finally {
      setTesting(false);
    }
  };

  const onOpenSignIn = async () => {
    setBrowserBusy(true);
    setBrowserNote(null);
    try {
      await saveAiSettings(buildSettings());
      const result = await openBrowserForSignIn();
      setBrowserNote(result.ok ? result.message ?? "Browser opened." : result.error ?? "Could not open the browser.");
    } catch (err) {
      setBrowserNote(err instanceof Error ? err.message : "Could not open the browser.");
    } finally {
      setBrowserBusy(false);
    }
  };

  const onInstallChromium = async () => {
    setBrowserInstalling(true);
    setBrowserNote(null);
    setBrowserInstallLog("");
    try {
      await saveAiSettings(buildSettings());
      const result = await installBrowserChromium();
      if (result.status) setBrowserStatus(result.status);
      else await refreshBrowserStatus();
      if (result.ok) {
        setBrowserNote(result.message ?? "Chromium installed.");
      } else {
        setBrowserNote(result.error ?? "Chromium installation failed.");
        if (result.logTail) setBrowserInstallLog(result.logTail);
      }
    } catch (err) {
      setBrowserNote(err instanceof Error ? err.message : "Chromium installation failed.");
    } finally {
      setBrowserInstalling(false);
    }
  };

  const onPull = async (key: string) => {
    const meta = await cloudPull(key);
    if (meta) navigate(`/project/${meta.id}`);
  };

  const providers = aiSettings?.providers ?? [];
  const selected = providers.find((p) => p.id === active) ?? null;
  const selectedEntry = form[active] ?? EMPTY_ENTRY;
  const selectedCfgPublic = aiSettings?.providerConfigs?.[active];
  const selectedKeySet =
    selectedCfgPublic?.apiKeySet ??
    (active === "openai" ? aiSettings?.openai.apiKeySet : active === "gemini" ? aiSettings?.gemini.apiKeySet : false);
  const selectedLink = PROVIDER_LINKS[active];

  return (
    <Modal title={t("settings.title")} onClose={closeSettings} wide>
      <div className="tabs">
        <button className={`tab ${tab === "providers" ? "tab-active" : ""}`} onClick={() => setTab("providers")}>
          {t("settings.tab-model-ai")}
        </button>
        <button className={`tab ${tab === "cloud" ? "tab-active" : ""}`} onClick={() => setTab("cloud")}>
          {t("settings.tab-cloud")}
        </button>
        <button className={`tab ${tab === "license" ? "tab-active" : ""}`} onClick={() => setTab("license")}>
          {t("settings.tab-license")}
        </button>
      </div>

      {tab === "providers" && (
        <div className="settings-providers">
          <section className="provider-section">
            <label className="field">
              <span>{t("settings.provider")}</span>
              <select
                className="provider-picker"
                value={active}
                aria-label="Provider"
                onChange={(e) => {
                  setActive(e.target.value as AiProviderId);
                  setTestResult(null);
                  setBrowserNote(null);
                }}
              >
                {CATEGORY_ORDER.map(({ key, label }) => {
                  const items = providers.filter((p) => providerCategory(p) === key);
                  if (items.length === 0) return null;
                  return (
                    <optgroup key={key} label={label}>
                      {items.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.id === "browser" ? `${p.name} — free, no API key` : p.name}
                        </option>
                      ))}
                    </optgroup>
                  );
                })}
              </select>
            </label>

            {selected && (
              <div className="provider-card provider-card-selected">
                <div className="provider-summary">
                  <span className="provider-icon" aria-hidden="true">
                    <Icon name={PROVIDER_ICONS[selected.id] ?? "box"} size={18} />
                  </span>
                  <div>
                    <div className="provider-summary-name">
                      {selected.name}
                      {selected.isBrowser && <span className="badge badge-muted">free · no API key</span>}
                      {selected.localOrCustom && <span className="badge badge-muted">local</span>}
                      {!selected.configured && <span className="badge badge-muted">not configured</span>}
                    </div>
                    <p className="provider-desc">{selected.description}</p>
                    {selected.setupHint && <p className="provider-hint muted">{selected.setupHint}</p>}
                  </div>
                </div>

                {selected.id === "browser" ? (
                  <div className="browser-settings">
                    <label className="field">
                      <span>{t("settings.chat-url")}</span>
                      <div className="browser-url-row">
                        <input
                          type="text"
                          value={browser.chatUrl}
                          placeholder={DEFAULT_BROWSER_URL}
                          aria-label="Chat URL"
                          onChange={(e) => setBrowserField("chatUrl", e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn btn-sm"
                          title={`Restore the default Gemini chat URL: ${DEFAULT_BROWSER_URL}`}
                          disabled={browser.chatUrl.trim() === DEFAULT_BROWSER_URL}
                          onClick={() => setBrowserField("chatUrl", DEFAULT_BROWSER_URL)}
                        >
                          Reset
                        </button>
                      </div>
                    </label>

                    <label className="toggle">
                      <input
                        type="checkbox"
                        checked={browser.automation}
                        onChange={(e) => setBrowserField("automation", e.target.checked)}
                      />
                      Automate Gemini web in the background
                    </label>

                    {browser.automation ? (
                      <>
                        <div className="browser-status-row">
                          <span
                            className={`browser-status ${browserStatus?.available ? "browser-status-ok" : "browser-status-missing"}`}
                            role="status"
                          >
                            <Icon name={browserStatus?.available ? "check" : "alert"} size={14} />
                            {browserStatus?.available
                              ? `${browserStatus.name ?? "Chromium"} ready${browserStatus.managed ? " (managed)" : ""}`
                              : "No Chromium-based browser found"}
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void onInstallChromium()}
                            disabled={browserInstalling || testing || browserBusy}
                            title="Download the Playwright-managed Chromium used by browser automation"
                          >
                            {browserInstalling ? "Installing Chromium…" : "Install Chromium"}
                          </button>
                        </div>
                        {browserStatus?.available && browserStatus.path && (
                          <p className="muted browser-status-path" title={browserStatus.path}>
                            {browserStatus.path}
                          </p>
                        )}
                        {browserInstalling && (
                          <p className="muted provider-hint">
                            Downloading Chromium via Playwright (roughly 150 MB). This can take a few minutes…
                          </p>
                        )}
                        {browserInstallLog && (
                          <pre className="browser-install-log">{browserInstallLog}</pre>
                        )}

                        <div className="browser-actions">
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void onTest("browser")}
                            disabled={testing || browserBusy || browserInstalling}
                          >
                            {testing ? "Testing…" : "Test browser"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void onOpenSignIn()}
                            disabled={browserBusy || testing || browserInstalling}
                          >
                            {browserBusy ? "Opening…" : "Open to sign in"}
                          </button>
                        </div>
                        <details className="browser-advanced">
                          <summary>{t("settings.advanced-browser")}</summary>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={browser.background}
                              onChange={(e) => setBrowserField("background", e.target.checked)}
                            />
                            Keep the browser window offscreen
                          </label>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={browser.includeImage}
                              onChange={(e) => setBrowserField("includeImage", e.target.checked)}
                            />
                            Attach images when available
                          </label>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={browser.autoOpen}
                              onChange={(e) => setBrowserField("autoOpen", e.target.checked)}
                            />
                            Open the chat if automation falls back
                          </label>
                          <label className="field">
                            <span>{t("settings.custom-chromium")}</span>
                            <input
                              type="text"
                              value={browser.executablePath}
                              placeholder="e.g. /Applications/Google Chrome.app"
                              onChange={(e) => setBrowserField("executablePath", e.target.value)}
                            />
                          </label>
                        </details>
                      </>
                    ) : (
                      <p className="muted provider-hint">
                        Manual mode cannot return answers to CV Plus. Enable background automation or use an API provider.
                      </p>
                    )}

                    {browserNote && (
                      <p className="test-result test-ok" role="status">
                        {browserNote}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="provider-fields">
                    {(selected.requiresKey || selected.id === "custom") && (
                      <label className="field">
                        <span>{selected.apiKeyLabel ?? "API key"}</span>
                        <input
                          type="password"
                          value={selectedEntry.apiKey}
                          placeholder={selectedKeySet ? "•••• (leave empty to keep key)" : selected.requiresKey ? "Paste your API key" : "optional"}
                          autoComplete="off"
                          onChange={(e) => setField(selected.id, "apiKey", e.target.value)}
                        />
                      </label>
                    )}

                    <label className="field">
                      <span>{t("settings.model")}</span>
                      <div className="provider-model-row">
                        <input
                          type="text"
                          value={selectedEntry.model}
                          placeholder={selected.defaultModel}
                          aria-label="Model"
                          onChange={(e) => setField(selected.id, "model", e.target.value)}
                        />
                        {(selected.suggestedModels ?? []).length > 0 && (
                          <select
                            className="provider-model-menu"
                            aria-label="Suggested models"
                            value={
                              (selected.suggestedModels ?? []).includes(selectedEntry.model) ? selectedEntry.model : ""
                            }
                            onChange={(e) => {
                              if (e.target.value) setField(selected.id, "model", e.target.value);
                            }}
                          >
                            <option value="">{t("settings.suggested-models")}</option>
                            {(selected.suggestedModels ?? []).map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </label>

                    {selected.localOrCustom && (
                      <label className="field">
                        <span>{t("settings.base-url")}</span>
                        <input
                          type="text"
                          value={selectedEntry.baseUrl}
                          placeholder={selected.defaultBaseUrl ?? ""}
                          aria-label="Base URL"
                          onChange={(e) => setField(selected.id, "baseUrl", e.target.value)}
                        />
                        <span className="muted provider-default-url">
                          Default: {selected.defaultBaseUrl ?? "none"}
                        </span>
                      </label>
                    )}

                    {(selected.suggestedModels ?? []).length > 0 && (
                      <div className="model-chips" aria-label={`Suggested models for ${selected.name}`}>
                        {(selected.suggestedModels ?? []).map((m) => (
                          <button
                            key={m}
                            type="button"
                            className={`chip ${selectedEntry.model === m ? "chip-active" : ""}`}
                            onClick={() => setField(selected.id, "model", m)}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    )}

                    {selectedLink && (
                      <a className="provider-link" href={selectedLink.url} target="_blank" rel="noreferrer">
                        {selectedLink.title}
                      </a>
                    )}

                    <div className="provider-test-row">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void onTest(selected.id)}
                        disabled={testing || saving}
                        title="Save the settings and send a short test request to this provider"
                      >
                        {testing ? "Testing…" : "Test connection"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {testResult && (
              <p className={`test-result ${testResult.ok ? "test-ok" : "test-fail"}`} role="status">
                {testResult.ok
                  ? `Connection OK${testResult.reply ? ` — ${testResult.reply}` : ""}`
                  : `Connection failed — ${testResult.error ?? "unknown error"}`}
              </p>
            )}
          </section>

          <section className="system-prompt-section">
            <h3 className="section-title">{t("settings.system-prompt")}</h3>
            <p className="muted">
              Sent with every chat request for hosted, local and browser providers. Leave empty to use the built-in
              assistant prompt.
            </p>
            <textarea
              rows={5}
              value={customSystemPrompt}
              placeholder={aiSettings?.defaultSystemPrompt ?? "Built-in document-assistant prompt"}
              aria-label="Custom system prompt"
              onChange={(e) => setCustomSystemPrompt(e.target.value)}
            />
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setCustomSystemPrompt("")}
                disabled={!customSystemPrompt}
              >
                {t("settings.reset-default")}
              </button>
            </div>
          </section>

          <div className="modal-actions">
            <button className="btn btn-primary" onClick={() => void onSave()} disabled={saving || !aiSettings}>
              {saving ? t("common.saving") : t("common.save")}
            </button>
          </div>
          {!aiSettings && <p className="muted">{t("settings.loading")}</p>}
          {aiSettings && (
            <p className="muted">
              {t("settings.keys-note")}
            </p>
          )}
        </div>
      )}

      {tab === "cloud" && (
        <div className="settings-cloud">
          <div className="cloud-status">
            {cloudStatus ? (
              <>
                <p>
                  <strong>{t("settings.cloud-provider")}</strong> {cloudStatus.provider}
                </p>
                <p>
                  <strong>{t("settings.cloud-location")}</strong> {cloudStatus.location}
                </p>
              </>
            ) : (
              <p className="muted">{t("settings.loading-cloud")}</p>
            )}
          </div>

          <div className="modal-actions">
            <button
              className="btn"
              onClick={() => currentProjectId && void cloudPush(currentProjectId)}
              disabled={!currentProjectId}
              title={currentProjectId ? t("settings.push-current-title") : t("settings.push-open-first")}
            >
              <Icon name="cloud" size={14} />
              {t("settings.push-current")}
            </button>
            <button className="btn" onClick={() => setBundleOpen(true)} title={t("bundle.toolbar-title")}>
              <Icon name="download" size={14} />
              {t("bundle.toolbar-btn")}
            </button>
          </div>

          <h3 className="section-title">{t("settings.cloud-items")}</h3>
          {(cloudStatus?.items ?? []).length === 0 ? (
            <p className="empty-hint">{t("settings.cloud-empty")}</p>
          ) : (
            <ul className="cloud-list">
              {cloudStatus?.items.map((item) => (
                <li key={item.key} className="cloud-item">
                  <div className="cloud-item-info">
                    <span className="cloud-item-name">{item.name}</span>
                    <span className="muted">
                      {(item.size / 1024).toFixed(1)} KB · {new Date(item.updatedAt).toLocaleString()}
                    </span>
                  </div>
                  <button className="btn btn-sm" onClick={() => void onPull(item.key)} title={t("settings.pull-title", { name: item.name })}>
                    {t("settings.pull")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {tab === "license" && (
        <div className="settings-license">
          {license?.gated ? (
            <>
              <p className="license-status-row">
                {license.isLicensed ? (
                  <span className="license-status license-status-ok" role="status">
                    <Icon name="check" size={16} />
                    <span>{t("settings.license-active")}</span>
                  </span>
                ) : (
                  <span className="license-status license-status-error" role="alert">
                    <Icon name="alert" size={16} />
                    <span>{license.reason || t("settings.no-license")}</span>
                  </span>
                )}
              </p>
              {license.license && (
                <dl className="license-details">
                  {license.license.productName && (
                    <>
                      <dt>{t("settings.product")}</dt>
                      <dd>{license.license.productName}</dd>
                    </>
                  )}
                  {license.license.planName && (
                    <>
                      <dt>{t("settings.plan")}</dt>
                      <dd>{license.license.planName}</dd>
                    </>
                  )}
                  {license.license.keyHint && (
                    <>
                      <dt>{t("settings.license-key")}</dt>
                      <dd>•••• {license.license.keyHint}</dd>
                    </>
                  )}
                  {typeof license.license.expiresAt === "number" && license.license.expiresAt > 0 && (
                    <>
                      <dt>{t("settings.expires")}</dt>
                      <dd>{new Date(license.license.expiresAt).toLocaleString()}</dd>
                    </>
                  )}
                </dl>
              )}
              {license.keyPersisted === false && (
                <p className="license-note muted">
                  {t("license.memory-only")}
                </p>
              )}
              <div className="modal-actions">
                {license.isLicensed ? (
                  <button className="btn" onClick={() => void deactivateLicense()}>
                    {t("settings.deactivate")}
                  </button>
                ) : (
                  <button className="btn btn-primary" onClick={() => void retryLicense()}>
                    {t("settings.retry-license")}
                  </button>
                )}
              </div>
            </>
          ) : (
            <p className="muted">{t("settings.not-gated")}</p>
          )}
          <div className="license-links">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                window.cvplus?.licenseOpen
                  ? void window.cvplus.licenseOpen("purchase")
                  : window.open(license?.purchaseUrl ?? "#", "_blank", "noopener")
              }
            >
              Buy a license
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                window.cvplus?.licenseOpen
                  ? void window.cvplus.licenseOpen("portal")
                  : window.open(license?.portalUrl ?? "#", "_blank", "noopener")
              }
            >
              License portal
            </button>
          </div>
          {license?.serverUrl && <p className="license-server muted">License server: {license.serverUrl}</p>}
        </div>
      )}
      {bundleOpen && (
        <BundleDialog onClose={() => setBundleOpen(false)} onOpenCloudSettings={() => setTab("cloud")} />
      )}
    </Modal>
  );
}
