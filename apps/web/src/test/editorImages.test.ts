import { describe, it, expect } from "vitest";
import { EditorState, Text } from "@codemirror/state";
import { deleteCharBackward, deleteCharForward } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import {
  imageAtomicRanges,
  imageDecorations,
  imageWidgetField,
  parseImageAttrs,
  resolveImageSrc,
} from "../editorImages";

describe("resolveImageSrc", () => {
  it("keeps embedded, external, absolute and fragment sources as-is", () => {
    expect(resolveImageSrc("data:image/png;base64,AAAA", "p1")).toBe("data:image/png;base64,AAAA");
    expect(resolveImageSrc("https://x.dev/a.png", "p1")).toBe("https://x.dev/a.png");
    expect(resolveImageSrc("/abs/a.png", "p1")).toBe("/abs/a.png");
    expect(resolveImageSrc("#frag", "p1")).toBe("#frag");
  });

  it("resolves relative project assets through the raw endpoint", () => {
    expect(resolveImageSrc("assets/photo.png", "p1")).toBe("/api/projects/p1/files/assets%2Fphoto.png/raw");
    // Without a project there is nothing to serve them from.
    expect(resolveImageSrc("assets/photo.png", null)).toBeNull();
    expect(resolveImageSrc("", "p1")).toBeNull();
  });

  it("swaps refs to files missing from the project for an inline placeholder (no 404)", () => {
    const known = new Set(["assets/photo.png"]);
    expect(resolveImageSrc("assets/photo.png", "p1", known)).toBe("/api/projects/p1/files/assets%2Fphoto.png/raw");
    expect(resolveImageSrc("assets/logo.png", "p1", known)).toMatch(/^data:image\/svg\+xml;utf8,/);
    // Embedded/external sources are never touched by the known-files check.
    expect(resolveImageSrc("data:image/png;base64,AAAA", "p1", known)).toBe("data:image/png;base64,AAAA");
    expect(resolveImageSrc("https://x.dev/a.png", "p1", known)).toBe("https://x.dev/a.png");
  });
});

describe("parseImageAttrs", () => {
  it("parses width (bare numbers become px, percents pass through)", () => {
    expect(parseImageAttrs("{width=300}").width).toBe("300px");
    expect(parseImageAttrs("{w=300}").width).toBe("300px");
    expect(parseImageAttrs("{width=60%}").width).toBe("60%");
    expect(parseImageAttrs("{width=300,align=center}").width).toBe("300px");
  });

  it("parses alignment", () => {
    expect(parseImageAttrs("{align=center}").align).toBe("center");
    expect(parseImageAttrs("{align=right}").align).toBe("right");
    expect(parseImageAttrs("{align=sideways}").align).toBeNull();
    expect(parseImageAttrs(undefined).align).toBeNull();
  });
});

function widgetImgs(docText: string, projectId: string | null, knownPaths?: ReadonlySet<string>) {
  const doc = Text.of(docText.split("\n"));
  const set = imageDecorations(doc, projectId, knownPaths);
  const out: { from: number; to: number; img: HTMLImageElement }[] = [];
  set.between(0, doc.length, (from, to, deco) => {
    const widget = (deco as { spec: { widget?: { toDOM: () => HTMLElement } } }).spec.widget;
    if (!widget) return;
    out.push({ from, to, img: widget.toDOM() as HTMLImageElement });
  });
  return out;
}

