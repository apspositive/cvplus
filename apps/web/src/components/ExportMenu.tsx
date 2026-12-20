import { useState } from "react";
import { Icon } from "@cvgood/ui";
import { exportProject, type ExportFormat } from "../api/client";
import { setExportOptions, useExportOptions } from "../exportOptions";
import PrintOptionsMenu from "./PrintOptionsMenu";

const EXPORT_ITEMS: { format: ExportFormat; label: string }[] = [
  { format: "zip", label: "ZIP" },
  { format: "pdf", label: "PDF" },
  { format: "md", label: "Markdown" },
  { format: "latex", label: "LaTeX" },
  { format: "html", label: "HTML" },
];

interface Props {
  projectId: string;
  /**
   * When provided (workspace only), the menu offers "Preview before
   * exporting" — opens the preview pane in export view, so the document is
   * shown exactly as it will be exported with the current print settings.
   */
  onPreview?: () => void;
}

/**
 * Dropdown export menu with the "print optimized" option (checkbox + paper /
 * orientation / target-pages popover). Shared by the workspace and catalogue.
 * The print options live in the shared `exportOptions` module so the export
 * menu and the preview's "Export view" always agree.
 */
export default function ExportMenu({ projectId, onPreview }: Props) {
  const [open, setOpen] = useState(false);
  const print = useExportOptions();

  return (
    <div className="menu-wrap">
      <button className="btn btn-sm" onClick={() => setOpen((v) => !v)} aria-haspopup="menu">
        Export
        <Icon name="chevron-down" size={12} />
      </button>
      {open && (
        <>
          <div className="menu-backdrop" onClick={() => setOpen(false)} />
          <div className="menu" role="menu" aria-label="Export">
            {onPreview && (
              <>
                <button
                  className="menu-item"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onPreview();
                  }}
                >
                  Preview before exporting…
                </button>
                <hr className="menu-separator" />
              </>
            )}
            {EXPORT_ITEMS.map((item) => (
              <button
                key={item.format}
                className="menu-item"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  exportProject(projectId, item.format, print);
                }}
              >
                {item.label}
              </button>
            ))}
            <hr className="menu-separator" />
            <PrintOptionsMenu value={print} onChange={setExportOptions} />
          </div>
        </>
      )}
    </div>
  );
}
