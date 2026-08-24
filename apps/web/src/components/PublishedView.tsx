import { useEffect, useState } from "react";
import { formatSalary } from "@cvgood/shared";
import { useStore } from "../store/useStore";
import * as client from "../api/client";
import { getResolvedTheme } from "../theme";
import { t } from "../i18n";

function shortId(id: string): string {
  return id.slice(0, 8);
}

/**
 * The published document + its metadata, rendered in the editor window when a
 * publish line is selected in History. Unlike a working diff, this shows the
 * exact snapshot HRs see (the frozen published content), converted to HTML for
 * reading, with the publish metadata — date, version and the salary
 * expectation + internal cost rating attached at publish time.
 */
export default function PublishedView() {
  const view = useStore((s) => s.publishedView);
  const closePublishedView = useStore((s) => s.closePublishedView);
  const addToast = useStore((s) => s.addToast);
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!view) return;
    let cancelled = false;
    setHtml(null);
    setError("");
    void (async () => {
      try {
        if (view.format === "html") {
          if (!cancelled) setHtml(view.content);
          return;
        }
        const converted = await client.convertTo({
          from: view.format,
          to: "html",
          content: view.content,
          options: { standalone: true, theme: getResolvedTheme() },
        });
        if (!cancelled) setHtml(converted.content ?? "");
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to render the published document");
          addToast("error", err instanceof Error ? err.message : "Failed to render the published document");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [view, addToast]);

  if (!view) return null;

  return (
    <div className="editor-pane">
      <div className="editor-toolbar">
        <span className="editor-filename" title={view.title}>
          {view.title}
        </span>
        <span className="badge badge-published">{t("Published")}</span>
        <span className="muted">
          {new Date(view.publishedAt).toLocaleString()} · #{shortId(view.versionId)}
        </span>
        <div className="editor-toolbar-actions">
          <button
            className="btn btn-xs"
            onClick={closePublishedView}
            title={t("Close the published document and go back to editing")}
          >
            ✕ {t("Close")}
          </button>
        </div>
      </div>
      <div className="published-meta">
        {view.salary ? (
          <span className="badge" title="Salary expectations attached at publish time">
            {formatSalary(view.salary)}
          </span>
        ) : (
          <span className="badge badge-muted">{t("No salary attached")}</span>
        )}
        <span className="badge badge-notes" title="Internal cost rating — how HRs compare candidates">
          {t("cost {level}/5", { level: view.costRating?.level ?? "?" })}
        </span>
        {view.tags.length > 0 && (
          <span className="published-tags" title="Document tags frozen in this snapshot">
            {view.tags.slice(0, 8).map((tag) => (
              <span key={tag} className="chip chip-static tag-chip">
                {tag}
              </span>
            ))}
          </span>
        )}
        <span className="muted">
          {t("This is the frozen snapshot HRs see when they search — editing here is not possible; unpublish to change it.")}
        </span>
      </div>
      <div className="published-doc">
        {error ? (
          <pre className="version-content">{view.content}</pre>
        ) : html === null ? (
          <p className="muted">{t("Rendering…")}</p>
        ) : (
          <div className="cv-content" dangerouslySetInnerHTML={{ __html: html }} />
        )}
      </div>
    </div>
  );
}
