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
  publish: vi.fn(),
  unpublish: vi.fn(),
  getPublishStatus: vi.fn(),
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
  LABEL_COLORS: ["red", "orange", "yellow", "green", "blue", "purple"],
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
    // The format tag was removed from the tiles (the table row still shows it).
    expect(screen.queryByText("Markdown")).not.toBeInTheDocument();
    expect(screen.getByText("120 words · 2 sections")).toBeInTheDocument();

    const card = screen.getByText("Resume").closest<HTMLElement>(".project-card");
    expect(card).not.toBeNull();
    // No Open button — clicking the tile itself opens the project.
    expect(within(card!).queryByRole("button", { name: "Open" })).not.toBeInTheDocument();
    expect(within(card!).getByRole("button", { name: /Export/ })).toBeInTheDocument();
    expect(within(card!).getByRole("button", { name: "Archive" })).toBeInTheDocument();
    expect(within(card!).getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("publishes the document from the tile (salary expectations first)", async () => {
    const user = userEvent.setup();
    useStore.setState({
      user: {
        id: "u1", email: "a@b.dev", name: "Alice", role: "candidate", createdAt: "2026-01-01T00:00:00.000Z",
        profile: { headline: "", skills: [], location: "", tags: [], bio: "" },
      },
    });
    vi.mocked(client.publish).mockResolvedValue({
      status: { published: true, publishedAt: "2026-01-03T00:00:00.000Z", versionId: "v2", salary: { amount: 5000, currency: "USD", rate: "month" }, costRating: { level: 2, annualized: 60000, annualizedUsd: 60000 }, tags: [] },
      snapshot: { versionId: "v2", publishedAt: "2026-01-03T00:00:00.000Z", salary: { amount: 5000, currency: "USD", rate: "month" }, costRating: { level: 2, annualized: 60000, annualizedUsd: 60000 }, tags: [] },
    });
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await screen.findByText("Resume");

    const card = screen.getByText("Resume").closest<HTMLElement>(".project-card")!;
    await user.click(within(card).getByRole("button", { name: "Publish" }));
    // Mandatory salary expectations are collected before consent.
    expect(await screen.findByText("Salary expectations")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Salary amount"), "5000");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Publish" }));

    await waitFor(() =>
      expect(client.publish).toHaveBeenCalledWith("p1", { amount: 5000, currency: "USD", rate: "month" }),
    );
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

  it("switches to the table view with Overleaf-style columns", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await screen.findByText("Resume");
    await user.click(screen.getByRole("button", { name: "☰" }));
    expect(screen.getByRole("columnheader", { name: "Title" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Last modified" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Actions" })).toBeInTheDocument();
    // the table row carries the same project actions
    expect(screen.getByRole("button", { name: "PDF" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "ZIP" })).toBeInTheDocument();
    // …and the color-label swatch lives in the rating cell, next to the stars
    await user.click(screen.getByRole("button", { name: "Add a color label" }));
    expect(document.querySelector(".color-label-revolver")).not.toBeNull();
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

    const card = (await screen.findByText("Resume")).closest<HTMLElement>(".project-card");
    await user.click(within(card!).getByRole("button", { name: "Archive" }));

    expect(client.updateProject).toHaveBeenCalledWith("p1", { archived: true });
  });

  it("rates a document by clicking a star (independent of the color label)", async () => {
    const user = userEvent.setup();
    vi.mocked(client.updateProject).mockResolvedValue({ ...active, rating: 4 });
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await screen.findByText("Resume");

    // Five star buttons per card; the 4th star sets 4/5.
    const stars = screen.getAllByRole("button", { name: /^Rate/ });
    await user.click(stars[3]);

    await waitFor(() => expect(client.updateProject).toHaveBeenCalledWith("p1", { rating: 4 }));
    // The filled stars now reflect the rating (aria-pressed).
    const after = screen.getAllByRole("button", { name: /^Rate/ });
    expect(after[0]).toHaveAttribute("aria-pressed", "true");
    expect(after[4]).toHaveAttribute("aria-pressed", "false");
  });

  it("previews the rating on hover and never silently clears on re-click", async () => {
    const user = userEvent.setup();
    vi.mocked(client.updateProject).mockResolvedValue({ ...active, rating: 3 });
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await screen.findByText("Resume");

    // Unrated: no stars are filled and no clear button exists.
    let stars = screen.getAllByRole("button", { name: /^Rate/ });
    expect(stars.every((s) => !s.classList.contains("star-on"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Clear rating" })).not.toBeInTheDocument();

    // Hovering the 3rd star previews 3/5 without committing anything.
    await user.hover(stars[2]);
    stars = screen.getAllByRole("button", { name: /^Rate/ });
    expect(stars[0].classList.contains("star-on")).toBe(true);
    expect(stars[2].classList.contains("star-on")).toBe(true);
    expect(stars[3].classList.contains("star-on")).toBe(false);
    expect(client.updateProject).not.toHaveBeenCalled();

    // Clicking the same star always sets it (never clears).
    await user.click(stars[2]);
    await waitFor(() => expect(client.updateProject).toHaveBeenCalledWith("p1", { rating: 3 }));

    // Once rated, the explicit clear button appears and removes the rating.
    expect(screen.getByRole("button", { name: "Clear rating" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear rating" }));
    await waitFor(() => expect(client.updateProject).toHaveBeenLastCalledWith("p1", { rating: null }));
  });

  it("sets the color label from the flower picker and tints the tile", async () => {
    const user = userEvent.setup();
    vi.mocked(client.updateProject).mockResolvedValue({ ...active, color: "green" });
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await screen.findByText("Resume");

    // Open the palette from the footer swatch: the revolver shows the 6
    // palette colors as chambers around the trigger, plus a no-color chamber.
    await user.click(screen.getByRole("button", { name: "Add a color label" }));
    expect(document.querySelector(".color-label-revolver")).not.toBeNull();
    const petals = screen.getAllByRole("button", {
      name: /^(red|orange|yellow|green|blue|purple)$/,
    });
    expect(petals).toHaveLength(6);

    // Pick green.
    await user.click(screen.getByRole("button", { name: "green" }));

    await waitFor(() => expect(client.updateProject).toHaveBeenCalledWith("p1", { color: "green" }));
    // The tile takes the label class (whole-tile tint) and the swatch fills in.
    const card = (await screen.findByText("Resume")).closest<HTMLElement>(".project-card");
    expect(card!.className).toContain("label-green");
    expect(screen.getByRole("button", { name: "Remove color label" })).toBeInTheDocument();
  });

  it("opens the export menu and triggers an export", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );

    const card = (await screen.findByText("Resume")).closest<HTMLElement>(".project-card");
    await user.click(within(card!).getByRole("button", { name: /Export/ }));

    await user.click(await screen.findByRole("menuitem", { name: "PDF" }));
    expect(client.exportProject).toHaveBeenCalledWith("p1", "pdf", DEFAULT_PRINT_OPTIONS);
  });

  it("exports a format; print options live on the preview page, not in the export menu", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await screen.findByText("Resume");
    const card = screen.getByText("Resume").closest<HTMLElement>(".project-card")!;
    await user.click(within(card).getByRole("button", { name: /Export/ }));

    // Print options moved to the preview page — the export menu only lists
    // formats and applies whatever is saved in the shared module.
    expect(screen.queryByLabelText("Print optimized")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Paper")).not.toBeInTheDocument();

    await user.click(screen.getByRole("menuitem", { name: "PDF" }));
    expect(client.exportProject).toHaveBeenCalledWith("p1", "pdf", expect.objectContaining({ enabled: false }));
  });

  it("asks for confirmation before deleting", async () => {
    const user = userEvent.setup();
    vi.mocked(client.deleteProject).mockResolvedValue({ ok: true });
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );

    const card = (await screen.findByText("Resume")).closest<HTMLElement>(".project-card");
    await user.click(within(card!).getByRole("button", { name: "Delete" }));

    const confirm = useStore.getState().confirm;
    expect(confirm).not.toBeNull();
    expect(confirm?.message).toContain("Resume");

    confirm?.onConfirm();
    expect(client.deleteProject).toHaveBeenCalledWith("p1");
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
  });

  it("deletes a project and stays on the catalogue (no navigation)", async () => {
    const user = userEvent.setup();
    const cover = { ...active, id: "p2", name: "Cover Letter", updatedAt: "2026-01-01T00:00:00.000Z" };
    useStore.setState({ projects: [active, cover], archivedProjects: [] });
    // Simulate the real reload: the store's loadProjects re-reads the API.
    useStore.setState({
      loadProjects: async () => {
        useStore.setState({ projects: await client.listProjects(false) });
      },
    });
    // The API reflects the deletion once it has happened.
    let deleted = false;
    vi.mocked(client.listProjects).mockImplementation(async (archived) => (archived ? [] : deleted ? [cover] : [active, cover]));
    vi.mocked(client.deleteProject).mockImplementation(async () => {
      deleted = true;
      return { ok: true };
    });

    function LocationProbe() {
      const location = useLocation();
      return <span data-testid="location">{location.pathname}</span>;
    }
    render(
      <MemoryRouter initialEntries={["/"]}>
        <CatalogueView />
        <LocationProbe />
      </MemoryRouter>,
    );

    const card = (await screen.findByText("Resume")).closest<HTMLElement>(".project-card");
    await user.click(within(card!).getByRole("button", { name: "Delete" }));
    await act(async () => {
      useStore.getState().confirm?.onConfirm();
    });

    expect(client.deleteProject).toHaveBeenCalledWith("p1");
    // The catalogue stays put — deleting never switches to another document.
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/"));
    // The deleted tile is gone from the list.
    expect(screen.queryByText("Resume")).not.toBeInTheDocument();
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

    const card = (await screen.findByText("Resume")).closest<HTMLElement>(".project-card");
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
