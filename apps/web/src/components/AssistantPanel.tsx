import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { AiProviderId, AiSettings, AiSettingsPublic } from "@cvgood/shared";
import { useStore } from "../store/useStore";
import { formatOfPath, uploadImage } from "../api/client";
import { droppedFiles, imageMarkdown, splitDroppedFiles } from "../assets";
import { importDroppedDocuments } from "../dropImport";
import Modal from "./Modal";
import { AI_TOOLS, getPrompts, renderPrompt, resetPrompt, setPrompt, usePrompts, type AiToolId } from "../aiPrompts";
import { t } from "../i18n";

const PROVIDER_LABELS: Record<AiProviderId, string> = {
  internal: "internal — built-in",
  openai: "openai — OpenAI-compatible",
  gemini: "gemini — Google",
};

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

const ASK_PROMPT = t("Ask a question about this document:");

/** Build a full AiSettings from the public view (empty apiKey = keep existing). */
function settingsFor(pub: AiSettingsPublic, activeProvider: AiProviderId): AiSettings {
  return {
    activeProvider,
    openai: { baseUrl: pub.openai.baseUrl, apiKey: "", model: pub.openai.model },
    gemini: { apiKey: "", model: pub.gemini.model },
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
  const saveResultAsVersion = useStore((s) => s.saveResultAsVersion);
  const newDocumentFromResult = useStore((s) => s.newDocumentFromResult);
  const requestConfirm = useStore((s) => s.requestConfirm);
  const current = useStore((s) => s.current);
  const currentFile = useStore((s) => s.currentFile);
  const addToast = useStore((s) => s.addToast);
  const navigate = useNavigate();

  const [draft, setDraft] = useState("");
  const [activeTool, setActiveTool] = useState<AiToolId | null>(null);
  const [language, setLanguage] = useState(DEFAULT_LANGUAGE);
  const [jobAd, setJobAd] = useState("");
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const prompts = usePrompts();

  useEffect(() => {
    void loadAiSettings();
  }, [loadAiSettings]);

  /* Auto-scroll to the newest message. */
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const changeProvider = (id: AiProviderId) => {
    if (!aiSettings || id === aiSettings.activeProvider) return;
    void saveAiSettings(settingsFor(aiSettings, id));
  };

  /** Render a tool's (editable) prompt with its parameters filled in. */
  const buildDraft = (tool: AiToolId, lang: string, ad: string): string => {
    const template = getPrompts()[tool];
    if (tool === "Translate") return renderPrompt(template, { language: lang });
    if (tool === "Adapt") return renderPrompt(template, { jobAd: ad.trim() || t("[paste the job advertisement here]") });
    return template;
  };

  const onChip = (tool: AiToolId) => {
    setActiveTool(tool);
    setDraft(buildDraft(tool, language, jobAd));
    inputRef.current?.focus();
  };

  const onAsk = () => {
    setActiveTool(null);
    setDraft(ASK_PROMPT);
    inputRef.current?.focus();
  };

  const changeLanguage = (lang: string) => {
    setLanguage(lang);
    if (activeTool === "Translate") setDraft(buildDraft("Translate", lang, jobAd));
  };

  const changeJobAd = (ad: string) => {
    setJobAd(ad);
    if (activeTool === "Adapt") setDraft(buildDraft("Adapt", language, ad));
  };

  const send = () => {
    const text = draft.trim();
    if (!text || streaming) return;
    setDraft("");
    setActiveTool(null);
    void sendMessage(text);
  };

  /*
   * Drag & drop onto the chat: images are uploaded to the project's assets/
   * folder and added to the draft as markdown references (`![alt](assets/x.png)`)
   * so the message can point at them. Supported documents are imported into
   * the project and referenced in the draft (`[cv.md](cv.md)`); open a file in
   * the editor to make it the assistant's document context. Unsupported files
   * are skipped with a toast.
   */
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (!current) return;
    const { images, documents, unsupported } = splitDroppedFiles(droppedFiles(e));
    if (unsupported.length > 0) {
      addToast(
        "info",
        t("Skipped {names} — not a supported document (PDF, Markdown, LaTeX, HTML or CVgood JSON).", {
          names: unsupported.map((f) => f.name).join(", "),
        }),
      );
    }
    if (documents.length > 0) {
      try {
        const imported = await importDroppedDocuments(current.meta.id, documents);
        addToast("success", t("Imported {count} file(s) and added a reference to the message", { count: imported.length }));
        const refs = imported.map((p) => `[${p}](${p})`).join("\n");
        setDraft((d) => `${d}${d.trim() ? "\n" : ""}${refs}\n`);
        inputRef.current?.focus();
      } catch (err) {
        addToast("error", err instanceof Error ? err.message : t("Failed to import file"));
      }
    }
    if (images.length === 0) return;
    try {
      for (const file of images) {
        const { file: info } = await uploadImage(current.meta.id, file);
        setDraft((d) => `${d}${d.trim() ? "\n" : ""}${imageMarkdown(info)}\n`);
      }
      addToast("success", `Added ${images.length} image${images.length === 1 ? "" : "s"} to the message (assets/)`);
      inputRef.current?.focus();
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("Failed to upload image"));
    }
  };

  /* The newest complete assistant reply that can be saved / turned into a doc. */
  const lastReply =
    !streaming && messages.length > 0 && messages[messages.length - 1].role === "assistant"
      ? messages[messages.length - 1].content
      : "";

  const docFormatLabel = currentFile ? (formatOfPath(currentFile.path) === "latex" ? "LaTeX" : formatOfPath(currentFile.path) === "html" ? "HTML" : "Markdown") : null;

  const onSaveAsVersion = () => {
    requestConfirm(
      "Replace the current document with the assistant's result? It will be saved as a new version — previous versions stay in History.",
      () => void saveResultAsVersion(),
    );
  };

  const onCreateDocument = () => {
    const name = window.prompt("Name for the new document", current ? `${current.meta.name} (AI)` : "AI result");
    if (!name) return;
    void newDocumentFromResult(name).then((meta) => {
      if (meta) navigate(`/project/${meta.id}`);
    });
  };

  return (
    <aside
      className={`assistant${dragOver ? " drop-active" : ""}`}
      style={width != null ? { width } : undefined}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => void onDrop(e)}
    >
      <header className="assistant-header">
        <span className="assistant-title">AI Assistant</span>
        <select
          className="assistant-provider"
          value={aiSettings?.activeProvider ?? "internal"}
          disabled={streaming || !aiSettings}
          onChange={(e) => changeProvider(e.target.value as AiProviderId)}
          aria-label={t("AI provider")}
        >
          {(aiSettings?.providers ?? []).map((p) => (
            <option key={p.id} value={p.id} disabled={!p.configured}>
              {PROVIDER_LABELS[p.id]}
              {!p.configured ? t(" (not configured)") : ""}
            </option>
          ))}
        </select>
        <button className="icon-btn" onClick={() => setPromptsOpen(true)} title={t("Edit assistant prompts")} aria-label={t("Edit prompts")}>
          ✎
        </button>
        <button className="icon-btn" onClick={openSettings} title={t("AI & cloud settings")} aria-label={t("Settings")}>
          ⚙
        </button>
      </header>

      <div className="assistant-chips">
        {AI_TOOLS.map((tool) => (
          <button key={tool.id} className="chip" onClick={() => onChip(tool.id)} disabled={streaming} title={tool.description}>
            {tool.label}
          </button>
        ))}
        <button className="chip" onClick={onAsk} disabled={streaming}>
          {t("Ask about this doc")}
        </button>
      </div>

      {activeTool === "Translate" && (
        <div className="assistant-tool-bar">
          <label htmlFor="ai-language">{t("Language")}</label>
          <select id="ai-language" value={language} onChange={(e) => changeLanguage(e.target.value)} aria-label={t("Target language")}>
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
          <button className="chip" onClick={() => setActiveTool(null)}>
            ✕
          </button>
        </div>
      )}

      {activeTool === "Adapt" && (
        <div className="assistant-tool-bar assistant-tool-bar-column">
          <textarea
            value={jobAd}
            rows={4}
            placeholder={t("Paste the job advertisement with its requirements here…")}
            aria-label={t("Job advertisement")}
            onChange={(e) => changeJobAd(e.target.value)}
          />
          <div className="assistant-tool-bar">
            <span className="muted assistant-tool-hint">{t("Only truthful adaptation — nothing invented.")}</span>
            <button className="chip" onClick={() => setActiveTool(null)}>
              ✕
            </button>
          </div>
        </div>
      )}

      <div className="assistant-messages" ref={listRef}>
        {messages.length === 0 && (
          <p className="empty-hint">{t("Ask questions, summarize, outline, translate or adapt this document.")}</p>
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
            <span className="muted assistant-result-hint">{t("Use the result:")}</span>
            <button className="btn btn-sm" onClick={onSaveAsVersion} title="Replace the open document and save it as a new version">
              {t("💾 Save as version")}
            </button>
            <button className="btn btn-sm" onClick={onCreateDocument} title="Create a new document from the result">
              {t("📄 New document")}
            </button>
          </div>
        )}
      </div>

      <footer className="assistant-input">
        <textarea
          ref={inputRef}
          value={draft}
          rows={3}
          placeholder={t("Message the assistant… (Enter to send)")}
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
          <label className="match-format" title={t("Ask the model to output a complete document in the open file's format")}>
            <input type="checkbox" checked={matchFormat} onChange={(e) => setMatchFormat(e.target.checked)} />
            <span>{t("Match doc format")}{docFormatLabel ? ` (${docFormatLabel})` : ""}</span>
          </label>
          {streaming ? (
            <button className="btn btn-danger btn-sm" onClick={stopStreaming}>
              {t("■ Stop")}
            </button>
          ) : (
            <button className="btn btn-primary btn-sm" onClick={send} disabled={!draft.trim()}>
              {t("Send")}
            </button>
          )}
        </div>
      </footer>

      {promptsOpen && (
        <Modal title="Assistant prompts" onClose={() => setPromptsOpen(false)} wide>
          <p className="muted">
            Edit what each tool asks the model. The document is attached automatically. Placeholders:{" "}
            <code>{"{language}"}</code> (Translate) and <code>{"{jobAd}"}</code> (Adapt) are filled in when you use the
            tool.
          </p>
          <div className="prompt-editors">
            {AI_TOOLS.map((tool) => (
              <div key={tool.id} className="prompt-editor">
                <label className="prompt-editor-label">
                  <span>
                    {tool.label}
                    <span className="muted"> — {tool.description}</span>
                  </span>
                  <button className="btn btn-xs" onClick={() => resetPrompt(tool.id)}>
                    Reset to default
                  </button>
                </label>
                <textarea
                  value={prompts[tool.id]}
                  rows={tool.id === "Adapt" ? 8 : 3}
                  aria-label={`${tool.label} prompt`}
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
