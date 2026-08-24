import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FileInfo, ParseResult, ProjectMeta, User } from "@cvgood/shared";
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
  getRefs: vi.fn(),
  getPublishStatus: vi.fn(),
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

const owner: User = {
  id: "u1",
  email: "a@b.dev",
  name: "Alice",
  role: "candidate",
  createdAt: "",
  profile: { headline: "", skills: [], location: "", tags: [], bio: "" },
};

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

  it("highlights the section under the editor cursor (current block) in the outline", () => {
    renderExplorer();

    // The editor tracks the cursor → the outline follows and highlights it.
    act(() => {
      useStore.setState({ currentSectionId: "2:5:details" });
    });
    expect(screen.getByText("Details").closest<HTMLElement>(".tree-row")).toHaveClass("tree-row-selected");
    expect(screen.getByText("Overview").closest<HTMLElement>(".tree-row")).not.toHaveClass("tree-row-selected");

    // Moving to another block switches the highlight (and the rows expose
    // their section id so the outline can scroll them into view).
    act(() => {
      useStore.setState({ currentSectionId: "1:3:overview" });
    });
    expect(screen.getByText("Overview").closest<HTMLElement>(".tree-row")).toHaveClass("tree-row-selected");
    expect(screen.getByText("Details").closest<HTMLElement>(".tree-row")).not.toHaveClass("tree-row-selected");
    expect(screen.getByText("Details").closest<HTMLElement>(".tree-row")?.dataset.sectionId).toBe("2:5:details");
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

  it("switches between the Project and History views (VS Code-style tabs)", async () => {
    const user = userEvent.setup();
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    vi.mocked(client.getHistory).mockResolvedValue({ versions: [] });
    vi.mocked(client.getRefs).mockResolvedValue({ refs: { branches: {}, tags: {}, head: "main" } });
    vi.mocked(client.getPublishStatus).mockResolvedValue({ published: false, publishedAt: null, versionId: null, salary: null, costRating: null, tags: [] });
    useStore.setState({ user: owner });

    renderExplorer();

    // Default view: project content (files + sections), no history panel.
    expect(screen.getByText("Files")).toBeInTheDocument();
    expect(screen.getByText("Sections")).toBeInTheDocument();
    expect(screen.queryByText(/Working tree clean/)).not.toBeInTheDocument();

    // History tab: it replaces the files/sections view entirely (and includes
    // the tags manager — no separate Tags tab).
    await user.click(screen.getByRole("tab", { name: "History" }));
    expect(screen.queryByText("Files")).not.toBeInTheDocument();
    expect(screen.queryByText("Sections")).not.toBeInTheDocument();
    expect(await screen.findByText(/Working tree clean/)).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Tags" })).not.toBeInTheDocument();

    // Back to project content.
    await user.click(screen.getByRole("tab", { name: "Project" }));
    expect(screen.getByText("Files")).toBeInTheDocument();
    expect(screen.getByText("Sections")).toBeInTheDocument();
    expect(screen.queryByText(/Working tree clean/)).not.toBeInTheDocument();
  });

  it("filters sections by the full text of the open document, not just titles", async () => {
    const user = userEvent.setup();
    useStore.setState({
      content: "# Resume\n\nIntroduction — Python expert\n\nMy skills: Go\n\nConclusion here\n",
    });

    renderExplorer();

    const search = screen.getByRole("searchbox", { name: /search sections/i });
    await user.type(search, "python");

    // "Python" only appears in the Overview section's body text (lines 3-8),
    // not in any title — the tree filters down to it and keeps its child.
    expect(screen.getByText("Overview")).toBeInTheDocument();
    expect(screen.getByText("Details")).toBeInTheDocument();
    expect(screen.queryByText("Preamble")).not.toBeInTheDocument();
    expect(screen.getByText("1 section matches")).toBeInTheDocument();
    // The Document root row is hidden while searching.
    expect(screen.queryByText("Document")).not.toBeInTheDocument();

    // Clearing the query restores the full outline.
    await user.clear(search);
    expect(screen.getByText("Preamble")).toBeInTheDocument();
  });

  it("renders image files with an image badge and previews them in the editor", async () => {
    const user = userEvent.setup();
    const image = { path: "assets/photo.png", name: "photo.png", size: 42, updatedAt: "2026-01-03T00:00:00.000Z" };
    vi.mocked(client.isImagePath).mockImplementation((p) => p.endsWith(".png"));
    vi.mocked(client.isBinaryPath).mockImplementation((p) => p.endsWith(".png"));
    useStore.setState({
      current: { meta, files: [...files, image], structure },
      toasts: [],
    });

    renderExplorer();
    expect(screen.getByText("img")).toBeInTheDocument();

    await user.click(screen.getByText("photo.png"));

    // Binary assets are not opened as text — they render read-only in the
    // editor window (assetView), with no info toast.
    expect(client.getFile).not.toHaveBeenCalled();
    expect(useStore.getState().assetView).toEqual({
      path: "assets/photo.png",
      name: "photo.png",
      size: 42,
    });
    expect(useStore.getState().toasts.some((t) => t.kind === "info")).toBe(false);

    // Opening a text file closes the asset viewer.
    vi.mocked(client.getFile).mockResolvedValue({
      path: "notes.md",
      name: "notes.md",
      content: "# Notes\n",
      size: 10,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    await user.click(screen.getByText("notes.md"));
    expect(useStore.getState().assetView).toBeNull();
  });

  it("uploads dropped images to assets/ and imports dropped documents", async () => {
    const user = userEvent.setup();
    vi.mocked(client.uploadImage).mockResolvedValue({
      file: { path: "assets/photo.png", name: "photo.png", size: 42, updatedAt: "2026-01-03T00:00:00.000Z" },
    });
    vi.mocked(client.importFile).mockResolvedValue({ meta, files, structure });
    vi.mocked(client.getProject).mockResolvedValue({ meta, files, structure });
    renderExplorer();

    const photo = new File(["x"], "photo.png");
    const notes = new File(["# hi"], "notes.md");
    const explorer = screen.getByRole("complementary");
    await act(async () => {
      fireEvent.drop(explorer, { dataTransfer: { files: [photo, notes] } });
    });

    await waitFor(() => {
      expect(client.uploadImage).toHaveBeenCalledWith("p1", photo);
      expect(client.importFile).toHaveBeenCalledWith("p1", [notes], "markdown");
    });
    expect(useStore.getState().toasts.some((t) => t.kind === "success" && /assets/.test(t.text))).toBe(true);
  });

  it("shows the drop highlight while files hover the files tab", () => {
    renderExplorer();
    const explorer = screen.getByRole("complementary");
    expect(explorer.className).not.toContain("drop-active");
    fireEvent.dragOver(explorer, { dataTransfer: { files: [] } });
    expect(explorer.className).toContain("drop-active");
    fireEvent.dragLeave(explorer);
    expect(explorer.className).not.toContain("drop-active");
  });
});
