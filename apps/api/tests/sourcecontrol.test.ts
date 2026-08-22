import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { FileChange, ProjectMeta, User } from "@cvgood/shared";
import type { ConverterClient } from "../src/converter";
import { registerUser, setupApi } from "./helpers";

/**
 * Git-style source control: working-tree changes (GET /changes) and explicit
 * commits (POST /commit), plus the auto/manual commit modes.
 */
describe("source control (git-style)", () => {
  let app: Express;
  let user: User;
  let agent: ReturnType<typeof request.agent>;
  let project: ProjectMeta;
  let converterClient: ConverterClient;

  beforeAll(async () => {
    ({ app } = await setupApi());
    ({ converterClient } = await import("../src/converter"));
    ({ user, agent } = await registerUser(app, { email: "sc@cvgood.dev", password: "password123" }));
    const created = await agent.post("/api/projects").send({ name: "SC" }).expect(201);
    project = created.body as ProjectMeta;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function changes(): Promise<FileChange[]> {
    const res = await agent.get(`/api/projects/${project.id}/changes`).expect(200);
    return res.body.changes as FileChange[];
  }

  it("reports the untouched template as an added change on a fresh project", async () => {
    const list = await changes();
    const main = list.find((c) => c.path === "main.md");
    expect(main?.status).toBe("added");
    expect(main!.additions).toBeGreaterThan(0);
  });

  it("auto mode (default): a save commits automatically and clears the change", async () => {
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: "# Auto\n\none\n" }).expect(200);
    // The save appended a version → working tree matches HEAD.
    const list = await changes();
    expect(list.find((c) => c.path === "main.md")).toBeUndefined();

    const history = await agent.get(`/api/projects/${project.id}/history`).expect(200);
    expect((history.body.versions as Array<{ message: string }>)[0].message).toBe("Saved");
  });

  it("auto mode: an unchanged re-save does not create a no-op commit", async () => {
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: "# Auto\n\none\n" }).expect(200);
    const history = await agent.get(`/api/projects/${project.id}/history`).expect(200);
    const messages = (history.body.versions as Array<{ message: string }>).filter((v) => v.message === "Saved");
    expect(messages).toHaveLength(1);
  });

  it("manual mode: saves stay uncommitted and appear as modified changes", async () => {
    await agent.patch(`/api/projects/${project.id}`).send({ commitMode: "manual" }).expect(200);
    const before = await agent.get(`/api/projects/${project.id}/history`).expect(200);
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: "# Manual\n\nchanged\n" }).expect(200);

    // No *new* version was appended by the save (auto mode had committed earlier).
    const after = await agent.get(`/api/projects/${project.id}/history`).expect(200);
    expect(after.body.versions).toHaveLength((before.body.versions as unknown[]).length);

    // ...and the file shows up as modified in the working tree.
    const list = await changes();
    const main = list.find((c) => c.path === "main.md");
    expect(main?.status).toBe("modified");
    expect(main!.additions + main!.deletions).toBeGreaterThan(0);
  });

  it("commits all changes with a message (history add = commit)", async () => {
    const res = await agent.post(`/api/projects/${project.id}/commit`).send({ message: "Polish the CV" }).expect(200);
    expect(res.body.message).toBe("Polish the CV");
    expect((res.body.committed as unknown[]).length).toBe(1);
    expect((res.body.committed as Array<{ message: string; filePath: string }>)[0]).toMatchObject({
      message: "Polish the CV",
      filePath: "main.md",
    });

    // The working tree is now clean.
    expect(await changes()).toEqual([]);
  });

  it("commits a subset of changed files when files are given", async () => {
    await agent.post(`/api/projects/${project.id}/files`).send({ name: "extra.md" }).expect(201);
    await agent.put(`/api/projects/${project.id}/files/extra.md`).send({ content: "extra\n" }).expect(200);
    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: "# Manual\n\nchanged again\n" }).expect(200);

    const res = await agent
      .post(`/api/projects/${project.id}/commit`)
      .send({ message: "Only extra", files: ["extra.md"] })
      .expect(200);
    const committed = res.body.committed as Array<{ filePath: string }>;
    expect(committed).toHaveLength(1);
    expect(committed[0].filePath).toBe("extra.md");
    // main.md is still modified.
    const list = await changes();
    expect(list.some((c) => c.path === "main.md")).toBe(true);
  });

  it("rejects a commit with no changes or a blank message", async () => {
    // main.md is still modified from the previous test — commit it first.
    await agent.post(`/api/projects/${project.id}/commit`).send({ message: "done" }).expect(200);
    await agent.post(`/api/projects/${project.id}/commit`).send({ message: "nothing left" }).expect(400);
    await agent.post(`/api/projects/${project.id}/commit`).send({ message: "   " }).expect(400);
    await agent.post(`/api/projects/${project.id}/commit`).send({}).expect(400);
  });

  it("records commits in the audit trail and the global activity feed", async () => {
    const audit = await agent.get(`/api/projects/${project.id}/audit`).expect(200);
    expect((audit.body.entries as Array<{ action: string }>).map((e) => e.action)).toContain("commit");
    const activity = await agent.get("/api/activity").expect(200);
    const committed = (activity.body.entries as Array<{ action: string }>).filter((e) => e.action === "version.committed");
    expect(committed.length).toBeGreaterThan(0);
  });

  it("only the owner (or admin) can see changes or commit", async () => {
    const { user: stranger, agent: strangerAgent } = await registerUser(app, { email: "sc-stranger@cvgood.dev", password: "password123" });
    expect(stranger.id).not.toBe(user.id);
    await strangerAgent.get(`/api/projects/${project.id}/changes`).expect(403);
    await strangerAgent.post(`/api/projects/${project.id}/commit`).send({ message: "hi" }).expect(403);
  });

  it("manual mode: section edits also stay uncommitted until committed", async () => {
    vi.spyOn(converterClient, "applySections").mockResolvedValue({
      content: "# Manual\n\n# New Section\n",
      warnings: [],
    });
    vi.spyOn(converterClient, "parse").mockResolvedValue({
      format: "markdown",
      nodes: [],
      stats: { words: 0, chars: 0, lines: 0, sections: 0 },
      warnings: [],
    });
    await agent.patch(`/api/projects/${project.id}`).send({ commitMode: "manual" }).expect(200);
    const res = await agent
      .post(`/api/projects/${project.id}/structure/sections`)
      .send({ operations: [{ op: "insert", title: "New Section" }] })
      .expect(200);
    expect(res.body.content).toContain("New Section");
    const list = await changes();
    expect(list.some((c) => c.path === "main.md")).toBe(true);
    // clean up: back to auto for the remaining tests in this file
    await agent.patch(`/api/projects/${project.id}`).send({ commitMode: "auto" }).expect(200);
    await agent.post(`/api/projects/${project.id}/commit`).send({ message: "re-sync" }).expect(200);
  });
});
