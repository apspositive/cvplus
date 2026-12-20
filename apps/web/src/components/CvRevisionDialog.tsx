import { useCallback, useEffect, useMemo, useState } from "react";
import { renderDocumentPreviewHtml } from "@cvgood/shared";
import { CV_LANGUAGES, formatOfPath, measurePages, pageAssist, saveFile, translateCv, type CvLanguage, type PageDirection } from "../api/client";
import { setExportOptions, useExportOptions } from "../exportOptions";
import { useI18n } from "../i18n";
import { useStore } from "../store/useStore";
import Modal from "./Modal";

function readSource() {
  const { current, currentFile, content } = useStore.getState();
  if (!current || !currentFile || !/\.(md|markdown|html?|tex)$/i.test(currentFile.path)) return null;
  return { id: current.meta.id, name: current.meta.name, path: currentFile.path, content };
}
type CvSource = NonNullable<ReturnType<typeof readSource>>;
function sameSource(before: CvSource, now = readSource()): boolean {
  return !!now && before.id === now.id && before.path === now.path && before.content === now.content;
}

/** AI never writes to the editor until the user reviews and explicitly saves a draft. */
export default function CvRevisionDialog({ kind, onClose }: { kind: "translate" | "fit"; onClose: () => void }) {
  const { t } = useI18n();
  const print = useExportOptions();
  const [targetPages, setTargetPages] = useState(print.enabled ? print.pages : 1);
  const [direction, setDirection] = useState<PageDirection>("auto");
  const [language, setLanguage] = useState<CvLanguage>("English");
  const [draft, setDraft] = useState<{ source: CvSource; text: string; pages?: number | null } | null>(null);
  const [measured, setMeasured] = useState<{ source: CvSource; pages?: number | null } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [measuring, setMeasuring] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const liveContent = useStore((s) => s.content);
  const activeFile = useStore((s) => s.currentFile);
  const activeDoc = useStore((s) => s.current?.meta.id);
  const close = useCallback(() => { if (!saving) onClose(); }, [onClose, saving]);
  const fit = kind === "fit";

  useEffect(() => {
    if (!fit) return;
    const source = readSource();
    if (!source?.content.trim()) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      setMeasuring(true);
      try {
        const result = await measurePages(source.id, source.path, { content: source.content, print });
        if (active) setMeasured({ source, pages: result.available ? result.pages : null });
      } catch {
        if (active) setMeasured({ source, pages: null });
      } finally {
        if (active) setMeasuring(false);
      }
    }, 150);
    return () => { active = false; window.clearTimeout(timer); };
  }, [fit, activeFile?.path, activeDoc, liveContent, print]);

  const generate = async () => {
    const source = readSource();
    if (!source?.content.trim() || busy || saving) return;
    setError("");
    setDraft(null);
    setShowSource(false);
    setShowOriginal(false);
    setBusy(true);
    try {
      const result = fit
        ? await pageAssist(source.id, source.path, targetPages, { content: source.content, direction, print })
        : await translateCv(source.id, source.path, language, source.content);
      if (!sameSource(source)) setError(t("cv.changed"));
      else if (!result.available || !result.suggestion) setError(result.message || t("cv.failed"));
      else if (result.suggestion.trim() === source.content.trim()) setError(t("cv.identical"));
      else setDraft({ source, text: result.suggestion, pages: result.suggestedPages });
    } catch (error) {
      setError(error instanceof Error ? error.message : t("cv.failed"));
    } finally { setBusy(false); }
  };

  const save = async () => {
    if (!draft || saving || busy) return;
    setError("");
    setSaving(true);
    try {
      const st = useStore.getState();
      if (!sameSource(draft.source) || !(await st.ensureSaved()) || !sameSource(draft.source)) {
        throw new Error(t("cv.changed"));
      }
      const { id, path, content } = draft.source;
      const label = fit ? `CV page fit (target: ${targetPages})` : `CV translation into ${language}`;
      const info = await saveFile(id, path, draft.text, { expected: content, label });
      if (sameSource(draft.source)) {
        const current = useStore.getState();
        const pane = current.panes[id];
        useStore.setState({
          currentFile: info, content: draft.text, dirty: false, saveStatus: "saved",
          previewHtml: null, previewError: null,
          ...(pane ? { panes: { ...current.panes, [id]: { ...pane, currentFile: info, content: draft.text, dirty: false, saveStatus: "saved" } } } : {}),
        });
        current.refreshBlocks();
        void current.refreshStructure();
        void current.loadChanges(id);
      }
      st.addToast("success", t("cv.saved"));
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : t("cv.failed"));
    } finally { setSaving(false); }
  };

  const preview = useMemo(() => {
    if (!draft) return "";
    const format = formatOfPath(draft.source.path);
    const text = showOriginal ? draft.source.content : draft.text;
    return format === "html" ? text : format === "pdf" ? "" : renderDocumentPreviewHtml(draft.source.name, format, text);
  }, [draft, showOriginal]);

  const liveSource = readSource();
  const isStale = !!draft && !sameSource(draft.source, liveSource);
  const count = measured && sameSource(measured.source, liveSource) ? measured.pages : undefined;
  const disabled = busy || saving;
  const reset = () => { setDraft(null); setError(""); };

  return (
    <Modal title={t(fit ? "cv.fit" : "cv.translate")} onClose={close} wide>
      <p className="muted">{t(fit ? "cv.fit-description" : "cv.translate-description")}</p>
      <div className="cv-revision-fields">
        {fit ? (
          <>
            <label className="field">
              <span>{t("tools.target-pages-label")}</span>
              <select value={targetPages} disabled={disabled} onChange={(e) => { setTargetPages(Number(e.target.value)); reset(); }}>
                {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{t(n === 1 ? "print.pages-one" : "print.pages-many", { n })}</option>)}
              </select>
            </label>
            <label className="field">
              <span>{t("cv.approach")}</span>
              <select value={direction} disabled={disabled} onChange={(e) => { setDirection(e.target.value as PageDirection); reset(); }}>
                {(["auto", "compact", "expand"] as const).map((value) => <option value={value} key={value}>{t(`cv.${value}`)}</option>)}
              </select>
            </label>
          </>
        ) : (
          <label className="field">
            <span>{t("cv.target-language")}</span>
            <select value={language} disabled={disabled} onChange={(e) => { setLanguage(e.target.value as CvLanguage); reset(); }}>
              {CV_LANGUAGES.map((value) => <option value={value} key={value}>{value}</option>)}
            </select>
          </label>
        )}
      </div>
      {fit && (
        <p className="muted" role="status">{t("cv.current-pdf", {
          count: count ?? t(measuring ? "cv.measuring" : "cv.unmeasured"),
        })}</p>
      )}
      <p className="muted pages-footnote">{t("cv.provider-note")}</p>
      <div className="pages-actions cv-review-controls">
        {fit && <button className="btn" disabled={disabled || (print.enabled && print.pages === targetPages)}
          onClick={() => { setExportOptions({ ...print, enabled: true, pages: targetPages }); reset(); }}>
          {t(print.enabled && print.pages === targetPages ? "cv.layout-active" : "cv.use-layout")}
        </button>}
        <button className="btn btn-primary" onClick={() => void generate()} disabled={disabled || !liveSource?.content.trim()}>
          {t(busy ? "cv.generating" : "cv.generate")}
        </button>
      </div>
      {(error || isStale) && <p className="form-error" role="alert">{error || t("cv.changed")}</p>}
      {draft && (
        <div className="pages-suggestion">
          <div className="pages-suggestion-head">
            <strong>{t("cv.review")}</strong>
            <div className="cv-review-controls">
              <button className="btn btn-sm" aria-pressed={showOriginal} onClick={() => setShowOriginal((v) => !v)}>{t(showOriginal ? "cv.show-draft" : "cv.show-original")}</button>
              <button className="btn btn-sm" aria-pressed={showSource} onClick={() => setShowSource((v) => !v)}>{t(showSource ? "cv.show-preview" : "cv.show-source")}</button>
            </div>
          </div>
          {fit && <p className="muted pages-footnote" role="status">{t(
            draft.pages == null ? "cv.unverified" : draft.pages === targetPages ? "cv.target-met" : "cv.target-missed",
            { pages: draft.pages ?? "?", target: targetPages },
          )}</p>}
          {showSource
            ? <pre className="pages-suggestion-text">{showOriginal ? draft.source.content : draft.text}</pre>
            : <iframe className="template-preview-frame" title={t(showOriginal ? "cv.original-preview" : "cv.draft-preview")} sandbox="" srcDoc={preview} />}
          <div className="modal-actions">
            <button className="btn" onClick={reset} disabled={saving}>{t("tools.discard")}</button>
            <button className="btn btn-primary" onClick={() => void save()} disabled={disabled || isStale}>{t(saving ? "common.saving" : "cv.save-version")}</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
