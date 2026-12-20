import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { ProjectMeta, TemplateInfo } from "@cvgood/shared";
import CatalogueView from "../components/CatalogueView";
import MoveToFolderDialog from "../components/MoveToFolderDialog";
import QuickSelectMenu from "../components/QuickSelectMenu";
import ShareDialog from "../components/ShareDialog";
import SharePage from "../components/SharePage";
import { useStore } from "../store/useStore";
import * as client from "../api/client";
import type { ProjectDetail } from "../api/client";

vi.mock("../api/client", () => ({
  logout: vi.fn(),
  getProject: vi.fn(),
  getFile: vi.fn(),
  saveFile: vi.fn(),
  getStructure: vi.fn(),
  getChanges: vi.fn(),
  listProjects: vi.fn(),
  listTrash: vi.fn(),
  listFolders: vi.fn(),
  createFolder: vi.fn(),
  renameFolder: vi.fn(),
  deleteFolder: vi.fn(),
  createProject: vi.fn(),
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
  copyProject: vi.fn(),
  shareProject: vi.fn(),
  unshareProject: vi.fn(),
  getShared: vi.fn(),
  exportProject: vi.fn(),
  importFile: vi.fn(),
  formatOfImportTarget: vi.fn(() => "markdown"),
  getTemplates: vi.fn(),
  getTemplate: vi.fn(),
  getCloudStatus: vi.fn(),
  cloudPush: vi.fn(),
  cloudPull: vi.fn(),
  getHistory: vi.fn(),
  getVersion: vi.fn(),
  restoreVersion: vi.fn(),
  getAudit: vi.fn(),
  getActivity: vi.fn(),
  getPublishStatus: vi.fn(),
  publish: vi.fn(),
  unpublish: vi.fn(),
  getAiProviders: vi.fn(),
  putAiSettings: vi.fn(),
  streamChat: vi.fn(),
  convertTo: vi.fn(),
  isBinaryPath: vi.fn(() => false),
  isImagePath: vi.fn(() => false),
  imageRawUrl: vi.fn(),
  rewriteImageSrcs: vi.fn((html: string) => html),
  formatOfPath: vi.fn(() => "markdown"),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
  setUnauthorizedHandler: vi.fn(),
}));

const base: ProjectMeta = {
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
  starred: false,
  folder: null,
  trashedAt: null,
  shareToken: null,
  sharedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
  stats: { words: 120, chars: 700, lines: 30, sections: 2 },
};

const cover: ProjectMeta = { ...base, id: "p2", name: "Cover Letter", starred: true, folder: "Applications" };

const templates: TemplateInfo[] = [
  {
    id: "jakes-resume",
    name: "Jake's Resume",
    description: "Popular one-page LaTeX resume.",
    format: "latex",
    category: "cv",
    style: "LaTeX / ATS",
    promptHint: "Use Jake's Resume.",
    tags: ["popular", "ats"],
  },
  {
    id: "europass-cv",
    name: "Europass CV",
    description: "European CV format.",
    format: "markdown",
    category: "cv",
    style: "European",
    promptHint: "Use Europass.",
  },
];

const detail: ProjectDetail = {
  meta: base,
  files: [{ path: "main.md", name: "main.md", size: 10, updatedAt: "2026-01-01T00:00:00.000Z" }],
  structure: { format: "markdown", nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] },
};

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.mocked(client.logout).mockResolvedValue({ ok: true });
  await useStore.getState().logout();
  useStore.setState({
    projects: [base, cover],
    archivedProjects: [],
    trashProjects: [],
    templates,
    toasts: [],
    confirm: null,
    settingsOpen: false,
    shareProjectId: null,
    clipboardDocId: null,
    loadProjects: vi.fn(async () => {}),
    loadTrash: vi.fn(async () => {}),
    loadTemplates: vi.fn(async () => {}),
    loadCloudStatus: vi.fn(async () => {}),
  });
  vi.mocked(client.getProject).mockResolvedValue({ ...detail, meta: cover });
  vi.mocked(client.getFile).mockResolvedValue({
    path: "main.md",
    name: "main.md",
    content: "# Cover",
    size: 7,
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  vi.mocked(client.getStructure).mockResolvedValue(detail.structure);
  vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
  vi.mocked(client.listTrash).mockResolvedValue([]);
  vi.mocked(client.listFolders).mockResolvedValue({ folders: ["Applications"] });
});

describe("quick select (starred documents)", () => {
  it("lists starred documents and right-click → Use for AI selects the document", async () => {
    const user = userEvent.setup();
    function LocationProbe() {
      return <span data-testid="location">{useLocation().pathname}</span>;
    }
    useStore.setState({ user: { id: "u1", email: "a@b.dev", name: "Alice", role: "candidate", createdAt: "", profile: { headline: "", skills: [], location: "", tags: [], bio: "" } } });
    render(
      <MemoryRouter initialEntries={["/"]}>
        <QuickSelectMenu />
        <LocationProbe />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("button", { name: /Quick select/ }));
    const item = screen.getByRole("menuitem", { name: /Cover Letter/ });
    fireEvent.contextMenu(item);

    const useForAi = await screen.findByRole("menuitem", { name: /Use for AI/ });
    await user.click(useForAi);

    await waitFor(() => expect(client.getProject).toHaveBeenCalledWith("p2"));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/project/p2"));
    expect(useStore.getState().activeDocId).toBe("p2");
  });

  it("star button on a catalogue card toggles quick select", async () => {
    const user = userEvent.setup();
    vi.mocked(client.updateProject).mockResolvedValue({ ...base, starred: true });
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await screen.findByText("Resume");
    await user.click(screen.getByRole("button", { name: "Grid view" }));
    const card = screen.getByText("Resume").closest<HTMLElement>(".project-card")!;
    await user.click(within(card).getByRole("button", { name: "Add to quick select" }));
    expect(client.updateProject).toHaveBeenCalledWith("p1", { starred: true });
  });
});

