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

const DOCS: Record<string, { name: string; main: string; format: "markdown" | "html"; content: string }> = {
  d1: { name: "Doc One", main: "main.md", format: "markdown", content: "# One\n\n## Experience\n- Built payments\n" },
  d2: { name: "Doc Two", main: "main.md", format: "markdown", content: "# Two\n\n## Skills\n- Rust\n" },
  d3: { name: "Doc Three", main: "main.md", format: "markdown", content: "# Three\n\n## Education\n- MSc\n" },
  d4: { name: "HTML Doc", main: "main.html", format: "html", content: HTML_DOC },
};

/** A deferred promise to control save responses (race tests). */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  await useStore.getState().logout();
  useStore.setState({ messages: [], streaming: false, toasts: [], aiSettings: null, clipboardBlock: null, multiPane: false, panes: {} });
  vi.mocked(client.getProject).mockImplementation(async (id) => {
    const d = DOCS[id];
    return detail(id, d.name, d.main, d.format);
  });
  vi.mocked(client.getFile).mockImplementation(async (id, path) => {
    const d = DOCS[id];
    return { path, name: path, content: d.content, size: d.content.length, updatedAt: "2026-01-01T00:00:00.000Z" };
  });
  vi.mocked(client.saveFile).mockImplementation(async (_id, path, content) => ({
    path,
    name: path,
    size: content.length,
    updatedAt: "2026-01-01T00:00:00.000Z",
  }));
  vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
});

async function openFour() {
  for (const id of ["d1", "d2", "d3", "d4"]) {
    expect(await useStore.getState().loadProject(id)).toBe(true);
    const st = useStore.getState();
    const main = st.current!.meta.mainFile;
    await st.openFile(main);
  }
}

