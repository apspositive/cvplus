import { describe, expect, it, vi, beforeEach } from "vitest";
import * as client from "../api/client";
import type { ProjectDetail } from "../api/client";
import { useStore } from "../store/useStore";
import { setPreviewSkin } from "../previewSkin";
import type { User } from "@cvgood/shared";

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
  cloudPushBundle: vi.fn(),
  cloudPullBundle: vi.fn(),
  exportBundle: vi.fn(),
  importBundle: vi.fn(),
  listFolders: vi.fn(),
  loadCloudStatus: vi.fn(),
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
  commitChanges: vi.fn(),
  getPublishStatus: vi.fn(),
  publish: vi.fn(),
  unpublish: vi.fn(),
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
    useStore.setState({ authError: "stale error" });
    vi.mocked(client.login).mockResolvedValue({ user });
    const ok = await useStore.getState().login("a@b.dev", "pw");
    expect(ok).toBe(true);
    expect(useStore.getState().user?.email).toBe("a@b.dev");
    expect(useStore.getState().authError).toBeNull();
  });

  it("login failure returns false, toasts and keeps the guest state", async () => {
    vi.mocked(client.login).mockRejectedValue(new Error("Invalid email or password"));
    const ok = await useStore.getState().login("a@b.dev", "wrong");
    expect(ok).toBe(false);
    expect(useStore.getState().user).toBeNull();
    expect(useStore.getState().toasts.some((t) => t.kind === "error")).toBe(true);
    expect(useStore.getState().authError).toBe("Invalid email or password");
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
    vi.mocked(client.publish).mockResolvedValue({ status: { published: true, publishedAt: "2026-01-02", versionId: "v1" }, snapshot: { versionId: "v1", publishedAt: "2026-01-02" } });
    vi.mocked(client.getPublishStatus).mockResolvedValue({ published: true, publishedAt: "2026-01-02", versionId: "v1" });
    vi.mocked(client.getHistory).mockResolvedValue({ versions: [] });
    const ok = await useStore.getState().publishProject("p1");
    expect(ok).toBe(true);
    expect(useStore.getState().publishStatus?.published).toBe(true);
    expect(useStore.getState().toasts.some((t) => t.kind === "success")).toBe(true);
  });

  it("unpublish clears the published status", async () => {
    useStore.setState({ publishStatus: { published: true, publishedAt: "2026-01-02", versionId: "v1" } });
    vi.mocked(client.unpublish).mockResolvedValue({ status: { published: false, publishedAt: null, versionId: null } });
    vi.mocked(client.getPublishStatus).mockResolvedValue({ published: false, publishedAt: null, versionId: null });
    const ok = await useStore.getState().unpublishProject("p1");
    expect(ok).toBe(true);
    expect(useStore.getState().publishStatus?.published).toBe(false);
  });
});

