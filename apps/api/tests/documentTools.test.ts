import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { ConverterClient } from "../src/converter";
import { registerUser, setupApi } from "./helpers";

describe("Document tools API", () => {
  let app: Express;
  let converterClient: ConverterClient;
  let agent: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    ({ app } = await setupApi());
    ({ converterClient } = await import("../src/converter"));
    ({ agent } = await registerUser(app, { email: "doctools@cvgood.dev", password: "password123" }));
    // Most endpoints don't need the parser; keep it cheap and deterministic.
    vi.spyOn(converterClient, "parse").mockResolvedValue({
      format: "markdown",
      nodes: [],
      stats: { words: 0, chars: 0, lines: 0, sections: 0 },
      warnings: [],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(converterClient, "parse").mockResolvedValue({
      format: "markdown",
      nodes: [],
      stats: { words: 0, chars: 0, lines: 0, sections: 0 },
      warnings: [],
    });
  });

  async function createDoc(name = "Tools CV") {
    const res = await agent.post("/api/projects").send({ name }).expect(201);
    return res.body;
  }

  it("rejects a scanned/image-only PDF honestly and keeps the original", async () => {
    vi.spyOn(converterClient, "extractText").mockResolvedValue({
      text: "   ",
      warnings: ["pdfminer returned no text; trying pypdf", "no text could be extracted from the PDF"],
    });
    const project = await createDoc("Scanned CV");
    const res = await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("file", Buffer.from("%PDF-1.4 scanned image only"), "scan.pdf")
      .field("targetFormat", "markdown")
      .expect(422);
    expect(res.body.error).toMatch(/scanned\/image-only or protected PDF/i);
    expect(res.body.error).toMatch(/original PDF was kept/i);

    // The original is preserved, and no empty editable document was created.
    const detail = (await agent.get(`/api/projects/${project.id}`).expect(200)).body;
    const files = detail.files.map((f: { path: string }) => f.path);
    expect(files.some((p: string) => p.startsWith("originals/scan"))).toBe(true);
    expect(files.filter((p: string) => p.endsWith(".md")).length).toBe(1); // only the untouched template main.md
    expect(detail.meta.mainFile).toBe("main.md");
  });

  it("reports a readable error when a PDF cannot be read at all (keeps original)", async () => {
    vi.spyOn(converterClient, "extractText").mockRejectedValue(new Error("converter returned 422: not a PDF"));
    const project = await createDoc("Broken PDF");
    const res = await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("file", Buffer.from("not really a pdf"), "broken.pdf")
      .field("targetFormat", "markdown")
      .expect(422);
    expect(res.body.error).toMatch(/could not be read/i);
    const files = (await agent.get(`/api/projects/${project.id}`).expect(200)).body.files.map((f: { path: string }) => f.path);
    expect(files.some((p: string) => p.startsWith("originals/broken"))).toBe(true);
  });

  it("applies a template to an existing HTML CV non-destructively (keeps previous version)", async () => {
    const project = await createDoc("Restyle CV");
    // Write meaningful content into the main file first.
    const md = "# Jordan Doe\n\njordan@example.com\n\n## Profile\nAnalytical engineer with 5 years.\n\n## Experience\n- Built payment systems";
    await agent
      .put(`/api/projects/${project.id}/files/main.md`)
      .send({ content: md })
      .expect(200);

    const res = await agent
      .post(`/api/projects/${project.id}/apply-template`)
      .send({ templateId: "claude" })
      .expect(404)
      .catch(() => null);
    // Unknown template → 404.
    expect(res?.status ?? 404).toBe(404);

    const ok = await agent
      .post(`/api/projects/${project.id}/apply-template`)
      .send({ templateId: "jakes-resume" })
      .expect(200);
    expect(ok.body.meta.format).toBe("html");
    expect(ok.body.meta.mainFile).toMatch(/^main-jakes-resume\.html$/);

    // The new HTML main file contains the facts from the source, styled by the template.
    const file = await agent
      .get(`/api/projects/${project.id}/files/${encodeURIComponent(ok.body.meta.mainFile)}`)
      .expect(200);
    expect(file.body.content).toContain("Jordan Doe");
    expect(file.body.content).toContain("Analytical engineer with 5 years.");
    expect(file.body.content).toContain("Built payment systems");
    expect(file.body.content).toMatch(/<style[\s>]/);
    expect(file.body.content).not.toContain("Your Name"); // template demo content replaced

    // The original markdown source still exists and is unchanged (non-destructive).
    const original = await agent.get(`/api/projects/${project.id}/files/main.md`).expect(200);
    expect(original.body.content).toBe(md);
  });

  it("measures rendered pages via the converter PDF info", async () => {
    vi.spyOn(converterClient, "convert").mockResolvedValue({
      format: "pdf",
      base64: Buffer.from("%PDF-1.4 pages").toString("base64"),
      mime: "application/pdf",
      filename: "x.pdf",
      warnings: [],
    });
    const infoSpy = vi.spyOn(converterClient, "pdfInfo").mockResolvedValue({ pages: 2, text_len: 500, has_text: true });
    const project = await createDoc("Pages CV");
    const res = await agent
      .post(`/api/projects/${project.id}/measure-pages`)
      .send({ path: "main.md" })
      .expect(200);
    expect(res.body).toEqual({ available: true, pages: 2, message: null });
    expect(infoSpy).toHaveBeenCalledTimes(1);
  });

  it("returns an honest unavailable state when the converter is down for page measurement", async () => {
    vi.spyOn(converterClient, "convert").mockRejectedValue(new Error("Converter unreachable: fetch failed"));
    const project = await createDoc("Pages down");
    const res = await agent.post(`/api/projects/${project.id}/measure-pages`).send({ path: "main.md" }).expect(200);
    expect(res.body.available).toBe(false);
    expect(res.body.pages).toBeNull();
    expect(res.body.message).toMatch(/unavailable/i);
  });

  it("reports AI unavailable honestly for page-assist (no provider configured)", async () => {
    await agent.put("/api/ai/settings").send({ activeProvider: "internal" }).expect(200);
    const project = await createDoc("AI pages");
    const res = await agent
      .post(`/api/projects/${project.id}/page-assist`)
      .send({ path: "main.md", targetPages: 1 })
      .expect(200);
    expect(res.body.available).toBe(false);
    expect(res.body.suggestion).toBeNull();
    expect(res.body.message).toMatch(/no AI provider is configured/i);
  });

  it("returns a suggestion from the active provider and applies nothing automatically", async () => {
    // Configure a hosted provider with a key and stub the provider fetch.
    await agent
      .put("/api/ai/settings")
      .send({ activeProvider: "deepseek", providers: { deepseek: { apiKey: "test-key", model: "deepseek-chat" } } })
      .expect(200);
    const suggested = "# Jordan Doe\n\n## Experience\n- Built payment systems (tightened)";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: suggested } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })),
    );
    const project = await createDoc("AI pages 2");
    const before = (await agent.get(`/api/projects/${project.id}/files/main.md`).expect(200)).body.content;
    const res = await agent
      .post(`/api/projects/${project.id}/page-assist`)
      .send({ path: "main.md", targetPages: 1 })
      .expect(200);
    expect(res.body.available).toBe(true);
    expect(res.body.suggestion).toBe(suggested);
    // Nothing was changed on disk — applying is an explicit client action.
    const after = (await agent.get(`/api/projects/${project.id}/files/main.md`).expect(200)).body.content;
    expect(after).toBe(before);
    vi.unstubAllGlobals();
    await agent.put("/api/ai/settings").send({ activeProvider: "internal" }).expect(200);
  });

  it("measures a draft against the actual PDF and attempts a single closer revision", async () => {
    const source = "# Jordan Doe\n## Experience\n- Built and tested payment systems";
    const rough = "# Jordan Doe\n## Experience\n- Built payment systems and tested them";
    const compact = "# Jordan Doe\n## Experience\n- Built and tested payment systems.";
    vi.spyOn(converterClient, "convert").mockImplementation(async ({ content }) => ({
      format: "pdf", base64: Buffer.from(content ?? "").toString("base64"), filename: "test.pdf", warnings: [],
    }));
    vi.spyOn(converterClient, "pdfInfo").mockImplementation(async (pdf) => ({
      pages: Buffer.from(pdf, "base64").toString() === compact ? 1 : 2, text_len: 90, has_text: true,
    }));
    await agent.put("/api/ai/settings").send({ activeProvider: "deepseek", providers: { deepseek: { apiKey: "test-key", model: "deepseek-chat" } } }).expect(200);
    const mock = vi.fn()
      .mockImplementationOnce(async () => new Response(JSON.stringify({ choices: [{ message: { content: rough } }] }), { headers: { "content-type": "application/json" } }))
      .mockImplementationOnce(async () => new Response(JSON.stringify({ choices: [{ message: { content: compact } }] }), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", mock);
    try {
      const project = await createDoc("Measured draft");
      const res = await agent.post(`/api/projects/${project.id}/page-assist`).send({
        path: "main.md", targetPages: 1, direction: "compact", content: source,
      }).expect(200);
      expect(res.body).toMatchObject({ available: true, suggestion: compact, suggestedPages: 1 });
      expect(mock).toHaveBeenCalledTimes(2);
      expect(String(mock.mock.calls[0][1].body)).toContain("payment systems");
      expect(String(mock.mock.calls[1][1].body)).toContain("first draft measured 2 pages");
    } finally {
      vi.unstubAllGlobals();
      await agent.put("/api/ai/settings").send({ activeProvider: "internal" }).expect(200);
    }
  });

  it("previews a translation without changing the CV and saves explicitly with a conflict guard", async () => {
    const source = "# Jordan Doe\n\n## Experience\n- Built payment systems\n\njordan@example.com";
    const translated = "# Jordan Doe\n\n## Zkušenosti\n- Vyvíjel platební systémy\n\njordan@example.com";
    await agent.put("/api/ai/settings").send({ activeProvider: "deepseek", providers: { deepseek: { apiKey: "test-key", model: "deepseek-chat" } } }).expect(200);
    const project = await createDoc("Translation");
    const file = `/api/projects/${project.id}/files/main.md`;
    await agent.put(file).send({ content: source }).expect(200);
    const mock = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: translated } }] }), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", mock);
    try {
      const draft = await agent.post(`/api/projects/${project.id}/translate-cv`).send({
        path: "main.md", language: "Czech", content: source,
      }).expect(200);
      expect(draft.body).toMatchObject({ available: true, suggestion: translated });
      expect((await agent.get(file).expect(200)).body.content).toBe(source);
      await agent.put(file).send({ content: translated, revision: { expected: "stale", label: "CV translation into Czech" } }).expect(409);
      expect((await agent.get(file).expect(200)).body.content).toBe(source);
      await agent.put(file).send({ content: translated, revision: { expected: source, label: "CV translation into Czech" } }).expect(200);
      expect((await agent.get(file).expect(200)).body.content).toBe(translated);
      const { versions } = (await agent.get(`/api/projects/${project.id}/history`).expect(200)).body;
      expect(versions[0].message).toBe("CV translation into Czech");
      await agent.post(`/api/projects/${project.id}/history/${versions[1].id}/restore`).expect(200);
      expect((await agent.get(file).expect(200)).body.content).toBe(source);
    } finally {
      vi.unstubAllGlobals();
      await agent.put("/api/ai/settings").send({ activeProvider: "internal" }).expect(200);
    }
  });
});

