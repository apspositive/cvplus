import path from "node:path";
import { fileExists, readFileBuffer } from "../storage/storage";

/**
 * Image handling for documents.
 *
 * Images are stored as ordinary project files under `assets/` (same level as
 * `originals/`) and referenced from the document with relative paths
 * (`![alt](assets/photo.png)` or `<img src="assets/photo.png">`). This module
 * knows how to recognize images, serve them with the right content type, and
 * — at export time — inline local references as data URIs so standalone
 * HTML/PDF exports render the images without the project folder.
 */

export const IMAGE_EXTENSIONS = new Set([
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

export function isImageFilename(name: string): boolean {
  return IMAGE_EXTENSIONS.has(path.extname(name).toLowerCase());
}

/** True for non-editable binary assets stored alongside documents (images, PDFs). */
export function isBinaryFilename(name: string): boolean {
  return isImageFilename(name) || path.extname(name).toLowerCase() === ".pdf";
}

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".avif": "image/avif",
  ".apng": "image/apng",
  ".jfif": "image/jpeg",
  ".heic": "image/heic",
  ".heif": "image/heif",
};

export function imageMime(name: string): string {
  return MIME_BY_EXT[path.extname(name).toLowerCase()] ?? "application/octet-stream";
}

/** Sanitize an uploaded file name into a safe `<base><lowercase-ext>` for storage. */
export function safeFileName(originalName: string): string {
  const ext = path.extname(originalName).toLowerCase();
  const base = path
    .basename(originalName, ext)
    .replace(/[^a-zA-Z0-9._ -]/g, "-")
    .trim();
  return `${base || "file"}${ext}`;
}

/** Cap: don't inline gigantic files into an export document. */
const MAX_INLINE_BYTES = 8 * 1024 * 1024;

/**
 * Inline placeholder for image references that point at files missing from
 * the project (mirrors `MISSING_IMAGE_DATA_URI` in the web app, which uses the
 * same glyph). Used when freezing self-contained documents (published
 * snapshots) so a stale reference can't 404 in a reader's console.
 */
export const MISSING_IMAGE_DATA_URI =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'>" +
      "<rect width='64' height='64' rx='6' fill='#1d2b2a'/>" +
      "<rect x='10' y='10' width='44' height='44' rx='4' fill='none' stroke='#9db0ad' stroke-width='2'/>" +
      "<path d='M18 46 L30 30 L38 40 L44 32 L52 46 Z' fill='#9db0ad' opacity='0.55'/>" +
      "</svg>",
  );

/** True for a relative local image reference (not external/absolute/fragment). */
function isLocalImageRef(src: string): boolean {
  return Boolean(src) && !/^(https?:|data:|#|\/)/i.test(src) && isImageFilename(src);
}

/** Base64 data URI for a project image, or null when it cannot be inlined. */
function inlineDataUri(projectId: string, src: string): string | null {
  if (!src || /^(https?:|data:|#|\/)/i.test(src)) return null; // external / absolute / fragment
  if (!isImageFilename(src)) return null;
  if (!fileExists(projectId, src)) return null;
  const { buffer } = readFileBuffer(projectId, src);
  if (buffer.length === 0 || buffer.length > MAX_INLINE_BYTES) return null;
  return `data:${imageMime(src)};base64,${buffer.toString("base64")}`;
}

/**
 * Replace local image references in a document with base64 data URIs:
 * markdown `![alt](assets/x.png)` and HTML `<img src="assets/x.png">`.
 * External URLs, data URIs, fragments and missing files are left untouched
 * unless `placeholderMissing` is set — then a local reference to a file that
 * is not in the project becomes an inline placeholder instead (so the frozen
 * snapshot stays self-contained and never 404s).
 */
export function inlineProjectImages(projectId: string, content: string, placeholderMissing = false): string {
  const replace = (src: string): string | null => {
    const data = inlineDataUri(projectId, src);
    if (data) return data;
    if (placeholderMissing && isLocalImageRef(src)) return MISSING_IMAGE_DATA_URI;
    return null;
  };
  let out = content.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:[^)]*)\)/g, (match, alt: string, src: string) => {
    const data = replace(src);
    return data ? `![${alt}](${data})` : match;
  });
  out = out.replace(/<img\b[^>]*\bsrc=(?:"([^"]+)"|'([^']+)')[^>]*>/gi, (tag, dq?: string, sq?: string) => {
    const src = dq ?? sq;
    if (!src) return tag;
    const data = replace(src);
    return data ? tag.replace(src, data) : tag;
  });
  return out;
}
