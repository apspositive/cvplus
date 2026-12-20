import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { AiProviderId, AiProviderInfo, AiSettings, AiSettingsPublic } from "@cvgood/shared";
import { Icon } from "@cvgood/ui";
import { useStore } from "../store/useStore";
import { formatOfPath } from "../api/client";
import { useI18n } from "../i18n";
import Modal from "./Modal";
import QuickSelectMenu from "./QuickSelectMenu";
import {
  AI_TOOLS,
  getPrompts,
  renderPrompt,
  resetPrompt,
  setPrompt,
  toolDescription,
  toolLabel,
  usePrompts,
  type AiToolId,
} from "../aiPrompts";

const PROVIDER_LABELS: Partial<Record<AiProviderId, string>> = {
  internal: "Internal (offline)",
  openai: "OpenAI API",
  gemini: "Google Gemini API",
};

function providerCategory(p: AiProviderInfo): "internal" | "hosted" | "local" | "browser" {
  if (p.category) return p.category;
  if (p.id === "internal") return "internal";
  if (p.id === "browser") return "browser";
  if (p.id === "ollama" || p.id === "lmstudio" || p.id === "custom") return "local";
  return "hosted";
}

const LANGUAGES = [
  "English",
  "Spanish",
  "French",
  "German",
  "Italian",
  "Portuguese",
  "Dutch",
  "Polish",
  "Czech",
  "Ukrainian",
  "Russian",
  "Turkish",
  "Arabic",
  "Hebrew",
  "Hindi",
  "Chinese (Simplified)",
  "Chinese (Traditional)",
  "Japanese",
  "Korean",
];
const DEFAULT_LANGUAGE = "English";


function providerLabel(p: AiProviderInfo): string {
  return p.name || PROVIDER_LABELS[p.id] || p.id;
}

/** Build a full AiSettings from the public view (empty apiKey = keep existing). */
function settingsFor(pub: AiSettingsPublic, activeProvider: AiProviderId): AiSettings {
  const providers: AiSettings["providers"] = {};
  for (const [id, cfg] of Object.entries(pub.providerConfigs ?? {})) {
    providers[id as AiProviderId] = { baseUrl: cfg.baseUrl, model: cfg.model, apiKey: "" };
  }
  if (!providers.openai) {
    providers.openai = { baseUrl: pub.openai.baseUrl, apiKey: "", model: pub.openai.model };
  }
  if (!providers.gemini) {
    providers.gemini = { apiKey: "", model: pub.gemini.model };
  }
  return {
    activeProvider,
    openai: { baseUrl: pub.openai.baseUrl, apiKey: "", model: pub.openai.model },
    gemini: { apiKey: "", model: pub.gemini.model },
    providers,
    browser: pub.browser,
    customSystemPrompt: pub.customSystemPrompt ?? "",
  };
}

