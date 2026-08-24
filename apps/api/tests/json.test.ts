import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { DocumentJson, ProjectMeta } from "@cvgood/shared";
import { registerUser, setupApi } from "./helpers";

describe("JSON document export/import", () => {
  let app: Express;
  let agent: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    ({ app } = await setupApi());
    ({ agent } = await registerUser(app, { email: "json@cvgood.dev", password: "password123", name: "Json" }));
  });

  it("exports the document as a self-contained cvgood-document snapshot", async () => {
    const project = (await agent.post("/api/projects").send({ name: "Json CV" }).expect(201)).body as ProjectMeta;
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: "# Json CV\n\nPython expert.\n" }).expect(200);
    await agent.patch(`/api/projects/${project.id}`).send({ tags: ["python"] }).expect(200);

    const res = await agent.get(`/api/projects/${project.id}/export?format=json`).expect(200);
    expect(res.headers["content-type"]).toContain("application/json");
    expect(res.headers["content-disposition"]).toContain(".json");

    const doc = JSON.parse(res.text) as DocumentJson;
    expect(doc.type).toBe("cvgood-document");
    expect(doc.version).toBe(1);
    expect(doc.name).toBe("Json CV");
    expect(doc.format).toBe("markdown");
    expect(doc.content).toContain("Python expert");
    expect(doc.tags).toContain("python");
    expect(doc.exportedAt).toBeTruthy();
  });

  it("round-trips: importing the snapshot restores content + format + tags", async () => {
    const snapshot: DocumentJson = {
      type: "cvgood-document",
      version: 1,
      name: "From JSON",
      format: "markdown",
      content: "# Back\n\nImported content.\n",
      tags: ["roundtrip"],
      exportedAt: new Date().toISOString(),
    };
    const project = (await agent.post("/api/projects").send({ name: "Target" }).expect(201)).body as ProjectMeta;

    await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("files", Buffer.from(JSON.stringify(snapshot)), "cv.json")
      .expect(201);

    const detail = (await agent.get(`/api/projects/${project.id}`).expect(200)).body;
    expect(detail.meta.mainFile).toBe("cv.md");
    expect(detail.meta.format).toBe("markdown");
    expect(detail.meta.tags).toContain("roundtrip");

    const file = await agent.get(`/api/projects/${project.id}/files/cv.md`).expect(200);
    expect(file.body.content).toContain("Imported content");
  });

  it("a JSON snapshot keeps its own format (LaTeX stays LaTeX, no conversion)", async () => {
    const snapshot: DocumentJson = {
      type: "cvgood-document",
      version: 1,
      name: "Latex CV",
      format: "latex",
      content: "\\documentclass{article}\n\\begin{document}Hello\\end{document}\n",
      exportedAt: new Date().toISOString(),
    };
    const project = (await agent.post("/api/projects").send({ name: "Latex Target" }).expect(201)).body as ProjectMeta;

    await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("files", Buffer.from(JSON.stringify(snapshot)), "cv.json")
      .expect(201);

    const detail = (await agent.get(`/api/projects/${project.id}`).expect(200)).body;
    expect(detail.meta.mainFile).toBe("cv.tex");
    expect(detail.meta.format).toBe("latex");
    const file = await agent.get(`/api/projects/${project.id}/files/cv.tex`).expect(200);
    expect(file.body.content).toContain("\\begin{document}");
  });

  it("rejects JSON files that are not cvgood snapshots with a 400", async () => {
    const project = (await agent.post("/api/projects").send({ name: "Reject" }).expect(201)).body as ProjectMeta;

    // Plain JSON without the snapshot marker…
    await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("files", Buffer.from('{"hello": 1}'), "cv.json")
      .expect(400);
    // …not JSON at all…
    await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("files", Buffer.from("not json at all"), "cv.json")
      .expect(400);
    // …and a snapshot from a future (unknown) schema version.
    const future: DocumentJson = {
      type: "cvgood-document",
      version: 99,
      name: "Future",
      format: "markdown",
      content: "# Hi",
      exportedAt: new Date().toISOString(),
    };
    await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("files", Buffer.from(JSON.stringify(future)), "cv.json")
      .expect(400);
  });
});
