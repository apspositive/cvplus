import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { ConverterClient } from "../src/converter";
import { registerUser, setupApi } from "./helpers";

const RAW_TEXT = "Arseny Sigarev\nObjective\nTo obtain a position in an IT company.\nWork Experience\nSenior developer";

const AI_MARKDOWN = [
  "# Arseny Sigarev",
  "",
  "## Objective",
  "- To obtain a position in an IT company.",
  "",
  "## Work Experience",
  "- **Senior developer**",
].join("\n");

const AI_TAGS = ["senior developer", "fullstack", "typescript"];

function jsonResponse(content: string): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content } }] }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

describe("PDF import with AI structuring and AI tags", () => {
  let app: Express;
  let converterClient: ConverterClient;
  let agent: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    ({ app } = await setupApi());
    ({ converterClient } = await import("../src/converter"));
    ({ agent } = await registerUser(app, { email: "pdfai@cvgood.dev", password: "password123" }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await agent
      .put("/api/ai/settings")
      .send({ activeProvider: "internal", providers: { deepseek: { apiKey: "" } } })
      .expect(200);
  });

  function mockMarkdownParse() {
    vi.spyOn(converterClient, "parse").mockResolvedValue({
      format: "markdown",
      nodes: [],
      stats: { words: 0, chars: 0, lines: 0, sections: 0 },
      warnings: [],
    });
  }

  async function configureDeepSeekActive() {
    await agent
      .put("/api/ai/settings")
      .send({ activeProvider: "deepseek", providers: { deepseek: { apiKey: "test-key", model: "deepseek-chat" } } })
      .expect(200);
  }

  it("structures extracted PDF text and generates tags through the active AI provider", async () => {
    await configureDeepSeekActive();
    vi.spyOn(converterClient, "extractText").mockResolvedValue({ text: RAW_TEXT, warnings: [] });
    const heuristicSpy = vi.spyOn(converterClient, "textToMarkdown").mockResolvedValue({
      content: "# Heuristic\n",
      warnings: [],
    });
    const converterTagsSpy = vi.spyOn(converterClient, "tags").mockResolvedValue({ tags: ["heuristic"] });
    mockMarkdownParse();

    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = String(init?.body ?? "");
      if (body.includes("metadata tags")) return jsonResponse(JSON.stringify(AI_TAGS));
      return jsonResponse(AI_MARKDOWN);
    });
    vi.stubGlobal("fetch", fetchMock);

    const project = (await agent.post("/api/projects").send({ name: "AI PDF" }).expect(201)).body;
    const res = await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("file", Buffer.from("%PDF-1.4 fake pdf bytes"), "arseny.pdf")
      .field("targetFormat", "markdown")
      .expect(201);

    // The AI output — not the converter heuristic — became the document.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(heuristicSpy).not.toHaveBeenCalled();
    expect(converterTagsSpy).not.toHaveBeenCalled();
    expect(res.body.meta.tags).toEqual(AI_TAGS);
    expect(res.body.meta.mainFile).toBe("arseny.md");

    const file = await agent.get(`/api/projects/${project.id}/files/arseny.md`).expect(200);
    expect(file.body.content).toBe(AI_MARKDOWN);
  });

  it("falls back to the converter when the AI provider fails", async () => {
    await configureDeepSeekActive();
    vi.spyOn(converterClient, "extractText").mockResolvedValue({ text: RAW_TEXT, warnings: [] });
    const heuristicSpy = vi.spyOn(converterClient, "textToMarkdown").mockResolvedValue({
      content: "# Fallback\n\n## Objective\n",
      warnings: [],
    });
    const converterTagsSpy = vi.spyOn(converterClient, "tags").mockResolvedValue({ tags: ["fallback"] });
    mockMarkdownParse();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );

    const project = (await agent.post("/api/projects").send({ name: "AI Fallback" }).expect(201)).body;
    const res = await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("file", Buffer.from("%PDF-1.4 fake pdf bytes"), "cv.pdf")
      .field("targetFormat", "markdown")
      .expect(201);

    expect(heuristicSpy).toHaveBeenCalledWith(RAW_TEXT);
    expect(converterTagsSpy).toHaveBeenCalled();
    expect(res.body.meta.tags).toEqual(["fallback"]);
    const file = await agent.get(`/api/projects/${project.id}/files/cv.md`).expect(200);
    expect(file.body.content).toContain("# Fallback");
  });

  it("uses the converter heuristic and tags with the offline internal provider", async () => {
    await agent.put("/api/ai/settings").send({ activeProvider: "internal" }).expect(200);
    vi.spyOn(converterClient, "extractText").mockResolvedValue({ text: RAW_TEXT, warnings: [] });
    const heuristicSpy = vi.spyOn(converterClient, "textToMarkdown").mockResolvedValue({
      content: "# Offline\n",
      warnings: [],
    });
    vi.spyOn(converterClient, "tags").mockResolvedValue({ tags: ["offline"] });
    mockMarkdownParse();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const project = (await agent.post("/api/projects").send({ name: "Offline PDF" }).expect(201)).body;
    const res = await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("file", Buffer.from("%PDF-1.4 fake pdf bytes"), "offline.pdf")
      .field("targetFormat", "markdown")
      .expect(201);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(heuristicSpy).toHaveBeenCalledWith(RAW_TEXT);
    expect(res.body.meta.tags).toEqual(["offline"]);
  });
});
