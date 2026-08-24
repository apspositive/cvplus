import { describe, expect, it, vi, beforeEach } from "vitest";
import * as client from "../api/client";
import type { ProjectDetail } from "../api/client";
import { useStore } from "../store/useStore";
import { setPreviewSkin } from "../previewSkin";
import type { ProjectMeta, User } from "@cvgood/shared";

vi.mock("../api/client", () => ({
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  getMe: vi.fn(),
  updateProfile: vi.fn(),
  listProjects: vi.fn(),
  getProject: vi.fn(),
  createProject: vi.fn(),
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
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
  getRefs: vi.fn(),
  commitChanges: vi.fn(),
  getPublishStatus: vi.fn(),
  publish: vi.fn(),
  unpublish: vi.fn(),
  autoTag: vi.fn(),
  searchCandidates: vi.fn(),
  getCandidateDetail: vi.fn(),
  getMyNotes: vi.fn(),
  addNote: vi.fn(),
  deleteNote: vi.fn(),
  getSavedCandidates: vi.fn(),
  saveCandidate: vi.fn(),
  unsaveCandidate: vi.fn(),
  startConversation: vi.fn(),
  getConversations: vi.fn(),
  getThread: vi.fn(),
  sendReply: vi.fn(),
  listAdminUsers: vi.fn(),
  setUserRole: vi.fn(),
  formatOfPath: vi.fn(() => "markdown"),
  formatOfImportTarget: vi.fn(() => "markdown"),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
  setUnauthorizedHandler: vi.fn(),
  clearUnauthorizedHandler: vi.fn(),
}));

const user: User = {
  id: "u1",
  email: "a@b.dev",
  name: "Alice",
  role: "candidate",
  createdAt: "2026-01-01T00:00:00.000Z",
  profile: { headline: "", skills: [], location: "", tags: [], bio: "" },
};

describe("store — auth slice", () => {
  beforeEach(() => {
    useStore.setState({
      user: null,
      authLoaded: false,
      toasts: [],
      conversations: [],
      thread: null,
    });
    vi.clearAllMocks();
  });

  it("login sets the user and returns true", async () => {
    vi.mocked(client.login).mockResolvedValue({ user });
    const ok = await useStore.getState().login("a@b.dev", "pw");
    expect(ok).toBe(true);
    expect(useStore.getState().user?.email).toBe("a@b.dev");
  });

  it("login failure returns false, toasts and keeps the guest state", async () => {
    vi.mocked(client.login).mockRejectedValue(new Error("Invalid email or password"));
    const ok = await useStore.getState().login("a@b.dev", "wrong");
    expect(ok).toBe(false);
    expect(useStore.getState().user).toBeNull();
    expect(useStore.getState().toasts.some((t) => t.kind === "error")).toBe(true);
  });

  it("logout clears the user and the messaging state", async () => {
    useStore.setState({ user, conversations: [{ id: "c1", participants: [], lastMessage: null, unread: 0, createdAt: "" }] });
    vi.mocked(client.logout).mockResolvedValue({ ok: true });
    await useStore.getState().logout();
    expect(useStore.getState().user).toBeNull();
    expect(useStore.getState().conversations).toEqual([]);
  });

  it("loadMe restores a valid session", async () => {
    vi.mocked(client.getMe).mockResolvedValue({ user });
    await useStore.getState().loadMe();
    expect(useStore.getState().user?.id).toBe("u1");
    expect(useStore.getState().authLoaded).toBe(true);
  });

  it("loadMe treats a failure as guest", async () => {
    vi.mocked(client.getMe).mockRejectedValue(new Error("401"));
    await useStore.getState().loadMe();
    expect(useStore.getState().user).toBeNull();
    expect(useStore.getState().authLoaded).toBe(true);
  });

  it("updateProfile refreshes the stored user", async () => {
    useStore.setState({ user });
    vi.mocked(client.updateProfile).mockResolvedValue({ user: { ...user, profile: { ...user.profile, headline: "Dev" } } });
    const ok = await useStore.getState().updateProfile({ headline: "Dev" });
    expect(ok).toBe(true);
    expect(useStore.getState().user?.profile.headline).toBe("Dev");
  });
});

