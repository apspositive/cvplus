import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import type { ProjectMeta } from "@cvgood/shared";
import { DEFAULT_PRINT as DEFAULT_PRINT_OPTIONS } from "../api/client";
import CatalogueView from "../components/CatalogueView";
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
  formatOfPath: vi.fn(() => "markdown"),
  formatOfImportTarget: vi.fn(() => "markdown"),
  getOAuthProviders: vi.fn(async () => ({ providers: [] })),
  oauthStartUrl: vi.fn((p: string) => `/api/auth/oauth/${p}/start`),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
}));

const active: ProjectMeta = {
  id: "p1",
  name: "Resume",
  description: "",
  mainFile: "main.md",
  format: "markdown",
  archived: false,
  ownerId: "u1",
  tags: ["react", "fullstack"],
  published: false,
  publishedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
  stats: { words: 120, chars: 700, lines: 30, sections: 2 },
};

const archivedMeta: ProjectMeta = {
  ...active,
  id: "p2",
  name: "Old Project",
  archived: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  // The export menu's print options persist in localStorage — isolate tests.
  localStorage.clear();
  useStore.setState({
    projects: [active],
    archivedProjects: [archivedMeta],
    projectsLoading: false,
    cloudStatus: { configured: false, provider: "none", location: "", items: [] },
    settingsOpen: false,
    confirm: null,
    toasts: [],
    // Neutralize the mount-effect fetches: tests render seeded store data directly,
    // and replacing these actions avoids async updates outside React's act().
    loadProjects: vi.fn(async () => {}),
    loadCloudStatus: vi.fn(async () => {}),
  });
  vi.mocked(client.listProjects).mockImplementation(async (archived) =>
    archived ? [archivedMeta] : [active],
  );
  vi.mocked(client.getCloudStatus).mockResolvedValue({
    configured: false,
    provider: "none",
    location: "",
    items: [],
  });
});

