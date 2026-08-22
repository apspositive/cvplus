import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { ConverterClient } from "../src/converter";
import type { ParseResult } from "@cvgood/shared";
import { setupApi } from "./helpers";

describe("structure / sections API", () => {
  let app: Express;
  let converterClient: ConverterClient;

  const fakeParse: ParseResult = {
    format: "markdown",
    nodes: [
      {
        id: "1:1:hello",
        kind: "h1",
        title: "Hello",
        level: 1,
        filePath: "main.md",
        startLine: 1,
        endLine: 2,
        children: [],
      },
    ],
    stats: { words: 10, chars: 60, lines: 3, sections: 1 },
    warnings: [],
  };

  beforeAll(async () => {
    ({ app } = await setupApi());
    ({ converterClient } = await import("../src/converter"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("applies section operations via the converter and persists the result", async () => {
    const applySpy = vi
      .spyOn(converterClient, "applySections")
      .mockResolvedValue({ content: "# Hello\n\nInserted section.\n", warnings: [] });
    vi.spyOn(converterClient, "parse").mockResolvedValue(fakeParse);

    const created = await request(app).post("/api/projects").send({ name: "S" }).expect(201);

    const res = await request(app)
      .post(`/api/projects/${created.body.id}/structure/sections`)
      .send({ operations: [{ op: "insert", title: "Inserted section", level: 1 }] })
      .expect(200);

    expect(applySpy).toHaveBeenCalledTimes(1);
    const [format, content, operations] = applySpy.mock.calls[0];
    expect(format).toBe("markdown");
    expect(content).toContain("# S");
    expect(operations).toEqual([{ op: "insert", title: "Inserted section", level: 1 }]);

    expect(res.body.content).toContain("Inserted section");
    expect(res.body.structure).toEqual(fakeParse);

    // The new content was persisted to the main file.
    const file = await request(app).get(`/api/projects/${created.body.id}/files/main.md`).expect(200);
    expect(file.body.content).toContain("Inserted section");
  });

  it("validates the operations payload", async () => {
    const created = await request(app).post("/api/projects").send({ name: "V" }).expect(201);
    await request(app).post(`/api/projects/${created.body.id}/structure/sections`).send({}).expect(400);
    await request(app)
      .post(`/api/projects/${created.body.id}/structure/sections`)
      .send({ operations: [{ op: "nope", id: "x" }] })
      .expect(400);
  });

  it("returns graceful structure with warnings when the converter is offline", async () => {
    const created = await request(app).post("/api/projects").send({ name: "Off" }).expect(201);
    const res = await request(app).get(`/api/projects/${created.body.id}/structure`).expect(200);
    expect(res.body.nodes).toEqual([]);
    expect(res.body.warnings).toContain("converter offline");
  });

  it("parses and edits a non-main file via the optional file param", async () => {
    const created = await request(app).post("/api/projects").send({ name: "Multi" }).expect(201);
    // Add a secondary file to edit.
    await request(app)
      .post(`/api/projects/${created.body.id}/files`)
      .send({ name: "notes.md" })
      .expect(201);

    // Parse the open file, not the main one.
    const parseSpy = vi.spyOn(converterClient, "parse").mockResolvedValue(fakeParse);
    await request(app).get(`/api/projects/${created.body.id}/structure?file=notes.md`).expect(200);
    const [content] = parseSpy.mock.calls[0];
    expect(content).toContain("notes.md"); // the new file's header comment is parsed, not the template

    // Apply a section change to notes.md.
    vi.spyOn(converterClient, "applySections").mockResolvedValue({
      content: "# Note\n\nBody.\n",
      warnings: [],
    });
    const res = await request(app)
      .post(`/api/projects/${created.body.id}/structure/sections`)
      .send({ file: "notes.md", operations: [{ op: "insert", title: "Note", level: 1 }] })
      .expect(200);
    expect(res.body.content).toContain("Body.");
    const file = await request(app).get(`/api/projects/${created.body.id}/files/notes.md`).expect(200);
    expect(file.body.content).toContain("Note");
  });
});
