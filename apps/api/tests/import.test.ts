import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { ConverterClient } from "../src/converter";
import { registerUser, setupApi } from "./helpers";

const CV_TEXT = [
  "Arseny Sigarev",
  "",
  "Objective",
  "To obtain a position in an IT company.",
  "",
  "Work Experience",
  "AonCEEa.s. Prague",
  "Senior fullstack developer",
].join("\n");

const CV_MD = [
  "# Arseny Sigarev",
  "",
  "## Objective",
  "To obtain a position in an IT company.",
  "",
  "## Work Experience",
  "AonCEEa.s. Prague",
  "Senior fullstack developer",
].join("\n");

describe("PDF import (extract -> structured markdown)", () => {
  let app: Express;
  let converterClient: ConverterClient;
  let agent: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    ({ app } = await setupApi());
    ({ converterClient } = await import("../src/converter"));
    ({ agent } = await registerUser(app, { email: "pdfimp@cvgood.dev", password: "password123" }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("extracts, structures and stores PDF text as markdown with headings", async () => {
    const extractSpy = vi
      .spyOn(converterClient, "extractText")
      .mockResolvedValue({ text: CV_TEXT, warnings: [] });
    const structureSpy = vi
      .spyOn(converterClient, "textToMarkdown")
      .mockResolvedValue({ content: CV_MD, warnings: [] });
    const tagsSpy = vi.spyOn(converterClient, "tags").mockResolvedValue({ tags: ["developer", "fullstack"] });
    vi.spyOn(converterClient, "parse").mockResolvedValue({
      format: "markdown",
      nodes: [
        {
          id: "0:1:root",
          kind: "root",
          title: "Document",
          level: 0,
          filePath: "main.md",
          startLine: 1,
          endLine: 8,
          children: [
            { id: "1:1:arseny-sigarev", kind: "h1", title: "Arseny Sigarev", level: 1, filePath: "main.md", startLine: 1, endLine: 8, children: [] },
          ],
        },
      ],
      stats: { words: 40, chars: 300, lines: 8, sections: 1 },
      warnings: [],
    });

    const project = (await agent.post("/api/projects").send({ name: "CV Import" }).expect(201)).body;
    const res = await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("file", Buffer.from("%PDF-1.4 fake pdf bytes"), "arseny.pdf")
      .field("targetFormat", "markdown")
      .expect(201);

    expect(extractSpy).toHaveBeenCalledTimes(1);
    expect(structureSpy).toHaveBeenCalledWith(CV_TEXT);
    // Automatic tagging ran and the tags were persisted on the project meta.
    expect(tagsSpy).toHaveBeenCalled();
    expect(res.body.meta.tags).toEqual(["developer", "fullstack"]);
    const files = res.body.files as Array<{ path: string }>;
    expect(files.some((f) => f.path.endsWith(".md"))).toBe(true);
    // The imported file becomes the main document when the template is untouched.
    expect(res.body.meta.mainFile).toBe("arseny.md");

    const file = await agent.get(`/api/projects/${project.id}/files/arseny.md`).expect(200);
    expect(file.body.content).toContain("## Objective");
    expect(file.body.content).toContain("## Work Experience");
  });

  it("keeps link targets (label + URI) in the stored markdown and preserves the original PDF", async () => {
    // Extraction of an independent PDF surfaces each link target next to its
    // label (the URI is not extractable text on its own). The import must not
    // drop those targets while structuring, and the original bytes must stay.
    const extracted = [
      "Jordan Example",
      "Portfolio: My Portfolio (https://jordan.example.com/work)",
      "Email: Send me a message (jordan@example.com)",
      "EXPERIENCE",
      "Wrote a popular library (https://github.com/jordan/micro-lib) used by many teams.",
      "SKILLS",
      "See skills page (https://jordan.example.com/skills?x=1) for details.",
    ].join("\n");
    const structured = [
      "# Jordan Example",
      "",
      "- Portfolio: My Portfolio (https://jordan.example.com/work)",
      "- Email: Send me a message (jordan@example.com)",
      "",
      "## Experience",
      "- Wrote a popular library (https://github.com/jordan/micro-lib) used by many teams.",
      "",
      "## Skills",
      "- See skills page (https://jordan.example.com/skills?x=1) for details.",
    ].join("\n");
    const extractSpy = vi
      .spyOn(converterClient, "extractText")
      .mockResolvedValue({ text: extracted, warnings: [] });
    const structureSpy = vi
      .spyOn(converterClient, "textToMarkdown")
      .mockResolvedValue({ content: structured, warnings: [] });
    vi.spyOn(converterClient, "tags").mockResolvedValue({ tags: [] });
    vi.spyOn(converterClient, "parse").mockResolvedValue({
      format: "markdown",
      nodes: [],
      stats: { words: 0, chars: 0, lines: 0, sections: 0 },
      warnings: [],
    });

    const pdfBytes = Buffer.from("%PDF-1.4 independent pdf bytes");
    const project = (await agent.post("/api/projects").send({ name: "Link Import" }).expect(201)).body;
    const res = await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("file", pdfBytes, "jordan.pdf")
      .field("targetFormat", "markdown")
      .expect(201);

    expect(extractSpy).toHaveBeenCalledTimes(1);
    // The heuristic structurer receives the link-surfaced text unchanged.
    expect(structureSpy).toHaveBeenCalledWith(extracted);
    const file = await agent.get(`/api/projects/${project.id}/files/jordan.md`).expect(200);
    for (const uri of [
      "https://jordan.example.com/work",
      "jordan@example.com",
      "https://github.com/jordan/micro-lib",
      "https://jordan.example.com/skills?x=1",
    ]) {
      expect(file.body.content).toContain(uri);
    }
    expect(file.body.content).toContain("My Portfolio (https://jordan.example.com/work)");
    expect(file.body.content).toContain("popular library (https://github.com/jordan/micro-lib)");
    // The original PDF is kept in originals/ so the source stays untouched.
    const originals = (res.body.files as Array<{ path: string }>).filter((f) => f.path.startsWith("originals/"));
    expect(originals.some((f) => f.path.endsWith("jordan.pdf"))).toBe(true);
  });

  it("converts the structured markdown to the requested target format", async () => {
    vi.spyOn(converterClient, "extractText").mockResolvedValue({ text: CV_TEXT, warnings: [] });
    vi.spyOn(converterClient, "textToMarkdown").mockResolvedValue({ content: CV_MD, warnings: [] });
    const convertSpy = vi
      .spyOn(converterClient, "convert")
      .mockResolvedValue({ format: "latex", content: "\\section{Objective}", warnings: [] });
    vi.spyOn(converterClient, "parse").mockResolvedValue({
      format: "latex",
      nodes: [],
      stats: { words: 0, chars: 0, lines: 0, sections: 0 },
      warnings: [],
    });

    const project = (await agent.post("/api/projects").send({ name: "CV LaTeX" }).expect(201)).body;
    await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("file", Buffer.from("%PDF-1.4 fake"), "cv.pdf")
      .field("targetFormat", "latex")
      .expect(201);

    expect(convertSpy).toHaveBeenCalledWith(expect.objectContaining({ from: "markdown", to: "latex" }));
  });

  it("removes the untouched creation template when an import adopts the main file", async () => {
    const project = (await agent.post("/api/projects").send({ name: "Clean Import" }).expect(201)).body;
    // Every new project starts with a template main.md placeholder.
    const before = (await agent.get(`/api/projects/${project.id}`).expect(200)).body;
    expect(before.files.some((f: { path: string }) => f.path === "main.md")).toBe(true);

    await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("file", Buffer.from("# Hi\n\nIntro.\n"), "hi.md")
      .expect(201);

    const after = (await agent.get(`/api/projects/${project.id}`).expect(200)).body;
    expect(after.meta.mainFile).toBe("hi.md");
    // The unused placeholder template is gone — no confusing leftover main.md.
    expect(after.files.some((f: { path: string }) => f.path === "main.md")).toBe(false);
  });

  it("keeps an edited main file when importing into an existing project", async () => {
    const project = (await agent.post("/api/projects").send({ name: "Edited Main" }).expect(201)).body;
    // The user wrote their own content into main.md — it is not a template.
    await agent
      .put(`/api/projects/${project.id}/files/main.md`)
      .send({ content: "# My real document\n\nCustom content.\n" })
      .expect(200);

    await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("file", Buffer.from("# Extra\n"), "extra.md")
      .expect(201);

    const after = (await agent.get(`/api/projects/${project.id}`).expect(200)).body;
    // The edited main.md is kept as the main document; the import is a side file.
    expect(after.meta.mainFile).toBe("main.md");
    expect(after.files.some((f: { path: string }) => f.path === "extra.md")).toBe(true);
  });
});
