import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { registerUser, setupApi } from "./helpers";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

describe("images in documents", () => {
  let app: Express;
  let agent: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    ({ app } = await setupApi());
    ({ agent } = await registerUser(app, { email: "img@cvgood.dev", password: "password123" }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uploads an image, lists it and serves it raw (JSON GET is refused)", async () => {
    const project = (await agent.post("/api/projects").send({ name: "With Images" }).expect(201)).body;

    const upload = await agent
      .post(`/api/projects/${project.id}/files/upload`)
      .attach("file", PNG, "photo.png")
      .expect(201);
    expect(upload.body.file.path).toBe("assets/photo.png");

    const files = (await agent.get(`/api/projects/${project.id}`).expect(200)).body.files as Array<{ path: string }>;
    expect(files.some((f) => f.path === "assets/photo.png")).toBe(true);

    // Binary is served from the /raw endpoint with the right content type…
    const raw = await agent.get(`/api/projects/${project.id}/files/assets/photo.png/raw`).expect(200);
    expect(raw.headers["content-type"]).toContain("image/png");
    expect(Buffer.compare(Buffer.isBuffer(raw.body) ? raw.body : Buffer.from(raw.body), PNG)).toBe(0);
    // …and refused on the JSON endpoint.
    await agent.get(`/api/projects/${project.id}/files/assets/photo.png`).expect(415);

    // Non-image raw requests are rejected.
    await agent.get(`/api/projects/${project.id}/files/main.md/raw`).expect(400);
  });

  it("rejects non-image uploads", async () => {
    const project = (await agent.post("/api/projects").send({ name: "No Binaries" }).expect(201)).body;
    await agent
      .post(`/api/projects/${project.id}/files/upload`)
      .attach("file", Buffer.from("not an image"), "notes.txt")
      .expect(400);
  });

  it("overwrites an existing asset in place (the in-app image editor)", async () => {
    const project = (await agent.post("/api/projects").send({ name: "Edit Pics" }).expect(201)).body;
    await agent.post(`/api/projects/${project.id}/files/upload`).attach("file", PNG, "photo.png").expect(201);

    // New bytes (same path — document references keep working).
    const edited = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9, 9]);
    const res = await agent
      .post(`/api/projects/${project.id}/files/assets/photo.png/overwrite`)
      .attach("file", edited, "photo.png")
      .expect(200);
    expect(res.body).toMatchObject({ ok: true, path: "assets/photo.png" });

    const raw = await agent.get(`/api/projects/${project.id}/files/assets/photo.png/raw`).expect(200);
    expect(Buffer.compare(Buffer.isBuffer(raw.body) ? raw.body : Buffer.from(raw.body), edited)).toBe(0);

    // Overwriting a missing file or a non-binary file is rejected.
    await agent
      .post(`/api/projects/${project.id}/files/assets/gone.png/overwrite`)
      .attach("file", edited, "gone.png")
      .expect(404);
    await agent
      .post(`/api/projects/${project.id}/files/main.md/overwrite`)
      .attach("file", edited, "main.md")
      .expect(400);
  });

  it("imports a document together with its images in one upload", async () => {
    const project = (await agent.post("/api/projects").send({ name: "Doc + Pics" }).expect(201)).body;
    const md = Buffer.from("# Hello\n\n![Logo](assets/logo.png)\n", "utf8");

    const res = await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("files", md, "about.md")
      .attach("files", PNG, "logo.png")
      .expect(201);

    const paths = (res.body.files as Array<{ path: string }>).map((f) => f.path);
    expect(paths).toContain("about.md");
    expect(paths).toContain("assets/logo.png");
    // The document becomes the main file even though the image was stored first.
    expect(res.body.meta.mainFile).toBe("about.md");
    // The referenced image is retrievable.
    await agent.get(`/api/projects/${project.id}/files/assets/logo.png/raw`).expect(200);
  });

  it("inlines local images into HTML/PDF exports (data URIs), keeps refs for LaTeX/Markdown", async () => {
    const { converterClient } = await import("../src/converter");
    const convertSpy = vi
      .spyOn(converterClient, "convert")
      .mockResolvedValue({ format: "html", content: "<html><body>ok</body></html>", warnings: [] });

    const project = (await agent.post("/api/projects").send({ name: "Inline Pics" }).expect(201)).body;
    await agent
      .put(`/api/projects/${project.id}/files/main.md`)
      .send({ content: "# CV\n\n![Logo](assets/logo.png)\n" })
      .expect(200);
    await agent
      .post(`/api/projects/${project.id}/files/upload`)
      .attach("file", PNG, "logo.png")
      .expect(201);

    // HTML export: the image becomes a data URI before conversion.
    await agent.get(`/api/projects/${project.id}/export?format=html`).expect(200);
    expect(convertSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: expect.stringContaining("data:image/png;base64,") }),
    );

    // PDF export: same inlining so the converter sees a self-contained source.
    await agent.get(`/api/projects/${project.id}/export?format=pdf`).expect(200);
    expect(convertSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: expect.stringContaining("data:image/png;base64,") }),
    );

    // LaTeX export keeps the dependency reference (it travels with the ZIP).
    await agent.get(`/api/projects/${project.id}/export?format=latex`).expect(200);
    expect(convertSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: expect.stringContaining("assets/logo.png") }),
    );

    // Markdown export sends the file as-is — relative reference preserved.
    const md = await agent.get(`/api/projects/${project.id}/export?format=md`).expect(200);
    expect(md.text).toContain("assets/logo.png");
    expect(md.text).not.toContain("data:image");
  });

  it("keeps the original PDF as part of the project after extraction", async () => {
    const { converterClient } = await import("../src/converter");
    vi.spyOn(converterClient, "extractText").mockResolvedValue({ text: "Arseny Sigarev\nObjective\n", warnings: [] });
    vi.spyOn(converterClient, "textToMarkdown").mockResolvedValue({
      content: "# Arseny Sigarev\n\n## Objective\n",
      warnings: [],
    });
    vi.spyOn(converterClient, "parse").mockResolvedValue({
      format: "markdown",
      nodes: [],
      stats: { words: 0, chars: 0, lines: 0, sections: 0 },
      warnings: [],
    });

    const project = (await agent.post("/api/projects").send({ name: "Keep Original" }).expect(201)).body;
    const pdfBytes = Buffer.from("%PDF-1.4 fake pdf bytes");
    await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("file", pdfBytes, "arseny.pdf")
      .expect(201);

    // The extracted markdown is the working main file…
    const detail = (await agent.get(`/api/projects/${project.id}`).expect(200)).body;
    expect(detail.meta.mainFile).toBe("arseny.md");
    // …and the original PDF is preserved in the project.
    const paths = (detail.files as Array<{ path: string }>).map((f) => f.path);
    expect(paths).toContain("originals/arseny.pdf");

    // The original bytes are retrievable via /raw (application/pdf)…
    const raw = await agent.get(`/api/projects/${project.id}/files/originals/arseny.pdf/raw`).expect(200);
    expect(raw.headers["content-type"]).toContain("application/pdf");
    expect(Buffer.compare(Buffer.isBuffer(raw.body) ? raw.body : Buffer.from(raw.body), pdfBytes)).toBe(0);
    // …and refused on the JSON endpoint.
    await agent.get(`/api/projects/${project.id}/files/originals/arseny.pdf`).expect(415);
  });

  it("keeps the original source text when an import is converted (no copy for same-format)", async () => {
    const { converterClient } = await import("../src/converter");
    vi.spyOn(converterClient, "convert").mockResolvedValue({ format: "latex", content: "\\section{Hi}", warnings: [] });
    vi.spyOn(converterClient, "parse").mockResolvedValue({
      format: "latex",
      nodes: [],
      stats: { words: 0, chars: 0, lines: 0, sections: 0 },
      warnings: [],
    });

    const project = (await agent.post("/api/projects").send({ name: "Converted Source" }).expect(201)).body;
    const mdBytes = Buffer.from("# Hi\n");
    await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("file", mdBytes, "intro.md")
      .field("targetFormat", "latex")
      .expect(201);

    const paths = ((await agent.get(`/api/projects/${project.id}`).expect(200)).body.files as Array<{ path: string }>).map(
      (f) => f.path,
    );
    // The converted document is the working file, the original is kept too.
    expect(paths).toContain("intro.tex");
    expect(paths).toContain("originals/intro.md");

    // Same-format import stores the file byte-identical — no originals copy.
    const same = (await agent.post("/api/projects").send({ name: "Same Format" }).expect(201)).body;
    await agent.post(`/api/projects/${same.id}/import`).attach("file", Buffer.from("# Hi\n"), "hi.md").expect(201);
    const samePaths = ((await agent.get(`/api/projects/${same.id}`).expect(200)).body.files as Array<{ path: string }>).map(
      (f) => f.path,
    );
    expect(samePaths).toContain("hi.md");
    expect(samePaths.filter((p) => p.startsWith("originals/"))).toHaveLength(0);
  });
});