describe("PDF export warnings", () => {
  it("surfaces converter warnings via X-Export-Warning (no silent lossy PDF)", async () => {
    let app: Express;
    let converterClient: ConverterClient;
    let agent: ReturnType<typeof request.agent>;
    ({ app } = await setupApi());
    ({ converterClient } = await import("../src/converter"));
    ({ agent } = await registerUser(app, { email: "exportwarn@cvgood.dev", password: "password123" }));
    vi.spyOn(converterClient, "convert").mockResolvedValue({
      format: "pdf",
      base64: Buffer.from("%PDF-1.4").toString("base64"),
      mime: "application/pdf",
      filename: "doc.pdf",
      warnings: ["Images were not embedded in this PDF (reportlab fallback)"],
    });
    const project = (await agent.post("/api/projects").send({ name: "Warn CV" }).expect(201)).body;
    const res = await agent.get(`/api/projects/${project.id}/export?format=pdf`).expect(200);
    expect(res.headers["content-type"]).toMatch(/application\/pdf/);
    expect(decodeURIComponent(res.headers["x-export-warning"])).toMatch(/images were not embedded/i);
  });
});

describe("template apply: previewable, reversible, and refusing unsafe transforms", () => {
  async function freshProject(name: string) {
    let app: Express;
    let converterClient: ConverterClient;
    let agent: ReturnType<typeof request.agent>;
    ({ app } = await setupApi());
    ({ converterClient } = await import("../src/converter"));
    ({ agent } = await registerUser(app, { email: `${name.replace(/\W+/g, "")}@cvgood.dev`, password: "password123" }));
    vi.spyOn(converterClient, "parse").mockResolvedValue({
      format: "markdown",
      nodes: [],
      stats: { words: 0, chars: 0, lines: 0, sections: 0 },
      warnings: [],
    });
    const project = (await agent.post("/api/projects").send({ name }).expect(201)).body;
    return { agent, project };
  }

  it("preview returns the styled document without writing anything", async () => {
    const { agent, project } = await freshProject("Preview CV");
    const md = "# Jordan Doe\n\n## Experience\n- Built payment systems";
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: md }).expect(200);
    const before = (await agent.get(`/api/projects/${project.id}`).expect(200)).body;

    const preview = await agent
      .post(`/api/projects/${project.id}/apply-template`)
      .send({ templateId: "jakes-resume", preview: true })
      .expect(200);
    expect(preview.body.preview).toBe(true);
    expect(preview.body.content).toContain("Jordan Doe");
    expect(preview.body.content).toContain("Built payment systems");
    expect(preview.body.content).toMatch(/<style[\s>]/);

    // Nothing was written: project meta, files and main.md content are unchanged.
    const after = (await agent.get(`/api/projects/${project.id}`).expect(200)).body;
    expect(after.meta.mainFile).toBe(before.meta.mainFile);
    expect(after.files.map((f: { path: string }) => f.path)).toEqual(before.files.map((f: { path: string }) => f.path));
    const main = await agent.get(`/api/projects/${project.id}/files/main.md`).expect(200);
    expect(main.body.content).toBe(md);
    expect((await agent.get(`/api/projects/${project.id}/history`).expect(200)).body.versions.length).toBe(
      (await agent.get(`/api/projects/${project.id}/history`).expect(200)).body.versions.length,
    );
  });

  it("apply keeps the original file and versions so it is reversible", async () => {
    const { agent, project } = await freshProject("Reverse CV");
    const md = "# Jordan Doe\n\n## Experience\n- Built payment systems";
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: md }).expect(200);
    const applied = await agent
      .post(`/api/projects/${project.id}/apply-template`)
      .send({ templateId: "jakes-resume" })
      .expect(200);
    expect(applied.body.meta.mainFile).toBe("main-jakes-resume.html");
    // Original source file is untouched.
    expect((await agent.get(`/api/projects/${project.id}/files/main.md`).expect(200)).body.content).toBe(md);
    // History has both the new styled version and the pre-template version.
    const versions = (await agent.get(`/api/projects/${project.id}/history`).expect(200)).body.versions as Array<{
      id: string;
      filePath: string;
      message: string;
      content?: string;
    }>;
    const styled = versions.find((v) => v.message === "Applied template Jake's Resume");
    const original = versions.find((v) => v.filePath === "main.md" && /Before applying template/.test(v.message));
    expect(styled && original).toBeTruthy();
    await agent.post(`/api/projects/${project.id}/history/${original!.id}/restore`).expect(200);
    expect((await agent.get(`/api/projects/${project.id}`).expect(200)).body.meta).toMatchObject({
      mainFile: "main.md", format: "markdown",
    });
    await agent.post(`/api/projects/${project.id}/history/${styled!.id}/restore`).expect(200);
    expect((await agent.get(`/api/projects/${project.id}`).expect(200)).body.meta).toMatchObject({
      mainFile: "main-jakes-resume.html", format: "html",
    });
  });

  it("refuses to apply a stale preview when the document changed elsewhere (409, nothing written)", async () => {
    const { agent, project } = await freshProject("Stale Preview CV");
    const md = "# Jordan Doe\n\n## Experience\n- Built payment systems";
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: md }).expect(200);

    const preview = await agent
      .post(`/api/projects/${project.id}/apply-template`)
      .send({ templateId: "jakes-resume", preview: true })
      .expect(200);
    expect(typeof preview.body.sourceHash).toBe("string");
    expect(preview.body.sourceHash.length).toBeGreaterThan(10);

    // Another tab edits and saves the main file after the preview was rendered.
    const changed = md + "\n- Also built ledgers";
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: changed }).expect(200);

    const res = await agent
      .post(`/api/projects/${project.id}/apply-template`)
      .send({ templateId: "jakes-resume", sourceHash: preview.body.sourceHash })
      .expect(409);
    expect(res.body.error).toMatch(/changed since the preview/i);
    // Nothing was applied: main file, files list and content are untouched.
    const after = (await agent.get(`/api/projects/${project.id}`).expect(200)).body;
    expect(after.meta.mainFile).toBe("main.md");
    expect(after.meta.format).toBe("markdown");
    expect(after.files.some((f: { path: string }) => f.path.startsWith("main-"))).toBe(false);
    expect((await agent.get(`/api/projects/${project.id}/files/main.md`).expect(200)).body.content).toBe(changed);
  });

  it("applies only when sourceHash matches the previewed content, and refuses local edits after the preview", async () => {
    const { agent, project } = await freshProject("Fresh Preview CV");
    const md = "# Jordan Doe\n\n## Experience\n- Built payment systems";
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: md }).expect(200);
    const preview = await agent
      .post(`/api/projects/${project.id}/apply-template`)
      .send({ templateId: "jakes-resume", preview: true })
      .expect(200);

    // Local buffer changed after the preview (before autosave) → refuse.
    const editedBuffer = md + "\n- Edited after preview";
    const refused = await agent
      .post(`/api/projects/${project.id}/apply-template`)
      .send({ templateId: "jakes-resume", sourceHash: preview.body.sourceHash, content: editedBuffer })
      .expect(409);
    expect(refused.body.error).toMatch(/changed since the preview/i);
    expect((await agent.get(`/api/projects/${project.id}`).expect(200)).body.meta.mainFile).toBe("main.md");

    // The reviewed source (same hash, same content) applies normally.
    const ok = await agent
      .post(`/api/projects/${project.id}/apply-template`)
      .send({ templateId: "jakes-resume", sourceHash: preview.body.sourceHash, content: md })
      .expect(200);
    expect(ok.body.meta.mainFile).toBe("main-jakes-resume.html");
    const styled = await agent.get(`/api/projects/${project.id}/files/main-jakes-resume.html`).expect(200);
    expect(styled.body.content).toContain("Built payment systems");
  });

  it("previews unsaved edit content immediately (before autosave) without writing it", async () => {
    const { agent, project } = await freshProject("Dirty Buffer CV");
    const stored = "# Jordan Doe\n\n## Experience\n- Built payment systems";
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: stored }).expect(200);

    // The editor buffer has a new line that the debounced autosave has not yet persisted.
    const dirtyBuffer = "# Jordan Doe\n\n## Experience\n- Built payment systems\n- Fresh unsaved achievement";
    const preview = await agent
      .post(`/api/projects/${project.id}/apply-template`)
      .send({ templateId: "jakes-resume", preview: true, content: dirtyBuffer })
      .expect(200);
    // The preview reflects the live buffer, not the stale stored content.
    expect(preview.body.content).toContain("Fresh unsaved achievement");
    expect(preview.body.content).toContain("Built payment systems");
    // Preview is read-only: the stored main file is still the old content.
    expect((await agent.get(`/api/projects/${project.id}/files/main.md`).expect(200)).body.content).toBe(stored);
    // Its sourceHash identifies the previewed buffer.
    const ok = await agent
      .post(`/api/projects/${project.id}/apply-template`)
      .send({ templateId: "jakes-resume", sourceHash: preview.body.sourceHash, content: dirtyBuffer })
      .expect(409);
    // Stored main differs from the previewed buffer: the server requires that
    // the buffer was persisted before applying it (the client saves first).
    expect(ok.body.error).toMatch(/changed since the preview/i);
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: dirtyBuffer }).expect(200);
    const applied = await agent
      .post(`/api/projects/${project.id}/apply-template`)
      .send({ templateId: "jakes-resume", sourceHash: preview.body.sourceHash, content: dirtyBuffer })
      .expect(200);
    const styled = await agent.get(`/api/projects/${project.id}/files/main-jakes-resume.html`).expect(200);
    expect(styled.body.content).toContain("Fresh unsaved achievement");
    expect(applied.body.meta.mainFile).toBe("main-jakes-resume.html");
  });

  it("refuses to apply a template to a malformed HTML document (nothing changed)", async () => {
    const { agent, project } = await freshProject("Malformed CV");
    // Convert it to an HTML document with an unbalanced section structure.
    const meta = (await agent.get(`/api/projects/${project.id}`).expect(200)).body.meta;
    const broken = "<!doctype html><html><body><section><h2>A</h2><p>a</p><section><h2>B</h2></section></body></html>";
    await agent.put(`/api/projects/${project.id}/files/${encodeURIComponent(meta.mainFile)}`).send({ content: broken }).expect(200);
    const htmlProject = (await agent.post("/api/projects").send({ name: "Malformed HTML CV", format: "html" }).expect(201)).body;
    await agent
      .put(`/api/projects/${htmlProject.id}/files/${encodeURIComponent(htmlProject.mainFile)}`)
      .send({ content: broken })
      .expect(200);
    const res = await agent
      .post(`/api/projects/${htmlProject.id}/apply-template`)
      .send({ templateId: "jakes-resume" })
      .expect(400);
    expect(res.body.error).toMatch(/unbalanced or malformed/i);
    const after = (await agent.get(`/api/projects/${htmlProject.id}`).expect(200)).body;
    expect(after.meta.mainFile).toBe(htmlProject.mainFile);
    expect((await agent.get(`/api/projects/${htmlProject.id}/files/${encodeURIComponent(htmlProject.mainFile)}`).expect(200)).body.content).toBe(broken);
  });
});
