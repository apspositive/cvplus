import { beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { ProjectMeta } from "@cvgood/shared";
import { setupApi } from "./helpers";

describe("projects API", () => {
  let app: Express;

  beforeAll(async () => {
    ({ app } = await setupApi());
  });

  it("creates a project with a template main file", async () => {
    const res = await request(app).post("/api/projects").send({ name: "My Doc", format: "markdown" }).expect(201);
    const meta = res.body as ProjectMeta;
    expect(meta.id).toBeTruthy();
    expect(meta.name).toBe("My Doc");
    expect(meta.mainFile).toBe("main.md");
    expect(meta.format).toBe("markdown");
    expect(meta.archived).toBe(false);

    // Template file exists on disk.
    const detail = await request(app).get(`/api/projects/${meta.id}`).expect(200);
    expect(detail.body.files).toHaveLength(1);
    expect(detail.body.files[0].path).toBe("main.md");

    // Structure degrades gracefully with the converter offline.
    expect(detail.body.structure.format).toBe("markdown");
    expect(detail.body.structure.nodes).toEqual([]);
    expect(detail.body.structure.warnings).toContain("converter offline");

    const file = await request(app).get(`/api/projects/${meta.id}/files/main.md`).expect(200);
    expect(file.body.content).toContain("# My Doc");
  });

  it("creates latex and html template files", async () => {
    const latex = await request(app).post("/api/projects").send({ name: "TeX", format: "latex" }).expect(201);
    expect(latex.body.mainFile).toBe("main.tex");
    const tex = await request(app).get(`/api/projects/${latex.body.id}/files/main.tex`).expect(200);
    expect(tex.body.content).toContain("\\documentclass{article}");

    const html = await request(app).post("/api/projects").send({ name: "Web", format: "html" }).expect(201);
    expect(html.body.mainFile).toBe("index.html");
    const page = await request(app).get(`/api/projects/${html.body.id}/files/index.html`).expect(200);
    expect(page.body.content).toContain("<!doctype html>");
  });

  it("exports html/latex as standalone styled documents", async () => {
    const { converterClient } = await import("../src/converter");
    const convertSpy = vi
      .spyOn(converterClient, "convert")
      .mockResolvedValue({ format: "html", content: "<!doctype html><html><body>x</body></html>", warnings: [] });

    const project = await request(app).post("/api/projects").send({ name: "Styled" }).expect(201);
    await request(app).get(`/api/projects/${project.body.id}/export?format=html`).expect(200);
    expect(convertSpy).toHaveBeenCalledWith(
      expect.objectContaining({ from: "markdown", to: "html", options: { standalone: true, theme: "dark" } }),
    );

    await request(app).get(`/api/projects/${project.body.id}/export?format=latex`).expect(200);
    expect(convertSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ from: "markdown", to: "latex", options: { standalone: true, theme: "dark" } }),
    );

    // The light theme (and the PDF theme) are forwarded to the converter.
    await request(app).get(`/api/projects/${project.body.id}/export?format=html&theme=light`).expect(200);
    expect(convertSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ options: { standalone: true, theme: "light" } }),
    );
    await request(app).get(`/api/projects/${project.body.id}/export?format=pdf&theme=light`).expect(200);
    expect(convertSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ options: { theme: "light" } }),
    );

    // The preview skins are forwarded too: white "paper" (default) + sepia.
    await request(app).get(`/api/projects/${project.body.id}/export?format=html&theme=paper`).expect(200);
    expect(convertSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ options: { standalone: true, theme: "paper" } }),
    );
    await request(app).get(`/api/projects/${project.body.id}/export?format=html&theme=sepia`).expect(200);
    expect(convertSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ options: { standalone: true, theme: "sepia" } }),
    );
    await request(app).get(`/api/projects/${project.body.id}/export?format=html&theme=color-paper`).expect(200);
    expect(convertSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ options: { standalone: true, theme: "color-paper" } }),
    );

    // Print-optimized export: paper/orientation/pages are validated + forwarded.
    await request(app)
      .get(`/api/projects/${project.body.id}/export?format=pdf&print=true&paper=a5&orientation=landscape&pages=2`)
      .expect(200);
    expect(convertSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          print: { paperSize: "a5", orientation: "landscape", pages: 2 },
        }),
      }),
    );
    // Invalid paper/pages are clamped to safe defaults.
    await request(app)
      .get(`/api/projects/${project.body.id}/export?format=html&print=true&paper=weird&pages=99`)
      .expect(200);
    expect(convertSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({ print: { paperSize: "a4", orientation: "portrait", pages: 4 } }),
      }),
    );

    vi.restoreAllMocks();
  });

  it("exports html projects as self-contained styled documents with print settings", async () => {
    const project = await request(app).post("/api/projects").send({ name: "Styled HTML", format: "html" }).expect(201);

    const plain = await request(app).get(`/api/projects/${project.body.id}/export?format=html`).expect(200);
    expect(plain.text).toContain("<!doctype html>");
    expect(plain.text).toContain("<style>");
    expect(plain.text).toContain("@page { size: A4; margin: 15mm; }");
    expect(plain.text).not.toContain("data-cvplus-print");

    const printRes = await request(app)
      .get(`/api/projects/${project.body.id}/export?format=html&print=true&paper=letter&orientation=landscape&pages=2`)
      .expect(200);
    expect(printRes.text).toContain('data-cvplus-print="true"');
    expect(printRes.text).toContain("@page { size: Letter landscape; }");
    expect(printRes.text).toContain("zoom: 0.9");
    // The document's own CSS is preserved after the injected print styles.
    expect(printRes.text).toContain("@page { size: A4; margin: 15mm; }");
  });

  it("returns styled previews for HTML, converted and offline documents", async () => {
    // HTML documents preview directly (with inline styles, no converter).
    const htmlProject = await request(app).post("/api/projects").send({ name: "HTML CV", format: "html" }).expect(201);
    const htmlPreview = await request(app).get(`/api/projects/${htmlProject.body.id}/preview`).expect(200);
    expect(htmlPreview.body.format).toBe("html");
    expect(htmlPreview.body.html).toContain("<!doctype html>");
    expect(htmlPreview.body.html).toContain("<style>");

    // Markdown/LaTeX previews convert to standalone HTML (paper theme).
    const { converterClient } = await import("../src/converter");
    const convertSpy = vi
      .spyOn(converterClient, "convert")
      .mockResolvedValue({ format: "html", content: "<!doctype html><html><body><h1>CV</h1></body></html>", warnings: [] });
    const mdProject = await request(app).post("/api/projects").send({ name: "MD CV" }).expect(201);
    const mdPreview = await request(app).get(`/api/projects/${mdProject.body.id}/preview`).expect(200);
    expect(convertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "markdown",
        to: "html",
        options: { standalone: true, theme: "paper" },
      }),
    );
    expect(mdPreview.body.html).toContain("<h1>CV</h1>");
    vi.restoreAllMocks();

    // Offline converter → locally rendered, styled fallback preview (not raw text).
    const fallback = await request(app).get(`/api/projects/${mdProject.body.id}/preview`).expect(200);
    expect(fallback.body.warning).toContain("converter offline");
    expect(fallback.body.html).toContain("<!doctype html>");
    expect(fallback.body.html).toContain("<style>");
    expect(fallback.body.html).toContain("<h1>MD CV</h1>");
    expect(fallback.body.html).toContain("<p>Start writing your document here.</p>");
    expect(fallback.body.html).not.toContain("<pre>");

    await request(app).get("/api/projects/does-not-exist/preview").expect(404);
  });

  it("lists projects sorted by updatedAt desc", async () => {
    const a = await request(app).post("/api/projects").send({ name: "First" }).expect(201);
    await new Promise((r) => setTimeout(r, 5));
    const b = await request(app).post("/api/projects").send({ name: "Second" }).expect(201);

    const list = await request(app).get("/api/projects").expect(200);
    expect(Array.isArray(list.body)).toBe(true);
    const ids = list.body.map((p: ProjectMeta) => p.id);
    expect(ids).toContain(a.body.id);
    expect(ids).toContain(b.body.id);
    // Most recently updated first.
    expect(ids.indexOf(b.body.id)).toBeLessThan(ids.indexOf(a.body.id));
  });

  it("patches name, description and archive toggle", async () => {
    const created = await request(app).post("/api/projects").send({ name: "Patchable" }).expect(201);

    const patched = await request(app)
      .patch(`/api/projects/${created.body.id}`)
      .send({ name: "Renamed", description: "A description", archived: true })
      .expect(200);
    expect(patched.body.name).toBe("Renamed");
    expect(patched.body.description).toBe("A description");
    expect(patched.body.archived).toBe(true);

    const archivedList = await request(app).get("/api/projects?archived=true").expect(200);
    expect(archivedList.body.some((p: ProjectMeta) => p.id === created.body.id)).toBe(true);

    const activeList = await request(app).get("/api/projects?archived=false").expect(200);
    expect(activeList.body.some((p: ProjectMeta) => p.id === created.body.id)).toBe(false);

    const restored = await request(app).patch(`/api/projects/${created.body.id}`).send({ archived: false }).expect(200);
    expect(restored.body.archived).toBe(false);
  });

  it("returns 404 for unknown projects", async () => {
    await request(app).get("/api/projects/does-not-exist").expect(404);
    await request(app).patch("/api/projects/does-not-exist").send({ name: "X" }).expect(404);
    await request(app).delete("/api/projects/does-not-exist").expect(404);
  });

  it("rejects invalid create payloads", async () => {
    await request(app).post("/api/projects").send({ name: "" }).expect(400);
    await request(app).post("/api/projects").send({ name: "X", format: "pdf" }).expect(400);
    await request(app).post("/api/projects").send({}).expect(400);
  });

  it("deletes a project", async () => {
    const created = await request(app).post("/api/projects").send({ name: "Doomed" }).expect(201);
    await request(app).delete(`/api/projects/${created.body.id}`).expect(200, { ok: true });
    await request(app).get(`/api/projects/${created.body.id}`).expect(404);
  });

  it("exports the project as a zip download", async () => {
    const created = await request(app).post("/api/projects").send({ name: "Export Me" }).expect(201);
    const res = await request(app).get(`/api/projects/${created.body.id}/export?format=zip`).expect(200);
    expect(res.headers["content-type"]).toContain("application/zip");
    expect(res.headers["content-disposition"]).toMatch(/attachment; filename="export-me\.zip"/);
  });
});
