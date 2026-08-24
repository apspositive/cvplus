import { describe, it, expect } from "vitest";
import { ASSETS_DIR, droppedFiles, imageMarkdown, isSupportedDocument, splitDropped, splitDroppedFiles } from "../assets";

describe("assets (drag & drop helpers)", () => {
  it("stores images in the assets folder by default", () => {
    expect(ASSETS_DIR).toBe("assets");
  });

  it("extracts files from a drag event's dataTransfer", () => {
    const png = new File(["x"], "a.png");
    const md = new File(["# hi"], "notes.md");
    expect(droppedFiles({ dataTransfer: { files: [png, md] } as unknown as DataTransfer })).toEqual([png, md]);
    expect(droppedFiles({ dataTransfer: null })).toEqual([]);
  });

  it("splits dropped files into images and documents by extension", () => {
    const png = new File(["x"], "photo.png");
    const svg = new File(["x"], "logo.SVG");
    const jpeg = new File(["x"], "scan.jpeg");
    const doc = new File(["# hi"], "notes.md");
    const pdf = new File(["x"], "cv.pdf");
    const tex = new File(["x"], "paper.tex");

    const { images, documents } = splitDropped([png, doc, svg, pdf, jpeg, tex]);
    expect(images.map((f) => f.name).sort()).toEqual(["logo.SVG", "photo.png", "scan.jpeg"]);
    expect(documents.map((f) => f.name).sort()).toEqual(["cv.pdf", "notes.md", "paper.tex"]);
  });

  it("recognizes the supported document extensions", () => {
    const supported = ["cv.pdf", "notes.md", "notes.markdown", "paper.tex", "page.LATEX", "index.html", "page.htm", "snapshot.json"];
    for (const name of supported) expect(isSupportedDocument({ name })).toBe(true);
    const unsupported = ["setup.exe", "archive.zip", "song.mp3", "notes.txt", "table.xlsx"];
    for (const name of unsupported) expect(isSupportedDocument({ name })).toBe(false);
  });

  it("splits drops into images, supported documents and unsupported files", () => {
    const png = new File(["x"], "photo.png");
    const pdf = new File(["x"], "cv.pdf");
    const tex = new File(["x"], "paper.tex");
    const exe = new File(["MZ"], "setup.exe");
    const zip = new File(["PK"], "archive.zip");

    const { images, documents, unsupported } = splitDroppedFiles([png, pdf, tex, exe, zip]);
    expect(images.map((f) => f.name)).toEqual(["photo.png"]);
    expect(documents.map((f) => f.name).sort()).toEqual(["cv.pdf", "paper.tex"]);
    expect(unsupported.map((f) => f.name).sort()).toEqual(["archive.zip", "setup.exe"]);
  });

  it("builds the markdown reference from the stored path", () => {
    expect(imageMarkdown({ path: "assets/photo.png", name: "photo.png" })).toBe("![photo](assets/photo.png)");
    expect(imageMarkdown({ path: "assets/my-photo.png", name: "my-photo.png" })).toBe("![my-photo](assets/my-photo.png)");
  });
});
