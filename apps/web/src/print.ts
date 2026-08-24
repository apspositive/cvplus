import { convertTo, formatOfPath, getFile, getProject, rewriteImageSrcs } from "./api/client";
import { getExportOptions } from "./exportOptions";
import { getCvTemplate } from "./cvTemplate";
import { exportTheme } from "./previewSkin";

/**
 * Print the project's document from the browser.
 *
 * The document is converted to a standalone HTML page with exactly the export
 * settings (theme from the preview skin, the selected CV template, and the
 * print-optimized paper/orientation/pages options — the same inputs the
 * preview's "Export view" uses), then rendered into a hidden same-origin
 * iframe and sent to the browser's print dialog. The user gets the printed
 * document — not the app chrome — and can pick the printer/PDF as usual.
 *
 * `getProject` / `getFile` / `convertTo` may reject (network, converter down)
 * — the caller decides how to surface that (the export menu toasts it).
 */
export async function printProject(projectId: string): Promise<void> {
  const detail = await getProject(projectId);
  const mainFile = detail.meta.mainFile;
  const { content } = await getFile(projectId, mainFile);

  const options: Record<string, unknown> = { standalone: true, theme: exportTheme() };
  const template = getCvTemplate();
  if (template) options.template = template;
  const print = getExportOptions();
  if (print.enabled) {
    options.print = { paperSize: print.paperSize, orientation: print.orientation, pages: print.pages };
  }

  const result = await convertTo({ from: formatOfPath(mainFile), to: "html", content, options });
  const html = rewriteImageSrcs(result.content ?? "", projectId);
  await printHtml(html);
}

/**
 * Render `html` into a hidden iframe and call `print()` on it. The iframe is
 * removed after the print dialog closes (in most browsers `print()` blocks
 * until then, so this resolves afterwards). Same-origin srcdoc means relative
 * image/asset URLs resolve like they do in the preview.
 */
function printHtml(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.position = "fixed";
    frame.style.right = "0";
    frame.style.bottom = "0";
    frame.style.width = "0";
    frame.style.height = "0";
    frame.style.border = "0";
    frame.srcdoc = html;

    const cleanup = () => {
      frame.removeEventListener("load", onLoad);
      frame.remove();
    };

    const onLoad = () => {
      const win = frame.contentWindow;
      if (!win) {
        cleanup();
        reject(new Error("Print window unavailable"));
        return;
      }
      // Give the frame a tick to finalize layout/images, then print. Most
      // browsers block on print() until the dialog closes.
      setTimeout(() => {
        try {
          win.focus();
          win.print();
          cleanup();
          resolve();
        } catch (err) {
          cleanup();
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      }, 120);
    };

    frame.addEventListener("load", onLoad);
    document.body.appendChild(frame);
  });
}