describe("2×2 simultaneous workspace", () => {
  it("loads each open document into its own pane with independent content", async () => {
    await openFour();
    expect(useStore.getState().openDocs.map((d) => d.id)).toEqual(["d1", "d2", "d3", "d4"]);

    await useStore.getState().setMultiPane(true);
    const panes = useStore.getState().panes;
    expect(Object.keys(panes).sort()).toEqual(["d1", "d2", "d3", "d4"]);
    expect(panes.d1.content).toBe(DOCS.d1.content);
    expect(panes.d2.content).toBe(DOCS.d2.content);
    expect(panes.d3.content).toBe(DOCS.d3.content);
    expect(panes.d4.content).toBe(DOCS.d4.content);
    expect(panes.d4.currentFile?.path).toBe("main.html");
    expect(useStore.getState().multiPane).toBe(true);
  });

  it("edits in all four visible panes independently and saves each to its own document", async () => {
    await openFour();
    await useStore.getState().setMultiPane(true);

    useStore.getState().setPaneContent("d1", "# One edited\n\n## Experience\n- Built payments\n");
    useStore.getState().setPaneContent("d2", "# Two edited\n\n## Skills\n- Rust and Go\n");
    useStore.getState().setPaneContent("d3", "# Three edited\n\n## Education\n- PhD\n");
    useStore.getState().setPaneContent("d4", HTML_DOC.replace("Builder.", "Builder edited in pane 4."));

    const panes = useStore.getState().panes;
    expect(panes.d1.content).toContain("One edited");
    expect(panes.d2.content).toContain("Rust and Go");
    expect(panes.d3.content).toContain("PhD");
    expect(panes.d4.content).toContain("Builder edited in pane 4.");
    // Each pane is dirty (no cross-contamination).
    expect([panes.d1.dirty, panes.d2.dirty, panes.d3.dirty, panes.d4.dirty]).toEqual([true, true, true, true]);

    // Save every pane: each `saveFile` call targets that pane's own document/file/content.
    for (const id of ["d1", "d2", "d3", "d4"]) expect(await useStore.getState().savePane(id)).toBe(true);
    const calls = vi.mocked(client.saveFile).mock.calls.map(([id, path, content]) => [id, path, content.includes("edited") || content.includes("PhD") || content.includes("Rust and Go")]);
    expect(calls).toEqual(
      expect.arrayContaining([
        ["d1", "main.md", true],
        ["d2", "main.md", true],
        ["d3", "main.md", true],
        ["d4", "main.html", true],
      ]),
    );
    expect(vi.mocked(client.saveFile)).toHaveBeenCalledWith("d1", "main.md", expect.stringContaining("One edited"));
    expect(vi.mocked(client.saveFile)).toHaveBeenCalledWith("d2", "main.md", expect.stringContaining("Rust and Go"));
    expect(vi.mocked(client.saveFile)).toHaveBeenCalledWith("d3", "main.md", expect.stringContaining("PhD"));
    expect(vi.mocked(client.saveFile)).toHaveBeenCalledWith("d4", "main.html", expect.stringContaining("Builder edited in pane 4."));
    // Dirty cleared after successful saves.
    expect(Object.values(useStore.getState().panes).every((p) => !p.dirty && p.saveStatus === "saved")).toBe(true);
  });

  it("copies a block from one pane and pastes it into another pane adopting the destination style", async () => {
    await openFour();
    await useStore.getState().setMultiPane(true);
    const d1Pane = useStore.getState().panes.d1;
    expect(d1Pane.content).toContain("## Experience");
    // Copy the "Experience" block from pane 1 (md) to the clipboard.
    const blocks = (await import("@cvgood/shared")).splitDocumentIntoBlocks(d1Pane.content, "markdown");
    const exp = blocks.find((b) => b.title === "Experience")!;
    expect(useStore.getState().copyPaneBlock("d1", exp.index)).toBe(true);
    expect(useStore.getState().clipboardBlock?.title).toBe("Experience");

    // Paste into pane 4 (HTML template with .section class): block is re-rendered in its style.
    expect(useStore.getState().pastePaneBlock("d4")).toBe(true);
    const d4 = useStore.getState().panes.d4.content;
    expect(d4).toContain('<section class="section">');
    expect(d4).toContain("<h2>Experience</h2>");
    expect(d4).toContain("Built payments");
    expect(d4).not.toContain("## Experience");
    // Destination style and existing content are preserved.
    expect(d4).toContain(".section{color:#123}");
    expect(d4).toContain("<h2>Profile</h2>");
    expect((d4.match(/<section/g) ?? []).length).toBe((d4.match(/<\/section>/g) ?? []).length);
    // The source pane (d1) is untouched.
    expect(useStore.getState().panes.d1.content).toBe(DOCS.d1.content);

    // Paste into a markdown pane (d2) keeps markdown and appends the block.
    expect(useStore.getState().pastePaneBlock("d2")).toBe(true);
    expect(useStore.getState().panes.d2.content).toContain("## Experience");
    expect(useStore.getState().panes.d2.content).toContain("- Built payments");
  });

  it("leaving 2×2 view saves dirty panes first and returns the focused doc to single view", async () => {
    await openFour();
    await useStore.getState().setMultiPane(true);
    useStore.getState().setPaneContent("d2", "# Two changed\n");
    useStore.getState().focusPane("d2");
    await useStore.getState().setMultiPane(false);
    expect(vi.mocked(client.saveFile)).toHaveBeenCalledWith("d2", "main.md", "# Two changed\n");
    expect(useStore.getState().multiPane).toBe(false);
    expect(useStore.getState().panes).toEqual({});
    expect(useStore.getState().activeDocId).toBe("d2");
    expect(useStore.getState().content).toBe("# Two changed\n");
    expect(useStore.getState().dirty).toBe(false);
  });

  it("stays in 2×2 view and keeps edits when a dirty pane fails to save", async () => {
    await openFour();
    await useStore.getState().setMultiPane(true);
    useStore.getState().setPaneContent("d3", "# Three unsaved edit\n");
    vi.mocked(client.saveFile).mockRejectedValueOnce(new Error("disk full"));
    await useStore.getState().setMultiPane(false);
    expect(useStore.getState().multiPane).toBe(true); // stayed
    expect(useStore.getState().panes.d3.content).toBe("# Three unsaved edit\n");
    expect(useStore.getState().panes.d3.dirty).toBe(true);
    expect(useStore.getState().panes.d3.saveStatus).toBe("error");
  });

  it("closing a tab with a dirty pane awaits that pane's save and keeps it open on failure", async () => {
    await openFour();
    await useStore.getState().setMultiPane(true);
    useStore.getState().setPaneContent("d2", "# Two pending\n");
    // Failure: tab + pane stay open, content preserved.
    vi.mocked(client.saveFile).mockRejectedValueOnce(new Error("network"));
    await useStore.getState().closeDocument("d2");
    expect(useStore.getState().openDocs.some((d) => d.id === "d2")).toBe(true);
    expect(useStore.getState().panes.d2?.content).toBe("# Two pending\n");
    expect(useStore.getState().panes.d2?.dirty).toBe(true);
    // Success: it saves then closes the tab and drops the pane.
    vi.mocked(client.saveFile).mockImplementation(async (_id, path, content) => ({
      path,
      name: path,
      size: content.length,
      updatedAt: "2026-01-01T00:00:00.000Z",
    }));
    await useStore.getState().closeDocument("d2");
    expect(vi.mocked(client.saveFile)).toHaveBeenCalledWith("d2", "main.md", "# Two pending\n");
    expect(useStore.getState().openDocs.some((d) => d.id === "d2")).toBe(false);
    expect(useStore.getState().panes.d2).toBeUndefined();
  });

  it("does not clear newer edits when an older save response arrives (revision guard + serialization)", async () => {
    await openFour();
    await useStore.getState().setMultiPane(true);
    const first = deferred<{ path: string; name: string; size: number; updatedAt: string }>();
    let call = 0;
    vi.mocked(client.saveFile).mockImplementation((_id, path, content) => {
      call += 1;
      if (call === 1) return first.promise;
      return Promise.resolve({ path, name: path, size: content.length, updatedAt: "2026-01-02T00:00:00.000Z" });
    });

    // Start saving content v1.
    useStore.getState().setPaneContent("d1", "# v1\n");
    const savePromise = useStore.getState().savePane("d1");
    // Newer edit (v2) arrives while v1 is still in flight.
    useStore.getState().setPaneContent("d1", "# v2\n");
    expect(useStore.getState().panes.d1.content).toBe("# v2\n");
    expect(useStore.getState().panes.d1.dirty).toBe(true);

    // v1's response resolves: it must NOT clear the dirty flag for v2.
    first.resolve({ path: "main.md", name: "main.md", size: 5, updatedAt: "2026-01-02T00:00:00.000Z" });
    const ok = await savePromise;
    expect(ok).toBe(true);
    // The newer content was saved by the follow-up save, and the pane is clean.
    expect(vi.mocked(client.saveFile)).toHaveBeenCalledWith("d1", "main.md", "# v2\n");
    expect(useStore.getState().panes.d1.content).toBe("# v2\n");
    expect(useStore.getState().panes.d1.dirty).toBe(false);
    expect(useStore.getState().panes.d1.saveStatus).toBe("saved");
  });
});