/** Right panel: streaming chat with the AI assistant + prompt tools. */
export default function AssistantPanel({ width }: { width?: number | null }) {
  const aiSettings = useStore((s) => s.aiSettings);
  const loadAiSettings = useStore((s) => s.loadAiSettings);
  const saveAiSettings = useStore((s) => s.saveAiSettings);
  const messages = useStore((s) => s.messages);
  const streaming = useStore((s) => s.streaming);
  const sendMessage = useStore((s) => s.sendMessage);
  const stopStreaming = useStore((s) => s.stopStreaming);
  const openSettings = useStore((s) => s.openSettings);
  const matchFormat = useStore((s) => s.matchFormat);
  const setMatchFormat = useStore((s) => s.setMatchFormat);
  const { t } = useI18n();
  const saveResultAsVersion = useStore((s) => s.saveResultAsVersion);
  const newDocumentFromResult = useStore((s) => s.newDocumentFromResult);
  const requestConfirm = useStore((s) => s.requestConfirm);
  const current = useStore((s) => s.current);
  const currentFile = useStore((s) => s.currentFile);
  const templates = useStore((s) => s.templates);
  const loadTemplates = useStore((s) => s.loadTemplates);
  const openDocs = useStore((s) => s.openDocs);
  const activeDocId = useStore((s) => s.activeDocId);
  const navigate = useNavigate();

  const [draft, setDraft] = useState("");
  const [activeTool, setActiveTool] = useState<AiToolId | null>(null);
  const [language, setLanguage] = useState(DEFAULT_LANGUAGE);
  const [jobAd, setJobAd] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [promptsOpen, setPromptsOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const prompts = usePrompts();

  useEffect(() => {
    void loadAiSettings();
    void loadTemplates();
  }, [loadAiSettings, loadTemplates]);

  /* Pick the first template once the list loads. */
  useEffect(() => {
    if (!templateId && templates.length > 0) setTemplateId(templates[0].id);
  }, [templates, templateId]);

  /* Auto-scroll to the newest message. */
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const changeProvider = (id: AiProviderId) => {
    if (!aiSettings || id === aiSettings.activeProvider) return;
    void saveAiSettings(settingsFor(aiSettings, id));
  };

  const templateHint = (id: string): string => {
    const tpl = templates.find((t) => t.id === id) ?? templates[0];
    if (!tpl) return t("ai.default-template-hint");
    return `${tpl.name} (${tpl.style}, ${tpl.format}) — ${tpl.promptHint}`;
  };

  /** Render a tool's (editable) prompt with its parameters filled in. */
  const buildDraft = (tool: AiToolId, lang: string, ad: string, tplId: string): string => {
    const template = getPrompts()[tool];
    if (tool === "Translate") return renderPrompt(template, { language: lang });
    if (tool === "Adapt" || tool === "CoverLetter") {
      return renderPrompt(template, { jobAd: ad.trim() || t("ai.job-ad-placeholder-draft") });
    }
    if (tool === "Template") return renderPrompt(template, { template: templateHint(tplId) });
    return template;
  };

  const onChip = (tool: AiToolId) => {
    setActiveTool(tool);
    setDraft(buildDraft(tool, language, jobAd, templateId));
    inputRef.current?.focus();
  };

  const onAsk = () => {
    setActiveTool(null);
    setDraft(t("ai.ask-prompt"));
    inputRef.current?.focus();
  };

  const changeLanguage = (lang: string) => {
    setLanguage(lang);
    if (activeTool === "Translate") setDraft(buildDraft("Translate", lang, jobAd, templateId));
  };

  const changeJobAd = (ad: string) => {
    setJobAd(ad);
    if (activeTool === "Adapt" || activeTool === "CoverLetter") {
      setDraft(buildDraft(activeTool, language, ad, templateId));
    }
  };

  const changeTemplate = (tplId: string) => {
    setTemplateId(tplId);
    if (activeTool === "Template") setDraft(buildDraft("Template", language, jobAd, tplId));
  };

  const send = () => {
    const text = draft.trim();
    if (!text || streaming) return;
    setDraft("");
    setActiveTool(null);
    void sendMessage(text);
  };

  /* The newest complete assistant reply that can be saved / turned into a doc. */
  const lastReply =
    !streaming && messages.length > 0 && messages[messages.length - 1].role === "assistant"
      ? messages[messages.length - 1].content
      : "";

  const docFormatLabel = currentFile
    ? formatOfPath(currentFile.path) === "latex"
      ? "LaTeX"
      : formatOfPath(currentFile.path) === "html"
        ? "HTML"
        : "Markdown"
    : null;

  const onSaveAsVersion = () => {
    requestConfirm(
      t("ai.save-as-version-confirm"),
      () => void saveResultAsVersion(),
    );
  };

  const onCreateDocument = () => {
    const name = window.prompt(
      t("ai.new-document-prompt"),
      current ? `${current.meta.name} (AI)` : t("ai.new-document-default"),
    );
    if (!name) return;
    void newDocumentFromResult(name).then((meta) => {
      if (meta) navigate(`/project/${meta.id}`);
    });
  };

  const providerList = aiSettings?.providers ?? [];
  const activeProvider = aiSettings?.activeProvider ?? "internal";
  const openCount = openDocs.length;
  const otherOpenDocs = openDocs.filter((d) => d.id !== activeDocId);

  return (
    <aside className="assistant glass-panel" style={width != null ? { width } : undefined}>
      <header className="assistant-header">
        <span className="assistant-title">{t("ai.title")}</span>
        <select
          className="assistant-provider"
          value={activeProvider}
          disabled={streaming || !aiSettings}
          onChange={(e) => changeProvider(e.target.value as AiProviderId)}
          aria-label={t("ai.provider-aria")}
        >
          {(["internal", "hosted", "local", "browser"] as const).map((category) => {
            const items = providerList.filter((p) => providerCategory(p) === category);
            if (items.length === 0) return null;
            const label =
              category === "internal"
                ? "Built-in"
                : category === "hosted"
                  ? "Hosted APIs"
                  : category === "local"
                    ? "Local / custom"
                    : "Browser";
            return (
              <optgroup key={category} label={label}>
                {items.map((p) => (
                  <option key={p.id} value={p.id}>
                    {providerLabel(p)}
                    {p.id === "browser" ? t("ai.browser-free") : !p.configured ? t("ai.not-configured") : ""}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </select>
        <button className="icon-btn" onClick={() => setPromptsOpen(true)} title={t("ai.edit-prompts")} aria-label={t("ai.edit-prompts-aria")}>
          <Icon name="edit" size={15} />
        </button>
        <button className="icon-btn" onClick={() => openSettings()} title={t("ai.settings-title")} aria-label={t("app.settings")}>
          <Icon name="settings" size={16} />
        </button>
      </header>

      <div className="assistant-context" title={t("ai.context-title")}>
        <span className="muted">{t("ai.context")}</span>
        <span className="badge">{t("ai.docs-count", { count: openCount || (current ? 1 : 0) })}</span>
        <QuickSelectMenu compact />
        {otherOpenDocs.slice(0, 3).map((d) => (
          <span key={d.id} className="context-doc" title={d.name}>
            + {d.name}
          </span>
        ))}
      </div>

      <div className="assistant-chips">
        {AI_TOOLS.map((tool) => (
          <button key={tool.id} className="chip" onClick={() => onChip(tool.id)} disabled={streaming} title={toolDescription(tool)}>
            {toolLabel(tool)}
          </button>
        ))}
        <button className="chip" onClick={onAsk} disabled={streaming}>
          {t("ai.ask-about-doc")}
        </button>
      </div>

      {activeTool === "Translate" && (
        <div className="assistant-tool-bar">
          <label htmlFor="ai-language">{t("ai.language")}</label>
          <select id="ai-language" value={language} onChange={(e) => changeLanguage(e.target.value)} aria-label={t("ai.target-language")}>
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {t(`ai.lang.${l}`)}
              </option>
            ))}
          </select>
          <button className="chip chip-icon" onClick={() => setActiveTool(null)} aria-label={t("ai.close-tool")}>
            <Icon name="x" size={12} />
          </button>
        </div>
      )}

      {(activeTool === "Adapt" || activeTool === "CoverLetter") && (
        <div className="assistant-tool-bar assistant-tool-bar-column">
          <textarea
            value={jobAd}
            rows={4}
            placeholder={t("ai.job-ad-placeholder")}
            aria-label={t("ai.job-ad-label")}
            onChange={(e) => changeJobAd(e.target.value)}
          />
          <div className="assistant-tool-bar">
            <span className="muted assistant-tool-hint">{t("ai.only-truthful")}</span>
            <button className="chip chip-icon" onClick={() => setActiveTool(null)} aria-label="Close tool">
              <Icon name="x" size={12} />
            </button>
          </div>
        </div>
      )}

      {activeTool === "Template" && (
        <div className="assistant-tool-bar">
          <label htmlFor="ai-template">{t("ai.template")}</label>
          <select
            id="ai-template"
            value={templateId}
            onChange={(e) => changeTemplate(e.target.value)}
            aria-label={t("ai.cv-template")}
          >
            {templates.length === 0 && <option value="">{t("ai.classic-cv")}</option>}
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} · {t.style}
              </option>
            ))}
          </select>
          <button className="chip chip-icon" onClick={() => setActiveTool(null)} aria-label="Close tool">
            <Icon name="x" size={12} />
          </button>
        </div>
      )}

      <div className="assistant-messages" ref={listRef}>
        {messages.length === 0 && (
          <p className="empty-hint">{t("ai.empty-hint")}</p>
        )}
        {messages.map((msg, i) => (
          <div key={i} className={`msg msg-${msg.role}`}>
            {msg.content === "" && msg.role === "assistant" ? (
              <span className="msg-thinking">…</span>
            ) : (
              <pre className="msg-text">{msg.content}</pre>
            )}
          </div>
        ))}
        {lastReply && (
          <div className="assistant-result-actions">
            <span className="muted assistant-result-hint">{t("ai.use-result")}</span>
            <button className="btn btn-sm" onClick={onSaveAsVersion} title={t("ai.save-as-version-title")}>
              <Icon name="save" size={14} />
              {t("ai.save-as-version")}
            </button>
            <button className="btn btn-sm" onClick={onCreateDocument} title={t("ai.new-document-title")}>
              <Icon name="file-plus" size={14} />
              {t("ai.new-document")}
            </button>
          </div>
        )}
      </div>

      <footer className="assistant-input">
        <textarea
          ref={inputRef}
          value={draft}
          rows={3}
          placeholder={t("ai.message-placeholder")}
          disabled={streaming}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <div className="assistant-actions">
          <label className="match-format" title={t("ai.match-format-title")}>
            <input type="checkbox" checked={matchFormat} onChange={(e) => setMatchFormat(e.target.checked)} />
            <span>{t("ai.match-format")}{docFormatLabel ? ` (${docFormatLabel})` : ""}</span>
          </label>
          {streaming ? (
            <button className="btn btn-danger btn-sm" onClick={stopStreaming}>
              <Icon name="stop" size={12} />
              {t("ai.stop")}
            </button>
          ) : (
            <button className="btn btn-primary btn-sm" onClick={send} disabled={!draft.trim()}>
              {t("ai.send")}
            </button>
          )}
        </div>
      </footer>

      {promptsOpen && (
        <Modal title={t("ai.prompts-title")} onClose={() => setPromptsOpen(false)} wide>
          <p className="muted">
            {t("ai.prompts-desc")}
          </p>
          <div className="prompt-editors">
            {AI_TOOLS.map((tool) => (
              <div key={tool.id} className="prompt-editor">
                <div className="prompt-editor-label">
                  <span>
                    {toolLabel(tool)}
                    <span className="muted"> — {toolDescription(tool)}</span>
                  </span>
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() => resetPrompt(tool.id)}
                    aria-label={t("ai.reset-default-aria", { label: toolLabel(tool) })}
                  >
                    {t("ai.reset-default")}
                  </button>
                </div>
                <textarea
                  value={prompts[tool.id]}
                  rows={tool.id === "Adapt" || tool.id === "Template" || tool.id === "CoverLetter" ? 8 : 3}
                  aria-label={t("ai.prompt-aria", { label: toolLabel(tool) })}
                  onChange={(e) => setPrompt(tool.id, e.target.value)}
                />
              </div>
            ))}
          </div>
        </Modal>
      )}
    </aside>
  );
}
