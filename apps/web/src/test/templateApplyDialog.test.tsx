import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TemplateInfo } from "@cvgood/shared";
import DocumentTools from "../components/DocumentTools";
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
  getTemplates: vi.fn(),
  applyTemplate: vi.fn(),
  previewTemplate: vi.fn(),
  isBinaryPath: vi.fn(() => false),
  isImagePath: vi.fn(() => false),
  formatOfPath: vi.fn((path: string) => (path.endsWith(".html") ? "html" : "markdown")),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
  setUnauthorizedHandler: vi.fn(),
}));

const MD = "# Alex Morgan\n\n## Experience\n- Led six launches";
const STORED = "# Alex Morgan\n\n## Experience\n- Led five launches";

const detail: ProjectDetail = {
  meta: {
    id: "p1",
    name: "Alex CV",
    description: "",
    mainFile: "main.md",
    format: "markdown",
    archived: false,
    ownerId: "u1",
    tags: [],
    published: false,
    publishedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    stats: null,
  },
  files: [{ path: "main.md", name: "main.md", size: 10, updatedAt: "2026-01-01T00:00:00.000Z" }],
  structure: { format: "markdown", nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] },
};

const TEMPLATES: TemplateInfo[] = [
  { id: "jakes-resume", name: "Jake's Resume", style: "classic", format: "html", description: "", category: "resume", promptHint: "" },
  { id: "altacv", name: "AltaCV", style: "sidebar", format: "html", description: "", category: "resume", promptHint: "" },
];

function styled(marker: string) {
  return `<!doctype html><html><body><style>.section{color:#123}</style><section class="section"><h2>Experience</h2><p>${marker}</p></section></body></html>`;
}

async function openDialog() {
  const user = userEvent.setup();
  render(<DocumentTools />);
  await user.click(screen.getByRole("button", { name: /Tools/i }));
  await user.click(screen.getByRole("menuitem", { name: /Apply template/i }));
  return user;
}

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  useStore.setState({ templateApplyConflict: null, toasts: [] });
  vi.mocked(client.getProject).mockResolvedValue(detail);
  vi.mocked(client.getFile).mockResolvedValue({
    path: "main.md",
    name: "main.md",
    content: STORED,
    size: STORED.length,
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  vi.mocked(client.saveFile).mockImplementation(async (_id, path) => ({
    path,
    name: path,
    size: 10,
    updatedAt: "2026-01-02T00:00:00.000Z",
  }));
  vi.mocked(client.getStructure).mockResolvedValue({
    format: "markdown",
    nodes: [],
    stats: { words: 0, chars: 0, lines: 0, sections: 0 },
    warnings: [],
  });
  vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
  // Reset the open-document workspace so a previous test's applied detail
  // cannot leak in (loadProject early-returns when the project is already open).
  useStore.setState({
    current: null,
    currentFile: null,
    openDocs: [],
    activeDocId: null,
    content: "",
    dirty: false,
    saveStatus: "saved",
    multiPane: false,
    panes: {},
    blocks: [],
  });
  vi.mocked(client.getTemplates).mockResolvedValue({
    templates: [
      { id: "jakes-resume", name: "Jake's Resume", style: "classic", format: "html", description: "", category: "resume", promptHint: "" },
      { id: "altacv", name: "AltaCV", style: "sidebar", format: "html", description: "", category: "resume", promptHint: "" },
    ],
  });
  await useStore.getState().loadProject("p1");
  await useStore.getState().openFile("main.md");
  useStore.setState({ templates: TEMPLATES });
});