describe("store — source control slice", () => {
  beforeEach(() => {
    useStore.setState({ changes: null, history: null, auditEntries: null, toasts: [], conversations: [], thread: null });
    vi.clearAllMocks();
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

  it("opens a PDF file in the preview pane without fetching it as text", async () => {
    const pdfFile = { path: "originals/cv.pdf", name: "cv.pdf", size: 2048, updatedAt: "2026-01-01T00:00:00.000Z" };
    useStore.setState({
      current: { ...detail, files: [...detail.files, pdfFile] },
      currentFile: detail.files[0],
      content: "# old",
      previewHtml: "<html></html>",
    });
    await useStore.getState().openFile(pdfFile.path);
    expect(useStore.getState().currentFile).toMatchObject({ path: "originals/cv.pdf", name: "cv.pdf" });
    expect(useStore.getState().content).toBe("");
    expect(useStore.getState().previewHtml).toBeNull();
    expect(client.getFile).not.toHaveBeenCalled();
  });

  it("falls back to a locally rendered preview (not raw text) when the converter fails", async () => {
    useStore.setState({ content: "# My CV\n\n**Senior** engineer" });
    vi.mocked(client.convertTo).mockRejectedValue(new Error("Converter unreachable"));
    await useStore.getState().refreshPreview();
    const state = useStore.getState();
    expect(state.previewError).toBeNull();
    expect(state.previewHtml).toContain("<!doctype html>");
    expect(state.previewHtml).toContain("<h1>My CV</h1>");
    expect(state.previewHtml).toContain("<strong>Senior</strong>");
  });
});

describe("store — migration bundle slice", () => {
  const importedProject = {
    id: "p-new",
    name: "Imported CV",
    description: "",
    mainFile: "main.md",
    format: "markdown" as const,
    archived: false,
    ownerId: "u1",
    tags: [],
    published: false,
    publishedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    stats: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({ toasts: [], cloudStatus: null });
    vi.mocked(client.listProjects).mockResolvedValue([]);
    vi.mocked(client.listFolders).mockResolvedValue({ folders: [] });
  });

  it("exportBundle toasts success with the file name and counts", async () => {
    vi.mocked(client.exportBundle).mockResolvedValue({ filename: "cvplus-bundle-a.cvplus.zip", projects: 2, folders: 1 });
    const info = await useStore.getState().exportBundle();
    expect(info?.filename).toBe("cvplus-bundle-a.cvplus.zip");
    const toast = useStore.getState().toasts.at(-1)!;
    expect(toast.kind).toBe("success");
    expect(toast.text).toContain("cvplus-bundle-a.cvplus.zip");
    expect(toast.text).toContain("2");
  });

  it("exportBundle toasts the error message and returns null on failure", async () => {
    vi.mocked(client.exportBundle).mockRejectedValue(new Error("Unauthorized"));
    const info = await useStore.getState().exportBundle();
    expect(info).toBeNull();
    expect(useStore.getState().toasts.at(-1)).toMatchObject({ kind: "error", text: "Unauthorized" });
  });

  it("importBundle toasts success, reloads projects and folders, returns the result", async () => {
    const result = { imported: [importedProject], folders: ["Work"], errors: [], total: 1 };
    vi.mocked(client.importBundle).mockResolvedValue(result);
    const file = new File(["zip"], "bundle.cvplus.zip");
    const res = await useStore.getState().importBundle(file, "bundle.cvplus.zip");
    expect(res).toBe(result);
    expect(client.importBundle).toHaveBeenCalledWith(file, "bundle.cvplus.zip");
    expect(client.listProjects).toHaveBeenCalled();
    expect(client.listFolders).toHaveBeenCalled();
    expect(useStore.getState().toasts.at(-1)).toMatchObject({ kind: "success" });
    expect(useStore.getState().toasts.at(-1)!.text).toContain("1");
  });

  it("importBundle with per-project errors toasts a partial-import info message", async () => {
    vi.mocked(client.importBundle).mockResolvedValue({
      imported: [importedProject],
      folders: [],
      errors: [{ project: "Bad", error: "unsafe file path in bundle" }],
      total: 2,
    });
    await useStore.getState().importBundle(new File(["zip"], "b.zip"));
    expect(useStore.getState().toasts.at(-1)).toMatchObject({ kind: "info" });
  });

  it("importBundle toasts an error and returns null when the upload fails", async () => {
    vi.mocked(client.importBundle).mockRejectedValue(new Error("Not a CV Plus migration bundle"));
    const res = await useStore.getState().importBundle(new File(["x"], "bad.zip"));
    expect(res).toBeNull();
    expect(useStore.getState().toasts.at(-1)).toMatchObject({ kind: "error", text: "Not a CV Plus migration bundle" });
  });

  it("cloudPushBundle toasts success and reloads cloud status", async () => {
    vi.mocked(client.cloudPushBundle).mockResolvedValue({ key: "cvplus-bundle-2026", projects: 3, folders: 2, size: 10 });
    vi.mocked(client.getCloudStatus).mockResolvedValue({ provider: "local", configured: true, location: "/tmp/cloud", items: [] });
    const res = await useStore.getState().cloudPushBundle();
    expect(res).toEqual({ key: "cvplus-bundle-2026", projects: 3 });
    expect(client.getCloudStatus).toHaveBeenCalled();
    expect(useStore.getState().cloudStatus?.configured).toBe(true);
    expect(useStore.getState().toasts.at(-1)).toMatchObject({ kind: "success" });
  });

  it("cloudPushBundle surfaces errors honestly", async () => {
    vi.mocked(client.cloudPushBundle).mockRejectedValue(new Error("Cloud storage is not configured"));
    const res = await useStore.getState().cloudPushBundle();
    expect(res).toBeNull();
    expect(useStore.getState().toasts.at(-1)).toMatchObject({ kind: "error", text: "Cloud storage is not configured" });
  });

  it("cloudPullBundle restores, reloads lists and cloud status", async () => {
    const result = { imported: [importedProject], folders: [], errors: [], total: 1 };
    vi.mocked(client.cloudPullBundle).mockResolvedValue(result);
    vi.mocked(client.getCloudStatus).mockResolvedValue({ provider: "local", configured: true, location: "/tmp/cloud", items: [] });
    const res = await useStore.getState().cloudPullBundle("cvplus-bundle-2026");
    expect(res).toBe(result);
    expect(client.cloudPullBundle).toHaveBeenCalledWith("cvplus-bundle-2026");
    expect(client.listProjects).toHaveBeenCalled();
    expect(client.getCloudStatus).toHaveBeenCalled();
  });

  it("cloudPullBundle reports a refused single-document archive as an error", async () => {
    vi.mocked(client.cloudPullBundle).mockRejectedValue(new Error("This cloud item is not a migration bundle"));
    const res = await useStore.getState().cloudPullBundle("alex-cv.zip");
    expect(res).toBeNull();
    expect(useStore.getState().toasts.at(-1)).toMatchObject({ kind: "error" });
  });

  it("openSettings focuses a requested tab and closeSettings clears it", () => {
    useStore.getState().openSettings("cloud");
    expect(useStore.getState()).toMatchObject({ settingsOpen: true, settingsTab: "cloud" });
    useStore.getState().closeSettings();
    expect(useStore.getState()).toMatchObject({ settingsOpen: false, settingsTab: null });
    useStore.getState().openSettings();
    expect(useStore.getState()).toMatchObject({ settingsOpen: true, settingsTab: null });
  });
});