describe("store — publishing slice", () => {
  beforeEach(() => {
    useStore.setState({ publishStatus: null, toasts: [], conversations: [], thread: null });
    vi.clearAllMocks();
  });

  it("publish calls the API, refreshes status and toasts success", async () => {
    const salary = { amount: 4000, currency: "USD", rate: "month" as const };
    const tags = ["backend"];
    vi.mocked(client.publish).mockResolvedValue({
      status: { published: true, publishedAt: "2026-01-02", versionId: "v1", salary, costRating: { level: 3, annualized: 48000, annualizedUsd: 48000 }, tags },
      snapshot: { versionId: "v1", publishedAt: "2026-01-02", salary, costRating: { level: 3, annualized: 48000, annualizedUsd: 48000 }, tags },
    });
    vi.mocked(client.getPublishStatus).mockResolvedValue({ published: true, publishedAt: "2026-01-02", versionId: "v1", salary, costRating: { level: 3, annualized: 48000, annualizedUsd: 48000 }, tags });
    vi.mocked(client.getHistory).mockResolvedValue({ versions: [] });
    const ok = await useStore.getState().publishProject("p1", salary);
    expect(ok).toBe(true);
    expect(useStore.getState().publishStatus?.published).toBe(true);
    expect(useStore.getState().publishStatus?.salary).toEqual(salary);
    expect(useStore.getState().publishStatus?.tags).toEqual(tags);
    expect(useStore.getState().toasts.some((t) => t.kind === "success")).toBe(true);
  });

  it("unpublish clears the published status", async () => {
    useStore.setState({ publishStatus: { published: true, publishedAt: "2026-01-02", versionId: "v1", salary: null, costRating: null, tags: [] } });
    vi.mocked(client.unpublish).mockResolvedValue({ status: { published: false, publishedAt: null, versionId: null, salary: null, costRating: null, tags: [] } });
    vi.mocked(client.getPublishStatus).mockResolvedValue({ published: false, publishedAt: null, versionId: null, salary: null, costRating: null, tags: [] });
    const ok = await useStore.getState().unpublishProject("p1");
    expect(ok).toBe(true);
    expect(useStore.getState().publishStatus?.published).toBe(false);
  });

  it("auto-tag merges keywords into the project meta", async () => {
    const meta: ProjectMeta = {
      id: "p1",
      name: "CV",
      description: "",
      mainFile: "main.md",
      format: "markdown",
      archived: false,
      ownerId: "u1",
      tags: ["backend"],
      published: false,
      publishedAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
      stats: null,
    };
    useStore.setState({
      current: {
        meta,
        files: [],
        structure: { format: "markdown", nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] },
      },
      projects: [meta],
    });
    vi.mocked(client.autoTag).mockResolvedValue({ tags: ["backend", "node"] });
    const ok = await useStore.getState().autoTagProject("p1");
    expect(ok).toBe(true);
    expect(useStore.getState().current?.meta.tags).toEqual(["backend", "node"]);
    expect(useStore.getState().toasts.some((t) => t.kind === "success")).toBe(true);
  });
});

