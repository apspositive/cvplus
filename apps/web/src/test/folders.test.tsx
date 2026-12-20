import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { ProjectMeta } from "@cvgood/shared";
import CatalogueView from "../components/CatalogueView";
import MoveToFolderDialog from "../components/MoveToFolderDialog";
import { useStore } from "../store/useStore";
import * as client from "../api/client";

vi.mock("../api/client", () => ({
  listProjects: vi.fn(),
  listTrash: vi.fn(),
  listFolders: vi.fn(),
  createFolder: vi.fn(),
  renameFolder: vi.fn(),
  deleteFolder: vi.fn(),
  getProject: vi.fn(),
  createProject: vi.fn(),
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
  copyProject: vi.fn(),
  exportProject: vi.fn(),
  importFile: vi.fn(),
  formatOfImportTarget: vi.fn(() => "markdown"),
  isImagePath: vi.fn(() => false),
  isBinaryPath: vi.fn(() => false),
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
  getChanges: vi.fn(),
  getAiProviders: vi.fn(),
  putAiSettings: vi.fn(),
  streamChat: vi.fn(),
  convertTo: vi.fn(),
  formatOfPath: vi.fn(() => "markdown"),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
  setUnauthorizedHandler: vi.fn(),
}));

const rootDoc: ProjectMeta = {
  id: "p1",
  name: "Root Resume",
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
  stats: { words: 100, chars: 500, lines: 20, sections: 2 },
};

const nestedDoc: ProjectMeta = {
  ...rootDoc,
  id: "p2",
  name: "Nested CV",
  folder: "Work/2026",
};

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(client.listFolders).mockResolvedValue({ folders: ["Work", "Work/2026", "Archive"] });
  vi.mocked(client.createFolder).mockResolvedValue({ folders: ["Work", "Work/2026", "Archive", "Personal"] });
  vi.mocked(client.renameFolder).mockResolvedValue({ folders: ["Archive", "Career", "Work", "Work/2026"] });
  vi.mocked(client.deleteFolder).mockResolvedValue({ folders: [], trashedCount: 1 });
  useStore.setState({
    projects: [rootDoc, nestedDoc],
    archivedProjects: [],
    trashProjects: [],
    folders: ["Work", "Work/2026", "Archive"],
    templates: [],
    toasts: [],
    confirm: null,
    moveDialogProjectId: null,
    loadProjects: vi.fn(async () => {}),
    loadTrash: vi.fn(async () => {}),
    loadFolders: vi.fn(async () => {}),
    loadTemplates: vi.fn(async () => {}),
    loadCloudStatus: vi.fn(async () => {}),
  });
});

