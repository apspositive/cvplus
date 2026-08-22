import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ProjectMeta, User } from "@cvgood/shared";
import SourceControlPanel from "../components/SourceControlPanel";
import ConfirmDialog from "../components/ConfirmDialog";
import * as client from "../api/client";
import { useStore } from "../store/useStore";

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
  getActivity: vi.fn(),
  getPublishStatus: vi.fn(),
  publish: vi.fn(),
  unpublish: vi.fn(),
  searchCandidates: vi.fn(),
  getCandidateDetail: vi.fn(),
  getMyNotes: vi.fn(),
  addNote: vi.fn(),
  deleteNote: vi.fn(),
  getSavedCandidates: vi.fn(),
  saveCandidate: vi.fn(),
  unsaveCandidate: vi.fn(),
  startConversation: vi.fn(),
  getConversations: vi.fn(),
  getThread: vi.fn(),
  sendReply: vi.fn(),
  listAdminUsers: vi.fn(),
  setUserRole: vi.fn(),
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
  name: "A",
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
  commitMode: "auto",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
  stats: { words: 120, chars: 700, lines: 30, sections: 2 },
};

function setProject(overrides: Partial<ProjectMeta> = {}) {
  useStore.setState({
    user: owner,
    current: { meta: { ...meta, ...overrides }, files: [], structure: { format: "markdown", nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] } },
    currentFile: null,
    content: "",
    changes: null,
    history: null,
    publishStatus: null,
    toasts: [],
    confirm: null,
    conversations: [],
    thread: null,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(client.getPublishStatus).mockResolvedValue({ published: false, publishedAt: null, versionId: null });
  vi.mocked(client.getHistory).mockResolvedValue({
    versions: [
      { id: "v2", filePath: "main.md", message: "Polish the CV", authorId: "u1", createdAt: "2026-01-02T00:00:00.000Z", size: 40, parentId: "v1" },
      { id: "v1", filePath: "main.md", message: "Initial", authorId: "u1", createdAt: "2026-01-01T00:00:00.000Z", size: 20, parentId: null },
    ],
  });
});

describe("SourceControlPanel (git-style, combined with the tree)", () => {
  it("lists uncommitted changes with status and diff counts; clicking opens the file", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({
      changes: [
        { path: "main.md", status: "modified", additions: 3, deletions: 1 },
        { path: "notes.md", status: "added", additions: 5, deletions: 0 },
      ],
    });
    setProject();
    vi.mocked(client.getFile).mockResolvedValue({
      path: "main.md",
      name: "main.md",
      content: "# Resume\n",
      size: 9,
      updatedAt: "2026-01-02T00:00:00.000Z",
    });
    const user = userEvent.setup();
    render(<SourceControlPanel />);

    expect(await screen.findByText("Source control")).toBeInTheDocument();
    expect(screen.getByText(/2 changes/)).toBeInTheDocument();
    expect(screen.getByText("main.md")).toBeInTheDocument();
    expect(screen.getByText("+3 −1")).toBeInTheDocument();
    expect(screen.getByText("notes.md")).toBeInTheDocument();
    expect(screen.getByText("+5 −0")).toBeInTheDocument();

    await user.click(screen.getByText("main.md"));
    expect(client.getFile).toHaveBeenCalledWith("p1", "main.md");
  });

  it("shows a clean working tree when there are no changes", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    setProject();
    render(<SourceControlPanel />);
    expect(await screen.findByText(/Working tree clean/)).toBeInTheDocument();
    expect(screen.getByText("clean")).toBeInTheDocument();
  });

  it("commits changes with the typed message (history add = commit)", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({
      changes: [{ path: "main.md", status: "modified", additions: 2, deletions: 0 }],
    });
    vi.mocked(client.commitChanges).mockResolvedValue({
      message: "Fix typo",
      committed: [
        { id: "v3", filePath: "main.md", message: "Fix typo", authorId: "u1", createdAt: "2026-01-03T00:00:00.000Z", size: 30, parentId: "v2" },
      ],
    });
    setProject();
    const user = userEvent.setup();
    render(<SourceControlPanel />);
    await screen.findByText("main.md");

    const input = screen.getByLabelText("Commit message");
    await user.type(input, "Fix typo");
    await user.click(screen.getByRole("button", { name: "Commit" }));

    await waitFor(() => expect(client.commitChanges).toHaveBeenCalledWith("p1", "Fix typo", undefined));
    expect(useStore.getState().toasts.some((t) => t.kind === "success")).toBe(true);
  });

  it("disables the Commit button without changes or a message", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    setProject();
    render(<SourceControlPanel />);
    await screen.findByText(/Working tree clean/);
    expect(screen.getByRole("button", { name: "Commit" })).toBeDisabled();
  });

  it("toggles auto-commit mode via the project meta", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    vi.mocked(client.updateProject).mockResolvedValue({ ...meta, commitMode: "manual" });
    setProject();
    const user = userEvent.setup();
    render(<SourceControlPanel />);
    await screen.findByText(/Working tree clean/);

    const toggle = screen.getByRole("checkbox");
    expect(toggle).toBeChecked(); // auto is the default
    await user.click(toggle);
    await waitFor(() => expect(client.updateProject).toHaveBeenCalledWith("p1", { commitMode: "manual" }));
  });

  it("pushes (publishes) after the consent confirmation, like git push", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    vi.mocked(client.publish).mockResolvedValue({
      status: { published: true, publishedAt: "2026-01-03T00:00:00.000Z", versionId: "v3" },
      snapshot: { versionId: "v3", publishedAt: "2026-01-03T00:00:00.000Z" },
    });
    setProject();
    const user = userEvent.setup();
    render(
      <>
        <SourceControlPanel />
        <ConfirmDialog />
      </>,
    );
    await screen.findByText(/Working tree clean/);
    await user.click(screen.getByRole("button", { name: "Push" }));
    expect(screen.getByText(/Push \(publish\) makes your CV searchable/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(client.publish).toHaveBeenCalledWith("p1"));
  });

  it("shows recent commits inline and opens the full history panel", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    setProject();
    const user = userEvent.setup();
    render(<SourceControlPanel />);
    await screen.findByText(/Working tree clean/);

    expect(screen.getByText("Polish the CV")).toBeInTheDocument();
    expect(screen.getByText("Recent commits")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "History" }));
    // The full history modal renders (compare/restore).
    expect(await screen.findByText("Version history")).toBeInTheDocument();
    expect(screen.getAllByText("Initial").length).toBeGreaterThan(0);
  });

  it("hides owner controls for non-owners", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    setProject();
    useStore.setState({ user: { ...owner, id: "other" } });
    render(<SourceControlPanel />);
    expect(screen.getByText(/Only the owner can commit or publish/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Commit" })).not.toBeInTheDocument();
  });

  it("collapses the panel via the header toggle", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    setProject();
    const user = userEvent.setup();
    render(<SourceControlPanel />);
    await screen.findByText(/Working tree clean/);
    await user.click(screen.getByTitle("Toggle source control"));
    expect(screen.queryByText(/Working tree clean/)).not.toBeInTheDocument();
  });
});