describe("store — source control slice", () => {
  beforeEach(() => {
    useStore.setState({ changes: null, history: null, auditEntries: null, refs: null, toasts: [], conversations: [], thread: null });
    vi.clearAllMocks();
  });

  it("never requests refs/history/audit without a project id (no `/undefined` 404s)", async () => {
    await useStore.getState().loadRefs(undefined as unknown as string);
    await useStore.getState().loadHistory(undefined as unknown as string);
    await useStore.getState().loadAudit(undefined as unknown as string);
    await useStore.getState().loadPublishStatus(undefined as unknown as string);
    expect(client.getRefs).not.toHaveBeenCalled();
    expect(client.getHistory).not.toHaveBeenCalled();
    expect(client.getAudit).not.toHaveBeenCalled();
    expect(client.getPublishStatus).not.toHaveBeenCalled();
  });

  it("loadChanges stores the working-tree changes", async () => {
    vi.mocked(client.getChanges).mockResolvedValue({
      changes: [{ path: "main.md", status: "modified", additions: 2, deletions: 1 }],
    });
    await useStore.getState().loadChanges("p1");
    expect(useStore.getState().changes).toEqual([{ path: "main.md", status: "modified", additions: 2, deletions: 1 }]);
  });

  it("loadChanges degrades to an empty list when the API is down", async () => {
    vi.mocked(client.getChanges).mockRejectedValue(new Error("offline"));
    await useStore.getState().loadChanges("p1");
    expect(useStore.getState().changes).toEqual([]);
  });

  it("commitChanges commits, refreshes history+changes and toasts", async () => {
    vi.mocked(client.commitChanges).mockResolvedValue({
      message: "Polish",
      committed: [{ id: "v9", filePath: "main.md", message: "Polish", authorId: "u1", createdAt: "", size: 1, parentId: null }],
    });
    vi.mocked(client.getHistory).mockResolvedValue({ versions: [] });
    vi.mocked(client.getChanges).mockResolvedValue({ changes: [] });
    vi.mocked(client.getAudit).mockResolvedValue({ entries: [] });

    const ok = await useStore.getState().commitChanges("p1", "Polish");
    expect(ok).toBe(true);
    expect(client.commitChanges).toHaveBeenCalledWith("p1", "Polish", undefined);
    expect(useStore.getState().changes).toEqual([]);
    expect(useStore.getState().toasts.some((t) => t.kind === "success")).toBe(true);
  });

  it("commitChanges surfaces API errors as a failed commit + toast", async () => {
    vi.mocked(client.commitChanges).mockRejectedValue(new Error("Nothing to commit — the working tree matches the last commit"));
    const ok = await useStore.getState().commitChanges("p1", "Polish");
    expect(ok).toBe(false);
    expect(useStore.getState().toasts.some((t) => t.kind === "error")).toBe(true);
  });
});

describe("store — sections slice", () => {
  beforeEach(() => {
    useStore.setState({
      current: {
        meta: {
          id: "p1", name: "P", description: "", mainFile: "main.md", format: "markdown", archived: false,
          ownerId: "u1", tags: [], published: false, publishedAt: null, createdAt: "", updatedAt: "",
          stats: { words: 0, chars: 0, lines: 0, sections: 0 },
        },
        files: [],
        structure: { format: "markdown", nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] },
      },
      currentFile: { path: "main.md", name: "main.md", size: 1, updatedAt: "" },
      dirty: false,
      saveStatus: "saved",
      sectionsBusy: false,
      toasts: [],
      conversations: [],
      thread: null,
    });
    vi.clearAllMocks();
  });

  it("sets sectionsBusy while a section add is in flight and clears it after", async () => {
    let release!: (v: unknown) => void;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    vi.mocked(client.applySections).mockReturnValueOnce(gate as unknown as Promise<client.ApplySectionsResponse>);

    const p = useStore.getState().addChildSection(null, "New section");
    // The flag is set after the `ensureSaved` guard resolves — flush the
    // microtask queue before asserting.
    await new Promise((r) => setTimeout(r, 0));
    expect(useStore.getState().sectionsBusy).toBe(true);

    release!({ structure: { format: "markdown", nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] }, content: "# New\n" });
    await p;
    expect(useStore.getState().sectionsBusy).toBe(false);
    expect(useStore.getState().toasts.some((t) => t.kind === "success")).toBe(true);
  });

  it("clears sectionsBusy when a section operation fails", async () => {
    vi.mocked(client.applySections).mockRejectedValueOnce(new Error("boom"));
    await useStore.getState().addChildSection(null, "New section");
    expect(useStore.getState().sectionsBusy).toBe(false);
    expect(useStore.getState().toasts.some((t) => t.kind === "error")).toBe(true);
  });

  it("selectSection leaves media/diff/published views and jumps to the document", () => {
    useStore.setState({
      selectedSectionId: null,
      assetView: { path: "assets/photo.png", name: "photo.png", size: 42 },
      diff: {
        filePath: "main.md",
        fromLabel: "#old",
        toLabel: "#new",
        from: "old",
        to: "new",
      },
      publishedView: {
        title: "P",
        format: "markdown",
        content: "# P",
        versionId: "v1",
        publishedAt: "",
        salary: null,
        costRating: null,
        tags: [],
      },
    });

    useStore.getState().selectSection("s1");

    const s = useStore.getState();
    expect(s.selectedSectionId).toBe("s1");
    expect(s.assetView).toBeNull();
    expect(s.diff).toBeNull();
    expect(s.publishedView).toBeNull();
  });
});

