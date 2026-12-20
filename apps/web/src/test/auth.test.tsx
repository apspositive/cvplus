import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { User } from "@cvgood/shared";
import LoginPage from "../pages/LoginPage";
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
  getDemoAccounts: vi.fn(async () => ({ accounts: [] })),
  oauthStartUrl: vi.fn((p: string) => `/api/auth/oauth/${p}/start`),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
  setUnauthorizedHandler: vi.fn(),
  clearUnauthorizedHandler: vi.fn(),
}));

const mockUser: User = {
  id: "u1",
  email: "a@b.dev",
  name: "Alice",
  role: "candidate",
  createdAt: "2026-01-01T00:00:00.000Z",
  profile: { headline: "", skills: [], location: "", tags: [], bio: "" },
};

describe("LoginPage", () => {
  beforeEach(() => {
    useStore.setState({ user: null, authLoaded: true, toasts: [] });
    vi.clearAllMocks();
  });

  it("renders sign-in and switches to register", async () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(screen.getByText("CV Plus")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "CV Plus logo" })).toBeInTheDocument();
    await userEvent.click(screen.getByText("Register"));
    expect(screen.getByText("Create account")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Your name")).toBeInTheDocument();
  });

  it("rejects short passwords on register without calling the API", async () => {
    vi.mocked(client.login).mockResolvedValue({ user: mockUser });
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByText("Register"));
    await userEvent.type(screen.getByPlaceholderText("Your name"), "Alice");
    await userEvent.type(screen.getByPlaceholderText("you@example.com"), "a@b.dev");
    await userEvent.type(screen.getByPlaceholderText("At least 8 characters"), "short");
    await userEvent.click(screen.getByText("Create account"));
    expect(screen.getByText("Password must be at least 8 characters.")).toBeInTheDocument();
    expect(client.login).not.toHaveBeenCalled();
  });

  it("offers one-click demo account sign-in", async () => {
    vi.mocked(client.getDemoAccounts).mockResolvedValue({
      accounts: [
        { role: "candidate", name: "Alex Candidate", email: "candidate@cvgood.dev", password: "candidate123" },
        { role: "hr", name: "Helena Recruiter", email: "hr@cvgood.dev", password: "hr123456" },
      ],
    });
    vi.mocked(client.login).mockResolvedValue({
      user: { ...mockUser, id: "cand", email: "candidate@cvgood.dev", name: "Alex Candidate" },
    });
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <LoginPage />
      </MemoryRouter>,
    );

    const demoButton = await screen.findByRole("button", { name: /Alex Candidate/ });
    expect(screen.getByRole("region", { name: "Demo accounts" })).toBeInTheDocument();
    await userEvent.click(demoButton);
    await waitFor(() => expect(client.login).toHaveBeenCalledWith({ email: "candidate@cvgood.dev", password: "candidate123" }));
    await waitFor(() => expect(useStore.getState().user?.email).toBe("candidate@cvgood.dev"));
  });

  it("logs in via the store and navigates away", async () => {
    vi.mocked(client.login).mockResolvedValue({ user: mockUser });
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <LoginPage />
      </MemoryRouter>,
    );
    await userEvent.type(screen.getByPlaceholderText("you@example.com"), "a@b.dev");
    await userEvent.type(screen.getByPlaceholderText("••••••••"), "password123");
    // the submit button is the last element with the "Sign in" label
    await userEvent.click(screen.getAllByRole("button", { name: "Sign in" }).at(-1)!);
    await waitFor(() => {
      expect(useStore.getState().user?.email).toBe("a@b.dev");
    });
    expect(client.login).toHaveBeenCalledWith({ email: "a@b.dev", password: "password123" });
  });

  it("shows social sign-in buttons for configured providers", async () => {
    vi.mocked(client.getOAuthProviders).mockResolvedValue({
      providers: [
        { id: "google", label: "Google", configured: true },
        { id: "microsoft", label: "Microsoft", configured: true },
        { id: "apple", label: "Apple", configured: false },
      ],
    });
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(
      await screen.findByRole("link", { name: /Continue with Google/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Continue with Microsoft/ })).toBeInTheDocument();
    // Unconfigured providers are not rendered.
    expect(screen.queryByRole("link", { name: /Continue with Apple/ })).not.toBeInTheDocument();
    // The buttons deep-link into the OAuth start endpoint.
    expect(screen.getByRole("link", { name: /Continue with Google/ })).toHaveAttribute(
      "href",
      "/api/auth/oauth/google/start",
    );
  });

  it("does not show an unfinished social section when no provider is configured", async () => {
    vi.mocked(client.getOAuthProviders).mockResolvedValue({ providers: [] });
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(client.getOAuthProviders).toHaveBeenCalled());
    expect(screen.queryByText(/or continue with/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Social sign-in is not configured/)).not.toBeInTheDocument();
  });

  it("shows an inline error when the credentials are rejected", async () => {
    vi.mocked(client.login).mockRejectedValue(new Error("Invalid email or password"));
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <LoginPage />
      </MemoryRouter>,
    );
    await userEvent.type(screen.getByPlaceholderText("you@example.com"), "wrong@example.com");
    await userEvent.type(screen.getByPlaceholderText("••••••••"), "wrongpassword");
    await userEvent.click(screen.getAllByRole("button", { name: "Sign in" }).at(-1)!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password");
  });
});
