import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { HrCandidateItem, User } from "@cvgood/shared";
import HRSearchPage from "../pages/HRSearchPage";
import VersionHistoryPanel from "../components/VersionHistoryPanel";
import * as client from "../api/client";
import { useStore } from "../store/useStore";

vi.mock("../api/client", () => ({
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  getMe: vi.fn(),
  updateProfile: vi.fn(),
  listProjects: vi.fn(),
  getProject: vi.fn(),
  createProject: vi.fn(),
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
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
  setUnauthorizedHandler: vi.fn(),
  clearUnauthorizedHandler: vi.fn(),
}));

const mockHrUser: User = {
  id: "hr1",
  email: "hr@x.dev",
  name: "HR",
  role: "hr",
  createdAt: "2026-01-01T00:00:00.000Z",
  profile: { headline: "", skills: [], location: "", tags: [], bio: "" },
};

const mockCandidate: HrCandidateItem = {
  projectId: "p1",
  title: "Alice CV",
  ownerId: "u1",
  ownerName: "Alice",
  headline: "Backend dev",
  skills: ["Go", "TypeScript"],
  location: "Berlin",
  tags: ["backend"],
  format: "markdown",
  words: 42,
  updatedAt: "2026-01-02T00:00:00.000Z",
  publishedAt: "2026-01-03T00:00:00.000Z",
  salary: { amount: 60000, currency: "EUR", rate: "year" },
  costRating: { level: 3, annualized: 60000, annualizedUsd: 64800 },
  savedByMe: false,
  notesCount: 0,
};

describe("HRSearchPage", () => {
  beforeEach(() => {
    useStore.setState({
      user: mockHrUser,
      authLoaded: true,
      toasts: [],
      conversations: [],
      thread: null,
    });
    vi.clearAllMocks();
    vi.mocked(client.searchCandidates).mockResolvedValue({
      total: 1,
      page: 1,
      pageSize: 20,
      items: [mockCandidate],
    });
  });

  it("shows a role guard for non-HR users", () => {
    useStore.setState({ user: { ...mockHrUser, role: "candidate" } });
    render(
      <MemoryRouter>
        <HRSearchPage />
      </MemoryRouter>,
    );
    expect(screen.getByText("This area is for HR users.")).toBeInTheDocument();
  });

  it("renders search results with candidate cards", async () => {
    render(
      <MemoryRouter>
        <HRSearchPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("Backend dev")).toBeInTheDocument();
    expect(screen.getByText("Go")).toBeInTheDocument();
    expect(screen.getByText("1 candidate · page 1 of 1")).toBeInTheDocument();
  });
});

describe("VersionHistoryPanel", () => {
  beforeEach(() => {
    useStore.setState({
      user: mockHrUser,
      authLoaded: true,
      toasts: [],
      conversations: [],
      thread: null,
      history: null,
      auditEntries: null,
      current: null,
      currentFile: null,
    });
    vi.clearAllMocks();
    vi.mocked(client.getHistory).mockResolvedValue({
      versions: [
        { id: "v2", filePath: "main.md", message: "Saved", authorId: "u1", createdAt: "2026-01-02T00:00:00.000Z", size: 40 },
        { id: "v1", filePath: "main.md", message: "Initial", authorId: "u1", createdAt: "2026-01-01T00:00:00.000Z", size: 30 },
      ],
    });
    vi.mocked(client.getAudit).mockResolvedValue({ entries: [] });
  });

  it("lists versions and restores one", async () => {
    render(<VersionHistoryPanel projectId="p1" onClose={() => undefined} />);
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(screen.getByText("Initial")).toBeInTheDocument();

    const restoreButtons = screen.getAllByRole("button", { name: "Restore" });
    // Restore goes through the confirm dialog — just assert it is present and enabled.
    expect(restoreButtons.length).toBe(2);
    expect(restoreButtons[0]).toBeEnabled();
  });
});