describe("store — format switch", () => {
  const mainFile = { path: "main.md", name: "main.md", size: 1, updatedAt: "" };
  const structure = { format: "markdown" as const, nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] };

  beforeEach(() => {
    useStore.setState({
      current: {
        meta: {
          id: "p1", name: "P", description: "", mainFile: "main.md", format: "markdown", archived: false,
          ownerId: "u1", tags: [], published: false, publishedAt: null, createdAt: "", updatedAt: "",
          stats: { words: 0, chars: 0, lines: 0, sections: 0 },
        },
        files: [mainFile],
        structure,
      },
      currentFile: mainFile,
      content: "# Hi",
      dirty: false,
      saveStatus: "saved",
      toasts: [],
      conversations: [],
      thread: null,
    });
    vi.clearAllMocks();
  });

  it("converts the main file to the requested format and opens it", async () => {
    const latexMeta = {
      id: "p1", name: "P", description: "", mainFile: "main.tex", format: "latex" as const, archived: false,
      ownerId: "u1", tags: [], published: false, publishedAt: null, createdAt: "", updatedAt: "", stats: null,
    };
    const latexDetail = {
      meta: latexMeta,
      files: [{ path: "main.tex", name: "main.tex", size: 2, updatedAt: "" }],
      structure: { format: "latex" as const, nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] },
    };
    vi.mocked(client.updateProject).mockResolvedValue(latexMeta);
    vi.mocked(client.getProject).mockResolvedValue(latexDetail);
    vi.mocked(client.getFile).mockResolvedValue({
      path: "main.tex", name: "main.tex", content: "\\section{Hi}", size: 2, updatedAt: "",
    });

    const ok = await useStore.getState().switchFormat("latex");
    expect(ok).toBe(true);
    expect(client.updateProject).toHaveBeenCalledWith("p1", { format: "latex" });
    expect(useStore.getState().current?.meta.format).toBe("latex");
    expect(useStore.getState().currentFile?.path).toBe("main.tex");
    expect(useStore.getState().toasts.some((t) => t.kind === "success")).toBe(true);
  });

  it("switching to the current format is a no-op", async () => {
    const ok = await useStore.getState().switchFormat("markdown");
    expect(ok).toBe(true);
    expect(client.updateProject).not.toHaveBeenCalled();
  });

  it("surfaces conversion failures as an error toast", async () => {
    vi.mocked(client.updateProject).mockRejectedValue(new Error("converter unreachable"));
    const ok = await useStore.getState().switchFormat("latex");
    expect(ok).toBe(false);
    expect(useStore.getState().toasts.some((t) => t.kind === "error" && t.text.includes("converter unreachable"))).toBe(true);
  });
});

describe("store — explorer view", () => {
  beforeEach(() => {
    useStore.setState({ explorerView: "project", historyFocus: null });
    vi.clearAllMocks();
  });

  it("focusHistoryItem switches the left panel to History and records the target", () => {
    useStore.getState().focusHistoryItem("p1", "v7");
    const s = useStore.getState();
    expect(s.explorerView).toBe("history");
    expect(s.historyFocus).toMatchObject({ projectId: "p1", versionId: "v7" });
    const seq1 = s.historyFocus?.seq;

    // A second jump gets a fresh seq so repeated jumps to the same version re-fire.
    useStore.getState().focusHistoryItem("p1", "v7");
    expect(useStore.getState().historyFocus?.seq).toBe((seq1 ?? 0) + 1);
  });

  it("setExplorerView switches the tab directly and clearHistoryFocus resets the target", () => {
    useStore.getState().focusHistoryItem("p1", "v7");
    useStore.getState().setExplorerView("project");
    expect(useStore.getState().explorerView).toBe("project");
    useStore.getState().clearHistoryFocus();
    expect(useStore.getState().historyFocus).toBeNull();
  });
});

