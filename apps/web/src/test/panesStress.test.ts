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
<div class="page"><header><h1>Sam Diaz</h1></header><section class="section"><h2>Profile</h2><p>Builder.</p></section></div>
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

interface PendingSave {
  id: string;
  path: string;
  content: string;
  resolve: () => void;
  reject: (e: unknown) => void;
}

/** All saves created by `controlledSaves` in the current test (for cleanup). */
let allPending: PendingSave[] = [];

/**
 * Controllable saveFile: every call is recorded and left pending until the test
 * resolves/rejects it (in any order), so overlapping and out-of-order autosave
 * responses can be exercised deterministically.
 */
function controlledSaves() {
  const pending: PendingSave[] = [];
  const written = new Map<string, string>(); // "id:path" → last content the server accepted
  vi.mocked(client.saveFile).mockImplementation((id, path, content) => {
    return new Promise((resolve, reject) => {
      const entry: PendingSave = {
        id,
        path,
        content,
        resolve: () => {
          written.set(`${id}:${path}`, content);
          resolve({ path, name: path, size: content.length, updatedAt: "2026-01-02T00:00:00.000Z" });
        },
        reject,
      };
      pending.push(entry);
      allPending.push(entry);
    });
  });
  return { pending, written };
}

/** Resolve any still-pending saves so the next test starts from a settled store. */
async function flushPendingSaves() {
  for (const p of allPending) {
    try {
      // A save that was already rejected/resolved is a no-op when called again.
      p.resolve();
    } catch {
      // ignore
    }
  }
  allPending = [];
  await settle();
  await settle();
}

/** Reject any still-pending saves (used when the store is mid-save on cleanup). */
async function rejectPendingSaves() {
  for (const p of allPending) {
    try {
      p.reject(new Error("test cleanup"));
    } catch {
      // ignore
    }
  }
  allPending = [];
  await settle();
  await settle();
}

const settle = () => new Promise((r) => setTimeout(r, 0));

async function openFour() {
  for (const id of ["d1", "d2", "d3", "d4"]) {
    expect(await useStore.getState().loadProject(id)).toBe(true);
    await useStore.getState().openFile(useStore.getState().current!.meta.mainFile);
  }
}

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  // Settle any save left hanging by the previous test before resetting state.
  await flushPendingSaves();
  await rejectPendingSaves();
  await useStore.getState().logout();
  useStore.setState({
    messages: [],
    streaming: false,
    toasts: [],
    aiSettings: null,
    clipboardBlock: null,
    multiPane: false,
    panes: {},
    current: null,
    currentFile: null,
    openDocs: [],
    activeDocId: null,
    content: "",
    dirty: false,
    saveStatus: "saved",
  });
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

