import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import AssistantPanel from "../components/AssistantPanel";
import { useStore } from "../store/useStore";
import { getPrompts } from "../aiPrompts";
import type { ProjectDetail } from "../api/client";
import type { ProjectMeta } from "@cvgood/shared";
import * as client from "../api/client";

vi.mock("../api/client", () => ({
  getAiProviders: vi.fn(),
  putAiSettings: vi.fn(),
  streamChat: vi.fn(),
  saveFile: vi.fn(),
  createProject: vi.fn(),
  listProjects: vi.fn(),
  getProject: vi.fn(),
  getStructure: vi.fn(),
  getChanges: vi.fn(),
  commitChanges: vi.fn(),
  uploadImage: vi.fn(),
  importFile: vi.fn(),
  formatOfPath: vi.fn(() => "markdown"),
  formatOfImportTarget: vi.fn(() => "markdown"),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
}));

beforeEach(() => {
  localStorage.clear();
  useStore.setState({
    aiSettings: {
      activeProvider: "internal",
      openai: { baseUrl: "http://localhost:11434/v1", model: "llama3", apiKeySet: false },
      gemini: { model: "gemini-2.0-flash", apiKeySet: false },
      providers: [
        { id: "internal", name: "Internal", description: "", requiresKey: false, configured: true, defaultModel: "", supportsStreaming: false },
        { id: "openai", name: "OpenAI", description: "", requiresKey: true, configured: false, defaultModel: "", supportsStreaming: true },
        { id: "gemini", name: "Gemini", description: "", requiresKey: true, configured: false, defaultModel: "", supportsStreaming: true },
      ],
    },
    messages: [],
    streaming: false,
    toasts: [],
  });
  vi.clearAllMocks();
  vi.mocked(client.getAiProviders).mockResolvedValue({
    activeProvider: "internal",
    openai: { baseUrl: "", model: "", apiKeySet: false },
    gemini: { model: "", apiKeySet: false },
    providers: [],
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function draftBox(): HTMLTextAreaElement {
  return screen.getByPlaceholderText(/Message the assistant/);
}

function renderPanel() {
  return render(
    <MemoryRouter>
      <AssistantPanel />
    </MemoryRouter>,
  );
}

describe("AssistantPanel tools", () => {
  it("renders the tool chips including Translate and Adapt to job ad", async () => {
    renderPanel();
    expect(screen.getByRole("button", { name: "Summarize" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Translate" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Adapt to job ad" })).toBeInTheDocument();
  });

  it("Translate: language picker fills the draft from the editable prompt", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("button", { name: "Translate" }));

    const language = screen.getByLabelText("Target language");
    await user.selectOptions(language, "German");

    expect(draftBox().value).toContain("Translate this document into German.");
  });

  it("Adapt: the job ad textarea fills the draft (truthful-adaptation prompt)", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("button", { name: "Adapt to job ad" }));

    const ad = screen.getByLabelText("Job advertisement");
    await user.type(ad, "Senior Go developer, Kubernetes");

    const draft = draftBox().value;
    expect(draft).toContain("Senior Go developer, Kubernetes");
    expect(draft).toContain("WITHOUT lying or inventing anything");
    expect(draft).toContain("Gaps");
  });

  it("edits the main prompt per tool and the chips use it", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("button", { name: "Edit prompts" }));

    const modal = screen.getByRole("dialog", { name: "Assistant prompts" });
    const summarizeInput = within(modal).getByLabelText("Summarize prompt");
    fireEvent.change(summarizeInput, { target: { value: "Give a TL;DR in bullet points." } });

    expect(getPrompts().Summarize).toBe("Give a TL;DR in bullet points.");

    // Close and use the chip — the draft comes from the edited prompt.
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Summarize" }));
    expect(draftBox().value).toBe("Give a TL;DR in bullet points.");
  });

  it("offers the match-document-format toggle and result actions after a reply", async () => {
    const user = userEvent.setup();
    const detail: ProjectDetail = {
      meta: {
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
        updatedAt: "2026-01-01T00:00:00.000Z",
        stats: null,
      },
      files: [{ path: "main.md", name: "main.md", size: 3, updatedAt: "2026-01-01T00:00:00.000Z" }],
      structure: { format: "markdown", nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] },
    };
    useStore.setState({
      current: detail,
      currentFile: detail.files[0],
      content: "# old",
      dirty: false,
      saveStatus: "saved",
      messages: [{ role: "assistant", content: "# Translated\n\nNew content." }],
      streaming: false,
      matchFormat: true,
    });

    renderPanel();

    expect(screen.getByRole("checkbox", { name: /Match doc format \(Markdown\)/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save as version/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /New document/ })).toBeInTheDocument();

    // Save as version replaces the open file through the normal save path.
    vi.mocked(client.saveFile).mockResolvedValue({ path: "main.md", name: "main.md", size: 20, updatedAt: "2026-01-01T00:00:00.000Z" });
    await user.click(screen.getByRole("button", { name: /Save as version/ }));
    // The confirm dialog appears; confirming performs the save.
    expect(useStore.getState().confirm).not.toBeNull();
    useStore.getState().confirm?.onConfirm();
    await waitFor(() => expect(client.saveFile).toHaveBeenCalledWith("p1", "main.md", "# Translated\n\nNew content."));
  });

  it("creates a new document from the result", async () => {
    const user = userEvent.setup();
    const meta: ProjectMeta = {
      id: "p9",
      name: "Translated CV",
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
    };
    vi.stubGlobal("prompt", vi.fn(() => "Translated CV"));
    vi.mocked(client.createProject).mockResolvedValue(meta);
    vi.mocked(client.saveFile).mockResolvedValue({ path: "main.md", name: "main.md", size: 20, updatedAt: "2026-01-01T00:00:00.000Z" });
    vi.mocked(client.listProjects).mockResolvedValue([]);
    useStore.setState({
      messages: [{ role: "assistant", content: "# Translated\n\nNew content." }],
      streaming: false,
      current: null,
      currentFile: null,
    });

    render(
      <MemoryRouter>
        <AssistantPanel />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole("button", { name: /New document/ }));

    expect(client.createProject).toHaveBeenCalledWith({ name: "Translated CV", format: "markdown" });
    expect(client.saveFile).toHaveBeenCalledWith("p9", "main.md", "# Translated\n\nNew content.");
  });

  it("drops an image onto the chat: uploads to assets/ and appends the markdown reference to the draft", async () => {
    const user = userEvent.setup();
    const projectMeta: ProjectMeta = {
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
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      stats: null,
    };
    useStore.setState({
      current: {
        meta: projectMeta,
        files: [{ path: "main.md", name: "main.md", size: 20, updatedAt: "2026-01-01T00:00:00.000Z" }],
        structure: { format: "markdown", nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] },
      },
      currentFile: { path: "main.md", name: "main.md", size: 20, updatedAt: "2026-01-01T00:00:00.000Z" },
      toasts: [],
    });
    vi.mocked(client.uploadImage).mockResolvedValue({
      file: { path: "assets/photo.png", name: "photo.png", size: 42, updatedAt: "2026-01-01T00:00:00.000Z" },
    });

    render(
      <MemoryRouter>
        <AssistantPanel />
      </MemoryRouter>,
    );
    await user.type(draftBox(), "Look at this");
    const photo = new File(["x"], "photo.png");
    fireEvent.drop(screen.getByRole("complementary"), { dataTransfer: { files: [photo] } });

    await waitFor(() => {
      expect(client.uploadImage).toHaveBeenCalledWith("p1", photo);
      expect(draftBox().value).toContain("![photo](assets/photo.png)");
      expect(draftBox().value).toContain("Look at this");
    });
  });

  it("drops a document onto the chat: imports it and adds a reference to the draft", async () => {
    const user = userEvent.setup();
    const projectMeta: ProjectMeta = {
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
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      stats: null,
    };
    const main = { path: "main.md", name: "main.md", size: 20, updatedAt: "2026-01-01T00:00:00.000Z" };
    const imported = { path: "cv.md", name: "cv.md", size: 30, updatedAt: "2026-01-01T00:00:00.000Z" };
    const structure = { format: "markdown" as const, nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] };
    useStore.setState({
      current: { meta: projectMeta, files: [main], structure },
      currentFile: main,
      toasts: [],
    });
    vi.mocked(client.importFile).mockResolvedValue({ meta: projectMeta, files: [main, imported], structure });
    vi.mocked(client.getProject).mockResolvedValue({ meta: projectMeta, files: [main, imported], structure });

    render(
      <MemoryRouter>
        <AssistantPanel />
      </MemoryRouter>,
    );
    await user.type(draftBox(), "Summarize this");
    const pdf = new File(["x"], "cv.pdf");
    fireEvent.drop(screen.getByRole("complementary"), { dataTransfer: { files: [pdf] } });

    await waitFor(() => {
      expect(client.importFile).toHaveBeenCalledWith("p1", [pdf], "markdown");
      expect(draftBox().value).toContain("[cv.md](cv.md)");
      expect(draftBox().value).toContain("Summarize this");
    });
  });
});
