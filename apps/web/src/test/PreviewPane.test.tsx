import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PreviewPane, {
  buildSectionHeadingIndex,
  collectSectionNodes,
  normalizeHeading,
  scrollToSectionHeading,
} from "../components/PreviewPane";
import { useStore } from "../store/useStore";
import { setExportOptions } from "../exportOptions";
import { setPreviewSkin } from "../previewSkin";
import type { SectionNode } from "@cvgood/shared";
import type { ProjectDetail } from "../api/client";
import * as client from "../api/client";

vi.mock("../api/client", () => ({
  listProjects: vi.fn(),
  getProject: vi.fn(),
  createProject: vi.fn(),
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
  exportProject: vi.fn(),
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
  getOAuthProviders: vi.fn(async () => ({ providers: [] })),
  oauthStartUrl: vi.fn((p: string) => `/api/auth/oauth/${p}/start`),
  DEFAULT_PRINT: { enabled: false, paperSize: "a4", orientation: "portrait", pages: 1 },
}));

const KEY = "cvgood.previewSkin";

const DOC = `<!doctype html><html><head><style>body{background:#fff}</style></head><body><main class="doc-main"><h1>CV</h1></main></body></html>`;

const CURRENT: ProjectDetail = {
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
    stats: { words: 10, chars: 50, lines: 3, sections: 1 },
  },
  files: [{ path: "main.md", name: "main.md", size: 100, updatedAt: "2026-01-01T00:00:00.000Z" }],
  structure: { format: "markdown", nodes: [], stats: { words: 0, chars: 0, lines: 0, sections: 0 }, warnings: [] },
};

