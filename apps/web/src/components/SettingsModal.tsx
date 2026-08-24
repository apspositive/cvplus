import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { AiProviderId, AiSettings, AiSettingsPublic } from "@cvgood/shared";
import Modal from "./Modal";
import { useStore } from "../store/useStore";
import { t } from "../i18n";

type Tab = "providers" | "cloud";

interface ProviderForm {
  openai: { baseUrl: string; apiKey: string; model: string };
  gemini: { apiKey: string; model: string };
}

function emptyForm(): ProviderForm {
  return {
    openai: { baseUrl: "", apiKey: "", model: "" },
    gemini: { apiKey: "", model: "" },
  };
}

function formFromPublic(pub: AiSettingsPublic): ProviderForm {
  return {
    openai: { baseUrl: pub.openai.baseUrl, apiKey: "", model: pub.openai.model },
    gemini: { apiKey: "", model: pub.gemini.model },
  };
}

/** Settings modal — AI provider configuration + cloud push/pull. */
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
  const addToast = useStore((s) => s.addToast);

  const [tab, setTab] = useState<Tab>("providers");
  const [active, setActive] = useState<AiProviderId>("internal");
  const [form, setForm] = useState<ProviderForm>(emptyForm());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void loadAiSettings();
    void loadCloudStatus();
  }, [loadAiSettings, loadCloudStatus]);

  /* Sync local form state with freshly loaded settings. */
  useEffect(() => {
    if (aiSettings) {
      setActive(aiSettings.activeProvider);
      setForm(formFromPublic(aiSettings));
    }
  }, [aiSettings]);

  const onSave = async () => {
    setSaving(true);
    try {
      const settings: AiSettings = {
        activeProvider: active,
        openai: {
          baseUrl: form.openai.baseUrl,
          apiKey: form.openai.apiKey,
          model: form.openai.model,
        },
        gemini: { apiKey: form.gemini.apiKey, model: form.gemini.model },
      };
      await saveAiSettings(settings);
    } finally {
      setSaving(false);
    }
  };

  const onPull = async (key: string) => {
    const meta = await cloudPull(key);
    if (meta) navigate(`/project/${meta.id}`);
  };

  const provider = (id: AiProviderId) => aiSettings?.providers.find((p) => p.id === id);

  return (
    <Modal title={t("Settings")} onClose={closeSettings} wide>
      <div className="tabs">
        <button className={`tab ${tab === "providers" ? "tab-active" : ""}`} onClick={() => setTab("providers")}>
          {t("AI Providers")}
        </button>
        <button className={`tab ${tab === "cloud" ? "tab-active" : ""}`} onClick={() => setTab("cloud")}>
          {t("Cloud")}
        </button>
      </div>

      {tab === "providers" && (
        <div className="settings-providers">
          <div className="provider-list">
            {(aiSettings?.providers ?? []).map((p) => {
              const selected = active === p.id;
              return (
                <div key={p.id} className={`provider-card ${selected ? "provider-card-selected" : ""}`}>
                  <label className="provider-head">
                    <input
                      type="radio"
                      name="active-provider"
                      checked={selected}
                      onChange={() => setActive(p.id)}
                    />
                    <span className="provider-name">{p.name}</span>
                    {!p.configured && <span className="badge badge-muted">{t("not configured")}</span>}
                  </label>
                  <p className="provider-desc">{p.description}</p>

                  {p.id === "openai" && (
                    <div className="provider-fields">
                      <label className="field">
                        <span>{t("Base URL")}</span>
                        <input
                          type="text"
                          value={form.openai.baseUrl}
                          placeholder="https://api.openai.com/v1"
                          onChange={(e) => setForm((f) => ({ ...f, openai: { ...f.openai, baseUrl: e.target.value } }))}
                        />
                      </label>
                      <label className="field">
                        <span>{t("API key")}</span>
                        <input
                          type="password"
                          value={form.openai.apiKey}
                          placeholder={p.configured ? "••••" : "sk-…"}
                          autoComplete="off"
                          onChange={(e) => setForm((f) => ({ ...f, openai: { ...f.openai, apiKey: e.target.value } }))}
                        />
                      </label>
                      <label className="field">
                        <span>{t("Model")}</span>
                        <input
                          type="text"
                          value={form.openai.model}
                          placeholder="gpt-4o-mini"
                          onChange={(e) => setForm((f) => ({ ...f, openai: { ...f.openai, model: e.target.value } }))}
                        />
                      </label>
                    </div>
                  )}

                  {p.id === "gemini" && (
                    <div className="provider-fields">
                      <label className="field">
                        <span>{t("API key")}</span>
                        <input
                          type="password"
                          value={form.gemini.apiKey}
                          placeholder={p.configured ? "••••" : "AIza…"}
                          autoComplete="off"
                          onChange={(e) => setForm((f) => ({ ...f, gemini: { ...f.gemini, apiKey: e.target.value } }))}
                        />
                      </label>
                      <label className="field">
                        <span>{t("Model")}</span>
                        <input
                          type="text"
                          value={form.gemini.model}
                          placeholder="gemini-1.5-flash"
                          onChange={(e) => setForm((f) => ({ ...f, gemini: { ...f.gemini, model: e.target.value } }))}
                        />
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="modal-actions">
            <button className="btn btn-primary" onClick={() => void onSave()} disabled={saving || !aiSettings}>
              {saving ? t("Saving…") : t("Save")}
            </button>
          </div>
          {!aiSettings && <p className="muted">{t("Loading settings…")}</p>}
          {aiSettings && provider("internal") && (
            <p className="muted">
              {t(
                "Internal is built-in and works offline (no key). Leave an API key field empty to keep the existing key.",
              )}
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
                  <strong>{t("Provider:")}</strong> {cloudStatus.provider}
                </p>
                <p>
                  <strong>{t("Location:")}</strong> {cloudStatus.location}
                </p>
              </>
            ) : (
              <p className="muted">{t("Loading cloud status…")}</p>
            )}
          </div>

          <div className="modal-actions">
            <button
              className="btn"
              onClick={() => currentProjectId && void cloudPush(currentProjectId)}
              disabled={!currentProjectId}
              title={currentProjectId ? t("Push current project") : t("Open a project to push it")}
            >
              {t("☁ Push current project")}
            </button>
          </div>

          <h3 className="section-title">{t("Cloud items")}</h3>
          {(cloudStatus?.items ?? []).length === 0 ? (
            <p className="empty-hint">{t("Nothing in the cloud yet.")}</p>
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
                  <button
                    className="btn btn-sm"
                    onClick={() => void onPull(item.key)}
                    title={t('Pull "{name}" into a new project', { name: item.name })}
                  >
                    {t("Pull")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
}
