import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { ParseResult } from "@cvgood/shared";
import type { ConverterClient } from "../src/converter";
import { registerUser, setupApi } from "./helpers";

const MAIN_MD = [
  "# Arseny Sigarev",
  "",
  "## Objective",
  "To code.",
  "",
  "## Work Experience",
  "Fullstack dev.",
  "",
].join("\n");

/** Structure the parser would return for MAIN_MD (h1 title + h2 sections). */
function cvParse(): ParseResult {
  return {
    format: "markdown",
    stats: { words: 10, chars: 60, lines: 8, sections: 3 },
    warnings: [],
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
          {
            id: "1:1:name",
            kind: "h1",
            title: "Arseny Sigarev",
            level: 1,
            filePath: "main.md",
            startLine: 1,
            endLine: 8,
            children: [
              { id: "2:3:objective", kind: "h2", title: "Objective", level: 2, filePath: "main.md", startLine: 3, endLine: 4, children: [] },
              { id: "2:5:experience", kind: "h2", title: "Work Experience", level: 2, filePath: "main.md", startLine: 5, endLine: 8, children: [] },
            ],
          },
        ],
      },
    ],
  };
}

describe("split documents (section pieces)", () => {
  let app: Express;
  let agent: ReturnType<typeof request.agent>;
  let converterClient: ConverterClient;

  beforeAll(async () => {
    ({ app } = await setupApi());
    ({ converterClient } = await import("../src/converter"));
    ({ agent } = await registerUser(app, { email: "split@cvgood.dev", password: "password123" }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("divides a document into section files and reports the split", async () => {
    vi.spyOn(converterClient, "parse").mockResolvedValue(cvParse());
    const project = (await agent.post("/api/projects").send({ name: "Split Me" }).expect(201)).body;
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: MAIN_MD }).expect(200);

    const res = await agent.post(`/api/projects/${project.id}/structure/split`).expect(200);
    expect(res.body.split).not.toBeNull();
    const pieces = res.body.split.pieces as string[];
    expect(pieces).toContain("sections/00-preamble.md");
    expect(pieces).toContain("sections/01-objective.md");
    expect(pieces).toContain("sections/02-work-experience.md");

    // The main file (merged view) is untouched by the split.
    const main = await agent.get(`/api/projects/${project.id}/files/main.md`).expect(200);
    expect(main.body.content).toBe(MAIN_MD);

    // Each piece holds only its own section.
    const objective = await agent.get(`/api/projects/${project.id}/files/sections/01-objective.md`).expect(200);
    expect(objective.body.content).toBe("## Objective\nTo code.\n");
    expect(objective.body.content).not.toContain("Experience");
  });

  it("re-merges the pieces into the main file when a piece is saved", async () => {
    vi.spyOn(converterClient, "parse").mockResolvedValue(cvParse());
    const project = (await agent.post("/api/projects").send({ name: "Merge On Save" }).expect(201)).body;
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: MAIN_MD }).expect(200);
    await agent.post(`/api/projects/${project.id}/structure/split`).expect(200);

    await agent
      .put(`/api/projects/${project.id}/files/sections/01-objective.md`)
      .send({ content: "## Objective\nShip more.\n" })
      .expect(200);

    const main = await agent.get(`/api/projects/${project.id}/files/main.md`).expect(200);
    expect(main.body.content).toContain("Ship more.");
    expect(main.body.content).toContain("Fullstack dev.");
    expect(main.body.content).toContain("# Arseny Sigarev");
  });

  it("re-splits when the merged main file is saved (stale pieces removed)", async () => {
    vi.spyOn(converterClient, "parse").mockImplementation(async (content: string) => {
      if (content.includes("## Goals")) {
        const p = cvParse();
        const obj = (p.nodes[0].children[0] as (typeof p.nodes)[0]["children"][number]).children[0];
        obj.title = "Goals";
        return p;
      }
      return cvParse();
    });
    const project = (await agent.post("/api/projects").send({ name: "Re-Split" }).expect(201)).body;
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: MAIN_MD }).expect(200);
    await agent.post(`/api/projects/${project.id}/structure/split`).expect(200);

    // Edit the merged view: rename the Objective section to Goals.
    const edited = MAIN_MD.replace("## Objective", "## Goals");
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: edited }).expect(200);

    const detail = (await agent.get(`/api/projects/${project.id}`).expect(200)).body;
    const pieces = (detail.split.pieces as string[]).map((p: string) => p);
    expect(pieces).toContain("sections/01-goals.md");
    // The stale piece for the removed "Objective" section is gone.
    expect(pieces.some((p: string) => p.includes("objective"))).toBe(false);
  });

  it("rejects splitting HTML documents and heading-less documents", async () => {
    vi.spyOn(converterClient, "parse").mockResolvedValue(cvParse());
    const htmlProject = (await agent.post("/api/projects").send({ name: "HTML", format: "html" }).expect(201)).body;
    await agent.put(`/api/projects/${htmlProject.id}/files/index.html`).send({ content: "<h1>X</h1>" }).expect(200);
    await agent.post(`/api/projects/${htmlProject.id}/structure/split`).expect(400);

    vi.spyOn(converterClient, "parse").mockResolvedValue({
      format: "markdown",
      stats: { words: 1, chars: 5, lines: 1, sections: 0 },
      warnings: ["no headings found"],
      nodes: [
        { id: "0:1:root", kind: "root", title: "Document", level: 0, filePath: "main.md", startLine: 1, endLine: 1, children: [] },
      ],
    });
    const plain = (await agent.post("/api/projects").send({ name: "No Headings" }).expect(201)).body;
    await agent.post(`/api/projects/${plain.id}/structure/split`).expect(400);
  });
});
