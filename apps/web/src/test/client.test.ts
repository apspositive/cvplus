import { describe, it, expect, vi, afterEach } from "vitest";
import {
  commitChanges,
  exportProject,
  exportUrl,
  fetchExportHtml,
  getChanges,
  imageRawUrl,
  importFile,
  isBinaryPath,
  isImagePath,
  listProjects,
  getProject,
  request,
  rewriteImageSrcs,
  setUnauthorizedHandler,
  streamChat,
  uploadImage,
} from "../api/client";
import type { ChatChunk, ProjectMeta } from "@cvgood/shared";

const meta: ProjectMeta = {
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
  updatedAt: "2026-01-02T00:00:00.000Z",
  stats: { words: 120, chars: 700, lines: 30, sections: 2 },
};

function jsonResponse(data: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  };
}

describe("api client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exportUrl encodes print-optimized options", () => {
    // The default preview skin (white paper) drives the export theme.
    expect(exportUrl("p1", "pdf")).toContain("theme=paper");
    expect(exportUrl("p1", "pdf")).not.toContain("print=true");
    const url = exportUrl("p1", "pdf", {
      enabled: true,
      paperSize: "a5",
      orientation: "landscape",
      pages: 2,
    });
    expect(url).toContain("print=true&paper=a5&orientation=landscape&pages=2");
    expect(url).toContain("format=pdf");
  });

  it("fetchExportHtml returns the styled HTML export text", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => "<!doctype html><html><style>.cv{}</style></html>",
    });
    vi.stubGlobal("fetch", fetchMock);

    const html = await fetchExportHtml("p1");
    expect(html).toContain("<style>.cv{}</style>");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/projects/p1/export?format=html"),
      expect.objectContaining({ credentials: "include" }),
    );
  });

  it("exportProject prints styled HTML to PDF through the desktop bridge", async () => {
    const printPdf = vi.fn().mockResolvedValue({ saved: true, path: "/tmp/cv.pdf" });
    (window as unknown as { cvplus?: unknown }).cvplus = { isDesktop: true, printPdf };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: (name: string) => (name.toLowerCase() === "content-disposition" ? 'attachment; filename="my-cv.html"' : null) },
      text: async () => "<!doctype html><html><body><h1>CV</h1></body></html>",
    });
    vi.stubGlobal("fetch", fetchMock);
    const print = { enabled: true, paperSize: "a5" as const, orientation: "landscape" as const, pages: 2 };
    try {
      exportProject("p1", "pdf", print);
      await vi.waitFor(() => expect(printPdf).toHaveBeenCalledTimes(1));
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringMatching(/format=html.*print=true&paper=a5&orientation=landscape&pages=2/),
        expect.anything(),
      );
      expect(printPdf).toHaveBeenCalledWith({
        html: "<!doctype html><html><body><h1>CV</h1></body></html>",
        filename: "my-cv.pdf",
        print,
      });
    } finally {
      delete (window as unknown as { cvplus?: unknown }).cvplus;
    }
  });

  it("listProjects returns an array of ProjectMeta", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse([meta]));
    vi.stubGlobal("fetch", fetchMock);

    const result = await listProjects();

    expect(result).toEqual([meta]);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/projects?archived=false",
      expect.objectContaining({}),
    );
  });

  it("listProjects(true) requests archived=true", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);

    await listProjects(true);

    expect(fetchMock).toHaveBeenCalledWith("/api/projects?archived=true", expect.anything());
  });

  it("normalizes a JSON error body into a thrown Error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ error: "boom" }, 400)));

    await expect(listProjects()).rejects.toThrow("boom");
  });

  it("throws with a generic message when the body is not JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => {
          throw new Error("not json");
        },
      }),
    );

    await expect(getProject("p1")).rejects.toThrow("Request failed with status 500");
  });

  it("request JSON-encodes the body", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await request("/projects", { method: "POST", json: { name: "X", format: "markdown" } });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/projects");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ name: "X", format: "markdown" }));
    const headers = new Headers(init.headers);
    expect(headers.get("Content-Type")).toBe("application/json");
  });

  it("getChanges fetches the working-tree changes", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ changes: [{ path: "main.md", status: "modified", additions: 2, deletions: 1 }] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await getChanges("p1");
    expect(result.changes[0]).toMatchObject({ path: "main.md", status: "modified" });
    expect(fetchMock).toHaveBeenCalledWith("/api/projects/p1/changes", expect.objectContaining({}));
  });

  it("commitChanges posts the message (optionally a file subset) as JSON", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ committed: [], message: "Polish" }));
    vi.stubGlobal("fetch", fetchMock);

    await commitChanges("p1", "Polish", ["main.md"]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/projects/p1/commit");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ message: "Polish", files: ["main.md"] }));
  });

  it("invokes the unauthorized handler on 401 (but not for /auth/me)", async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    try {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ error: "Session expired" }, 401)));
      await expect(listProjects()).rejects.toThrow("Session expired");
      expect(handler).toHaveBeenCalledTimes(1);

      handler.mockClear();
      await expect(getMeSafe()).rejects.toThrow("Session expired");
      expect(handler).not.toHaveBeenCalled(); // /auth/me probe must not redirect
    } finally {
      setUnauthorizedHandler(null);
    }
  });

  it("streamChat parses SSE data events and resolves on done", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode("data: " + JSON.stringify({ delta: "Hel", provider: "internal" }) + "\n\n"));
        controller.enqueue(encoder.encode("data: " + JSON.stringify({ delta: "lo", provider: "internal" }) + "\n\n"));
        controller.enqueue(encoder.encode("data: " + JSON.stringify({ delta: "", done: true, provider: "internal" }) + "\n\n"));
        controller.close();
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        body: stream,
      }),
    );

    const chunks: ChatChunk[] = [];
    await streamChat(
      { messages: [{ role: "user", content: "hi" }] },
      (chunk) => chunks.push(chunk),
    );
    expect(chunks.map((c) => c.delta).join("")).toBe("Hello");
    expect(chunks.at(-1)?.done).toBe(true);
  });

  it("streamChat rejects when an error chunk arrives", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode("data: " + JSON.stringify({ error: "boom", provider: "internal" }) + "\n\n"));
        controller.close();
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, body: stream }),
    );

    await expect(
      streamChat({ messages: [{ role: "user", content: "hi" }] }, () => undefined),
    ).rejects.toThrow("boom");
  });

  it("rewriteImageSrcs points local image refs at the raw endpoint", () => {
    const html =
      '<p><img src="images/photo.png" alt="x"></p>' +
      '<img src="https://a.com/b.png"><img src="data:image/png;base64,AAA"><img src="/abs/x.png">';
    const out = rewriteImageSrcs(html, "p1");
    expect(out).toContain('src="/api/projects/p1/files/images%2Fphoto.png/raw"');
    expect(out).toContain('src="https://a.com/b.png"');
    expect(out).toContain('src="data:image/png;base64,AAA"');
    expect(out).toContain('src="/abs/x.png"');
  });

  it("isImagePath detects image files and imageRawUrl builds the raw URL", () => {
    expect(isImagePath("images/photo.png")).toBe(true);
    expect(isImagePath("photo.JPG")).toBe(true);
    expect(isImagePath("main.md")).toBe(false);
    expect(imageRawUrl("p1", "images/a b.png")).toBe("/api/projects/p1/files/images%2Fa%20b.png/raw");
  });

  it("isBinaryPath treats original PDFs as non-editable assets too", () => {
    expect(isBinaryPath("originals/arseny.pdf")).toBe(true);
    expect(isBinaryPath("images/photo.png")).toBe(true);
    expect(isBinaryPath("main.md")).toBe(false);
    expect(isBinaryPath("notes.tex")).toBe(false);
  });

  it("uploadImage posts a multipart form to the upload endpoint", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ file: { path: "images/x.png", name: "x.png", size: 3, updatedAt: "2026-01-01T00:00:00.000Z" } }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const file = new File(["abc"], "x.png", { type: "image/png" });
    const res = await uploadImage("p1", file);

    expect(res.file.path).toBe("images/x.png");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/projects/p1/files/upload",
      expect.objectContaining({ method: "POST" }),
    );
    const body = fetchMock.mock.calls[0][1].body as FormData;
    expect(body.get("file")).toBeInstanceOf(File);
    expect(body.get("dir")).toBeNull();
  });

  it("importFile sends multiple files under the 'files' field", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ meta: {}, files: [], structure: {} }));
    vi.stubGlobal("fetch", fetchMock);

    const md = new File(["# x"], "a.md", { type: "text/markdown" });
    const png = new File(["png"], "b.png", { type: "image/png" });
    await importFile("p1", [md, png], "markdown");

    const body = fetchMock.mock.calls[0][1].body as FormData;
    expect(body.getAll("files")).toHaveLength(2);
    expect(body.get("targetFormat")).toBe("markdown");
  });

  it("downloadFile relays the server export warning as a window event", async () => {
    const warning = "Images were not embedded in this PDF (reportlab fallback)";
    const headers = new Map([["x-export-warning", encodeURIComponent(warning)]]);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
      blob: async () => new Blob(["%PDF-1.4"]),
    });
    vi.stubGlobal("fetch", fetchMock);
    URL.createObjectURL = vi.fn(() => "blob:test");
    URL.revokeObjectURL = vi.fn();
    const received: string[] = [];
    const listener = (e: Event) => received.push((e as CustomEvent<string>).detail);
    window.addEventListener("cvplus:export-warning", listener);
    try {
      await import("../api/client").then((m) => m.downloadFile("/api/projects/p1/export?format=pdf"));
      expect(received).toEqual([warning]);
    } finally {
      window.removeEventListener("cvplus:export-warning", listener);
    }
  });

  it("downloadFile always names the download so the tab is not navigated to the blob", async () => {
    const headers = new Map([
      ["content-disposition", 'attachment; filename="warning-e2e.pdf"'],
      ["x-export-warning", encodeURIComponent("fallback")],
    ]);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
      blob: async () => new Blob(["%PDF-1.4"]),
    });
    vi.stubGlobal("fetch", fetchMock);
    URL.createObjectURL = vi.fn(() => "blob:test");
    const revoke = vi.fn();
    URL.revokeObjectURL = revoke;
    // Intercept the synthetic anchor click to inspect what is downloaded.
    let clicked: HTMLAnchorElement | null = null;
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      clicked = this;
    };
    try {
      await import("../api/client").then((m) => m.downloadFile("/api/projects/p1/export?format=pdf"));
    } finally {
      HTMLAnchorElement.prototype.click = realClick;
    }
    expect(clicked).not.toBeNull();
    // Without `download`, the browser navigates the tab to the blob URL
    // (unmounting the app and losing the export-warning toast).
    expect(clicked!.getAttribute("download")).toBe("warning-e2e.pdf");
    expect(clicked!.rel).toBe("noopener");
    // The object URL is revoked after the click has been processed.
    expect(revoke).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 5));
    expect(revoke).toHaveBeenCalledWith("blob:test");
  });
});

/** Fetch /auth/me through the generic request wrapper (401 must not redirect). */
function getMeSafe(): Promise<{ user: { id: string } }> {
  return request("/auth/me");
}