describe("logout protects dirty panes", () => {
  it("cancels logout when a dirty pane fails to save, and keeps the edits", async () => {
    await openFour();
    await useStore.getState().setMultiPane(true);
    useStore.getState().setPaneContent("d4", HTML_DOC.replace("Builder.", "Edited before logout."));
    vi.mocked(client.logout).mockClear();
    vi.mocked(client.saveFile).mockRejectedValueOnce(new Error("offline"));
    await useStore.getState().logout();
    // Still signed in state (logout not completed): panes + edits kept.
    expect(useStore.getState().multiPane).toBe(true);
    expect(useStore.getState().panes.d4?.content).toContain("Edited before logout.");
    expect(useStore.getState().panes.d4?.dirty).toBe(true);
    expect(client.logout).not.toHaveBeenCalled();

    // With a working save, logout saves the pane first and then clears state.
    vi.mocked(client.saveFile).mockImplementation(async (_id, path, content) => ({
      path,
      name: path,
      size: content.length,
      updatedAt: "2026-01-01T00:00:00.000Z",
    }));
    await useStore.getState().logout();
    expect(vi.mocked(client.saveFile)).toHaveBeenCalledWith("d4", "main.html", expect.stringContaining("Edited before logout."));
    expect(client.logout).toHaveBeenCalled();
    expect(useStore.getState().multiPane).toBe(false);
    expect(useStore.getState().panes).toEqual({});
  });
});
