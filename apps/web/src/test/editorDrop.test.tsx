import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { FileInfo, ParseResult, ProjectMeta } from "@cvgood/shared";
import EditorPane from "../components/EditorPane";
import { useStore } from "../store/useStore";
import * as client from "../api/client";

vi.mock("../api/client", () => ({
  getProject: vi.fn(),
  getStructure: vi.fn(),
  getChanges: vi.fn(),
  getFile: vi.fn(),
  uploadImage: vi.fn(),
  importFile: vi.fn(),
  saveFile: vi.fn(),
  imageRawUrl: vi.fn((_p: string, path: string) => `/api/raw/${path}`),
  isImagePath: vi.fn((p: string) => /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i.test(p)),
  isBinaryPath: vi.fn(() => false),
  formatOfPath: vi.fn(() => "markdown"),
  formatOfImportTarget: vi.fn(() => "markdown"),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
  MISSING_IMAGE_DATA_URI: "data:image/svg+xml;utf8,<svg/>",
}));

const meta: ProjectMeta = {
  id: "p1",
  name: "Resume",
  description: "",
  mainFile: "main.md",
  format: "markdown",
  archived: false,
  ownerId: "u1",
  tags: [],
  published: false,
  publishedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
  stats: { words: 120, chars: 700, lines: 30, sections: 2 },
};

const file: FileInfo = { path: "main.md", name: "main.md", size: 700, updatedAt: "2026-01-02T00:00:00.000Z" };

const structure: ParseResult = {
  format: "markdown",
  nodes: [],
  stats: { words: 0, chars: 0, lines: 0, sections: 0 },
  warnings: [],
};

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  useStore.setState({
    current: { meta, files: [file], structure },
    currentFile: file,
    content: "# CV\n\nHello.\n",
    dirty: false,
    saveStatus: "saved",
    toasts: [],
    confirm: null,
  });
  vi.mocked(client.getProject).mockResolvedValue({ meta, files: [file], structure });
  vi.mocked(client.getStructure).mockResolvedValue(structure);
  vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
});

describe("EditorPane drag & drop", () => {
  it("drops an image onto the editor window: uploads to assets/ and inserts the markdown reference", async () => {
    vi.mocked(client.uploadImage).mockResolvedValue({
      file: { path: "assets/photo.png", name: "photo.png", size: 42, updatedAt: "2026-01-02T00:00:00.000Z" },
    });
    render(<EditorPane />);

    // > 256 KB so the linked form (not a data URI) is inserted.
    const photo = new File([new ArrayBuffer(300 * 1024)], "photo.png");
    const pane = document.querySelector(".editor-pane");
    expect(pane).not.toBeNull();
    await act(async () => {
      fireEvent.drop(pane!, { dataTransfer: { files: [photo] } });
    });

    await waitFor(() => {
      expect(client.uploadImage).toHaveBeenCalledWith("p1", photo);
      expect(useStore.getState().content).toContain("![photo](assets/photo.png)");
    });
  });

  it("highlights the editor while files hover it", () => {
    render(<EditorPane />);
    const pane = document.querySelector(".editor-pane") as HTMLElement;
    expect(pane.className).not.toContain("drop-active");
    fireEvent.dragOver(pane, { dataTransfer: { files: [] } });
    expect(pane.className).toContain("drop-active");
    fireEvent.dragLeave(pane);
    expect(pane.className).not.toContain("drop-active");
  });

  it("imports a dropped document and opens it in the editor", async () => {
    const imported = { path: "notes.md", name: "notes.md", size: 8, updatedAt: "2026-01-03T00:00:00.000Z" };
    vi.mocked(client.importFile).mockResolvedValue({ meta, files: [file, imported], structure });
    vi.mocked(client.getProject).mockResolvedValue({ meta, files: [file, imported], structure });
    vi.mocked(client.getFile).mockResolvedValue({ ...imported, content: "# Notes\n" });
    render(<EditorPane />);
    const pane = document.querySelector(".editor-pane") as HTMLElement;
    const notes = new File(["# Notes"], "notes.md");
    await act(async () => {
      fireEvent.drop(pane, { dataTransfer: { files: [notes] } });
    });
    await waitFor(() => {
      expect(client.importFile).toHaveBeenCalledWith("p1", [notes], "markdown");
      expect(useStore.getState().currentFile?.path).toBe("notes.md");
    });
  });

  it("skips unsupported dropped files with an info toast", async () => {
    render(<EditorPane />);
    const pane = document.querySelector(".editor-pane") as HTMLElement;
    const exe = new File(["MZ"], "setup.exe");
    await act(async () => {
      fireEvent.drop(pane, { dataTransfer: { files: [exe] } });
    });
    expect(client.importFile).not.toHaveBeenCalled();
    expect(useStore.getState().toasts.some((t) => t.kind === "info" && t.text.includes("not a supported document"))).toBe(true);
  });
});

describe("EditorPane asset viewer (binary files from the files tab)", () => {
  it("opens an image directly in the inline editor — no popup, no close button", () => {
    useStore.setState({ assetView: { path: "assets/photo.png", name: "photo.png", size: 42 } });
    render(<EditorPane />);

    expect(screen.getByText("assets/photo.png")).toBeInTheDocument();
    expect(screen.getByText("1 KB")).toBeInTheDocument();
    // The inline image editor is mounted (canvas area), not a read-only <img>.
    expect(document.querySelector(".image-editor")).not.toBeNull();
    expect(document.querySelector('img[alt="photo.png"]')).toBeNull();
    // No popup trigger and no close button in the image preview area.
    expect(screen.queryByRole("button", { name: /Edit image/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Close/ })).not.toBeInTheDocument();
    // No editor: the CodeMirror wrapper is not rendered.
    expect(document.querySelector(".cm-editor")).toBeNull();
  });

  it("renders an original PDF in a read-only iframe with a close button", () => {
    useStore.setState({ assetView: { path: "originals/cv.pdf", name: "cv.pdf", size: 1_500_000 } });
    render(<EditorPane />);

    const frame = screen.getByTitle("cv.pdf");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("src")).toBe("/api/raw/originals/cv.pdf?v=0");
    expect(screen.getByText("1.4 MB")).toBeInTheDocument();
    // PDFs are read-only — the close button stays.
    expect(screen.getByRole("button", { name: /Close/ })).toBeInTheDocument();
    expect(document.querySelector(".cm-editor")).toBeNull();
  });

  it("closing a PDF asset returns to the editor", () => {
    useStore.setState({ assetView: { path: "originals/cv.pdf", name: "cv.pdf", size: 42 } });
    render(<EditorPane />);

    fireEvent.click(screen.getByRole("button", { name: /Close/ }));
    expect(useStore.getState().assetView).toBeNull();
    expect(document.querySelector(".cm-editor")).not.toBeNull();
  });
});
