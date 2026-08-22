import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { ProjectMeta, User } from "@cvgood/shared";
import type { ConverterClient } from "../src/converter";
import { registerUser, setupApi } from "./helpers";

describe("versioning & history", () => {
  let app: Express;
  let user: User;
  let agent: ReturnType<typeof request.agent>;
  let project: ProjectMeta;
  let converterClient: ConverterClient;

  beforeAll(async () => {
    ({ app } = await setupApi());
    ({ converterClient } = await import("../src/converter"));
    ({ user, agent } = await registerUser(app, { email: "ver@cvgood.dev", password: "password123" }));
    const created = await agent.post("/api/projects").send({ name: "Versioned" }).expect(201);
    project = created.body as ProjectMeta;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("records every save as a version with author + message", async () => {
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: "# v1\n" }).expect(200);
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: "# v2\n\nmore\n" }).expect(200);

    const history = await agent.get(`/api/projects/${project.id}/history`).expect(200);
    const versions = history.body.versions as Array<{ id: string; filePath: string; message: string; authorId: string }>;
    expect(versions).toHaveLength(2);
    expect(versions[0].message).toBe("Saved");
    expect(versions[0].authorId).toBe(user.id);
    expect(versions[0].filePath).toBe("main.md");
    expect(versions[0]).not.toHaveProperty("content"); // summaries have no content
  });

  it("fetches full version content", async () => {
    const history = await agent.get(`/api/projects/${project.id}/history`).expect(200);
    const first = history.body.versions[1] as { id: string };
    const detail = await agent.get(`/api/projects/${project.id}/history/${first.id}`).expect(200);
    expect(detail.body.version.content).toBe("# v1\n");
  });

  it("restores a version by appending a new one (append-only)", async () => {
    const before = await agent.get(`/api/projects/${project.id}/history`).expect(200);
    const target = before.body.versions[1] as { id: string }; // the "# v1" snapshot
    const restored = await agent.post(`/api/projects/${project.id}/history/${target.id}/restore`).expect(200);
    expect(restored.body.content).toBe("# v1\n");
    expect(restored.body.version.message).toContain("Restored from");

    const after = await agent.get(`/api/projects/${project.id}/history`).expect(200);
    expect(after.body.versions).toHaveLength((before.body.versions as unknown[]).length + 1);

    const file = await agent.get(`/api/projects/${project.id}/files/main.md`).expect(200);
    expect(file.body.content).toBe("# v1\n");
  });

  it("records section operations as versions", async () => {
    vi.spyOn(converterClient, "applySections").mockResolvedValue({
      content: "# Versioned\n\n# New Section\n",
      warnings: [],
    });
    vi.spyOn(converterClient, "parse").mockResolvedValue({
      format: "markdown",
      nodes: [],
      stats: { words: 0, chars: 0, lines: 0, sections: 0 },
      warnings: [],
    });
    const res = await agent
      .post(`/api/projects/${project.id}/structure/sections`)
      .send({ operations: [{ op: "insert", title: "New Section", level: 1 }] })
      .expect(200);
    expect(res.body.content).toContain("# New Section");
    const history = await agent.get(`/api/projects/${project.id}/history`).expect(200);
    expect((history.body.versions as Array<{ message: string }>)[0].message).toBe("Section change");
  });

  it("returns 404 for unknown versions", async () => {
    await agent.get(`/api/projects/${project.id}/history/nope`).expect(404);
    await agent.post(`/api/projects/${project.id}/history/nope/restore`).expect(404);
  });

  it("chains versions per file (git-style parentId) and filters by file", async () => {
    const file = "extra.md";
    await agent.put(`/api/projects/${project.id}/files/${file}`).send({ content: "one\n" }).expect(200);
    await agent.put(`/api/projects/${project.id}/files/${file}`).send({ content: "one\ntwo\n" }).expect(200);

    const all = await agent.get(`/api/projects/${project.id}/history`).expect(200);
    const filtered = await agent.get(`/api/projects/${project.id}/history?file=${file}`).expect(200);
    const versions = filtered.body.versions as Array<{ id: string; parentId: string | null }>;
    expect(versions).toHaveLength(2);
    // Newest first; each version points at its predecessor (same file).
    expect(versions[0].parentId).toBe(versions[1].id);
    expect(versions[1].parentId).toBeNull();
    // The unfiltered history includes versions of every file.
    expect((all.body.versions as unknown[]).length).toBeGreaterThan(2);
  });
});
