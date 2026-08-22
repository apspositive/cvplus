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