describe("CatalogueView", () => {
  it("renders project names and action buttons", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );

    expect(await screen.findByText("Resume")).toBeInTheDocument();
    expect(screen.getByText("Markdown")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Grid view" }));
    expect(screen.getByText("120 words · 2 sections")).toBeInTheDocument();

    const card = screen.getByText("Resume").closest<HTMLElement>(".project-card");
    expect(card).not.toBeNull();
    expect(within(card!).getByRole("button", { name: "Open" })).toBeInTheDocument();
    expect(within(card!).getByRole("button", { name: /Export/ })).toBeInTheDocument();
    expect(within(card!).getByRole("button", { name: "Archive" })).toBeInTheDocument();
    expect(within(card!).getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("filters projects by the search box", async () => {
    const user = userEvent.setup();
    useStore.setState({ projects: [active, { ...active, id: "p3", name: "Cover Letter" }] });
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await screen.findByText("Cover Letter");
    await user.type(screen.getByLabelText("Search projects"), "resume");
    expect(screen.getByText("Resume")).toBeInTheDocument();
    expect(screen.queryByText("Cover Letter")).not.toBeInTheDocument();
    expect(screen.getByText(/Showing 1 of 2 projects/)).toBeInTheDocument();
  });

  it("opens in the file-explorer list view and toggles to grid view", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await screen.findByText("Resume");
    // Explorer list is the default — folders and files share one table.
    expect(screen.getByRole("columnheader", { name: "Name" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Modified" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Actions" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "PDF" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "ZIP" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Grid view" }));
    expect(screen.getByText("Resume").closest(".project-card")).not.toBeNull();
  });

  it("sorts by title", async () => {
    const user = userEvent.setup();
    useStore.setState({ projects: [{ ...active, id: "p3", name: "Cover Letter" }, active] });
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await screen.findByText("Cover Letter");
    await user.selectOptions(screen.getByLabelText("Sort projects"), "name");
    // The card grid reorders: Cover Letter first.
    const names = screen.getAllByText(/^(Cover Letter|Resume)$/);
    expect(names[0]).toHaveTextContent("Cover Letter");
    expect(names[1]).toHaveTextContent("Resume");
  });

  it("renders auto tags on cards and matches tag searches", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await screen.findByText("Resume");
    await user.click(screen.getByRole("button", { name: "Grid view" }));
    expect(screen.getByText("react")).toBeInTheDocument();
    expect(screen.getByText("fullstack")).toBeInTheDocument();

    // Searching by a tag finds the project even though the name does not match.
    await user.clear(screen.getByLabelText("Search projects"));
    await user.type(screen.getByLabelText("Search projects"), "fullstack");
    expect(screen.getByText("Resume")).toBeInTheDocument();
    expect(screen.getByText(/Showing 1 of 1 projects/)).toBeInTheDocument();
  });

  it("shows archived projects when the toggle is on", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );

    await screen.findByText("Resume");
    expect(screen.queryByText("Old Project")).not.toBeInTheDocument();

    await user.click(screen.getByRole("checkbox"));
    expect(await screen.findByText("Old Project")).toBeInTheDocument();
    expect(screen.getByText("Restore")).toBeInTheDocument();
  });

  it("archives a project through the client", async () => {
    const user = userEvent.setup();
    vi.mocked(client.updateProject).mockResolvedValue({ ...active, archived: true });
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );

    await screen.findByText("Resume");
    await user.click(screen.getByRole("button", { name: "Grid view" }));
    const card = screen.getByText("Resume").closest<HTMLElement>(".project-card");
    await user.click(within(card!).getByRole("button", { name: "Archive" }));

    expect(client.updateProject).toHaveBeenCalledWith("p1", { archived: true });
  });

  it("opens the export menu and triggers an export", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );

    await screen.findByText("Resume");
    await user.click(screen.getByRole("button", { name: "Grid view" }));
    const card = screen.getByText("Resume").closest<HTMLElement>(".project-card");
    await user.click(within(card!).getByRole("button", { name: /Export/ }));

    await user.click(await screen.findByRole("menuitem", { name: "PDF" }));
    expect(client.exportProject).toHaveBeenCalledWith("p1", "pdf", DEFAULT_PRINT_OPTIONS);
  });

  it("exports with print-optimized settings from the options menu", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await screen.findByText("Resume");
    await user.click(screen.getByRole("button", { name: "Grid view" }));
    const card = screen.getByText("Resume").closest<HTMLElement>(".project-card")!;
    await user.click(within(card).getByRole("button", { name: /Export/ }));

    // The checkbox + options menu only appear in the export menu.
    await user.click(screen.getByLabelText("Print optimized"));
    await user.selectOptions(screen.getByLabelText("Paper"), "letter");
    await user.selectOptions(screen.getByLabelText("Orientation"), "landscape");
    await user.selectOptions(screen.getByLabelText("Fit in"), "2");

    await user.click(screen.getByRole("menuitem", { name: "PDF" }));
    expect(client.exportProject).toHaveBeenCalledWith("p1", "pdf", {
      enabled: true,
      paperSize: "letter",
      orientation: "landscape",
      pages: 2,
    });
  });

  it("moves a document to trash after confirmation", async () => {
    const user = userEvent.setup();
    vi.mocked(client.updateProject).mockResolvedValue({ ...active, trashedAt: "2026-01-03T00:00:00.000Z" });
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );

    await screen.findByText("Resume");
    await user.click(screen.getByRole("button", { name: "Grid view" }));
    const card = screen.getByText("Resume").closest<HTMLElement>(".project-card");
    await user.click(within(card!).getByRole("button", { name: "Delete" }));

    const confirm = useStore.getState().confirm;
    expect(confirm).not.toBeNull();
    expect(confirm?.message).toContain("Resume");
    expect(confirm?.message).toContain("trash");

    confirm?.onConfirm();
    await waitFor(() => expect(client.updateProject).toHaveBeenCalledWith("p1", { trashed: true }));
  });

  it("opens the New project dialog", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );

    await user.click(await screen.findByRole("button", { name: "+ New project" }));

    expect(await screen.findByLabelText("Name")).toBeInTheDocument();
    expect(screen.getByText("Create")).toBeInTheDocument();
    // New documents default to styled, PDF-ready HTML (not Markdown).
    expect((screen.getByLabelText("Format") as HTMLSelectElement).value).toBe("html");
  });

  it("removes a trashed document from the catalogue", async () => {
    const user = userEvent.setup();
    const cover = { ...active, id: "p2", name: "Cover Letter", updatedAt: "2026-01-01T00:00:00.000Z" };
    useStore.setState({ projects: [active, cover], archivedProjects: [] });
    vi.mocked(client.updateProject).mockResolvedValue({ ...active, trashedAt: "2026-01-03T00:00:00.000Z" });
    render(
      <MemoryRouter initialEntries={["/"]}>
        <CatalogueView />
      </MemoryRouter>,
    );

    await screen.findByText("Resume");
    await user.click(screen.getByRole("button", { name: "Grid view" }));
    const card = screen.getByText("Resume").closest<HTMLElement>(".project-card");
    await user.click(within(card!).getByRole("button", { name: "Delete" }));
    await act(async () => {
      useStore.getState().confirm?.onConfirm();
    });

    await waitFor(() => expect(screen.queryByText("Resume")).not.toBeInTheDocument());
    expect(screen.getByText("Cover Letter")).toBeInTheDocument();
  });

  it("shows the create/import empty state when the last document is deleted", async () => {
    const user = userEvent.setup();
    useStore.setState({ projects: [active], archivedProjects: [] });
    useStore.setState({
      loadProjects: async () => {
        useStore.setState({ projects: await client.listProjects(false) });
      },
    });
    let deleted = false;
    vi.mocked(client.listProjects).mockImplementation(async (archived) => (archived ? [] : deleted ? [] : [active]));
    vi.mocked(client.deleteProject).mockImplementation(async () => {
      deleted = true;
      return { ok: true };
    });

    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );

    await screen.findByText("Resume");
    await user.click(screen.getByRole("button", { name: "Grid view" }));
    const card = screen.getByText("Resume").closest<HTMLElement>(".project-card");
    await user.click(within(card!).getByRole("button", { name: "Delete" }));
    await act(async () => {
      useStore.getState().confirm?.onConfirm();
    });

    // No navigation target exists, so the catalogue shows the empty state
    // with both entry points — create and import.
    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+ Create document" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import document" })).toBeInTheDocument();
  });

  it("shows the create/import empty state when the catalogue is empty", async () => {
    const user = userEvent.setup();
    useStore.setState({ projects: [], archivedProjects: [] });
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );

    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "+ Create document" }));
    expect(await screen.findByLabelText("Name")).toBeInTheDocument();
  });

  it("opens the global activity feed from the toolbar", async () => {
    const user = userEvent.setup();
    vi.mocked(client.getActivity).mockResolvedValue({
      entries: [
        {
          id: "a1",
          actorId: "u1",
          action: "project.deleted",
          detail: "Resume",
          projectId: "p1",
          projectName: "Resume",
          createdAt: "2026-01-02T00:00:00.000Z",
        },
      ],
    });
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );

    await user.click(await screen.findByRole("button", { name: "Activity" }));

    expect(await screen.findByText("Deleted project")).toBeInTheDocument();
    expect(screen.getByText(/— Resume/)).toBeInTheDocument();
  });
});
