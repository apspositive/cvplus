/**
 * Preview slice — renders the open document to HTML for the Preview pane,
 * exactly matching what the export produces (same theme/template/print
 * settings). Replaces the stored html/error on every render.
 */
import * as client from "../../api/client";
import { getCvTemplate } from "../../cvTemplate";
import { getExportOptions } from "../../exportOptions";
import { exportTheme, getPreviewSkin } from "../../previewSkin";
import { getResolvedTheme } from "../../theme";
import { logger } from "../../logger";
import type { StoreSlice } from "./types";

interface PreviewSlice {
  previewHtml: string | null;
  previewLoading: boolean;
  previewError: string | null;
  /** "Export view": preview renders exactly what the export produces. */
  previewExport: boolean;
  setPreviewExport: (value: boolean) => void;
  refreshPreview: () => Promise<void>;
}

export const previewSlice: StoreSlice<PreviewSlice> = (set, get) => ({
  previewHtml: null,
  previewLoading: false,
  previewError: null,
  previewExport: false,
  setPreviewExport: (value) => set({ previewExport: value }),
  refreshPreview: async () => {
    const { current, currentFile, content } = get();
    if (!current || !currentFile) return;
    set({ previewLoading: true, previewError: null });
    try {
      const from = client.formatOfPath(currentFile.path);
      // Standalone: the converter returns a full document styled like the
      // app (current theme), so the preview looks exactly like the export.
      const options: Record<string, unknown> = {
        standalone: true,
        // Export view shows exactly what the export produces — the theme
        // follows the preview skin (white "paper" by default).
        theme: get().previewExport ? exportTheme() : getResolvedTheme(),
        // The selected CV template restyles the layout/typography — the
        // same template the export applies, so preview == export.
        template: getCvTemplate(),
      };
      // "Color paper" must render on a light surface so the document's
      // colors are visible — convert it with the color-paper theme (white
      // page + light-theme accent) instead of the app theme, then the skin
      // override keeps those colors.
      if (!get().previewExport && getPreviewSkin() === "color-paper") {
        options["theme"] = "color-paper";
      }
      // "Export view" reuses the exact print settings the export menu edits
      // (paper size / orientation / target pages) — the preview is linked
      // to the export, so what you see is what gets downloaded.
      if (get().previewExport) {
        const print = getExportOptions();
        if (print.enabled) {
          options["print"] = { paperSize: print.paperSize, orientation: print.orientation, pages: print.pages };
        }
      }
      let html = content;
      if (from !== "html") {
        const result = await client.convertTo({ from, to: "html", content, options });
        html = result.content ?? "";
      } else if (!/<html/i.test(content)) {
        // HTML main files are converted on the fly too: html→html passes the
        // fragment through and wraps it in the same themed standalone
        // document as markdown/latex. Complete documents (their own <head>/
        // styles) are left untouched.
        const result = await client.convertTo({ from: "html", to: "html", content, options });
        html = result.content ?? content;
      }
      // Local image references (assets/x.png) are served from the raw file
      // endpoint so the preview iframe can render them; references to files
      // that aren't in the project become an inline placeholder instead of a
      // 404 request (see rewriteImageSrcs).
      html = client.rewriteImageSrcs(html, current.meta.id, new Set(current.files.map((f) => f.path)));
      set({ previewHtml: html });
    } catch (err) {
      // Shown in the preview pane, but also keep a console trail for debugging.
      logger.warn("preview render failed", err);
      set({ previewError: err instanceof Error ? err.message : "Preview failed" });
    } finally {
      set({ previewLoading: false });
    }
  },
});
