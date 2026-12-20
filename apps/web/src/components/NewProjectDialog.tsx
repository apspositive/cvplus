import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Icon } from "@cvgood/ui";
import Modal from "./Modal";
import { useStore } from "../store/useStore";
import { createProject } from "../api/client";
import { useI18n } from "../i18n";

/** "New project" dialog — name, format / CV template, optional target folder. */
export default function NewProjectDialog({
  onClose,
  folder = null,
}: {
  onClose: () => void;
  /** Place the new document in this folder (null = root). */
  folder?: string | null;
}) {
  const navigate = useNavigate();
  const addToast = useStore((s) => s.addToast);
  const loadProjects = useStore((s) => s.loadProjects);
  const loadFolders = useStore((s) => s.loadFolders);
  const templates = useStore((s) => s.templates);
  const loadTemplates = useStore((s) => s.loadTemplates);
  const { t } = useI18n();
  const [name, setName] = useState("");
  // Styled HTML is the default: it previews and exports to PDF/HTML with
  // identical styling (Markdown/LaTeX remain available for text-first docs).
  const [format, setFormat] = useState<"markdown" | "latex" | "html">("html");
  const [templateId, setTemplateId] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  const selectedTemplate = templates.find((t) => t.id === templateId);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const meta = await createProject({
        name: name.trim() || t("ws.untitled"),
        format: selectedTemplate ? selectedTemplate.format : format,
        ...(selectedTemplate ? { templateId: selectedTemplate.id } : {}),
        ...(folder ? { folder } : {}),
      });
      await loadProjects();
      void loadFolders();
      addToast(
        "success",
        selectedTemplate
          ? t("new-project.created-from", { name: meta.name, template: selectedTemplate.name })
          : t("new-project.created", { name: meta.name }),
      );
      navigate(`/project/${meta.id}`);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("new-project.failed"));
      setBusy(false);
    }
  };

  return (
    <Modal title={t("new-project.title")} onClose={onClose}>
      <form onSubmit={submit} className="form">
        <label className="field">
          <span>{t("new-project.name")}</span>
          <input
            type="text"
            value={name}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            placeholder={t("new-project.name-placeholder")}
          />
        </label>
        <label className="field">
          <span>{t("new-project.template")}</span>
          <select
            value={templateId}
            onChange={(e) => {
              const id = e.target.value;
              setTemplateId(id);
              const tpl = templates.find((t) => t.id === id);
              if (tpl) setFormat(tpl.format);
            }}
          >
            <option value="">{t("new-project.blank")}</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} · {t.style} ({t.format})
              </option>
            ))}
          </select>
        </label>
        {selectedTemplate && <p className="muted template-hint">{selectedTemplate.description}</p>}
        <label className="field">
          <span>{t("new-project.format")}</span>
          <select
            value={selectedTemplate ? selectedTemplate.format : format}
            disabled={Boolean(selectedTemplate)}
            onChange={(e) => setFormat(e.target.value as "markdown" | "latex" | "html")}
          >
            <option value="html">{t("new-project.format-html")}</option>
            <option value="markdown">{t("new-project.format-markdown")}</option>
            <option value="latex">{t("new-project.format-latex")}</option>
          </select>
        </label>
        {folder && (
          <p className="muted template-hint inline-hint">
            <Icon name="folder" size={14} />
            {t("new-project.location", { folder })} <strong>{folder}</strong>
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? t("new-project.creating") : t("new-project.create")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