describe("store — messaging slice", () => {
  beforeEach(() => {
    useStore.setState({ conversations: [], thread: null, toasts: [], user });
    vi.clearAllMocks();
  });

  it("loadConversations populates the list", async () => {
    vi.mocked(client.getConversations).mockResolvedValue({
      conversations: [{ id: "c1", participants: [{ id: "u2", name: "HR", role: "hr" }], lastMessage: null, unread: 1, createdAt: "2026-01-01" }],
    });
    await useStore.getState().loadConversations();
    expect(useStore.getState().conversations).toHaveLength(1);
  });

  it("sendReplyMessage sends then reloads the thread", async () => {
    vi.mocked(client.sendReply).mockResolvedValue({ message: { id: "m2", conversationId: "c1", senderId: "u1", text: "hi", createdAt: "", readAt: null } });
    vi.mocked(client.getThread).mockResolvedValue({
      conversation: { id: "c1", participants: ["u1", "u2"], createdAt: "2026-01-01T00:00:00.000Z" },
      messages: [],
    });
    const ok = await useStore.getState().sendReplyMessage("c1", "hi");
    expect(ok).toBe(true);
    expect(client.sendReply).toHaveBeenCalledWith("c1", "hi");
  });

  it("startConversation returns the conversation id and reloads the list", async () => {
    vi.mocked(client.startConversation).mockResolvedValue({
      conversationId: "c9",
      message: { id: "m1", conversationId: "c9", senderId: "u1", text: "hello", createdAt: "", readAt: null },
    });
    vi.mocked(client.getConversations).mockResolvedValue({ conversations: [] });
    const id = await useStore.getState().startConversation("u2", "hello");
    expect(id).toBe("c9");
  });

  it("startConversation surfaces errors as null + toast", async () => {
    vi.mocked(client.startConversation).mockRejectedValue(new Error("Candidate cannot be contacted"));
    const id = await useStore.getState().startConversation("u2", "hello");
    expect(id).toBeNull();
    expect(useStore.getState().toasts.some((t) => t.kind === "error")).toBe(true);
  });
});

describe("store — AI result actions", () => {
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
  const result = "# Translated\n\nNew content.";

  beforeEach(() => {
    useStore.setState({
      current: detail,
      currentFile: detail.files[0],
      content: "# old",
      dirty: false,
      saveStatus: "saved",
      messages: [{ role: "assistant", content: result }],
      streaming: false,
      matchFormat: true,
      toasts: [],
      conversations: [],
      thread: null,
    });
    vi.clearAllMocks();
  });

  it("sendMessage appends a 'complete document' format instruction when matchFormat is on", async () => {
    vi.mocked(client.streamChat).mockImplementation(async (_body, onChunk) => {
      onChunk({ delta: "ok", provider: "internal" });
      onChunk({ delta: "", done: true, provider: "internal" });
    });
    await useStore.getState().sendMessage("Summarize this document.");
    const body = vi.mocked(client.streamChat).mock.calls[0][0] as { messages: Array<{ content: string }> };
    const lastUser = body.messages[body.messages.length - 1].content;
    expect(lastUser).toContain("complete Markdown document");
  });

  it("saveResultAsVersion replaces the open file and saves it as a new version", async () => {
    vi.mocked(client.saveFile).mockResolvedValue({ path: "main.md", name: "main.md", size: 20, updatedAt: "2026-01-01T00:00:00.000Z" });
    const ok = await useStore.getState().saveResultAsVersion();
    expect(ok).toBe(true);
    expect(client.saveFile).toHaveBeenCalledWith("p1", "main.md", result);
    expect(useStore.getState().content).toBe(result);
    expect(useStore.getState().saveStatus).toBe("saved");
    expect(useStore.getState().toasts.some((t) => t.kind === "success")).toBe(true);
  });

  it("newDocumentFromResult creates a new document from the result", async () => {
    vi.mocked(client.createProject).mockResolvedValue(detail.meta);
    vi.mocked(client.saveFile).mockResolvedValue({ path: "main.md", name: "main.md", size: 20, updatedAt: "2026-01-01T00:00:00.000Z" });
    vi.mocked(client.listProjects).mockResolvedValue([]);
    const meta = await useStore.getState().newDocumentFromResult("Translated CV");
    expect(meta?.id).toBe("p1");
    expect(client.createProject).toHaveBeenCalledWith({ name: "Translated CV", format: "markdown" });
    expect(client.saveFile).toHaveBeenCalledWith("p1", "main.md", result);
  });

  it("result actions are no-ops without a reply", async () => {
    useStore.setState({ messages: [] });
    expect(await useStore.getState().saveResultAsVersion()).toBe(false);
    expect(await useStore.getState().newDocumentFromResult("X")).toBeNull();
    expect(client.saveFile).not.toHaveBeenCalled();
  });
});

