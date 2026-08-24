import { formatOfImportTarget, importFile } from "./api/client";
import { useStore } from "./store/useStore";

/** Mirrors the API's `sanitizeBaseName`: the stored file stem for a dropped name. */
function baseStem(name: string): string {
  const base = (name.split("/").pop() ?? "imported").replace(/\.[^.]+$/, "");
  return base.replace(/[^a-zA-Z0-9._ -]/g, "-").trim() || "imported";
}

/**
 * Import dropped document files into the project (shared by the Explorer,
 * editor and AI-chat drop handlers) and reload the project state.
 *
 * Returns the stored paths of the imported documents, matched back from the
 * refreshed file list — the stored extension can differ from the source
 * (paper.tex → paper.md, cv.pdf → cv.md).
 */
export async function importDroppedDocuments(projectId: string, documents: File[]): Promise<string[]> {
  if (documents.length === 0) return [];
  await importFile(projectId, documents, formatOfImportTarget(documents[0].name));
  const st = useStore.getState();
  await st.loadProject(projectId);
  // Re-read the state: `st` above is a snapshot taken before the reload.
  const fresh = useStore.getState();
  const wanted = new Set(documents.map((d) => baseStem(d.name)));
  return (fresh.current?.files ?? [])
    .filter((f) => wanted.has(f.path.replace(/\.[^.]+$/, "")))
    .map((f) => f.path);
}
