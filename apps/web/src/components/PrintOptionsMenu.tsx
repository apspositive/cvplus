import type { PageOrientation, PaperSize } from "@cvgood/shared";
import type { PrintExportOptions } from "../api/client";
import { useI18n } from "../i18n";

interface Props {
  value: PrintExportOptions;
  onChange: (next: PrintExportOptions) => void;
}

const PAPERS: { value: PaperSize; label: string }[] = [
  { value: "a4", label: "A4" },
  { value: "a5", label: "A5" },
  { value: "letter", label: "Letter" },
  { value: "legal", label: "Legal" },
];

const ORIENTATIONS: { value: PageOrientation; label: string }[] = [
  { value: "portrait", label: "Portrait" },
  { value: "landscape", label: "Landscape" },
];

/**
 * "Print optimized" checkbox + options menu (paper size, orientation, target
 * pages). When enabled, the exported document auto-adjusts its element styles
 * (font sizes, images, margins) to fit the chosen page count.
 */
export default function PrintOptionsMenu({ value, onChange }: Props) {
  const set = (patch: Partial<PrintExportOptions>) => onChange({ ...value, ...patch });
  const { t } = useI18n();

  return (
    <div className="print-options">
      <label className="print-toggle">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(e) => set({ enabled: e.target.checked })}
        />
        <span>{t("print.optimized")}</span>
      </label>

      {value.enabled && (
        <div className="print-fields">
          <label className="print-field">
            <span>{t("print.paper")}</span>
            <select value={value.paperSize} onChange={(e) => set({ paperSize: e.target.value as PaperSize })}>
              {PAPERS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="print-field">
            <span>{t("print.orientation")}</span>
            <select
              value={value.orientation}
              onChange={(e) => set({ orientation: e.target.value as PageOrientation })}
            >
              {ORIENTATIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.value === "landscape" ? t("print.landscape") : t("print.portrait")}
                </option>
              ))}
            </select>
          </label>
          <label className="print-field">
            <span>{t("print.fit-in")}</span>
            <select value={value.pages} onChange={(e) => set({ pages: Number(e.target.value) })}>
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {t(n === 1 ? "print.pages-one" : "print.pages-many", { n })}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}
