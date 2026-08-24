import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ProjectMeta, PublishStatus, User } from "@cvgood/shared";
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
  autoTag: vi.fn(),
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
  getMe: vi.fn(async () => ({ user: null })),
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
  vi.mocked(client.getPublishStatus).mockResolvedValue({ published: false, publishedAt: null, versionId: null, salary: null, costRating: null, tags: [] });
  vi.mocked(client.getHistory).mockResolvedValue({
    versions: [
      { id: "v2", filePath: "main.md", message: "Polish the CV", authorId: "u1", createdAt: "2026-01-02T00:00:00.000Z", size: 40, parentId: "v1" },
      { id: "v1", filePath: "main.md", message: "Initial", authorId: "u1", createdAt: "2026-01-01T00:00:00.000Z", size: 20, parentId: null },
    ],
  });
});

describe("SourceControlPanel (git-style history, combined with the tree)", () => {
  it("lists uncommitted changes with status and diff counts; clicking opens the diff in the editor window", async () => {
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
    // HEAD version of main.md (v2 from the history mock).
    vi.mocked(client.getVersion).mockResolvedValue({
      version: {
        id: "v2",
        filePath: "main.md",
        content: "# Resume\n\nHello\n",
        message: "Polish the CV",
        authorId: "u1",
        createdAt: "2026-01-02T00:00:00.000Z",
        size: 40,
        parentId: "v1",
      },
    });
    const user = userEvent.setup();
    render(<SourceControlPanel />);

    expect(await screen.findByText("History", { selector: ".explorer-title" })).toBeInTheDocument();
    expect(screen.getByText(/2 changes/)).toBeInTheDocument();
    // "main.md" appears in the working-tree changes and in the committed
    // files list — the changes list renders first.
    const mains = screen.getAllByText("main.md");
    expect(mains.length).toBeGreaterThan(0);
    expect(screen.getByText("+3 −1")).toBeInTheDocument();
    expect(screen.getByText("notes.md")).toBeInTheDocument();
    expect(screen.getByText("+5 −0")).toBeInTheDocument();

    // Clicking a working-tree change opens a diff (HEAD → working tree) in
    // the editor window — the store's diff is set with both contents.
    await user.click(mains[0]);
    await waitFor(() => {
      const diff = useStore.getState().diff;
      expect(diff).not.toBeNull();
      expect(diff!.filePath).toBe("main.md");
      expect(diff!.fromLabel).toBe("HEAD #" + "v2".slice(0, 8));
      expect(diff!.toLabel).toBe("working tree");
      expect(diff!.from).toContain("Hello");
      expect(diff!.to).toBe("# Resume\n");
    });
  });

  it("opens the imported document instead of a diff for added files", async () => {
    // notes.md was imported: it is a working-tree change but has no committed
    // version — nothing to diff against, so the document opens directly.
    vi.mocked(client.getChanges).mockResolvedValue({
      changes: [{ path: "notes.md", status: "added", additions: 5, deletions: 0 }],
    });
    setProject();
    vi.mocked(client.getFile).mockResolvedValue({
      path: "notes.md",
      name: "notes.md",
      content: "# Imported\n\nContent.\n",
      size: 20,
      updatedAt: "2026-01-02T00:00:00.000Z",
    });
    const user = userEvent.setup();
    render(<SourceControlPanel />);
    await screen.findByText("History", { selector: ".explorer-title" });

    await user.click(screen.getByText("notes.md"));

    await waitFor(() => {
      expect(useStore.getState().currentFile?.path).toBe("notes.md");
      expect(useStore.getState().content).toContain("Imported");
      // No hollow two-column diff is set.
      expect(useStore.getState().diff).toBeNull();
    });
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
    await screen.findAllByText("main.md");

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

  it("publishes after salary expectations + consent, like git push", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    vi.mocked(client.publish).mockResolvedValue({
      status: { published: true, publishedAt: "2026-01-03T00:00:00.000Z", versionId: "v3", salary: { amount: 4000, currency: "USD", rate: "month" }, costRating: { level: 3, annualized: 48000, annualizedUsd: 48000 }, tags: [] },
      snapshot: { versionId: "v3", publishedAt: "2026-01-03T00:00:00.000Z", salary: { amount: 4000, currency: "USD", rate: "month" }, costRating: { level: 3, annualized: 48000, annualizedUsd: 48000 }, tags: [] },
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
    // Publish opens the mandatory salary expectations form first.
    await user.click(screen.getByRole("button", { name: "Publish" }));
    expect(await screen.findByText("Salary expectations")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Salary amount"), "4000");
    expect(screen.getByText(/≈ 48000 USD \/ year/)).toBeInTheDocument();
    // The modal's submit is also labeled "Publish" — scope it to the dialog.
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));
    expect(screen.getByText(/makes your CV searchable by HRs/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(client.publish).toHaveBeenCalledWith("p1", { amount: 4000, currency: "USD", rate: "month" }));
  });

  it("prefills the salary form with the last entered values", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    setProject();
    useStore.setState({
      user: { ...owner, lastSalary: { amount: 4500, currency: "EUR", rate: "month" } },
    });
    const user = userEvent.setup();
    render(
      <>
        <SourceControlPanel />
        <ConfirmDialog />
      </>,
    );
    await screen.findByText(/Working tree clean/);
    await user.click(screen.getByRole("button", { name: "Publish" }));
    expect(await screen.findByText("Salary expectations")).toBeInTheDocument();
    // The modal opens prefilled — no typing needed.
    expect(screen.getByLabelText("Salary amount")).toHaveValue(4500);
    expect(screen.getByLabelText("Salary currency")).toHaveValue("EUR");
    expect(screen.getByLabelText("Salary rate")).toHaveValue("month");
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(client.publish).toHaveBeenCalledWith("p1", { amount: 4500, currency: "EUR", rate: "month" }));
  });

  it("lists committed files and opens the full history panel", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    setProject();
    const user = userEvent.setup();
    render(<SourceControlPanel />);
    await screen.findByText(/Working tree clean/);

    expect(screen.getByText("Committed files")).toBeInTheDocument();
    expect(screen.getByText("Polish the CV")).toBeInTheDocument();
    expect(screen.getByText("Initial")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "History" }));
    // The full history modal renders (compare/restore).
    expect(await screen.findByText("Version history")).toBeInTheDocument();
    expect(screen.getAllByText("Initial").length).toBeGreaterThan(0);
  });

  it("opens the published document (not a diff) when the publish line is selected", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    const publishedStatus: PublishStatus = {
      published: true,
      publishedAt: "2026-01-02T00:00:00.000Z",
      versionId: "v2",
      salary: { amount: 4000, currency: "USD", rate: "month" },
      costRating: { level: 3, annualized: 48000, annualizedUsd: 48000 },
      tags: ["resume", "backend"],
    };
    // The PublishBar reloads the status on mount — serve the published state.
    vi.mocked(client.getPublishStatus).mockResolvedValue(publishedStatus);
    setProject();
    useStore.setState({ publishStatus: publishedStatus });
    vi.mocked(client.getVersion).mockImplementation(async (_id, versionId) => ({
      version: {
        id: versionId,
        filePath: "main.md",
        content: "# Resume\n\nPublished snapshot content\n",
        message: "Published",
        authorId: "u1",
        createdAt: "2026-01-02T00:00:00.000Z",
        size: 40,
        parentId: "v1",
      },
    }));
    const user = userEvent.setup();
    render(<SourceControlPanel />);
    await screen.findByText("Committed files");

    // The publish line (v2 === publishStatus.versionId) shows the published
    // document + metadata in the editor window, not the raw source diff.
    await user.click(screen.getByText("Polish the CV"));
    await waitFor(() => {
      const pv = useStore.getState().publishedView;
      expect(pv).not.toBeNull();
      expect(pv!.content).toContain("Published snapshot content");
      expect(pv!.salary).toMatchObject({ amount: 4000, currency: "USD", rate: "month" });
      // Publish metadata includes the document tags frozen in the snapshot.
      expect(pv!.tags).toEqual(["resume", "backend"]);
      expect(useStore.getState().diff).toBeNull();
    });
    expect(screen.getByText(/Published document for main.md/)).toBeInTheDocument();
  });

  it("manages document tags: auto-tag, add and remove (published in the snapshot)", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    vi.mocked(client.autoTag).mockResolvedValue({ tags: ["resume", "backend"] });
    setProject();
    const user = userEvent.setup();
    render(<SourceControlPanel />);
    await screen.findByText(/Working tree clean/);

    // Auto-tag calls the API and updates the project meta in the store.
    await user.click(screen.getByRole("button", { name: "Auto-tag" }));
    await waitFor(() => expect(client.autoTag).toHaveBeenCalledWith("p1"));
    await waitFor(() => {
      expect(useStore.getState().current?.meta.tags).toEqual(["resume", "backend"]);
    });

    // Add a tag through the input (PATCH with the merged list).
    vi.mocked(client.updateProject).mockResolvedValue({
      ...meta,
      tags: ["resume", "backend", "fullstack"],
    });
    await user.type(screen.getByLabelText("New tag name"), "fullstack");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(client.updateProject).toHaveBeenCalledWith("p1", { tags: ["resume", "backend", "fullstack"] }),
    );

    // Remove a tag (PATCH without it).
    await user.click(screen.getByRole("button", { name: "Remove tag backend" }));
    await waitFor(() =>
      expect(client.updateProject).toHaveBeenCalledWith("p1", { tags: ["resume", "fullstack"] }),
    );
  });

  it("opens the diff of a committed file in the editor window", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    vi.mocked(client.getVersion).mockImplementation(async (_id, versionId) => {
      if (versionId === "v2") {
        return {
          version: {
            id: "v2",
            filePath: "main.md",
            content: "# Resume\n\nHello world\n",
            message: "Polish the CV",
            authorId: "u1",
            createdAt: "2026-01-02T00:00:00.000Z",
            size: 40,
            parentId: "v1",
          },
        };
      }
      return {
        version: {
          id: "v1",
          filePath: "main.md",
          content: "# Resume\n\nHello\n",
          message: "Initial",
          authorId: "u1",
          createdAt: "2026-01-01T00:00:00.000Z",
          size: 20,
          parentId: null,
        },
      };
    });
    setProject();
    const user = userEvent.setup();
    render(<SourceControlPanel />);
    await screen.findByText("Committed files");

    await user.click(screen.getByText("Polish the CV"));

    // Selecting the commit opens the diff (v1 → v2) in the editor window:
    // the store's diff is set with the parent's content on the left and the
    // commit's content on the right.
    await waitFor(() => {
      const diff = useStore.getState().diff;
      expect(diff).not.toBeNull();
      expect(diff!.filePath).toBe("main.md");
      expect(diff!.fromLabel).toBe("#" + "v1".slice(0, 8));
      expect(diff!.toLabel).toBe("#" + "v2".slice(0, 8));
      expect(diff!.from).toContain("Hello");
      expect(diff!.to).toContain("Hello world");
    });
  });

  it("hides owner controls for non-owners", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    setProject();
    useStore.setState({ user: { ...owner, id: "other" } });
    render(<SourceControlPanel />);
    expect(screen.getByText(/Only the owner can commit or publish/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Commit" })).not.toBeInTheDocument();
  });

  it("renders as its own Explorer view with the status badge in the header", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    setProject();
    render(<SourceControlPanel />);
    await screen.findByText(/Working tree clean/);
    expect(screen.getByText("History", { selector: ".explorer-title" })).toBeInTheDocument();
    expect(screen.getByText("clean")).toBeInTheDocument();
    // No collapse toggle anymore — the Explorer tab switch hides it instead.
    expect(screen.queryByTitle("Toggle source control")).not.toBeInTheDocument();
  });
});
