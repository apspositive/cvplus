import path from "node:path";
import { fileExists, readFileBuffer } from "../storage/storage";

/**
 * Image handling for documents.
 *
 * Images are stored as ordinary project files under `images/` and referenced
 * from the document with relative paths (`![alt](images/photo.png)`). This
 * module knows how to recognize images, serve them with the right content
 * type, and — at export time — inline local references as data URIs so
 * standalone HTML/PDF exports render the images without the project folder.
 */

export const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".avif"]);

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
  ".avif": "image/avif",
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
 * markdown `![alt](images/x.png)` and HTML `<img src="images/x.png">`.
 * External URLs, data URIs, fragments and missing files are left untouched.
 */
export function inlineProjectImages(projectId: string, content: string): string {
  let out = content.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:[^)]*)\)/g, (match, alt: string, src: string) => {
    const data = inlineDataUri(projectId, src);
    return data ? `![${alt}](${data})` : match;
  });
  out = out.replace(/<img\b[^>]*\bsrc=(?:"([^"]+)"|'([^']+)')[^>]*>/gi, (tag, dq?: string, sq?: string) => {
    const src = dq ?? sq;
    if (!src) return tag;
    const data = inlineDataUri(projectId, src);
    return data ? tag.replace(src, data) : tag;
  });
  return out;
}