describe("TemplateApplyDialog: preview and apply always use the same reviewed source", () => {
  it("previews the latest unsaved buffer immediately after editing (before debounce/autosave)", async () => {
    // The user typed and the 1.2 s debounced autosave has not persisted yet.
    useStore.getState().setContent(MD);
    expect(useStore.getState().dirty).toBe(true);
    vi.mocked(client.previewTemplate).mockResolvedValue({
      preview: true,
      templateId: "jakes-resume",
      templateName: "Jake's Resume",
      format: "html",
      content: styled("Led six launches"),
      sourceHash: "hash-of-dirty-buffer",
    });
    await openDialog();
    await waitFor(() => expect(client.previewTemplate).toHaveBeenCalled());
    // The preview request carries the live dirty buffer, not stale stored content.
    expect(client.previewTemplate).toHaveBeenCalledWith("p1", "jakes-resume", MD);
    expect(client.previewTemplate).not.toHaveBeenCalledWith("p1", "jakes-resume", STORED);
    // The iframe shows the preview that was returned.
    await waitFor(() => {
      const frame = screen.getByTitle("Template preview") as HTMLIFrameElement;
      expect(frame.getAttribute("srcdoc")).toContain("Led six launches");
    });
    // No autosave happened yet: the buffer is still unsaved and preserved.
    expect(client.saveFile).not.toHaveBeenCalled();
    expect(useStore.getState().content).toBe(MD);
    expect(useStore.getState().dirty).toBe(true);
  });

  it("applies only the reviewed preview: sends the same buffer and sourceHash", async () => {
    useStore.getState().setContent(MD);
    vi.mocked(client.previewTemplate).mockResolvedValue({
      preview: true,
      templateId: "jakes-resume",
      templateName: "Jake's Resume",
      format: "html",
      content: styled("Led six launches"),
      sourceHash: "hash-of-dirty-buffer",
    });
    vi.mocked(client.applyTemplate).mockResolvedValue({
      ...detail,
      meta: { ...detail.meta, mainFile: "main-jakes-resume.html", format: "html" },
      files: [{ path: "main-jakes-resume.html", name: "main-jakes-resume.html", size: 10, updatedAt: "2026-01-02T00:00:00.000Z" }],
    });
    const user = await openDialog();
    const applyBtn = await screen.findByRole("button", { name: /Apply template/i });
    await waitFor(() => expect(applyBtn).not.toBeDisabled());
    await user.click(applyBtn);
    await waitFor(() => expect(client.applyTemplate).toHaveBeenCalledTimes(1));
    expect(client.applyTemplate).toHaveBeenCalledWith("p1", "jakes-resume", {
      content: MD,
      sourceHash: "hash-of-dirty-buffer",
    });
  });

  it("refuses to apply when the buffer changed after the preview and requires a fresh preview", async () => {
    useStore.getState().setContent(MD);
    vi.mocked(client.previewTemplate).mockResolvedValue({
      preview: true,
      templateId: "jakes-resume",
      templateName: "Jake's Resume",
      format: "html",
      content: styled("Led six launches"),
      sourceHash: "hash-of-dirty-buffer",
    });
    const user = await openDialog();
    const applyBtn = await screen.findByRole("button", { name: /Apply template/i });
    await waitFor(() => expect(applyBtn).not.toBeDisabled());

    // The document changes (e.g. an edit/refresh elsewhere) after the preview.
    useStore.getState().setContent(MD + "\n- Added after preview");
    await user.click(applyBtn);

    expect(client.applyTemplate).not.toHaveBeenCalled();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/changed since you previewed/i);
    // The stale preview is cleared and Apply is disabled until a fresh preview.
    expect(screen.queryByTitle("Template preview")).not.toBeInTheDocument();
    const disabledApply = screen.getByRole("button", { name: /Apply template/i });
    expect(disabledApply).toBeDisabled();
    expect(useStore.getState().dirty).toBe(true); // the unsaved edits are preserved
  });

  it("refuses on a 409 conflict (document saved in another tab) and clears the stale preview", async () => {
    vi.mocked(client.previewTemplate).mockResolvedValue({
      preview: true,
      templateId: "jakes-resume",
      templateName: "Jake's Resume",
      format: "html",
      content: styled("Led five launches"),
      sourceHash: "hash-before-other-tab",
    });
    const conflict = Object.assign(
      new Error(
        "This document changed since the preview was rendered (for example, it was edited or saved elsewhere) — the template was not applied. Preview the template again to review the latest content.",
      ),
      { status: 409 },
    );
    vi.mocked(client.applyTemplate).mockRejectedValue(conflict);
    const user = await openDialog();
    const applyBtn = await screen.findByRole("button", { name: /Apply template/i });
    await waitFor(() => expect(applyBtn).not.toBeDisabled());
    await user.click(applyBtn);

    expect(client.applyTemplate).toHaveBeenCalledTimes(1);
    expect(useStore.getState().templateApplyConflict).toMatch(/changed since the preview/i);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/changed since you previewed/i);
    expect(screen.queryByTitle("Template preview")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Apply template/i })).toBeDisabled();
  });

  it("re-previews with the current buffer when the template is re-selected", async () => {
    useStore.getState().setContent(MD);
    vi.mocked(client.previewTemplate)
      .mockResolvedValueOnce({
        preview: true,
        templateId: "jakes-resume",
        templateName: "Jake's Resume",
        format: "html",
        content: styled("first"),
        sourceHash: "h1",
      })
      .mockResolvedValueOnce({
        preview: true,
        templateId: "altacv",
        templateName: "AltaCV",
        format: "html",
        content: styled("second"),
        sourceHash: "h2",
      });
    const user = await openDialog();
    await waitFor(() => expect(client.previewTemplate).toHaveBeenCalledWith("p1", "jakes-resume", MD));
    await user.selectOptions(screen.getByLabelText("Template"), "altacv");
    await waitFor(() => expect(client.previewTemplate).toHaveBeenCalledWith("p1", "altacv", MD));
    await waitFor(() => {
      const frame = screen.getByTitle("Template preview") as HTMLIFrameElement;
      expect(frame.getAttribute("srcdoc")).toContain("second");
    });
  });

  it("uses the focused document's buffer in the 2×2 workspace", async () => {
    // Open a second project pane so the dialog must preview the focused one.
    const second: ProjectDetail = {
      ...detail,
      meta: { ...detail.meta, id: "p2", name: "Other CV", mainFile: "main.md" },
    };
    useStore.setState({
      multiPane: true,
      activeDocId: "p1",
      panes: {
        p1: {
          detail,
          currentFile: detail.files[0],
          content: STORED,
          dirty: false,
          saveStatus: "saved",
          previewHtml: null,
          loading: false,
        },
        p2: {
          detail: second,
          currentFile: second.files[0],
          content: MD,
          dirty: true,
          saveStatus: "saved",
          previewHtml: null,
          loading: false,
        },
      },
    });
    useStore.getState().focusPane("p2");
    vi.mocked(client.previewTemplate).mockResolvedValue({
      preview: true,
      templateId: "jakes-resume",
      templateName: "Jake's Resume",
      format: "html",
      content: styled("Led six launches"),
      sourceHash: "hash-p2",
    });
    await openDialog();
    await waitFor(() => expect(client.previewTemplate).toHaveBeenCalled());
    // The preview targets the focused project (p2) with its dirty buffer.
    expect(client.previewTemplate).toHaveBeenCalledWith("p2", "jakes-resume", MD);
    expect(client.previewTemplate).not.toHaveBeenCalledWith("p1", "jakes-resume", expect.anything());
  });
});

it("searches template names and styles before allowing an apply", async () => {
  const user = await openDialog();
  const search = screen.getByRole("searchbox", { name: "Find a template" });
  await user.type(search, "sidebar");
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["AltaCV · sidebar"]);
  await user.clear(search);
  await user.type(search, "no-template");
  expect(await screen.findByText("No templates match your search.")).toBeVisible();
  expect(screen.getByRole("button", { name: /Apply template/i })).toBeDisabled();
});
