import { useState } from "react";
import { exportProject, type ExportFormat } from "../api/client";
import { getExportOptions } from "../exportOptions";
import { printProject } from "../print";
import { useStore } from "../store/useStore";
import { t } from "../i18n";

const EXPORT_ITEMS: { format: ExportFormat; label: string }[] = [
  { format: "zip", label: "ZIP" },
  { format: "pdf", label: "PDF" },
  { format: "md", label: "Markdown" },
  { format: "latex", label: "LaTeX" },
  { format: "html", label: "HTML" },
  { format: "json", label: "JSON" },
];

interface Props {
  projectId: string;
  /**
   * "btn" (default) renders the standalone button used in the catalogue;
   * "tab" renders the trigger as a `.ws-tab` segment of the workspace's
   * Editor | Preview | Export block.
   */
  variant?: "btn" | "tab";
}

/**
 * Dropdown export menu: the format list plus a **Print** action. The
 * print-optimized options (paper / orientation / target pages) are edited on
 * the preview page — exports and printing both apply the currently saved
 * settings (`getExportOptions()` at action time). The CV template is chosen in
 * the preview toolbar only — exports and print always apply that same
 * template, so the downloaded/printed document matches what the preview shows.
 */
export default function ExportMenu({ projectId, variant = "btn" }: Props) {
  const addToast = useStore((s) => s.addToast);
  const [open, setOpen] = useState(false);
  const [printing, setPrinting] = useState(false);

  const onPrint = async () => {
    setOpen(false);
    setPrinting(true);
    try {
      await printProject(projectId);
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("Failed to print the document"));
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div className="menu-wrap">
      <button
        className={variant === "tab" ? `ws-tab ${open ? "ws-tab-active" : ""}` : "btn btn-sm"}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("Export the document (uses the preview settings: skin + template + print options)")}
      >
        Export {variant === "tab" ? "▾" : ""}
      </button>
      {open && (
        <>
          <div className="menu-backdrop" onClick={() => setOpen(false)} />
          <div className="menu" role="menu" aria-label="Export">
            {EXPORT_ITEMS.map((item) => (
              <button
                key={item.format}
                className="menu-item"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  exportProject(projectId, item.format, getExportOptions());
                }}
              >
                {item.label}
              </button>
            ))}
            <hr className="menu-separator" />
            <button
              className="menu-item"
              role="menuitem"
              disabled={printing}
              onClick={() => void onPrint()}
              title={t("Print the document (opens the browser print dialog)")}
            >
              {printing ? t("Printing…") : `🖨 ${t("Print")}`}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