describe("file-system catalogue", () => {
  it("shows folder cards and only documents directly in the current folder", async () => {
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );

    expect(await screen.findByText("Root Resume")).toBeInTheDocument();
    // Nested document is hidden until its folder is opened.
    expect(screen.queryByText("Nested CV")).not.toBeInTheDocument();

    const folderCard = screen.getByRole("button", { name: /^Work\b/ });
    expect(folderCard).toHaveTextContent("1 document");
    expect(screen.getByRole("button", { name: /^Templates\b/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Trash\b/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Imported\b/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Archive 0 documents$/ })).toBeInTheDocument();

    // Built-in folders are part of the same explorer tree — never "no folders".
    expect(screen.queryByText(/No folders/i)).not.toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: "Open folder Templates" })).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: "Open folder Imported" })).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: "Open folder Trash" })).toBeInTheDocument();
  });

  it("navigates into nested folders via cards and the breadcrumb", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );

    await user.click(await screen.findByRole("button", { name: /^Work\b/ }));
    expect(screen.queryByText("Root Resume")).not.toBeInTheDocument();
    // "2026" is a child folder of Work.
    const child = screen.getByRole("button", { name: /^2026\b/ });
    await user.click(child);
    expect(await screen.findByText("Nested CV")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Folder navigation" })).toHaveTextContent("Work");
    expect(screen.getByRole("navigation", { name: "Folder navigation" })).toHaveTextContent("2026");

    await user.click(screen.getByRole("button", { name: /Documents/ }));
    expect(await screen.findByText("Root Resume")).toBeInTheDocument();
  });

  it("creates a folder in the current folder via prompt", async () => {
    const user = userEvent.setup();
    const loadFolders = vi.fn(async () => {});
    useStore.setState({ loadFolders });
    vi.stubGlobal("prompt", vi.fn(() => "Personal"));
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await user.click(await screen.findByRole("button", { name: "+ New folder" }));
    await waitFor(() => expect(client.createFolder).toHaveBeenCalledWith("Personal"));
    await waitFor(() => expect(loadFolders).toHaveBeenCalled());
  });

  it("renames and deletes folders via folder card actions", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("prompt", vi.fn(() => "Career"));
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );

    await user.click(await screen.findByRole("button", { name: "Rename folder Archive" }));
    await waitFor(() => expect(client.renameFolder).toHaveBeenCalledWith("Archive", "Career"));

    await user.click(screen.getByRole("button", { name: "Delete folder Archive" }));
    const confirm = useStore.getState().confirm;
    expect(confirm?.message).toContain("Archive");
    expect(confirm?.message).toContain("Trash");
    await act(async () => {
      confirm?.onConfirm();
    });
    await waitFor(() => expect(client.deleteFolder).toHaveBeenCalledWith("Archive"));
  });

  it("imports a folder tree, preserving nested folders", async () => {
    vi.mocked(client.createProject).mockImplementation(async (input) => ({
      ...rootDoc,
      id: `new-${Math.random()}`,
      name: input.name,
      folder: input.folder ?? null,
      starred: false,
    }));
    vi.mocked(client.importFile).mockImplementation(async (id) => ({
      meta: { ...rootDoc, id },
      files: [{ path: "main.md", name: "main.md", size: 1, updatedAt: "2026-01-01T00:00:00.000Z" }],
      structure: { format: "markdown", nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] },
    }));

    const { container } = render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );

    const mkFile = (name: string, rel: string) => {
      const file = new File(["hello"], name, { type: "text/markdown" });
      Object.defineProperty(file, "webkitRelativePath", { value: rel });
      return file;
    };

    const input = container.querySelector<HTMLInputElement>("input[webkitdirectory]");
    expect(input).not.toBeNull();
    await act(async () => {
      fireEvent.change(input!, {
        target: {
          files: [mkFile("main.md", "MyCV/main.md"), mkFile("cv.md", "MyCV/Sub/cv.md")],
        },
      });
    });

    await waitFor(() =>
      expect(client.createProject).toHaveBeenCalledWith({ name: "main", folder: "MyCV" }),
    );
    expect(client.createProject).toHaveBeenCalledWith({ name: "cv", folder: "MyCV/Sub" });
  });

  it("MoveToFolderDialog picks an existing folder or a new folder path", async () => {
    const user = userEvent.setup();
    vi.mocked(client.updateProject).mockResolvedValue({ ...rootDoc, folder: "Archive" });
    useStore.setState({ moveDialogProjectId: "p1" });
    render(<MoveToFolderDialog />);

    await user.click(await screen.findByRole("radio", { name: /Archive/ }));
    await user.click(screen.getByRole("button", { name: "Move" }));
    await waitFor(() => expect(client.updateProject).toHaveBeenCalledWith("p1", { folder: "Archive" }));
  });

  it("MoveToFolderDialog lists the default Imported folder even with no stored folders", async () => {
    useStore.setState({ folders: [], projects: [rootDoc], archivedProjects: [], moveDialogProjectId: "p1" });
    render(<MoveToFolderDialog />);
    expect(await screen.findByRole("radio", { name: /Imported/ })).toBeInTheDocument();
    expect(screen.queryByText(/No folders/i)).not.toBeInTheDocument();
  });
});
