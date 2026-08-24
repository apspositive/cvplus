/**
 * Render images inside the CodeMirror editor instead of their raw markdown.
 *
 * `![alt](src)` references — including huge base64 data URIs produced by the
 * "insert image" button — are hidden from the document view and replaced by a
 * widget that shows the actual image (data URIs render directly; project
 * assets resolve through the raw file endpoint). Optional pandoc-style sizing
 * (`{width=300}`) is honored so image formatting is visible while editing.
 * The markdown text itself is untouched in the document.
 */

import { RangeSet, RangeSetBuilder, RangeValue, StateField, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { imageRawUrl, MISSING_IMAGE_DATA_URI } from "./api/client";

/**
 * Resolve an image src to something an <img> can load, or null when unknown.
 * `knownPaths` (the project's file list) turns references to files that are
 * not in the project into an inline placeholder — the raw endpoint would
 * otherwise 404 on every render of a stale reference.
 */
export function resolveImageSrc(src: string, projectId: string | null, knownPaths?: ReadonlySet<string>): string | null {
  if (!src) return null;
  if (/^(data:|https?:|\/|#)/i.test(src)) return src; // embedded / external / absolute / fragment
  if (!projectId) return null; // relative project asset needs a project
  if (knownPaths && !knownPaths.has(src)) return MISSING_IMAGE_DATA_URI;
  return imageRawUrl(projectId, src); // relative project asset
}

export interface ParsedImageAttrs {
  /** CSS max-width (e.g. "300px" / "60%") or null. */
  width: string | null;
  /** true when the image should be centered on its own line. */
  align: "center" | "left" | "right" | null;
}

/** Parse `{width=300,align=center}`-style attributes (same rules as the converter). */
export function parseImageAttrs(raw: string | undefined): ParsedImageAttrs {
  const out: ParsedImageAttrs = { width: null, align: null };
  if (!raw) return out;
  for (const part of raw.replace(/^\{|\}$/g, "").split(/[,\s]+/)) {
    if (!part.includes("=")) continue;
    const [key, ...rest] = part.split("=");
    const value = rest.join("=").trim().replace(/^["']|["']$/g, "");
    const k = key.trim().toLowerCase();
    if ((k === "width" || k === "w") && value) {
      // Bare numbers become px (matching the converter's HTML output).
      if (/^\d+$/.test(value)) out.width = `${value}px`;
      else if (!/%|px|em|rem|vw|in|cm|mm/i.test(value)) out.width = `${value}px`;
      else out.width = value;
    } else if (k === "align" && (value === "center" || value === "left" || value === "right")) {
      out.align = value;
    }
  }
  return out;
}

class MarkdownImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
    readonly width: string | null,
    readonly block: boolean,
  ) {
    super();
  }

  eq(other: MarkdownImageWidget): boolean {
    return other.src === this.src && other.alt === this.alt && other.width === this.width && other.block === this.block;
  }

  toDOM(): HTMLElement {
    const img = document.createElement("img");
    img.src = this.src;
    img.alt = this.alt;
    if (this.width) img.style.maxWidth = this.width;
    img.className = this.block ? "cm-image-widget cm-image-block" : "cm-image-widget";
    return img;
  }
}

/** Build the decoration set replacing every markdown image with an image widget. */
export function imageDecorations(doc: Text, projectId: string | null, knownPaths?: ReadonlySet<string>): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const re = /!\[([^\]]*)\]\(([^)\s][^)]*)\)(\{[^}]*\})?/g;
  for (let ln = 1; ln <= doc.lines; ln++) {
    const line = doc.line(ln);
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line.text))) {
      const src = m[2].trim();
      const resolved = resolveImageSrc(src, projectId, knownPaths);
      if (!resolved) continue;
      const attrs = parseImageAttrs(m[3]);
      const from = line.from + m.index;
      const to = from + m[0].length;
      const standalone = line.text.trim() === m[0].trim();
      const widget = new MarkdownImageWidget(resolved, m[1], attrs.width, standalone);
      builder.add(from, to, Decoration.replace({ widget }));
    }
  }
  return builder.finish();
}

/** Placeholder value for the atomic ranges (only the positions matter). */
class AtomicMark extends RangeValue {
  eq(_other: AtomicMark): boolean {
    return true;
  }
}
const ATOMIC = new AtomicMark();

/**
 * Atomic ranges covering the image markdown. When a selection endpoint would
 * enter one (cursor inside the hidden base64, or a delete touching it), the
 * delete commands extend to the whole range — so pressing Backspace/Delete
 * next to an image removes the image, never a single base64 character.
 */
export function imageAtomicRanges(doc: Text, projectId: string | null, enabled: boolean, knownPaths?: ReadonlySet<string>): RangeSet<AtomicMark> {
  if (!enabled) return RangeSet.empty;
  const builder = new RangeSetBuilder<AtomicMark>();
  const re = /!\[([^\]]*)\]\(([^)\s][^)]*)\)(\{[^}]*\})?/g;
  for (let ln = 1; ln <= doc.lines; ln++) {
    const line = doc.line(ln);
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line.text))) {
      if (!resolveImageSrc(m[2].trim(), projectId, knownPaths)) continue;
      builder.add(line.from + m.index, line.from + m.index + m[0].length, ATOMIC);
    }
  }
  return builder.finish();
}

/**
 * Decoration field that keeps the image widgets in sync with the document.
 * Recomputes on every document change (cheap line scan); remaps otherwise.
 * When `enabled` is false (non-markdown files) it stays empty.
 */
export function imageWidgetField(projectId: string | null, enabled: boolean, knownPaths?: ReadonlySet<string>): StateField<DecorationSet> {
  return StateField.define<DecorationSet>({
    create: (state) => (enabled ? imageDecorations(state.doc, projectId, knownPaths) : Decoration.none),
    update(deco, tr) {
      if (!enabled) return Decoration.none;
      if (tr.docChanged) return imageDecorations(tr.state.doc, projectId, knownPaths);
      return deco.map(tr.changes);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}