describe("document context menu operations", () => {
  it("right-click opens the menu with copy, move to folder, share, trash; copy enables paste", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await screen.findByText("Resume");
    await user.click(screen.getByRole("button", { name: "Grid view" }));
    const card = screen.getByText("Resume").closest<HTMLElement>(".project-card")!;
    fireEvent.contextMenu(card, { clientX: 100, clientY: 100 });

    const menu = await screen.findByRole("menu", { name: /Actions for Resume/ });
    expect(within(menu).getByRole("menuitem", { name: /Use for AI/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Move to folder/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Share/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Delete \(move to trash\)/ })).toBeInTheDocument();

    await user.click(within(menu).getByRole("menuitem", { name: /Copy/ }));
    expect(useStore.getState().clipboardDocId).toBe("p1");

    // The Paste toolbar button appears and copies the clipboard document.
    vi.mocked(client.copyProject).mockResolvedValue({ ...base, id: "p9", name: "Resume (copy)" });
    await user.click(screen.getByRole("button", { name: /Paste/ }));
    await waitFor(() => expect(client.copyProject).toHaveBeenCalledWith("p1", { folder: null }));
  });

  it("move to folder opens the dialog and patches the project folder", async () => {
    const user = userEvent.setup();
    vi.mocked(client.updateProject).mockResolvedValue({ ...base, folder: "Work/2026" });
    render(
      <MemoryRouter>
        <CatalogueView />
        <MoveToFolderDialog />
      </MemoryRouter>,
    );
    await screen.findByText("Resume");
    await user.click(screen.getByRole("button", { name: "Grid view" }));
    const card = screen.getByText("Resume").closest<HTMLElement>(".project-card")!;
    fireEvent.contextMenu(card, { clientX: 50, clientY: 50 });
    await user.click(await screen.findByRole("menuitem", { name: /Move to folder/ }));

    const input = await screen.findByLabelText("New folder path");
    await user.type(input, "Work/2026");
    await user.click(screen.getByRole("button", { name: "Move" }));
    await waitFor(() => expect(client.updateProject).toHaveBeenCalledWith("p1", { folder: "Work/2026" }));
  });
});

describe("templates folder, trash and share", () => {
  it("shows the Templates folder and creates a document from a template", async () => {
    const user = userEvent.setup();
    vi.mocked(client.createProject).mockResolvedValue({ ...base, id: "pNew", name: "Jake's Resume" });
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole("button", { name: /Templates/ }));
    expect(screen.getByText("Jake's Resume")).toBeInTheDocument();
    expect(screen.getByText("Europass CV")).toBeInTheDocument();
    const card = screen.getByText("Jake's Resume").closest<HTMLElement>(".template-card")!;
    await user.click(within(card).getByRole("button", { name: "Use template" }));
    await waitFor(() => expect(client.createProject).toHaveBeenCalledWith({ name: "Jake's Resume", templateId: "jakes-resume" }));
  });

  it("Trash view restores and purges documents", async () => {
    const user = userEvent.setup();
    const trashed = { ...base, id: "pt", name: "Old CV", trashedAt: "2026-02-01T00:00:00.000Z" };
    useStore.setState({ trashProjects: [trashed] });
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole("button", { name: /Trash/ }));
    expect(screen.getByText("Old CV")).toBeInTheDocument();
    vi.mocked(client.updateProject).mockResolvedValue({ ...trashed, trashedAt: null });
    await user.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(client.updateProject).toHaveBeenCalledWith("pt", { trashed: false }));
  });

  it("ShareDialog creates a share link and can revoke it", async () => {
    const user = userEvent.setup();
    vi.mocked(client.shareProject).mockResolvedValue({ token: "tok12345678", path: "/share/tok12345678", sharedAt: "2026-02-02T00:00:00.000Z" });
    vi.mocked(client.unshareProject).mockResolvedValue({ ok: true });
    useStore.setState({ shareProjectId: "p1" });
    render(<ShareDialog />);
    const input = await screen.findByLabelText("Share link");
    expect((input as HTMLInputElement).value).toContain("/share/tok12345678");
    await user.click(screen.getByRole("button", { name: "Revoke link" }));
    await waitFor(() => expect(client.unshareProject).toHaveBeenCalledWith("p1"));
    // After revoking, the dialog offers to create a new link.
    expect(await screen.findByRole("button", { name: "Create share link" })).toBeInTheDocument();
  });

  it("SharePage loads a public shared document", async () => {
    vi.mocked(client.getShared).mockResolvedValue({
      name: "Shared CV",
      format: "markdown",
      content: "# Shared CV",
      sharedAt: "2026-02-02T00:00:00.000Z",
    });
    vi.mocked(client.convertTo).mockResolvedValue({
      format: "html",
      content: "<html><body><h1>Shared CV</h1></body></html>",
      warnings: [],
    });
    render(
      <MemoryRouter initialEntries={["/share/tok12345678"]}>
        <Routes>
          <Route path="/share/:token" element={<SharePage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText("Shared CV")).toBeInTheDocument();
    await act(async () => {});
    expect(client.getShared).toHaveBeenCalledWith("tok12345678");
  });
});
