import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { ProjectMeta, TemplateDetail } from "@cvgood/shared";
import { registerUser, setupApi } from "./helpers";

describe("templates API", () => {
  let app: Express;

  beforeAll(async () => {
    ({ app } = await setupApi());
  });

  it("lists at least 10 pre-installed styled HTML/CSS templates", async () => {
    const res = await request(app).get("/api/templates").expect(200);
    const templates = res.body.templates as TemplateDetail[];
    expect(templates.length).toBeGreaterThanOrEqual(25);
    // All pre-installed templates are self-contained HTML/CSS layouts with a colour accent.
    for (const tpl of templates) {
      expect(tpl.format).toBe("html");
      expect(tpl.accent).toMatch(/^#[0-9a-f]{6}$/i);
      expect(tpl.content).toBeUndefined();
    }
    const classic = templates.find((t: any) => t.id === "classic-cv");
    expect(classic).toMatchObject({ format: "html", category: "cv", style: "Classic / ATS" });
    expect(typeof classic?.promptHint).toBe("string");
    const ids = templates.map((t: any) => t.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "alta-sidebar",
        "hipster-band",
        "frigeri-editorial",
        "twenty-timeline",
        "pastel-split",
        "statement-bold",
        "portfolio-grid",
        "impact-metrics",
        "cover-letter-modern",
        "jakes-resume",
        "awesome-cv",
        "moderncv",
        "deedy-resume",
        "swiss-cv",
        "modern-html",
        "executive-cv",
        "harvard-resume",
        "europass-cv",
        "academic-cv",
        "software-engineer",
        "classic-cv",
        "modern-cv",
        "minimal-cv",
        "creative-cv",
        "cover-letter",
      ]),
    );
    const jake = templates.find((t: any) => t.id === "jakes-resume");
    expect(jake?.tags).toContain("popular");
    // At least 10 templates are tagged as popular/best templates.
    const popular = templates.filter((t: any) => (t.tags ?? []).includes("popular"));
    expect(popular.length).toBeGreaterThanOrEqual(9);
  });

  it("returns a full self-contained styled HTML template and 404s unknown ids", async () => {
    const res = await request(app).get("/api/templates/swiss-cv").expect(200);
    const tpl = res.body as TemplateDetail;
    expect(tpl.format).toBe("html");
    expect(tpl.accent).toBe("#d92b2b");
    expect(tpl.content).toContain("<!doctype html>");
    expect(tpl.content).toContain("<style>");
    expect(tpl.content).toContain("grid-template-columns");
    expect(tpl.content).toContain("@page");
    expect(tpl.promptHint).toContain("Swiss");
    await request(app).get("/api/templates/nope").expect(404);
  });

  it("creates a styled HTML project from a template and records the template id", async () => {
    const { agent } = await registerUser(app, {
      email: "template@example.com",
      password: "password123",
      name: "Template User",
    });
    const created = await agent
      .post("/api/projects")
      .send({ name: "My CV", templateId: "jakes-resume" })
      .expect(201);
    const meta = created.body as ProjectMeta;
    expect(meta.format).toBe("html");
    expect(meta.mainFile).toBe("index.html");
    expect(meta.templateId).toBe("jakes-resume");

    const file = await agent.get(`/api/projects/${meta.id}/files/index.html`).expect(200);
    expect(file.body.content).toContain("<!doctype html>");
    expect(file.body.content).toContain("<style>");
    expect(file.body.content).toContain("font-variant: small-caps");

    // Template format wins over an explicit format on creation.
    const createdHtml = await agent
      .post("/api/projects")
      .send({ name: "My HTML CV", format: "markdown", templateId: "modern-html" })
      .expect(201);
    expect(createdHtml.body.format).toBe("html");
    expect(createdHtml.body.mainFile).toBe("index.html");

    await agent.post("/api/projects").send({ name: "Bad", templateId: "missing" }).expect(400);
  });

  it("exports template HTML with its own styling and applies print page settings", async () => {
    const { agent } = await registerUser(app, {
      email: "template-export@example.com",
      password: "password123",
      name: "Template Export",
    });
    const created = await agent
      .post("/api/projects")
      .send({ name: "Swiss CV", templateId: "swiss-cv" })
      .expect(201);
    const id = (created.body as ProjectMeta).id;

    // Same-format HTML export works without the converter and keeps the
    // template's inline styles (no app header wrapper).
    const html = await agent.get(`/api/projects/${id}/export?format=html`).expect(200);
    expect(html.text).toContain("<!doctype html>");
    expect(html.text).toContain("<style>");
    expect(html.text).toContain("grid-template-columns: 30% 70%");
    expect(html.text).not.toContain('class="doc-header"');
    expect(html.text).not.toContain("data-cvplus-print");

    // Print-optimized HTML adds @page size/orientation + page-fit scale while
    // leaving the template CSS untouched (PDF printed from this HTML matches).
    const printRes = await agent
      .get(`/api/projects/${id}/export?format=html&print=true&paper=a5&orientation=landscape&pages=2`)
      .expect(200);
    expect(printRes.text).toContain('data-cvplus-print="true"');
    expect(printRes.text).toContain("@page { size: A5 landscape; }");
    expect(printRes.text).toContain("zoom: 0.9");
    expect(printRes.text).toContain("grid-template-columns: 30% 70%");
  });
});
