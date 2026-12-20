import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import PublishBar from "../components/PublishBar";
import ConfirmDialog from "../components/ConfirmDialog";
import MessagesPage from "../pages/MessagesPage";
import App from "../App";
import * as client from "../api/client";
import { useStore } from "../store/useStore";
import type { ProjectMeta, User } from "@cvgood/shared";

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
  getDemoAccounts: vi.fn(async () => ({ accounts: [] })),
  oauthStartUrl: vi.fn((p: string) => `/api/auth/oauth/${p}/start`),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
  setUnauthorizedHandler: vi.fn(),
  clearUnauthorizedHandler: vi.fn(),
  getLicenseStatus: vi.fn(async () => ({ gated: false, status: "licensed", isLicensed: true, reason: null })),
  activateLicense: vi.fn(),
  deactivateLicense: vi.fn(),
  retryLicense: vi.fn(),
}));

const ownerUser: User = {
  id: "u1",
  email: "a@b.dev",
  name: "Alice",
  role: "candidate",
  createdAt: "2026-01-01T00:00:00.000Z",
  profile: { headline: "", skills: [], location: "", tags: [], bio: "" },
};

const project: ProjectMeta = {
  id: "p1",
  name: "CV",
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
  stats: null,
};

describe("PublishBar", () => {
  beforeEach(() => {
    useStore.setState({ user: ownerUser, publishStatus: null, confirm: null, toasts: [], conversations: [], thread: null });
    vi.clearAllMocks();
    vi.mocked(client.getPublishStatus).mockResolvedValue({ published: false, publishedAt: null, versionId: null });
  });

  it("shows a Push button (publish) for the private state", async () => {
    render(<PublishBar project={project} user={ownerUser} />);
    expect(await screen.findByRole("button", { name: "Push" })).toBeInTheDocument();
    expect(screen.getByText("Private")).toBeInTheDocument();
  });

  it("publishes after a confirmation dialog", async () => {
    vi.mocked(client.publish).mockResolvedValue({
      status: { published: true, publishedAt: "2026-01-03T00:00:00.000Z", versionId: "v2" },
      snapshot: { versionId: "v2", publishedAt: "2026-01-03T00:00:00.000Z" },
    });
    render(
      <>
        <PublishBar project={project} user={ownerUser} />
        <ConfirmDialog />
      </>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Push" }));
    expect(screen.getByText(/Push \(publish\) makes your CV searchable/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(client.publish).toHaveBeenCalledWith("p1"));
  });

  it("is hidden for non-owners", () => {
    const { container } = render(<PublishBar project={project} user={{ ...ownerUser, id: "other" }} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("MessagesPage", () => {
  const conv = {
    id: "c1",
    participants: [{ id: "u2", name: "Helena", role: "hr" as const }],
    lastMessage: { id: "m1", conversationId: "c1", senderId: "u2", text: "Saw your CV", createdAt: "2026-01-02T00:00:00.000Z", readAt: null },
    unread: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
  };

  beforeEach(() => {
    useStore.setState({
      user: ownerUser,
      conversations: [conv],
      thread: null,
      toasts: [],
    });
    vi.clearAllMocks();
    vi.mocked(client.getConversations).mockResolvedValue({ conversations: [conv] });
    vi.mocked(client.getThread).mockResolvedValue({
      conversation: { id: "c1", participants: ["u1", "u2"], createdAt: "2026-01-01T00:00:00.000Z" },
      messages: [],
    });
  });

  it("renders the conversation list and opens the first thread", async () => {
    render(
      <MemoryRouter>
        <MessagesPage />
      </MemoryRouter>,
    );
    expect((await screen.findAllByText("Helena")).length).toBeGreaterThan(0);
    expect(screen.getByText("Saw your CV")).toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument(); // unread badge
  });
});

describe("App routing guards", () => {
  beforeEach(() => {
    useStore.setState({
      user: null,
      authLoaded: true,
      projects: [],
      archivedProjects: [],
      toasts: [],
      conversations: [],
      thread: null,
      settingsOpen: false,
      confirm: null,
    });
    vi.clearAllMocks();
    // App calls loadMe() on mount and CatalogueView loads lists — default mocks:
    vi.mocked(client.getMe).mockRejectedValue(new Error("401"));
    vi.mocked(client.listProjects).mockResolvedValue([]);
    vi.mocked(client.getCloudStatus).mockResolvedValue({
      configured: false,
      provider: "none",
      location: "",
      items: [],
    });
    vi.mocked(client.getConversations).mockResolvedValue({ conversations: [] });
  });

  it("redirects unauthenticated visitors to the login page", async () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByText("Sign in to your document workspace.")).toBeInTheDocument();
    // The brand logo and the theme toggle stay visible on the login page.
    expect(screen.getAllByRole("img", { name: "CV Plus logo" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Toggle light/dark theme" })).toBeInTheDocument();
  });

  it("shows no HR search link for candidates", async () => {
    // loadMe restores the session on mount.
    vi.mocked(client.getMe).mockResolvedValue({ user: ownerUser });
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByText("Catalogue")).toBeInTheDocument();
    expect(screen.queryByText("HR search")).not.toBeInTheDocument();
  });

  it("shows the HR search link for HR users", async () => {
    vi.mocked(client.getMe).mockResolvedValue({ user: { ...ownerUser, role: "hr" } });
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByText("HR search")).toBeInTheDocument();
  });

  it("renders export warnings as a visible toast (not just a dispatched event)", async () => {
    vi.mocked(client.getMe).mockResolvedValue({ user: ownerUser });
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByText("Catalogue")).toBeInTheDocument();

    // The export path dispatches this event when the server attaches an
    // X-Export-Warning header. The App shell must bind it to the toast stack
    // so the user actually sees the notice.
    const warning =
      "PDF generated with the reportlab fallback (no weasyprint) — install weasyprint for exact HTML/CSS styling Images were not embedded in this PDF (reportlab fallback)";
    act(() => {
      window.dispatchEvent(new CustomEvent("cvplus:export-warning", { detail: warning }));
    });

    const toast = await screen.findByText(`Export note: ${warning}`);
    expect(toast).toBeVisible();
    expect(toast.closest(".toast-container")).toHaveAttribute("aria-live", "polite");
  });

  it("shows a visible toast for the image-omission warning on its own", async () => {
    vi.mocked(client.getMe).mockResolvedValue({ user: ownerUser });
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByText("Catalogue")).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(
        new CustomEvent("cvplus:export-warning", {
          detail: "Images were not embedded in this PDF (reportlab fallback)",
        }),
      );
    });

    expect(await screen.findByText("Export note: Images were not embedded in this PDF (reportlab fallback)")).toBeVisible();
  });
});
