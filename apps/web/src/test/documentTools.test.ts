import { beforeEach, describe, expect, it, vi } from "vitest";
import * as client from "../api/client";
import type { ProjectDetail } from "../api/client";
import { useStore } from "../store/useStore";

vi.mock("../api/client", () => ({
  logout: vi.fn(),
  getProject: vi.fn(),
  getFile: vi.fn(),
  saveFile: vi.fn(),
  getStructure: vi.fn(),
  getChanges: vi.fn(),
  listProjects: vi.fn(),
  streamChat: vi.fn(),
  getAiProviders: vi.fn(),
  putAiSettings: vi.fn(),
  getTemplates: vi.fn(),
  getCloudStatus: vi.fn(),
  cloudPush: vi.fn(),
  cloudPull: vi.fn(),
  createProject: vi.fn(),
  applyTemplate: vi.fn(),
  pageAssist: vi.fn(),
  measurePages: vi.fn(),
  isBinaryPath: vi.fn(() => false),
  isImagePath: vi.fn(() => false),
  formatOfPath: vi.fn((path: string) => {
    if (path.endsWith(".html") || path.endsWith(".htm")) return "html";
    if (path.endsWith(".tex")) return "latex";
    return "markdown";
  }),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
}));

const HTML_DOC = `<!doctype html><html><head><title>Sam</title><style>.section{color:#123}</style></head><body>
<div class="page">
  <header><h1>Sam Diaz</h1></header>
  <section class="section"><h2>Profile</h2><p>Builder.</p></section>
</div>
</body></html>`;

function detail(id: string, name: string, mainFile: string, format: "markdown" | "html"): ProjectDetail {
  return {
    meta: {
      id,
      name,
      description: "",
      mainFile,
      format,
      archived: false,
      ownerId: "u1",
      tags: [],
      published: false,
      publishedAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      stats: null,
    },
    files: [{ path: mainFile, name: mainFile, size: 10, updatedAt: "2026-01-01T00:00:00.000Z" }],
    structure: { format, nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] },
  };
}

const MD_A = ["# Alex Morgan", "", "## Experience", "- **Senior Designer** — Studio Koto", "- Led six launches", "", "## Skills", "- Figma"].join("\n");

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  // Drop any one-shot impls queued by a previous test (`mockResolvedValueOnce`
  // survives `clearAllMocks`).
  vi.mocked(client.getProject).mockReset();
  vi.mocked(client.getFile).mockReset();
  await useStore.getState().logout();
  useStore.setState({ messages: [], streaming: false, toasts: [], aiSettings: null, clipboardBlock: null });
  vi.mocked(client.getProject).mockImplementation(async (id) =>
    id === "html1" ? detail(id, "HTML CV", "main.html", "html") : detail(id, "MD CV", "main.md", "markdown"),
  );
  vi.mocked(client.getFile).mockImplementation(async (id, path) => ({
    path,
    name: path,
    content: id === "html1" ? HTML_DOC : MD_A,
    size: 10,
    updatedAt: "2026-01-01T00:00:00.000Z",
  }));
  vi.mocked(client.saveFile).mockImplementation(async (_id, path) => ({
    path,
    name: path,
    size: 10,
    updatedAt: "2026-01-01T00:00:00.000Z",
  }));
  vi.mocked(client.getStructure).mockResolvedValue({
    format: "markdown",
    nodes: [],
    stats: { words: 0, chars: 0, lines: 0, sections: 0 },
    warnings: [],
  });
  vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
});