describe("store — preview theme follows the skin (color paper)", () => {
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

  beforeEach(() => {
    localStorage.clear();
    useStore.setState({
      current: detail,
      currentFile: detail.files[0],
      content: "# CV",
      previewHtml: null,
      previewLoading: false,
      previewError: null,
      previewExport: false,
      toasts: [],
      conversations: [],
      thread: null,
    });
    vi.clearAllMocks();
    vi.mocked(client.convertTo).mockResolvedValue({
      format: "html",
      content: "<html><head></head><body><h1>CV</h1></body></html>",
      warnings: [],
    });
  });

  it("converts with the color-paper theme when the skin is color-paper (keeps colors)", async () => {
    setPreviewSkin("color-paper");
    await useStore.getState().refreshPreview();
    expect(client.convertTo).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({ standalone: true, theme: "color-paper" }),
      }),
    );
  });

  it("export view with the color-paper skin uses the color-paper theme too", async () => {
    setPreviewSkin("color-paper");
    useStore.setState({ previewExport: true });
    await useStore.getState().refreshPreview();
    expect(client.convertTo).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({ theme: "color-paper" }),
      }),
    );
  });
});

describe("store — asset viewer (binary files render in the editor)", () => {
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
    files: [
      { path: "main.md", name: "main.md", size: 3, updatedAt: "2026-01-01T00:00:00.000Z" },
      { path: "assets/photo.png", name: "photo.png", size: 42, updatedAt: "2026-01-01T00:00:00.000Z" },
      { path: "originals/cv.pdf", name: "cv.pdf", size: 900, updatedAt: "2026-01-01T00:00:00.000Z" },
    ],
    structure: { format: "markdown", nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] },
  };

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    useStore.setState({
      current: detail,
      currentFile: detail.files[0],
      content: "# CV",
      assetView: null,
      diff: null,
      toasts: [],
    });
  });

  it("openAsset shows the binary file read-only and clears any open diff", () => {
    useStore.setState({ diff: { filePath: "main.md", fromLabel: "a", toLabel: "b", from: "x", to: "y" } });
    useStore.getState().openAsset("assets/photo.png");
    expect(useStore.getState().assetView).toEqual({ path: "assets/photo.png", name: "photo.png", size: 42 });
    expect(useStore.getState().diff).toBeNull();
    // The text document stays open underneath (no content swap).
    expect(useStore.getState().content).toBe("# CV");

    useStore.getState().closeAsset();
    expect(useStore.getState().assetView).toBeNull();
  });

  it("openAsset ignores unknown paths", () => {
    useStore.getState().openAsset("missing.png");
    expect(useStore.getState().assetView).toBeNull();
  });

  it("openFile routes binary paths to the asset viewer instead of editing them", async () => {
    vi.mocked(client.isBinaryPath).mockImplementation((p) => p.endsWith(".png") || p.endsWith(".pdf"));
    await useStore.getState().openFile("assets/photo.png");
    expect(useStore.getState().assetView?.path).toBe("assets/photo.png");
    expect(client.getFile).not.toHaveBeenCalled();
    // Original PDFs behave the same way.
    await useStore.getState().openFile("originals/cv.pdf");
    expect(useStore.getState().assetView?.path).toBe("originals/cv.pdf");
  });

  it("openFile on a text file closes the asset viewer", async () => {
    vi.mocked(client.isBinaryPath).mockImplementation(() => false);
    vi.mocked(client.getFile).mockResolvedValue({
      path: "main.md",
      name: "main.md",
      content: "# New",
      size: 3,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    useStore.setState({ assetView: { path: "assets/photo.png", name: "photo.png", size: 42 } });
    await useStore.getState().openFile("main.md");
    expect(useStore.getState().assetView).toBeNull();
  });
});