describe("2×2 panes: rapid alternating edits with overlapping / out-of-order autosaves", () => {
  it("retains the newest edit in every pane when four saves overlap and resolve out of order", async () => {
    await openFour();
    await useStore.getState().setMultiPane(true);
    const { pending } = controlledSaves();

    // Every pane gets an edit and starts an autosave — all four in flight together.
    const v1: Record<string, string> = {
      d1: "# One v1\n",
      d2: "# Two v1\n",
      d3: "# Three v1\n",
      d4: HTML_DOC.replace("Builder.", "Builder v1."),
    };
    for (const id of ["d1", "d2", "d3", "d4"]) {
      useStore.getState().setPaneContent(id, v1[id]);
      void useStore.getState().savePane(id);
    }
    await settle();
    expect(pending.map((p) => p.id).sort()).toEqual(["d1", "d2", "d3", "d4"]);

    // While all four saves are in flight, the user edits every pane again (v2).
    const v2: Record<string, string> = {
      d1: "# One v2 newest\n",
      d2: "# Two v2 newest\n",
      d3: "# Three v2 newest\n",
      d4: HTML_DOC.replace("Builder.", "Builder v2 newest."),
    };
    for (const id of ["d1", "d2", "d3", "d4"]) useStore.getState().setPaneContent(id, v2[id]);

    // Resolve the four v1 responses in reverse order (out of order).
    for (const p of [...pending].reverse()) {
      expect(p.content).toBe(v1[p.id]);
      p.resolve();
    }
    await settle();
    // Every pane must still be dirty with v2 — the stale v1 response must not clear it.
    for (const id of ["d1", "d2", "d3", "d4"]) {
      expect(useStore.getState().panes[id].content).toBe(v2[id]);
      expect(useStore.getState().panes[id].dirty).toBe(true);
    }

    // The follow-up saves are issued for v2 and each targets its own document.
    const follows = pending.slice(4);
    expect(follows.map((p) => p.id).sort()).toEqual(["d1", "d2", "d3", "d4"]);
    for (const p of follows) {
      expect(p.content).toBe(v2[p.id]);
      expect(p.path).toBe(DOCS[p.id].main);
      p.resolve();
    }
    await settle();

    for (const id of ["d1", "d2", "d3", "d4"]) {
      expect(useStore.getState().panes[id].content).toBe(v2[id]);
      expect(useStore.getState().panes[id].dirty).toBe(false);
      expect(useStore.getState().panes[id].saveStatus).toBe("saved");
    }
    // No save ever wrote a pane's content to another project.
    for (const p of pending) {
      if (p.id === "d1") expect(p.content).toContain("One");
      if (p.id === "d2") expect(p.content).toContain("Two");
      if (p.id === "d3") expect(p.content).toContain("Three");
      if (p.id === "d4") expect(p.content).toContain("Sam Diaz");
    }
  });

  it("keeps a newer edit when an older save rejects after the newer edit was made", async () => {
    await openFour();
    await useStore.getState().setMultiPane(true);
    const { pending } = controlledSaves();

    useStore.getState().setPaneContent("d2", "# Two save A\n");
    const saveA = useStore.getState().savePane("d2");
    await settle();
    useStore.getState().setPaneContent("d2", "# Two save B newer\n");
    // A second save request arrives while A is in flight (the debounced autosave).
    const saveAgain = useStore.getState().savePane("d2");
    await settle();

    // The first save fails: the error is surfaced, the newer content is kept
    // dirty (never discarded) and no stale response clears it.
    pending[0].reject(new Error("timed out"));
    await settle();
    expect(await saveA).toBe(false);
    await saveAgain;

    const pane = useStore.getState().panes.d2;
    expect(pane.content).toBe("# Two save B newer\n");
    expect(pane.dirty).toBe(true);
    expect(pane.saveStatus).toBe("error");
    expect(useStore.getState().toasts.some((t) => t.kind === "error" && /timed out/.test(t.text))).toBe(true);

    // A retry persists the newest content (B), not the older, failed A.
    const retry = useStore.getState().savePane("d2");
    await settle();
    const retryCall = pending[pending.length - 1];
    expect(retryCall.content).toBe("# Two save B newer\n");
    retryCall.resolve();
    expect(await retry).toBe(true);
    expect(useStore.getState().panes.d2.content).toBe("# Two save B newer\n");
    expect(useStore.getState().panes.d2.dirty).toBe(false);
    expect(useStore.getState().panes.d2.saveStatus).toBe("saved");
  });

  it("rapidly alternating edits while switching active pane and toggling 2×2/single view lose nothing", async () => {
    await openFour();
    await useStore.getState().setMultiPane(true);

    // Alternate edits, focus changes and view toggles rapidly without awaiting.
    useStore.getState().setPaneContent("d1", "# One A1\n");
    useStore.getState().focusPane("d1");
    useStore.getState().setPaneContent("d2", "# Two B1\n");
    useStore.getState().focusPane("d2");
    useStore.getState().setPaneContent("d3", "# Three C1\n");
    useStore.getState().focusPane("d3");
    useStore.getState().setPaneContent("d4", HTML_DOC.replace("Builder.", "Builder D1."));
    useStore.getState().focusPane("d4");
    useStore.getState().setPaneContent("d1", "# One A2 newest\n");
    useStore.getState().focusPane("d1");

    // Leave 2×2 (awaiting all dirty panes save), then enter again, then leave.
    await useStore.getState().setMultiPane(false);
    expect(useStore.getState().multiPane).toBe(false);
    expect(useStore.getState().activeDocId).toBe("d1");
    expect(useStore.getState().content).toBe("# One A2 newest\n");
    expect(useStore.getState().dirty).toBe(false);

    // Each document was saved with its own newest content.
    const calls = vi.mocked(client.saveFile).mock.calls;
    expect(calls).toContainEqual(["d1", "main.md", "# One A2 newest\n"]);
    expect(calls).toContainEqual(["d2", "main.md", "# Two B1\n"]);
    expect(calls).toContainEqual(["d3", "main.md", "# Three C1\n"]);
    expect(calls).toContainEqual(["d4", "main.html", HTML_DOC.replace("Builder.", "Builder D1.")]);
    // The focused doc is the one whose edits are mirrored into the single view.
    expect(useStore.getState().currentFile?.path).toBe("main.md");

    // Re-enter 2×2: the panes are rebuilt from the saved/open state, still d1..d4.
    await useStore.getState().setMultiPane(true);
    expect(Object.keys(useStore.getState().panes).sort()).toEqual(["d1", "d2", "d3", "d4"]);
  });

  it("does not write to another project when focus changes while saves are in flight", async () => {
    await openFour();
    await useStore.getState().setMultiPane(true);
    const { pending } = controlledSaves();

    useStore.getState().setPaneContent("d1", "# One focused-then-left\n");
    useStore.getState().focusPane("d1");
    void useStore.getState().savePane("d1");
    await settle();
    // Focus moves to d3 and edits it while d1's save is still in flight.
    useStore.getState().focusPane("d3");
    useStore.getState().setPaneContent("d3", "# Three while d1 in flight\n");
    void useStore.getState().savePane("d3");
    await settle();

    expect(pending.map((p) => [p.id, p.path])).toEqual([
      ["d1", "main.md"],
      ["d3", "main.md"],
    ]);
    // Resolve d3 first, then d1 (out of order).
    pending[1].resolve();
    pending[0].resolve();
    await settle();

    expect(useStore.getState().panes.d1.saveStatus).toBe("saved");
    expect(useStore.getState().panes.d3.saveStatus).toBe("saved");
    // Top-level focused state is d3's content, not overwritten by d1's late response.
    expect(useStore.getState().activeDocId).toBe("d3");
    expect(useStore.getState().content).toBe("# Three while d1 in flight\n");
    expect(useStore.getState().panes.d1.content).toBe("# One focused-then-left\n");
  });

  it("surfaces save errors per pane and keeps the failing pane's edits until a retry succeeds", async () => {
    await openFour();
    await useStore.getState().setMultiPane(true);
    const { pending } = controlledSaves();

    useStore.getState().setPaneContent("d1", "# One ok\n");
    useStore.getState().setPaneContent("d2", "# Two will fail\n");
    useStore.getState().focusPane("d2");
    const s1 = useStore.getState().savePane("d1");
    const s2 = useStore.getState().savePane("d2");
    await settle();
    for (const p of pending) {
      if (p.id === "d1") p.resolve();
      else p.reject(new Error("quota exceeded"));
    }
    expect(await s1).toBe(true);
    expect(await s2).toBe(false);

    // The failing pane keeps its edit + error state, and an error toast is shown.
    expect(useStore.getState().panes.d2.content).toBe("# Two will fail\n");
    expect(useStore.getState().panes.d2.dirty).toBe(true);
    expect(useStore.getState().panes.d2.saveStatus).toBe("error");
    expect(useStore.getState().toasts.some((t) => t.kind === "error" && /quota exceeded/.test(t.text))).toBe(true);

    // A retry (Save button) succeeds and clears the error only for that pane.
    void useStore.getState().savePane("d2");
    await settle();
    const retry = pending[pending.length - 1];
    expect(retry.id).toBe("d2");
    expect(retry.content).toBe("# Two will fail\n");
    retry.resolve();
    await settle();
    expect(useStore.getState().panes.d2.dirty).toBe(false);
    expect(useStore.getState().panes.d2.saveStatus).toBe("saved");
    expect(useStore.getState().panes.d1.saveStatus).toBe("saved");
  });

  it("closing and reopening a pane keeps the newest saved content and never drops dirty edits", async () => {
    await openFour();
    await useStore.getState().setMultiPane(true);
    const { pending, written } = controlledSaves();

    // Edit d4 (dirty, in-flight save), close it → must wait for its save.
    useStore.getState().setPaneContent("d4", HTML_DOC.replace("Builder.", "Builder before close."));
    void useStore.getState().savePane("d4");
    await settle();
    const closePromise = useStore.getState().closeDocument("d4");
    await settle();
    // While the save is pending, the document is still open (not silently dropped).
    expect(useStore.getState().openDocs.some((d) => d.id === "d4")).toBe(true);
    pending[0].resolve();
    await settle();
    // closeDocument may also flush the focused document's top-level save; resolve it.
    for (const p of pending.slice(1)) p.resolve();
    await closePromise;
    await settle();
    for (const p of pending.slice(1)) p.resolve();
    await settle();
    expect(written.get("d4:main.html")).toContain("Builder before close.");
    expect(useStore.getState().openDocs.some((d) => d.id === "d4")).toBe(false);
    expect(useStore.getState().panes.d4).toBeUndefined();

    // Reopen d4: it reloads the saved content, and d1..d3 are untouched.
    vi.mocked(client.getFile).mockImplementation(async (id, path) => {
      const content = written.get(`${id}:${path}`) ?? DOCS[id].content;
      return { path, name: path, content, size: content.length, updatedAt: "2026-01-02T00:00:00.000Z" };
    });
    await useStore.getState().loadProject("d4");
    await useStore.getState().openFile("main.html");
    expect(useStore.getState().content).toContain("Builder before close.");
    expect(useStore.getState().panes.d4?.content ?? useStore.getState().content).toContain("Builder before close.");
    // d1..d3 panes still hold their own content.
    for (const id of ["d1", "d2", "d3"]) {
      expect(useStore.getState().panes[id].content).toBe(DOCS[id].content);
    }
  });

  it("toggling 2×2 off and on again rapidly while other panes are still loading keeps edits and saves them", async () => {
    await openFour();

    // Make pane loading slow for d2..d4 via a gated getProject (d1 loads now).
    let releaseLoads!: () => void;
    const loadGate = new Promise<void>((r) => (releaseLoads = r));
    const realGetProject = vi.mocked(client.getProject).getMockImplementation()!;
    vi.mocked(client.getProject).mockImplementation(async (id) => {
      if (id !== "d1") await loadGate;
      return realGetProject(id);
    });

    // Enter 2×2; d1 is seeded from live state and editable, d2..d4 still load.
    useStore.getState().setMultiPane(true);
    await settle();
    await settle();
    useStore.getState().setPaneContent("d1", "# One before leave\n");
    useStore.getState().focusPane("d1");
    // User switches back to single view before the other loads complete.
    const leave = useStore.getState().setMultiPane(false);
    await settle();
    releaseLoads();
    await leave;
    await settle();
    await settle();

    expect(useStore.getState().multiPane).toBe(false);
    // The edit is preserved and was saved to d1 only.
    expect(useStore.getState().content).toBe("# One before leave\n");
    const calls = vi.mocked(client.saveFile).mock.calls;
    expect(calls).toContainEqual(["d1", "main.md", "# One before leave\n"]);
    expect(calls.every(([id]) => id === "d1")).toBe(true);
    // Re-entering 2×2 afterwards loads all four panes cleanly.
    await useStore.getState().setMultiPane(true);
    expect(Object.keys(useStore.getState().panes).sort()).toEqual(["d1", "d2", "d3", "d4"]);
    expect(useStore.getState().panes.d1.content).toBe("# One before leave\n");
  });

  it("closing a pane while a save is in flight and an even newer edit arrives saves the newest content first", async () => {
    await openFour();
    await useStore.getState().setMultiPane(true);
    const { pending, written } = controlledSaves();

    useStore.getState().setPaneContent("d2", "# Two v1\n");
    void useStore.getState().savePane("d2");
    await settle();
    // Newer edit before v1's response arrives, then close the pane immediately.
    useStore.getState().setPaneContent("d2", "# Two v2 newest\n");
    const closePromise = useStore.getState().closeDocument("d2");
    await settle();

    // v1 resolves: it must not clear the newer edit; the closing save must run for v2.
    pending[0].resolve();
    await settle();
    const v2 = pending.find((p) => p.content === "# Two v2 newest\n");
    expect(v2).toBeTruthy();
    v2!.resolve();
    await closePromise;
    // Any remaining save (e.g. top-level flush) is for d2 only.
    for (const p of pending.slice(pending.indexOf(v2!) + 1)) {
      expect(p.id).toBe("d2");
      p.resolve();
    }
    await settle();

    expect(written.get("d2:main.md")).toBe("# Two v2 newest\n");
    expect(useStore.getState().openDocs.some((d) => d.id === "d2")).toBe(false);
    expect(useStore.getState().panes.d2).toBeUndefined();
    // No other document was touched by closing d2.
    for (const p of pending) expect(p.id).toBe("d2");
  });

  it("reopens a closed document in 2×2 with its newest saved content and keeps editing it", async () => {
    await openFour();
    await useStore.getState().setMultiPane(true);
    const { pending, written } = controlledSaves();

    useStore.getState().setPaneContent("d1", "# One closed and saved\n");
    const closePromise = useStore.getState().closeDocument("d1");
    await settle();
    for (const p of pending) p.resolve();
    await closePromise;
    await settle();
    expect(useStore.getState().openDocs.some((d) => d.id === "d1")).toBe(false);
    expect(written.get("d1:main.md")).toBe("# One closed and saved\n");

    // Server now serves the saved content on reload.
    vi.mocked(client.getFile).mockImplementation(async (id, path) => {
      const content = written.get(`${id}:${path}`) ?? DOCS[id].content;
      return { path, name: path, content, size: content.length, updatedAt: "2026-01-02T00:00:00.000Z" };
    });
    // Back to a normal resolving save for the reopened editing round.
    vi.mocked(client.saveFile).mockImplementation(async (_id, path, content) => ({
      path,
      name: path,
      size: content.length,
      updatedAt: "2026-01-03T00:00:00.000Z",
    }));

    // Reopen d1 (loadProject) and bring it back into the 2×2 grid.
    expect(await useStore.getState().loadProject("d1")).toBe(true);
    expect(useStore.getState().openDocs.some((d) => d.id === "d1")).toBe(true);
    await useStore.getState().setMultiPane(false);
    await useStore.getState().setMultiPane(true);
    await settle();
    expect(Object.keys(useStore.getState().panes).sort()).toEqual(["d1", "d2", "d3", "d4"]);
    // Show d1's reloaded saved content (fresh from the server).
    const d1Pane = useStore.getState().panes.d1;
    expect(d1Pane.content).toBe(written.get("d1:main.md"));

    // Editing the reopened pane still saves to d1 only.
    useStore.getState().setPaneContent("d1", "# One reopened edit\n");
    expect(await useStore.getState().savePane("d1")).toBe(true);
    expect(vi.mocked(client.saveFile)).toHaveBeenCalledWith("d1", "main.md", "# One reopened edit\n");
    expect(useStore.getState().panes.d1.content).toBe("# One reopened edit\n");
    expect(useStore.getState().panes.d1.dirty).toBe(false);
  });

  it("closing a pane whose save fails keeps it open with the dirty edits and an error", async () => {
    await openFour();
    await useStore.getState().setMultiPane(true);
    const { pending } = controlledSaves();

    useStore.getState().setPaneContent("d3", "# Three not saved\n");
    const closePromise = useStore.getState().closeDocument("d3");
    await settle();
    expect(pending.some((p) => p.id === "d3" && p.content === "# Three not saved\n")).toBe(true);
    pending[0].reject(new Error("server 500"));
    await closePromise;
    await settle();

    expect(useStore.getState().openDocs.some((d) => d.id === "d3")).toBe(true);
    expect(useStore.getState().panes.d3.content).toBe("# Three not saved\n");
    expect(useStore.getState().panes.d3.dirty).toBe(true);
    expect(useStore.getState().panes.d3.saveStatus).toBe("error");
    expect(useStore.getState().toasts.some((t) => t.kind === "error")).toBe(true);
  });
});
