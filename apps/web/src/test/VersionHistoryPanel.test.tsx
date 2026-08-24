import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DocVersion } from "@cvgood/shared";
import VersionHistoryPanel from "../components/VersionHistoryPanel";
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
  getHistory: vi.fn(),
  getVersion: vi.fn(),
  restoreVersion: vi.fn(),
  getAudit: vi.fn(),
  getActivity: vi.fn(),
  getChanges: vi.fn(),
  commitChanges: vi.fn(),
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
  formatOfPath: vi.fn(() => "markdown"),
  formatOfImportTarget: vi.fn(() => "markdown"),
  getOAuthProviders: vi.fn(async () => ({ providers: [] })),
  oauthStartUrl: vi.fn((p: string) => `/api/auth/oauth/${p}/start`),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
}));

const mainVersions = [
  { id: "v3", filePath: "main.md", message: "Saved", authorId: "u1", createdAt: "2026-01-03T00:00:00.000Z", size: 40, parentId: "v2" },
  { id: "v2", filePath: "main.md", message: "Saved", authorId: "u1", createdAt: "2026-01-02T00:00:00.000Z", size: 30, parentId: "v1" },
  { id: "v1", filePath: "main.md", message: "Initial", authorId: "u1", createdAt: "2026-01-01T00:00:00.000Z", size: 20, parentId: null },
  { id: "n1", filePath: "notes.md", message: "Saved", authorId: "u1", createdAt: "2026-01-04T00:00:00.000Z", size: 10, parentId: null },
];

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({
    user: { id: "u1", email: "a@b.dev", name: "A", role: "candidate", createdAt: "", profile: { headline: "", skills: [], location: "", tags: [], bio: "" } },
    authLoaded: true,
    toasts: [],
    conversations: [],
    thread: null,
    history: null,
    auditEntries: null,
    current: null,
    currentFile: null,
  });
  vi.mocked(client.getHistory).mockResolvedValue({ versions: mainVersions });
  vi.mocked(client.getAudit).mockResolvedValue({ entries: [] });
  vi.mocked(client.getVersion).mockImplementation(async (_id, versionId) => {
    const contents: Record<string, string> = {
      v1: "# CV\n\nSkills\n",
      v2: "# CV\n\nSkills\n\nExperience\n",
      v3: "# CV\n\nSkills\n\nExperience\n\nEducation\n",
      n1: "notes\n",
    };
    const summary = mainVersions.find((v) => v.id === versionId);
    return { version: { ...summary!, content: contents[versionId] ?? "" } };
  });
});

describe("VersionHistoryPanel (git-style)", () => {
  it("shows per-file history chips and filters by file", async () => {
    const user = userEvent.setup();
    render(<VersionHistoryPanel projectId="p1" onClose={() => undefined} />);

    expect(await screen.findByText("All files")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "main.md" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "notes.md" })).toBeInTheDocument();
    // all versions visible initially (newest first)
    expect(screen.getByText("Initial")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "notes.md" }));
    // only the notes.md version remains
    expect(screen.getByText("notes.md")).toBeInTheDocument();
    expect(screen.queryByText("Initial")).not.toBeInTheDocument();
  });

  it("compares the two latest versions with a unified diff", async () => {
    const user = userEvent.setup();
    render(<VersionHistoryPanel projectId="p1" onClose={() => undefined} />);
    await screen.findByText("All files");

    await user.click(screen.getByRole("button", { name: "Compare" }));

    // default pair: newest (v3) vs its predecessor (v2)
    expect(await screen.findByText("Education")).toBeInTheDocument();
    expect(screen.getByText(/^\+\d+$/)).toBeInTheDocument();
    expect(screen.getByText(/v2 → v3/)).toBeInTheDocument();
  });

  it("diffs a row against its parent via the Diff button", async () => {
    const user = userEvent.setup();
    render(<VersionHistoryPanel projectId="p1" onClose={() => undefined} />);
    await screen.findByText("All files");

    // Row for v2 — Diff compares v1 → v2 (adds "Experience").
    const rows = screen.getAllByRole("listitem");
    const v2Row = rows.find((r) => within(r).queryByText("Experience") === null && within(r).queryByText(/v2 ·/));
    expect(v2Row).toBeTruthy();
    await user.click(within(v2Row!).getByRole("button", { name: "Diff" }));

    expect(await screen.findByText("Experience")).toBeInTheDocument();
    expect(screen.getByText(/^\+\d+$/)).toBeInTheDocument();
  });

  it("shows a loading spinner while the diff snapshots are being fetched", async () => {
    // Two separate gates so each side of the compare resolves to its own
    // snapshot (the same release for both would render "v2 → v2").
    let releaseFrom!: (v: unknown) => void;
    let releaseTo!: (v: unknown) => void;
    const gateFrom = new Promise((resolve) => {
      releaseFrom = resolve;
    });
    const gateTo = new Promise((resolve) => {
      releaseTo = resolve;
    });
    vi.mocked(client.getVersion).mockImplementation(async (_id, versionId) =>
      (versionId === "v2" ? gateFrom : gateTo) as unknown as Promise<{ version: DocVersion }>,
    );

    const user = userEvent.setup();
    render(<VersionHistoryPanel projectId="p1" onClose={() => undefined} />);
    await screen.findByText("All files");

    await user.click(screen.getByRole("button", { name: "Compare" }));

    // While the snapshots are in flight the spinner + label show instead of
    // the misleading "pick two versions" hint.
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Loading diff…");
    expect(screen.queryByText("Pick two different versions to see the diff.")).not.toBeInTheDocument();

    releaseFrom!({ version: { id: "v2", filePath: "main.md", message: "Saved", authorId: "u1", createdAt: "2026-01-02T00:00:00.000Z", size: 30, parentId: "v1", content: "# CV\n\nSkills\n" } });
    releaseTo!({ version: { id: "v3", filePath: "main.md", message: "Saved", authorId: "u1", createdAt: "2026-01-03T00:00:00.000Z", size: 40, parentId: "v2", content: "# CV\n\nSkills\n\nExperience\n" } });

    // The compare resolves and the loading state clears.
    expect(await screen.findByText(/v2 → v3/)).toBeInTheDocument();
    expect(screen.getByText("Experience")).toBeInTheDocument();
    expect(screen.queryByText("Loading diff…")).not.toBeInTheDocument();
  });
});
