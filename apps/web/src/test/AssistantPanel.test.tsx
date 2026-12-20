import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import AssistantPanel from "../components/AssistantPanel";
import { useStore } from "../store/useStore";
import { getPrompts, resetPrompt } from "../aiPrompts";
import { setLocale } from "../i18n";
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
  getStructure: vi.fn(),
  getChanges: vi.fn(),
  commitChanges: vi.fn(),
  formatOfPath: vi.fn(() => "markdown"),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
}));

beforeEach(() => {
  localStorage.clear();
  setLocale("en");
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
  // The placeholder is localized; match either language.
  return screen.getByPlaceholderText(/Message the assistant|Сообщение ассистенту/);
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
});
describe("AssistantPanel tools — localized (Russian UI): the AI Translate tool", () => {
  it("translates the Translate chip, its target-language picker and the auto-filled draft", async () => {
    setLocale("ru");
    const user = userEvent.setup();
    renderPanel();

    // The chip itself is localized; the ID stays "Translate" internally.
    const chip = screen.getByRole("button", { name: "Перевести" });
    expect(chip).toHaveAttribute("title", "Перевести документ на выбранный язык.");
    await user.click(chip);

    // Target language picker: localized option labels, canonical values for the prompt.
    const select = screen.getByLabelText("Целевой язык");
    const options = within(select).getAllByRole("option").map((o) => [o.textContent, (o as HTMLOptionElement).value]);
    expect(options).toContainEqual(["Немецкий", "German"]);
    expect(options).toContainEqual(["Английский", "English"]);
    expect(screen.getByText("Язык")).toBeInTheDocument();

    // The auto-filled prompt is the Russian default, with {language} filled in
    // by the canonical language name (so the model gets an unambiguous target).
    expect(draftBox().value).toContain("Переведи этот документ на English.");
    expect(draftBox().value).not.toContain("{language}");
    // Changing the picker re-fills the draft with the chosen (canonical) language.
    await user.selectOptions(select, "German");
    expect(draftBox().value).toContain("Переведи этот документ на German.");
    await user.selectOptions(select, "French");
    expect(draftBox().value).toContain("Переведи этот документ на French.");
  });

  it("the prompt editor shows localized tool labels/resets to the Russian default, and edits win", async () => {
    setLocale("ru");
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("button", { name: "Редактировать промпты" }));

    const modal = screen.getByRole("dialog", { name: "Промпты ассистента" });
    const translateInput = within(modal).getByLabelText("Промпт «Перевести»") as HTMLTextAreaElement;
    expect(translateInput.value).toContain("Переведи этот документ на {language}.");

    fireEvent.change(translateInput, { target: { value: "Переведи кратко на {language}." } });
    expect(getPrompts().Translate).toBe("Переведи кратко на {language}.");

    // Reset restores the active locale's default (Russian), not the English one.
    await user.click(within(modal).getByRole("button", { name: "Сбросить промпт «Перевести» по умолчанию" }));
    expect(getPrompts().Translate).toContain("Переведи этот документ на {language}.");

    // Close and use the chip again — the draft reflects the Russian default.
    await user.click(screen.getByRole("button", { name: "Закрыть" }));
    await user.click(screen.getByRole("button", { name: "Перевести" }));
    expect(draftBox().value).toContain("Переведи этот документ на English.");

    resetPrompt("Translate");
  });

  it("switching the UI language re-renders the chips and resets unedited defaults", async () => {
    renderPanel();
    expect(screen.getByRole("button", { name: "Translate" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Summarize" })).toBeInTheDocument();

    // i18n's locale change notifies the assistant, which re-renders localized labels.
    const { act } = await import("@testing-library/react");
    act(() => setLocale("ru"));
    expect(await screen.findByRole("button", { name: "Перевести" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Сводка" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Под вакансию" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Translate" })).not.toBeInTheDocument();
  });
});
