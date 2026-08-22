import { useState } from "react";
import { useNavigate } from "react-router-dom";
import Modal from "./Modal";
import { useStore } from "../store/useStore";
import { createProject } from "../api/client";

/** "New project" dialog — name + primary format, then navigate to the workspace. */
export default function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const addToast = useStore((s) => s.addToast);
  const loadProjects = useStore((s) => s.loadProjects);
  const [name, setName] = useState("Untitled");
  const [format, setFormat] = useState<"markdown" | "latex" | "html">("markdown");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const meta = await createProject({ name: name.trim() || "Untitled", format });
      await loadProjects();
      addToast("success", `Created "${meta.name}"`);
      navigate(`/project/${meta.id}`);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : "Failed to create project");
      setBusy(false);
    }
  };

  return (
    <Modal title="New project" onClose={onClose}>
      <form onSubmit={submit} className="form">
        <label className="field">
          <span>Name</span>
          <input
            type="text"
            value={name}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            placeholder="Project name"
          />
        </label>
        <label className="field">
          <span>Format</span>
          <select value={format} onChange={(e) => setFormat(e.target.value as "markdown" | "latex" | "html")}>
            <option value="markdown">Markdown</option>
            <option value="latex">LaTeX</option>
            <option value="html">HTML</option>
          </select>
        </label>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Creating…" : "Create"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