describe("content blocks: copy / paste across documents", () => {
  it("copies a markdown block and pastes it into an HTML document adopting its style", async () => {
    await useStore.getState().loadProject("md1");
    await useStore.getState().openFile("main.md");
    const blocks = useStore.getState().blocks;
    const exp = blocks.find((b) => b.title === "Experience")!;
    expect(useStore.getState().copyBlock(exp.index)).toBe(true);
    expect(useStore.getState().clipboardBlock?.title).toBe("Experience");

    // Open the HTML document and paste: the block is re-rendered with the
    // destination's section class, facts preserved, markdown markup gone.
    const ok = await useStore.getState().loadProject("html1");
    expect(ok).toBe(true);
    await useStore.getState().openFile("main.html");
    expect(useStore.getState().pasteBlock()).toBe(true);
    const next = useStore.getState().content;
    expect(next).toContain('<section class="section">');
    expect(next).toContain("<h2>Experience</h2>");
    expect(next).toContain("Studio Koto");
    expect(next).toContain("Led six launches");
    expect(next).not.toContain("## Experience");
    expect(next).not.toContain("- **Senior Designer**");
    expect(useStore.getState().dirty).toBe(true);
    // The HTML document remains structurally valid (balanced sections).
    expect((next.match(/<section/g) ?? []).length).toBe((next.match(/<\/section>/g) ?? []).length);
  });

  it("does not modify the source document when pasting into another", async () => {
    await useStore.getState().loadProject("md1");
    await useStore.getState().openFile("main.md");
    useStore.getState().copyBlock(useStore.getState().blocks.find((b) => b.title === "Skills")!.index);
    const sourceBefore = useStore.getState().content;
    await useStore.getState().loadProject("html1");
    await useStore.getState().openFile("main.html");
    useStore.getState().pasteBlock();
    await useStore.getState().switchDocument("md1");
    expect(useStore.getState().content).toBe(sourceBefore);
    expect(useStore.getState().dirty).toBe(false);
  });

  it("deletes, duplicates and moves blocks within a document", async () => {
    await useStore.getState().loadProject("md1");
    await useStore.getState().openFile("main.md");
    const before = useStore.getState().content;
    // Duplicate the Skills block (last one): Figma appears twice.
    const skills = useStore.getState().blocks.find((b) => b.title === "Skills")!;
    useStore.getState().duplicateBlock(skills.index);
    expect((useStore.getState().content.match(/## Skills/g) ?? []).length).toBe(2);
    // Delete the duplicate (now the second Skills at index 4).
    useStore.getState().deleteBlock(skills.index + 1);
    expect((useStore.getState().content.match(/## Skills/g) ?? []).length).toBe(1);
    // Move Experience up (before Skills swaps) — block order changes but content is preserved.
    const exp = useStore.getState().blocks.find((b) => b.title === "Experience")!;
    useStore.getState().moveBlock(exp.index, 1);
    const after = useStore.getState().content;
    expect(after).toContain("Led six launches");
    expect(after).toContain("## Skills");
    expect(after.indexOf("## Skills")).toBeLessThan(after.indexOf("## Experience"));
    expect(before).toContain("## Experience");
  });
});

describe("apply template / page count store flows", () => {
  it("applies a template to the current document and reloads the new main file", async () => {
    await useStore.getState().loadProject("md1");
    await useStore.getState().openFile("main.md");
    const styled = detail("md1", "MD CV", "main-jakes-resume.html", "html");
    vi.mocked(client.applyTemplate).mockResolvedValue(styled);
    vi.mocked(client.getProject).mockResolvedValueOnce(styled);
    vi.mocked(client.getFile).mockResolvedValueOnce({
      path: "main-jakes-resume.html",
      name: "main-jakes-resume.html",
      content: '<!doctype html><html><body><section><h2>Experience</h2></section></body></html>',
      size: 10,
      updatedAt: "2026-01-02T00:00:00.000Z",
    });
    const ok = await useStore.getState().applyTemplateToCurrent("jakes-resume");
    expect(ok).toBe(true);
    expect(client.applyTemplate).toHaveBeenCalledWith("md1", "jakes-resume", { content: MD_A });
    expect(useStore.getState().current?.meta.format).toBe("html");
    expect(useStore.getState().currentFile?.path).toBe("main-jakes-resume.html");
  });

  it("passes the previewed sourceHash and live buffer to apply", async () => {
    await useStore.getState().loadProject("md1");
    await useStore.getState().openFile("main.md");
    useStore.getState().setContent(MD_A + "\n- Fresh unsaved line");
    const styled = detail("md1", "MD CV", "main-jakes-resume.html", "html");
    vi.mocked(client.applyTemplate).mockResolvedValue(styled);
    // Use persistent (not `Once`) mocks so an unconsumed queue from another
    // test cannot leak into this one.
    vi.mocked(client.getProject).mockResolvedValue(styled);
    vi.mocked(client.getFile).mockResolvedValue({
      path: "main-jakes-resume.html",
      name: "main-jakes-resume.html",
      content: "<!doctype html><html><body><section><h2>Experience</h2></section></body></html>",
      size: 10,
      updatedAt: "2026-01-02T00:00:00.000Z",
    });
    const ok = await useStore.getState().applyTemplateToCurrent("jakes-resume", { sourceHash: "abc123" });
    expect(ok).toBe(true);
    // The unsaved buffer is saved first, then applied with the reviewed hash.
    expect(client.saveFile).toHaveBeenCalled();
    expect(client.applyTemplate).toHaveBeenCalledWith("md1", "jakes-resume", {
      content: MD_A + "\n- Fresh unsaved line",
      sourceHash: "abc123",
    });
  });

  it("records a conflict when the server refuses a stale preview (409) and reports failure", async () => {
    await useStore.getState().loadProject("md1");
    await useStore.getState().openFile("main.md");
    const conflict = Object.assign(
      new Error("This document changed since the preview was rendered — preview the template again."),
      { status: 409 },
    );
    vi.mocked(client.applyTemplate).mockRejectedValueOnce(conflict);
    const ok = await useStore.getState().applyTemplateToCurrent("jakes-resume", { sourceHash: "stale" });
    expect(ok).toBe(false);
    expect(useStore.getState().templateApplyConflict).toMatch(/changed since the preview/i);
    // Nothing was replaced: the document is still the markdown main file.
    expect(useStore.getState().current?.meta.mainFile).toBe("main.md");
  });

  it("shows an honest unavailable state for page-assist when AI is not configured", async () => {
    await useStore.getState().loadProject("md1");
    await useStore.getState().openFile("main.md");
    vi.mocked(client.pageAssist).mockResolvedValue({
      available: false,
      suggestion: null,
      message: "AI suggestions are unavailable: no AI provider is configured.",
    });
    await useStore.getState().requestPageSuggestion(1);
    const assist = useStore.getState().pageAssist;
    expect(assist.status).toBe("unavailable");
    expect(assist.suggestion).toBeNull();
    expect(assist.message).toMatch(/no AI provider is configured/i);
  });

  it("previews a page suggestion and applies it only on explicit action (as a new version)", async () => {
    await useStore.getState().loadProject("md1");
    await useStore.getState().openFile("main.md");
    const before = useStore.getState().content;
    vi.mocked(client.pageAssist).mockResolvedValue({
      available: true,
      suggestion: "# Alex Morgan\n\n## Experience\n- Senior Designer — Studio Koto (6 launches)",
      message: null,
    });
    await useStore.getState().requestPageSuggestion(1);
    expect(useStore.getState().pageAssist.status).toBe("ready");
    // Nothing changed until the user explicitly applies.
    expect(useStore.getState().content).toBe(before);
    expect(client.saveFile).not.toHaveBeenCalled();

    const ok = await useStore.getState().applyPageSuggestion();
    expect(ok).toBe(true);
    expect(useStore.getState().content).toContain("6 launches");
    expect(client.saveFile).toHaveBeenCalled();
  });

  it("records the rendered page count and an honest unavailable state", async () => {
    await useStore.getState().loadProject("md1");
    await useStore.getState().openFile("main.md");
    vi.mocked(client.measurePages).mockResolvedValue({ available: true, pages: 2, message: null });
    await useStore.getState().measureRenderedPages();
    expect(useStore.getState().renderedPages).toMatchObject({ status: "ready", pages: 2 });

    vi.mocked(client.measurePages).mockResolvedValue({
      available: false,
      pages: null,
      message: "Rendered page count unavailable: converter unreachable",
    });
    await useStore.getState().measureRenderedPages();
    expect(useStore.getState().renderedPages.status).toBe("unavailable");
    expect(useStore.getState().renderedPages.message).toMatch(/unavailable/i);
  });
});
