import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import type { SharedDocument } from "@cvgood/shared";
import { convertTo, getShared } from "../api/client";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Public read-only page at /share/:token (snapshot view, no auth). */
export default function SharePage() {
  const { token } = useParams<"token">();
  const [doc, setDoc] = useState<SharedDocument | null>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const shared = await getShared(token);
        if (cancelled) return;
        setDoc(shared);
        if (shared.format === "html") {
          setHtml(shared.content);
        } else {
          try {
            const converted = await convertTo({
              from: shared.format,
              to: "html",
              content: shared.content,
              options: { standalone: true, theme: "paper" },
            });
            if (!cancelled) {
              setHtml(
                converted.content ??
                  `<!doctype html><html><body><pre>${escapeHtml(shared.content)}</pre></body></html>`,
              );
            }
          } catch {
            if (!cancelled) {
              setHtml(`<!doctype html><html><body><pre>${escapeHtml(shared.content)}</pre></body></html>`);
            }
          }
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Shared document not found");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <div className="share-page">
      <header className="share-page-head">
        <div>
          <h1>{doc?.name ?? "Shared document"}</h1>
          {doc && (
            <p className="muted">
              Read-only share link · snapshot from {new Date(doc.sharedAt).toLocaleString()}
            </p>
          )}
        </div>
        {html && (
          <button className="btn btn-sm" onClick={() => window.print()}>
            Print
          </button>
        )}
      </header>
      {loading && <p className="empty-hint">Loading shared document…</p>}
      {!loading && error && (
        <div className="pane-empty">
          <p className="error-text">{error}</p>
        </div>
      )}
      {!loading && !error && html && (
        <iframe className="share-frame" title={doc?.name ?? "Shared document"} sandbox="allow-same-origin" srcDoc={html} />
      )}
    </div>
  );
}
