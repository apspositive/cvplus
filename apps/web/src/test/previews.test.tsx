import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { ProjectMeta, TemplateInfo } from "@cvgood/shared";
import CatalogueView from "../components/CatalogueView";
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
  getProjectPreview: vi.fn(),
  getFile: vi.fn(),
  createProject: vi.fn(),
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
  copyProject: vi.fn(),
  exportProject: vi.fn(),
  importFile: vi.fn(),
  formatOfImportTarget: vi.fn(() => "html"),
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
  formatOfPath: vi.fn(() => "html"),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
  setUnauthorizedHandler: vi.fn(),
}));

const doc: ProjectMeta = {
  id: "p1",
  name: "Nested CV",
  description: "",
  mainFile: "index.html",
  format: "html",
  archived: false,
  ownerId: "u1",
  tags: [],
  published: false,
  publishedAt: null,
  starred: false,
  folder: "Work",
  templateId: "jakes-resume",
  trashedAt: null,
  shareToken: null,
  sharedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
  stats: { words: 100, chars: 500, lines: 20, sections: 2 },
};

const templates: TemplateInfo[] = [
  {
    id: "jakes-resume",
    name: "Jake's Resume",
    description: "Popular one-page ATS resume.",
    format: "html",
    category: "cv",
    style: "Classic ATS / Single column",
    promptHint: "Use Jake's Resume.",
    accent: "#111111",
    tags: ["popular", "ats"],
  },
];

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.mocked(client.getProjectPreview).mockResolvedValue({
    html: "<!doctype html><html><head><style>.cv{color:#0f766e}</style></head><body><h1>Nested CV</h1></body></html>",
    format: "html",
  });
  vi.mocked(client.getTemplate).mockResolvedValue({
    ...templates[0],
    content: "<!doctype html><html><head><style>.tpl{color:#111}</style></head><body><h1>Your Name</h1></body></html>",
  });
  useStore.setState({
    projects: [doc],
    archivedProjects: [],
    trashProjects: [],
    folders: ["Work"],
    templates,
    toasts: [],
    confirm: null,
    loadProjects: vi.fn(async () => {}),
    loadTrash: vi.fn(async () => {}),
    loadFolders: vi.fn(async () => {}),
    loadTemplates: vi.fn(async () => {}),
    loadCloudStatus: vi.fn(async () => {}),
  });
});

describe("catalogue document and template previews", () => {
  it("shows a scaled preview thumbnail for documents inside folders and opens the preview modal", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );

    // Navigate into the Work folder.
    await user.click(await screen.findByRole("button", { name: /^Work\b/ }));
    const previewBtn = await screen.findByRole("button", { name: "Preview Nested CV" });
    await waitFor(() => expect(client.getProjectPreview).toHaveBeenCalledWith("p1"));
    const frame = previewBtn.querySelector("iframe");
    expect(frame?.getAttribute("srcdoc")).toContain(".cv{color:#0f766e}");

    await user.click(previewBtn);
    const dialog = await screen.findByRole("dialog", { name: "Preview — Nested CV" });
    expect(within(dialog).getByTitle("Preview of Nested CV").getAttribute("srcdoc")).toContain("<h1>Nested CV</h1>");
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
  });

  it("shows previews for templates in the Templates folder", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await user.click(await screen.findByRole("button", { name: /^Templates\b/ }));
    const previewBtn = await screen.findByRole("button", { name: "Preview Jake's Resume" });
    await waitFor(() => expect(client.getTemplate).toHaveBeenCalledWith("jakes-resume"));
    expect(previewBtn.querySelector("iframe")?.getAttribute("srcdoc")).toContain(".tpl{color:#111}");

    await user.click(previewBtn);
    const dialog = await screen.findByRole("dialog", { name: "Preview — Jake's Resume" });
    expect(within(dialog).getByTitle("Preview of Jake's Resume").getAttribute("srcdoc")).toContain("Your Name");
  });

  it("falls back to client-side loading when the preview endpoint is unavailable", async () => {
    const user = userEvent.setup();
    const p2 = { ...doc, id: "p2", name: "Fallback CV", updatedAt: "2026-02-02T00:00:00.000Z" };
    useStore.setState({ projects: [p2] });
    vi.mocked(client.getProjectPreview).mockRejectedValue(new Error("Request failed with status 404"));
    vi.mocked(client.getProject).mockResolvedValue({
      meta: p2,
      files: [{ path: "index.html", name: "index.html", size: 10, updatedAt: "2026-02-02T00:00:00.000Z" }],
      structure: { format: "html", nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] },
    });
    vi.mocked(client.getFile).mockResolvedValue({
      path: "index.html",
      name: "index.html",
      content: "<!doctype html><html><body><h1>Fallback CV</h1></body></html>",
      size: 60,
      updatedAt: "2026-02-02T00:00:00.000Z",
    });

    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await user.click(await screen.findByRole("button", { name: /^Work\b/ }));
    const previewBtn = await screen.findByRole("button", { name: "Preview Fallback CV" });
    expect(previewBtn.querySelector("iframe")?.getAttribute("srcdoc")).toContain("Fallback CV");
  });

  it("shows previews for documents in list view", async () => {
    const user = userEvent.setup();
    useStore.setState({ projects: [{ ...doc, folder: null }] });
    render(
      <MemoryRouter>
        <CatalogueView />
      </MemoryRouter>,
    );
    await user.click(await screen.findByRole("button", { name: "List view" }));
    expect(await screen.findByRole("button", { name: "Preview Nested CV" })).toBeInTheDocument();
  });
});