describe("imageDecorations", () => {
  it("hides markdown images (incl. base64 data URIs) behind image widgets", () => {
    const b64 = "![A](data:image/png;base64,AAAA)";
    const out = widgetImgs(b64, "p1");
    expect(out).toHaveLength(1);
    // The whole markdown range is replaced by the widget.
    expect(out[0].from).toBe(0);
    expect(out[0].to).toBe(b64.length);
    expect(out[0].img.getAttribute("src")).toBe("data:image/png;base64,AAAA");
    expect(out[0].img.alt).toBe("A");
  });

  it("renders relative assets via the raw endpoint and honors width + standalone block layout", () => {
    const out = widgetImgs("![B](assets/b.png){width=300}", "p1");
    expect(out).toHaveLength(1);
    expect(out[0].img.getAttribute("src")).toBe("/api/projects/p1/files/assets%2Fb.png/raw");
    expect(out[0].img.style.maxWidth).toBe("300px");
    // Standalone line → block class (centered).
    expect(out[0].img.className).toContain("cm-image-block");
  });

  it("renders a placeholder widget for refs missing from the project file list", () => {
    const known = new Set(["assets/a.png"]);
    const out = widgetImgs("![B](assets/b.png)", "p1", known);
    expect(out).toHaveLength(1);
    // The widget is still shown (the author sees a picture is missing), but
    // its src is inline — no raw-endpoint request, no 404.
    expect(out[0].img.getAttribute("src")).toMatch(/^data:image\/svg\+xml;utf8,/);
  });

  it("keeps inline images inline (no block class) and ignores non-images", () => {
    const out = widgetImgs("Look: ![B](assets/b.png) more text.", "p1");
    expect(out).toHaveLength(1);
    expect(out[0].img.className).toBe("cm-image-widget");
    expect(widgetImgs("No images here, just [a link](assets/x.png).", "p1")).toHaveLength(0);
  });

  it("does not render anything without a project for relative paths", () => {
    expect(widgetImgs("![B](assets/b.png)", null)).toHaveLength(0);
  });
});

describe("imageWidgetField", () => {
  it("provides the image decorations through EditorState", () => {
    const field = imageWidgetField("p1", true);
    const state = EditorState.create({ doc: "![A](data:image/png;base64,QQ==)", extensions: [field] });
    let count = 0;
    state.field(field).between(0, state.doc.length, () => {
      count++;
    });
    expect(count).toBe(1);
  });

  it("stays empty when disabled (non-markdown files)", () => {
    const field = imageWidgetField(null, false);
    const state = EditorState.create({ doc: "![A](data:image/png;base64,QQ==)", extensions: [field] });
    let count = 0;
    state.field(field).between(0, state.doc.length, () => {
      count++;
    });
    expect(count).toBe(0);
  });
});

describe("imageAtomicRanges", () => {
  it("marks the image markdown (incl. base64) as atomic ranges", () => {
    const b64 = "![A](data:image/png;base64,AAAA)";
    const asset = "![B](assets/b.png){width=300}";
    const doc = Text.of([b64, "text", asset]);
    const set = imageAtomicRanges(doc, "p1", true);
    const ranges: { from: number; to: number }[] = [];
    set.between(0, doc.length, (from, to) => {
      ranges.push({ from, to });
    });
    expect(ranges).toEqual([
      { from: 0, to: b64.length },
      { from: b64.length + 1 + "text".length + 1, to: b64.length + 1 + "text".length + 1 + asset.length },
    ]);
  });

  it("is empty when disabled or without a project for relative assets", () => {
    const count = (set: { between: (f: number, t: number, cb: () => void) => void }) => {
      let n = 0;
      set.between(0, 1e9, () => n++);
      return n;
    };
    const doc = Text.of(["![B](assets/b.png)"]);
    expect(count(imageAtomicRanges(doc, "p1", false))).toBe(0);
    expect(count(imageAtomicRanges(doc, null, true))).toBe(0);
  });

  it("Backspace/Delete next to an image removes the whole resource", () => {
    const img = "![A](data:image/png;base64,AAAA)";
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    const make = (doc: string) =>
      new EditorView({
        state: EditorState.create({
          doc,
          extensions: [imageWidgetField("p1", true), EditorView.atomicRanges.of((v) => imageAtomicRanges(v.state.doc, "p1", true))],
        }),
        parent,
      });
    try {
      // Backspace just after the image deletes the whole image.
      const v1 = make(`${img} tail`);
      v1.dispatch({ selection: { anchor: img.length } });
      expect(deleteCharBackward(v1)).toBe(true);
      expect(v1.state.doc.toString()).toBe(" tail");
      v1.destroy();

      // Delete at the image start deletes the whole image too.
      const v2 = make(`${img} tail`);
      v2.dispatch({ selection: { anchor: 0 } });
      expect(deleteCharForward(v2)).toBe(true);
      expect(v2.state.doc.toString()).toBe(" tail");
      v2.destroy();
    } finally {
      parent.remove();
    }
  });
});
