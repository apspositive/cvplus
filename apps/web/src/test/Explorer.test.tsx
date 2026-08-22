import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FileInfo, ParseResult, ProjectMeta } from "@cvgood/shared";
import Explorer from "../components/Explorer";
import { useStore } from "../store/useStore";
import * as client from "../api/client";

vi.mock("../api/client", () => ({
  listProjects: vi.fn(),
  getProject: vi.fn(),
  createProject: vi.fn(),
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
  exportProject: vi.fn(),
  importFile: vi.fn(),
  exportToCloud: vi.fn(),
  getFile: vi.fn(),
  saveFile: vi.fn(),
  createFile: vi.fn(),
  deleteFile: vi.fn(),
  renameFile: vi.fn(),
  getStructure: vi.fn(),
  applySections: vi.fn(),
  splitDocument: vi.fn(),
  getChanges: vi.fn(),
  commitChanges: vi.fn(),
  getHistory: vi.fn(),
  getVersion: vi.fn(),
  restoreVersion: vi.fn(),
  getAudit: vi.fn(),
  convertTo: vi.fn(),
  extractText: vi.fn(),
  getConvertTools: vi.fn(),
  getAiProviders: vi.fn(),
  putAiSettings: vi.fn(),
  streamChat: vi.fn(),
  getCloudStatus: vi.fn(),
  cloudPush: vi.fn(),
  cloudPull: vi.fn(),
  downloadFile: vi.fn(),
  uploadImage: vi.fn(),
  isImagePath: vi.fn(() => false),
  isBinaryPath: vi.fn(() => false),
  imageRawUrl: vi.fn((_p: string, path: string) => `/api/raw/${path}`),
  rewriteImageSrcs: vi.fn((html: string) => html),
  formatOfPath: vi.fn(() => "markdown"),
  formatOfImportTarget: vi.fn(() => "markdown"),
  getOAuthProviders: vi.fn(async () => ({ providers: [] })),
  oauthStartUrl: vi.fn((p: string) => `/api/auth/oauth/${p}/start`),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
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

const structure: ParseResult = {
  format: "markdown",
  nodes: [
    {
      id: "root",
      kind: "root",
      title: "Document",
      level: 0,
      filePath: "main.md",
      startLine: 1,
      endLine: 12,
      children: [
        {
          id: "preamble",
          kind: "preamble",
          title: "Preamble",
          level: 1,
          filePath: "main.md",
          startLine: 1,
          endLine: 2,
          children: [],
        },
        {
          id: "1:3:overview",
          kind: "section",
          title: "Overview",
          level: 1,
          filePath: "main.md",
          startLine: 3,
          endLine: 8,
          children: [
            {
              id: "2:5:details",
              kind: "subsection",
              title: "Details",
              level: 2,
              filePath: "main.md",
              startLine: 5,
              endLine: 8,
              children: [],
            },
          ],
        },
      ],
    },
  ],
  stats: { words: 120, chars: 700, lines: 12, sections: 2 },
  warnings: [],
};

const files: FileInfo[] = [
  { path: "main.md", name: "main.md", size: 700, updatedAt: "2026-01-02T00:00:00.000Z" },
  { path: "notes.md", name: "notes.md", size: 100, updatedAt: "2026-01-01T00:00:00.000Z" },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(client.getStructure).mockResolvedValue(structure);
  useStore.setState({
    current: { meta, files, structure },
    currentFile: files[0],
    content: "# Resume\n\nHello",
    selectedSectionId: null,
    toasts: [],
    confirm: null,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderExplorer() {
  return render(<Explorer />);
}

describe("Explorer", () => {
  it("renders files and the section tree with nested children", () => {
    renderExplorer();

    expect(screen.getByText("main.md")).toBeInTheDocument();
    expect(screen.getByText("notes.md")).toBeInTheDocument();
    expect(screen.getByText("main")).toBeInTheDocument(); // "main" badge

    expect(screen.getByText("Preamble")).toBeInTheDocument();
    expect(screen.getByText("Overview")).toBeInTheDocument();
    expect(screen.getByText("Details")).toBeInTheDocument();
  });

  it("selects a section on click", async () => {
    const user = userEvent.setup();
    renderExplorer();

    await user.click(screen.getByText("Overview"));

    expect(useStore.getState().selectedSectionId).toBe("1:3:overview");
  });

  it("renames a section via the store and client", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("prompt", vi.fn(() => "New Overview"));
    vi.mocked(client.applySections).mockResolvedValue({ content: "# New Overview", structure });

    renderExplorer();

    const row = screen.getByText("Overview").closest<HTMLElement>(".tree-row");
    await user.click(within(row!).getByTitle("Rename section"));

    expect(client.applySections).toHaveBeenCalledWith(
      "p1",
      [{ op: "rename", id: "1:3:overview", title: "New Overview" }],
      "main.md",
    );
    expect(useStore.getState().content).toBe("# New Overview");
  });

  it("deletes a section after confirmation", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.mocked(client.applySections).mockResolvedValue({ content: "", structure });

    renderExplorer();

    const row = screen.getByText("Overview").closest<HTMLElement>(".tree-row");
    await user.click(within(row!).getByTitle("Delete section"));

    expect(globalThis.confirm).toHaveBeenCalled();
    expect(client.applySections).toHaveBeenCalledWith(
      "p1",
      [{ op: "delete", id: "1:3:overview" }],
      "main.md",
    );
  });

  it("renames a file and keeps the open file pointed at the new path", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("prompt", vi.fn(() => "cv.md"));
    vi.mocked(client.renameFile).mockResolvedValue({
      path: "cv.md",
      name: "cv.md",
      size: 700,
      updatedAt: "2026-01-02T00:00:00.000Z",
    });
    vi.mocked(client.getProject).mockResolvedValue({
      meta,
      files: [{ path: "cv.md", name: "cv.md", size: 700, updatedAt: "2026-01-02T00:00:00.000Z" }, files[1]],
      structure,
    });
    vi.mocked(client.getFile).mockResolvedValue({
      path: "cv.md",
      name: "cv.md",
      content: "# Resume\n\nHello",
      size: 700,
      updatedAt: "2026-01-02T00:00:00.000Z",
    });

    renderExplorer();

    const row = screen.getByText("main.md").closest<HTMLElement>(".file-row");
    await user.click(within(row!).getByTitle("Rename file"));

    expect(client.renameFile).toHaveBeenCalledWith("p1", "main.md", "cv.md");
    expect(useStore.getState().currentFile?.path).toBe("cv.md");
  });

  it("uploads an image via the header button and refreshes the file list", async () => {
    const image = { path: "images/photo.png", name: "photo.png", size: 42, updatedAt: "2026-01-03T00:00:00.000Z" };
    vi.mocked(client.uploadImage).mockResolvedValue({ file: image });
    vi.mocked(client.getProject).mockResolvedValue({ meta, files: [...files, image], structure });

    const { container } = renderExplorer();
    expect(screen.getByRole("button", { name: "Upload image" })).toBeInTheDocument();

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["png"], "photo.png", { type: "image/png" });
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });

    expect(client.uploadImage).toHaveBeenCalledWith("p1", file);
    expect(await screen.findByText("photo.png")).toBeInTheDocument();
  });

  it("groups files into folders and opens the whole document from the folder", async () => {
    const user = userEvent.setup();
    const split = { folder: "sections", pieces: ["sections/01-objective.md"], mainFile: "main.md" };
    const piece = { path: "sections/01-objective.md", name: "01-objective.md", size: 10, updatedAt: "2026-01-03T00:00:00.000Z" };
    useStore.setState({ current: { meta, files: [...files, piece], structure, split } });
    vi.mocked(client.getFile).mockResolvedValue({
      path: "main.md",
      name: "main.md",
      content: "# Resume\n\n## Objective\n",
      size: 30,
      updatedAt: "2026-01-02T00:00:00.000Z",
    });

    renderExplorer();
    expect(screen.getByText("sections/")).toBeInTheDocument();
    await user.click(screen.getByText("sections/"));

    // The sections folder opens the merged document (all sections).
    expect(client.getFile).toHaveBeenCalledWith("p1", "main.md");
  });

  it("opens the whole document from the Document root row", async () => {
    const user = userEvent.setup();
    vi.mocked(client.getFile).mockResolvedValue({
      path: "main.md",
      name: "main.md",
      content: "# Resume\n",
      size: 3,
      updatedAt: "2026-01-02T00:00:00.000Z",
    });

    renderExplorer();
    await user.click(screen.getByText("Document"));

    expect(client.getFile).toHaveBeenCalledWith("p1", "main.md");
  });

  it("opens the piece file when a section is selected in a split document", async () => {
    const user = userEvent.setup();
    const split = {
      folder: "sections",
      pieces: ["sections/00-preamble.md", "sections/01-objective.md", "sections/02-experience.md"],
      mainFile: "main.md",
    };
    const pieceFiles = [
      { path: "sections/00-preamble.md", name: "00-preamble.md", size: 5, updatedAt: "2026-01-03T00:00:00.000Z" },
      { path: "sections/01-objective.md", name: "01-objective.md", size: 5, updatedAt: "2026-01-03T00:00:00.000Z" },
      { path: "sections/02-experience.md", name: "02-experience.md", size: 5, updatedAt: "2026-01-03T00:00:00.000Z" },
    ];
    const cvStructure: ParseResult = {
      format: "markdown",
      stats: { words: 10, chars: 60, lines: 10, sections: 3 },
      warnings: [],
      nodes: [
        {
          id: "0:1:root",
          kind: "root",
          title: "Document",
          level: 0,
          startLine: 1,
          endLine: 10,
          filePath: "main.md",
          children: [
            {
              id: "1:1:name",
              kind: "h1",
              title: "Resume",
              level: 1,
              startLine: 1,
              endLine: 10,
              filePath: "main.md",
              children: [
                { id: "2:3:objective", kind: "h2", title: "Objective", level: 2, startLine: 3, endLine: 5, filePath: "main.md", children: [] },
                { id: "2:6:experience", kind: "h2", title: "Experience", level: 2, startLine: 6, endLine: 10, filePath: "main.md", children: [] },
              ],
            },
          ],
        },
      ],
    };
    useStore.setState({
      current: { meta, files: [files[0], ...pieceFiles], structure: cvStructure, split },
      currentFile: files[0], // main.md is open — the merged view
      content: "# Resume\n",
    });
    vi.mocked(client.getFile).mockResolvedValue({
      path: "sections/01-objective.md",
      name: "01-objective.md",
      content: "## Objective\n",
      size: 5,
      updatedAt: "2026-01-03T00:00:00.000Z",
    });

    renderExplorer();
    await user.click(screen.getByText("Objective"));

    // Selecting the section opens only that section's piece.
    expect(client.getFile).toHaveBeenCalledWith("p1", "sections/01-objective.md");
    expect(useStore.getState().selectedSectionId).toBe("2:3:objective");
  });

  it("renders image files with an image badge and never opens them as text", async () => {
    const user = userEvent.setup();
    const image = { path: "images/photo.png", name: "photo.png", size: 42, updatedAt: "2026-01-03T00:00:00.000Z" };
    vi.mocked(client.isImagePath).mockImplementation((p) => p.endsWith(".png"));
    vi.mocked(client.isBinaryPath).mockImplementation((p) => p.endsWith(".png"));
    useStore.setState({
      current: { meta, files: [...files, image], structure },
      toasts: [],
    });

    renderExplorer();
    expect(screen.getByText("img")).toBeInTheDocument();

    await user.click(screen.getByText("photo.png"));

    // Images are binary dependency files — opening them as text is refused
    // and the user gets a hint instead.
    expect(client.getFile).not.toHaveBeenCalled();
    expect(useStore.getState().toasts.some((t) => t.kind === "info")).toBe(true);
  });
});
