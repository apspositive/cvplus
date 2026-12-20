import { beforeEach, describe, expect, it, vi } from "vitest";
import * as client from "../api/client";
import type { ProjectDetail } from "../api/client";
import { MAX_OPEN_DOCUMENTS, useStore } from "../store/useStore";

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
  formatOfPath: vi.fn(() => "markdown"),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
}));

function detail(id: string, name: string): ProjectDetail {
  return {
    meta: {
      id,
      name,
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
}

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.mocked(client.logout).mockResolvedValue({ ok: true });
  await useStore.getState().logout();
  useStore.setState({ messages: [], streaming: false, toasts: [], aiSettings: null });
  vi.mocked(client.getProject).mockImplementation(async (id) => detail(id, `Doc ${id}`));
  vi.mocked(client.getFile).mockImplementation(async (_id, path) => ({
    path,
    name: path,
    content: `# ${_id}`,
    size: 10,
    updatedAt: "2026-01-01T00:00:00.000Z",
  }));
  vi.mocked(client.saveFile).mockImplementation(async (id, path) => ({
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
  vi.mocked(client.getTemplates).mockResolvedValue({ templates: [] });
});

describe("multi-document workspace", () => {
  it("opens up to four documents, rejects a fifth, and preserves unsaved state on switch", async () => {
    for (const id of ["p1", "p2", "p3", "p4"]) {
      const ok = await useStore.getState().loadProject(id);
      expect(ok).toBe(true);
      await useStore.getState().openFile("main.md");
    }
    expect(useStore.getState().openDocs.map((d) => d.id)).toEqual(["p1", "p2", "p3", "p4"]);
    expect(useStore.getState().activeDocId).toBe("p4");

    // Fifth document is rejected with a toast.
    const fifth = await useStore.getState().loadProject("p5");
    expect(fifth).toBe(false);
    expect(useStore.getState().openDocs).toHaveLength(MAX_OPEN_DOCUMENTS);
    expect(useStore.getState().toasts.some((t) => t.kind === "error" && /4 documents/.test(t.text))).toBe(true);

    // Edit p4, switch to p1, edit p1, switch back: both keep their content.
    useStore.getState().setContent("# p4 edited (unsaved)");
    await useStore.getState().switchDocument("p1");
    expect(useStore.getState().current?.meta.id).toBe("p1");
    expect(useStore.getState().content).toBe("# p1");
    useStore.getState().setContent("# p1 edited");
    await useStore.getState().switchDocument("p4");
    expect(useStore.getState().current?.meta.id).toBe("p4");
    expect(useStore.getState().content).toBe("# p4 edited (unsaved)");
    expect(useStore.getState().dirty).toBe(true);

    // Closing an inactive tab removes it; closing the active one activates another.
    await useStore.getState().closeDocument("p2");
    expect(useStore.getState().openDocs.map((d) => d.id)).toEqual(["p1", "p3", "p4"]);
    vi.mocked(client.saveFile).mockResolvedValue({
      path: "main.md",
      name: "main.md",
      size: 10,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const closedId = useStore.getState().activeDocId as string;
    await useStore.getState().closeDocument(closedId);
    expect(useStore.getState().openDocs.map((d) => d.id)).toEqual(["p1", "p3"]);
    expect(["p1", "p3"]).toContain(useStore.getState().activeDocId);
  });

  it("attaches all open documents (up to 4) to AI chat requests", async () => {
    useStore.setState({
      aiSettings: {
        activeProvider: "internal",
        openai: { baseUrl: "", model: "", apiKeySet: false },
        gemini: { model: "", apiKeySet: false },
        providers: [
          {
            id: "internal",
            name: "Internal",
            description: "",
            requiresKey: false,
            configured: true,
            defaultModel: "internal",
            supportsStreaming: true,
          },
        ],
      },
    });
    for (const id of ["p1", "p2", "p3"]) {
      await useStore.getState().loadProject(id);
      await useStore.getState().openFile("main.md");
    }
    // p3 is active; p1/p2 are snapshots from their tab state.
    vi.mocked(client.streamChat).mockImplementation(async (_body, onChunk) => {
      onChunk({ delta: "ok", provider: "internal" });
      onChunk({ delta: "", done: true, provider: "internal" });
    });
    await useStore.getState().sendMessage("Compare these");
    const body = vi.mocked(client.streamChat).mock.calls[0][0];
    expect(body.documents).toHaveLength(3);
    expect(body.documents?.map((d) => d.id).sort()).toEqual(["p1", "p2", "p3"]);
    expect(body.documents?.find((d) => d.id === "p1")?.content).toContain("# p1");
  });
});
