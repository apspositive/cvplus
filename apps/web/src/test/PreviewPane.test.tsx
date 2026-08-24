import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PreviewPane from "../components/PreviewPane";
import {
  buildSectionHeadingIndex,
  collectSectionNodes,
  normalizeHeading,
  scrollToSectionHeading,
} from "../previewNav";
import { useStore } from "../store/useStore";
import { setExportOptions } from "../exportOptions";
import { setPreviewSkin } from "../previewSkin";
import { setCvTemplate } from "../cvTemplate";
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
    expect(src).toContain("background:#0f1616 !important");
    expect(iframe().style.background).toBe("rgb(15, 22, 22)");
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

describe("PreviewPane rulers", () => {
  it("renders rulers around the document and cycles units on click (persisted)", async () => {
    const user = userEvent.setup();
    render(<PreviewPane />);

    // Default unit is cm; the corner label shows it, both strips are present.
    const corner = screen.getByRole("button", { name: "Ruler units" });
    expect(corner).toHaveTextContent("cm");
    expect(document.querySelector(".ruler-h")).not.toBeNull();
    expect(document.querySelector(".ruler-v")).not.toBeNull();

    // Clicking the corner cycles cm → in → px and persists the choice.
    await user.click(corner);
    expect(screen.getByRole("button", { name: "Ruler units" })).toHaveTextContent("in");
    expect(localStorage.getItem("cvgood.rulerUnit")).toBe("in");

    await user.click(screen.getByRole("button", { name: "Ruler units" }));
    expect(screen.getByRole("button", { name: "Ruler units" })).toHaveTextContent("px");

    await user.click(screen.getByRole("button", { name: "Ruler units" }));
    expect(screen.getByRole("button", { name: "Ruler units" })).toHaveTextContent("cm");
    expect(localStorage.getItem("cvgood.rulerUnit")).toBe("cm");
  });
});

describe("PreviewPane page sheet", () => {
  it("renders the document as a page sheet — min one printing page, scrollable in the frame", () => {
    render(<PreviewPane />);
    const src = iframe().getAttribute("srcdoc") ?? "";
    expect(src).toContain('<style data-preview-page="sheet">');
    // Print options are off — the sheet defaults to A4 portrait (297 mm ≈ 1123 px).
    expect(src).toContain("--doc-page-w:794px");
    expect(src).toContain("--doc-page-h:1123px");
    // The frame document is viewport-locked (html 100%) and the fallback card
    // is at least one page tall — real pages are split by the paginator.
    expect(src).toContain("html{height:100%}");
    expect(src).toContain("body{min-height:100%");
    expect(src).toContain(
      "min-height:calc(var(--doc-page-h) - var(--doc-gap-top) - var(--doc-gap-bottom))",
    );
    // Each printable page card is exactly the paper size with the print margin.
    expect(src).toContain(".preview-sheet{width:var(--doc-page-w);max-width:100%;height:var(--doc-page-h);");
    expect(src).toContain("--doc-page-pad:45px");
    // The sheet sits on a desk derived from the paper skin's background.
    expect(src).toContain("--doc-page-bg:#ffffff");
    expect(src).toContain("--doc-desk:rgb(230, 230, 230)");
  });

  it("follows the print paper size when print options are enabled", async () => {
    await act(async () => {
      setExportOptions({ enabled: true, paperSize: "letter", orientation: "landscape", pages: 1 });
    });
    render(<PreviewPane />);
    const src = iframe().getAttribute("srcdoc") ?? "";
    expect(src).toContain("--doc-page-w:1056px");
    expect(src).toContain("--doc-page-h:816px");
  });

  it("leaves raw HTML files (no .doc-main) untouched", () => {
    useStore.setState({ previewHtml: "<!doctype html><html><body><p>my own look</p></body></html>" });
    render(<PreviewPane />);
    const src = iframe().getAttribute("srcdoc") ?? "";
    expect(src).not.toContain("data-preview-page");
  });

  it("export view sizes the sheet to the exported theme and paper", async () => {
    const user = userEvent.setup();
    setPreviewSkin("sepia");
    setExportOptions({ enabled: true, paperSize: "a5", orientation: "portrait", pages: 1 });
    vi.mocked(client.convertTo).mockResolvedValue({
      format: "html",
      content:
        '<html><head></head><body><main class="doc-main"><h1>Exported</h1></main></body></html>',
      warnings: [],
    });
    render(<PreviewPane />);

    await user.click(screen.getByRole("button", { name: /Export view/ }));
    await waitFor(() => expect(iframe().getAttribute("srcdoc")).not.toContain("data-preview-skin"));

    const src = iframe().getAttribute("srcdoc") ?? "";
    // The sheet is still applied — background follows the exported sepia theme.
    expect(src).toContain('<style data-preview-page="sheet">');
    expect(src).toContain("--doc-page-bg:#f4ecd8");
    expect(src).toContain("--doc-page-w:559px");
    expect(src).toContain("--doc-page-h:794px");
  });
});

describe("PreviewPane CV template", () => {
  it("offers the template dropdown and re-converts with the chosen template", async () => {
    const user = userEvent.setup();
    vi.mocked(client.convertTo).mockResolvedValue({
      format: "html",
      content:
        '<html><head><style>/* CV template: deedy */</style></head><body><main class="doc-main"><h1>Deedy</h1></main></body></html>',
      warnings: [],
    });
    render(<PreviewPane />);

    // The toolbar shows the template picker (default: none).
    const trigger = screen.getByRole("button", { name: /CV template/ });
    expect(trigger).toHaveTextContent("Template");
    await user.click(trigger);
    expect(screen.getByRole("menuitemradio", { name: /Classic/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: /None — app layout/ })).toBeInTheDocument();

    // Selecting a template persists it and re-converts with it (preview == export).
    await user.click(screen.getByRole("menuitemradio", { name: /Deedy/ }));
    expect(localStorage.getItem("cvgood.template")).toBe("deedy");
    expect(screen.getByRole("button", { name: /CV template/ })).toHaveTextContent("Deedy");
    await waitFor(() => {
      expect(client.convertTo).toHaveBeenCalledWith(
        expect.objectContaining({
          options: expect.objectContaining({ template: "deedy" }),
        }),
      );
    });
  });

  it("can switch back to no template", async () => {
    const user = userEvent.setup();
    vi.mocked(client.convertTo).mockResolvedValue({
      format: "html",
      content: "<html><head></head><body><main class=\"doc-main\"><h1>Plain</h1></main></body></html>",
      warnings: [],
    });
    setCvTemplate("serif");
    render(<PreviewPane />);

    await user.click(screen.getByRole("button", { name: /CV template/ }));
    await user.click(screen.getByRole("menuitemradio", { name: /None — app layout/ }));
    expect(localStorage.getItem("cvgood.template")).toBeNull();
    await waitFor(() => {
      expect(client.convertTo).toHaveBeenCalledWith(
        expect.objectContaining({ options: expect.objectContaining({ template: "" }) }),
      );
    });
  });
});