beforeEach(() => {
  localStorage.clear();
  useStore.setState({
    current: CURRENT,
    content: "# CV\n\nHello.\n",
    previewHtml: DOC,
    previewLoading: false,
    previewError: null,
    previewExport: false,
    currentFile: { path: "main.md", name: "main.md", size: 100, updatedAt: "2026-01-01T00:00:00.000Z" },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function iframe(): HTMLIFrameElement {
  return screen.getByTitle("Preview") as HTMLIFrameElement;
}

describe("PreviewPane style menu", () => {
  it("defaults to the white paper skin (print-like) and injects it into the frame", () => {
    render(<PreviewPane />);
    expect(screen.getByRole("button", { name: /Preview style/ })).toHaveTextContent("Paper");
    const src = iframe().getAttribute("srcdoc") ?? "";
    expect(src).toContain('data-preview-skin="paper"');
    expect(src).toContain("background:#ffffff !important");
    // The frame background follows the paper skin (no dark edges around a white doc).
    expect(iframe().style.background).toBe("rgb(255, 255, 255)");
  });

  it("applies a chosen skin to the iframe and persists it", async () => {
    const user = userEvent.setup();
    render(<PreviewPane />);
    await user.click(screen.getByRole("button", { name: /Preview style/ }));
    await user.click(screen.getByRole("menuitemradio", { name: /Dark/ }));

    expect(localStorage.getItem(KEY)).toBe("dark");
    const src = iframe().getAttribute("srcdoc") ?? "";
    expect(src).toContain('data-preview-skin="dark"');
    expect(src).toContain("background:#0b1c33 !important");
    expect(iframe().style.background).toBe("rgb(11, 28, 51)");
  });

  it("switches between skins and back to 'Follow app theme' (no re-conversion needed)", async () => {
    const user = userEvent.setup();
    render(<PreviewPane />);

    await user.click(screen.getByRole("button", { name: /Preview style/ }));
    await user.click(screen.getByRole("menuitemradio", { name: /Sepia/ }));
    const sepia = iframe().getAttribute("srcdoc") ?? "";
    expect(sepia).toContain('data-preview-skin="sepia"');
    expect(sepia).toContain("background:#f4ecd8 !important");
    expect(iframe().style.background).toBe("rgb(244, 236, 216)");

    // Turning the white theme off: back to the app theme (no injected skin).
    await user.click(screen.getByRole("button", { name: /Preview style/ }));
    await user.click(screen.getByRole("menuitemradio", { name: /Follow app theme/ }));
    expect(iframe().getAttribute("srcdoc")).not.toContain("data-preview-skin");
    expect(localStorage.getItem(KEY)).toBe("auto");
  });

  it("keeps a styled HTML template's own CSS under the default paper skin", () => {
    const htmlDoc = `<!doctype html><html><head><style>.page{color:#0f766e;display:grid}</style></head><body><div class="page"><h1>CV</h1></div></body></html>`;
    useStore.setState({
      current: {
        ...CURRENT,
        meta: { ...CURRENT.meta, format: "html", mainFile: "index.html" },
      },
      currentFile: { path: "index.html", name: "index.html", size: 100, updatedAt: "2026-01-01T00:00:00.000Z" },
      previewHtml: htmlDoc,
    });
    render(<PreviewPane />);
    const src = iframe().getAttribute("srcdoc") ?? "";
    // The template's own styling is preserved …
    expect(src).toContain(".page{color:#0f766e;display:grid}");
    // … and the neutral paper skin is not injected over it.
    expect(src).not.toContain('data-preview-skin="paper"');
    expect(src).not.toContain("h1,h2,h3,h4,h5,h6{color:");
  });

  it("renders PDF files in the built-in read-only PDF viewer", () => {
    useStore.setState({
      current: {
        ...CURRENT,
        files: [
          ...CURRENT.files,
          { path: "originals/cv.pdf", name: "cv.pdf", size: 2048, updatedAt: "2026-01-01T00:00:00.000Z" },
        ],
      },
      currentFile: { path: "originals/cv.pdf", name: "cv.pdf", size: 2048, updatedAt: "2026-01-01T00:00:00.000Z" },
      content: "",
      previewHtml: null,
    });
    render(<PreviewPane />);
    const frame = screen.getByTitle("PDF preview — cv.pdf") as HTMLIFrameElement;
    expect(frame.getAttribute("src")).toBe("/api/raw/originals/cv.pdf");
    expect(screen.queryByTitle("Preview")).not.toBeInTheDocument();
  });

  it("offers 'Color paper' — white paper that keeps the document's colors", async () => {
    const user = userEvent.setup();
    render(<PreviewPane />);

    await user.click(screen.getByRole("button", { name: /Preview style/ }));
    await user.click(screen.getByRole("menuitemradio", { name: /Color paper/ }));

    expect(localStorage.getItem(KEY)).toBe("color-paper");
    const src = iframe().getAttribute("srcdoc") ?? "";
    expect(src).toContain('data-preview-skin="color-paper"');
    // White paper page …
    expect(src).toContain("background:#ffffff !important");
    // … and no forced heading/link colors (the document keeps its colors).
    expect(src).not.toContain("h1,h2,h3,h4,h5,h6{color:");
    expect(src).not.toContain("a{color:");
    expect(iframe().style.background).toBe("rgb(255, 255, 255)");
  });
});

describe("PreviewPane section navigation (section → heading index)", () => {
  const nodes = [
    {
      id: "root",
      kind: "root",
      title: "Document",
      level: 0,
      filePath: "main.md",
      startLine: 1,
      endLine: 8,
      children: [
        {
          id: "1:1:cv",
          kind: "h1",
          title: "CV",
          level: 1,
          filePath: "main.md",
          startLine: 1,
          endLine: 8,
          children: [
            {
              id: "2:3:experience",
              kind: "h2",
              title: "Experience",
              level: 2,
              filePath: "main.md",
              startLine: 3,
              endLine: 5,
              children: [],
            },
            {
              id: "2:6:education",
              kind: "h2",
              title: "Education",
              level: 2,
              filePath: "main.md",
              startLine: 6,
              endLine: 8,
              children: [],
            },
          ],
        },
      ],
    },
  ] as const;

  it("collects only nodes that render as headings (skips root + preamble)", () => {
    const withPreamble = [
      {
        ...nodes[0],
        children: [
          { id: "pre", kind: "preamble", title: "Preamble", level: 1, filePath: "main.md", startLine: 1, endLine: 2, children: [] },
          ...(nodes[0] as unknown as { children: typeof nodes }).children,
        ],
      },
    ] as unknown as SectionNode[];
    const ids = collectSectionNodes(withPreamble).map((n) => n.id);
    expect(ids).toEqual(["1:1:cv", "2:3:experience", "2:6:education"]);
  });

  it("normalizes inline markup and case for matching", () => {
    expect(normalizeHeading("  **Work   Experience** ")).toBe("work experience");
    expect(normalizeHeading("Skils `code` here")).toBe("skils code here");
  });

  it("maps section ids to headings in the preview HTML by title, in document order", () => {
    const html = '<div class="doc-main"><h1>CV</h1><p>intro</p><h2>Experience</h2><p>job</p><h2>Education</h2><p>uni</p></div>';
    const index = buildSectionHeadingIndex(html, nodes as unknown as SectionNode[]);
    expect(index.has("1:1:cv")).toBe(true);
    expect(index.has("2:3:experience")).toBe(true);
    expect(index.has("2:6:education")).toBe(true);
  });

  it("leaves sections without a matching heading unmapped", () => {
    const html = "<h1>CV</h1><h2>Something else</h2>";
    const index = buildSectionHeadingIndex(html, nodes as unknown as SectionNode[]);
    expect(index.has("1:1:cv")).toBe(true);
    expect(index.has("2:3:experience")).toBe(false);
  });

  it("scrolls the matching heading in a rendered document", () => {
    const scrolled: HTMLElement[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this);
    } as unknown as typeof original;
    try {
      const container = document.createElement("div");
      container.innerHTML = "<h1>CV</h1><h2>Experience</h2><h2>Education</h2>";
      const index = buildSectionHeadingIndex(container.innerHTML, nodes as unknown as SectionNode[]);

      expect(scrollToSectionHeading(container, "2:3:experience", index)).toBe(true);
      expect(scrolled[0]?.textContent).toBe("Experience");
      // Unknown section or missing frame → false (caller retries on load).
      expect(scrollToSectionHeading(container, "nope", index)).toBe(false);
      expect(scrollToSectionHeading(null, "2:3:experience", index)).toBe(false);
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it("jumps to the selected section in the iframe (pending until frame loads)", async () => {
    const scrolled: HTMLElement[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this);
    } as unknown as typeof original;
    try {
      // jsdom never parses iframe srcdoc — stub the frame's document with a
      // container that carries the same headings the real frame would have.
      const frameDoc = document.createElement("div");
      frameDoc.innerHTML = "<h1>CV</h1><h2>Experience</h2><h2>Education</h2>";
      Object.defineProperty(HTMLIFrameElement.prototype, "contentDocument", {
        configurable: true,
        get: () => frameDoc,
      });

      useStore.setState({
        current: {
          ...CURRENT,
          structure: { format: "markdown", nodes: nodes as unknown as SectionNode[], stats: { words: 0, chars: 0, lines: 0, sections: 2 }, warnings: [] },
        },
        previewHtml: '<!doctype html><html><body><main class="doc-main"><h1>CV</h1><h2>Experience</h2><h2>Education</h2></main></body></html>',
        selectedSectionId: null,
      });
      render(<PreviewPane />);

      // Selecting a section scrolls the preview straight away (the index is
      // built from the HTML string; the frame document is stubbed above).
      act(() => useStore.setState({ selectedSectionId: "2:3:experience" }));
      expect(scrolled[0]?.textContent).toBe("Experience");
    } finally {
      delete (HTMLIFrameElement.prototype as unknown as Record<string, unknown>).contentDocument;
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it("ignores an unknown section id (no crash, no scroll)", async () => {
    const scrolled: HTMLElement[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this);
    } as unknown as typeof original;
    try {
      const frameDoc = document.createElement("div");
      frameDoc.innerHTML = "<h1>CV</h1><h2>Experience</h2>";
      Object.defineProperty(HTMLIFrameElement.prototype, "contentDocument", {
        configurable: true,
        get: () => frameDoc,
      });

      useStore.setState({
        current: {
          ...CURRENT,
          structure: { format: "markdown", nodes: nodes as unknown as SectionNode[], stats: { words: 0, chars: 0, lines: 0, sections: 2 }, warnings: [] },
        },
        previewHtml: '<!doctype html><html><body><main class="doc-main"><h1>CV</h1><h2>Experience</h2></main></body></html>',
        selectedSectionId: null,
      });
      render(<PreviewPane />);
      act(() => useStore.setState({ selectedSectionId: "2:99:missing" }));
      expect(scrolled).toHaveLength(0);
    } finally {
      delete (HTMLIFrameElement.prototype as unknown as Record<string, unknown>).contentDocument;
      HTMLElement.prototype.scrollIntoView = original;
    }
  });
});

describe("PreviewPane export view (linked with export)", () => {
  it("converts with the exact export options and skips the preview skin", async () => {
    const user = userEvent.setup();
    setPreviewSkin("sepia");
    setExportOptions({ enabled: true, paperSize: "letter", orientation: "landscape", pages: 2 });
    vi.mocked(client.convertTo).mockResolvedValue({
      format: "html",
      content: "<html><head></head><body><h1>Exported</h1></body></html>",
      warnings: [],
    });

    render(<PreviewPane />);
    // Normal view: the sepia skin is injected.
    expect(iframe().getAttribute("srcdoc")).toContain('data-preview-skin="sepia"');

    await user.click(screen.getByRole("button", { name: /Export view/ }));

    // Re-converted with the shared export options (theme + print settings).
    await waitFor(() => {
      expect(client.convertTo).toHaveBeenCalledWith(
        expect.objectContaining({
          from: "markdown",
          to: "html",
          options: expect.objectContaining({
            standalone: true,
            print: { paperSize: "letter", orientation: "landscape", pages: 2 },
          }),
        }),
      );
    });
    // Export view shows the exported document as-is — no skin override.
    expect(iframe().getAttribute("srcdoc")).not.toContain("data-preview-skin");
    expect(screen.getByText(/LETTER · landscape · 2 pages/)).toBeInTheDocument();
    expect(screen.getByText(/export view/)).toBeInTheDocument();
  });

  it("live-links: changing the print settings re-converts the export view", async () => {
    const user = userEvent.setup();
    vi.mocked(client.convertTo).mockResolvedValue({
      format: "html",
      content: "<html><head></head><body><h1>Exported</h1></body></html>",
      warnings: [],
    });
    render(<PreviewPane />);

    await user.click(screen.getByRole("button", { name: /Export view/ }));
    await waitFor(() => expect(client.convertTo).toHaveBeenCalled());

    // The export menu edits the shared module — the preview follows instantly.
    await act(async () => {
      setExportOptions({ enabled: true, paperSize: "a5", orientation: "portrait", pages: 1 });
    });
    await waitFor(() => {
      expect(client.convertTo).toHaveBeenLastCalledWith(
        expect.objectContaining({
          options: expect.objectContaining({ print: { paperSize: "a5", orientation: "portrait", pages: 1 } }),
        }),
      );
    });
  });

  it("turning export view off returns to the skinned preview", async () => {
    const user = userEvent.setup();
    setPreviewSkin("sepia");
    vi.mocked(client.convertTo).mockResolvedValue({
      format: "html",
      content: "<html><head></head><body><h1>Exported</h1></body></html>",
      warnings: [],
    });
    render(<PreviewPane />);

    await user.click(screen.getByRole("button", { name: /Export view/ }));
    await waitFor(() => expect(iframe().getAttribute("srcdoc")).not.toContain("data-preview-skin"));

    await user.click(screen.getByRole("button", { name: /Export view/ }));
    await waitFor(() => expect(iframe().getAttribute("srcdoc")).toContain('data-preview-skin="sepia"'));
  });
});
