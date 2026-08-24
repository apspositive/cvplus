/**
 * Image asset helpers — the shared logic behind the drag & drop handlers and
 * the markdown references that documents use.
 *
 * Images live in the project's `assets/` folder (the same level as
 * `originals/`) and are referenced with relative paths, e.g.
 * `![alt](assets/photo.png)` or `<img src="assets/photo.png" width="300">`.
 * The preview serves them through the raw file endpoint and exports inline
 * them as data URIs.
 */

/** Default folder for uploaded images (same level as `originals/`). */
export const ASSETS_DIR = "assets";

/** Common image file extensions (must match the API's `IMAGE_EXTENSIONS`). */
const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".bmp",
  ".ico",
  ".tif",
  ".tiff",
  ".avif",
  ".apng",
  ".jfif",
  ".heic",
  ".heif",
]);

/** True when a dropped File is an image (by name extension). */
export function isImageFile(file: { name: string }): boolean {
  const lower = file.name.toLowerCase();
  for (const ext of IMAGE_EXTENSIONS) {
    if (lower.endsWith(ext)) return true;
  }
  return false;
}

/**
 * Document extensions the import pipeline explicitly understands (must match
 * the API's `detectSourceFormat` plus the catalogue import accept list).
 * Anything else (and non-images) is reported as unsupported on drop.
 */
const DOCUMENT_EXTENSIONS = new Set([".pdf", ".md", ".markdown", ".tex", ".latex", ".html", ".htm", ".json"]);

/** True when a dropped File is a supported document (PDF / Markdown / LaTeX / HTML / JSON snapshot). */
export function isSupportedDocument(file: { name: string }): boolean {
  const lower = file.name.toLowerCase();
  for (const ext of DOCUMENT_EXTENSIONS) {
    if (lower.endsWith(ext)) return true;
  }
  return false;
}

/** Files carried by a drag event (directories are excluded by the browser). */
export function droppedFiles(e: { dataTransfer: DataTransfer | null }): File[] {
  return e.dataTransfer ? [...e.dataTransfer.files] : [];
}

/**
 * Split dropped files into images (→ `assets/`), supported documents (→
 * import) and unsupported files (→ skipped with a toast).
 */
export function splitDroppedFiles(files: File[]): { images: File[]; documents: File[]; unsupported: File[] } {
  const images: File[] = [];
  const documents: File[] = [];
  const unsupported: File[] = [];
  for (const file of files) {
    if (isImageFile(file)) images.push(file);
    else if (isSupportedDocument(file)) documents.push(file);
    else unsupported.push(file);
  }
  return { images, documents, unsupported };
}

/** Split dropped files into images and documents (documents = every non-image). */
export function splitDropped(files: File[]): { images: File[]; documents: File[] } {
  const { images, documents, unsupported } = splitDroppedFiles(files);
  return { images, documents: [...documents, ...unsupported] };
}

/** `![alt](assets/name.png)` markdown reference for a stored image. */
export function imageMarkdown(file: { path: string; name: string }): string {
  const alt = file.name.replace(/\.[^.]+$/, "") || "image";
  return `![${alt}](${file.path})`;
}
