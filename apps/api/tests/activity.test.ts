import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { ActivityEntry, ProjectMeta, User } from "@cvgood/shared";
import { registerUser, setupApi } from "./helpers";

describe("global activity feed (git-reflog)", () => {
  let app: Express;
  let user: User;
  let agent: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    ({ app } = await setupApi());
    // The very first registered account becomes admin — absorb that promotion
    // so `user` below is a plain candidate and the feed is user-scoped.
    await registerUser(app, { email: "root@cvgood.dev", password: "password123" });
    ({ user, agent } = await registerUser(app, { email: "act@cvgood.dev", password: "password123" }));
  });

  it("tracks project creation, file saves and renames", async () => {
    const created = await agent.post("/api/projects").send({ name: "My CV" }).expect(201);
    const project = created.body as ProjectMeta;

    await agent.put(`/api/projects/${project.id}/files/main.md`).send({ content: "# v1\n" }).expect(200);
    await agent.post(`/api/projects/${project.id}/files/main.md/rename`).send({ name: "cv.md" }).expect(200);

    const feed = await agent.get("/api/activity").expect(200);
    const entries = feed.body.entries as ActivityEntry[];
    const actions = entries.map((e) => e.action);
    expect(actions).toContain("project.created");
    expect(actions).toContain("file.saved");
    expect(actions).toContain("file.renamed");
    expect(entries.every((e) => e.actorId === user.id)).toBe(true);
    const createdEntry = entries.find((e) => e.action === "project.created");
    expect(createdEntry?.projectName).toBe("My CV");
  });

  it("tracks imports", async () => {
    const created = await agent.post("/api/projects").send({ name: "Importer" }).expect(201);
    const project = created.body as ProjectMeta;
    await agent
      .post(`/api/projects/${project.id}/import`)
      .attach("file", Buffer.from("# Intro\n\nHello.\n"), "intro.md")
      .expect(201);

    const feed = await agent.get("/api/activity").expect(200);
    const imported = (feed.body.entries as ActivityEntry[]).find((e) => e.action === "project.imported");
    expect(imported).toBeDefined();
    expect(imported?.detail).toContain("intro.md");
    expect(imported?.projectName).toBe("Importer");
  });

  it("tracks archiving and publishing", async () => {
    const created = await agent.post("/api/projects").send({ name: "Publish Me" }).expect(201);
    const project = created.body as ProjectMeta;
    await agent.patch(`/api/projects/${project.id}`).send({ archived: true }).expect(200);
    await agent.patch(`/api/projects/${project.id}`).send({ archived: false }).expect(200);
    await agent.post(`/api/projects/${project.id}/publish`).send({ salary: { amount: 100, currency: "USD", rate: "hour" } }).expect(200);

    const feed = await agent.get("/api/activity").expect(200);
    const actions = (feed.body.entries as ActivityEntry[]).map((e) => e.action);
    expect(actions).toContain("project.archived");
    expect(actions).toContain("project.unarchived");
    expect(actions).toContain("project.published");
  });

  it("preserves the deletion record after the project is gone", async () => {
    const created = await agent.post("/api/projects").send({ name: "Doomed" }).expect(201);
    const project = created.body as ProjectMeta;
    await agent.delete(`/api/projects/${project.id}`).expect(200);

    // The project directory is gone — but the activity feed survives.
    await agent.get(`/api/projects/${project.id}`).expect(404);
    const feed = await agent.get("/api/activity").expect(200);
    const deleted = (feed.body.entries as ActivityEntry[]).find((e) => e.action === "project.deleted");
    expect(deleted).toBeDefined();
    expect(deleted?.projectName).toBe("Doomed");
  });

  it("scopes the feed: users see their own events, admins see everything", async () => {
    const { agent: other } = await registerUser(app, { email: "act2@cvgood.dev", password: "password123" });
    await other.post("/api/projects").send({ name: "Other CV" }).expect(201);

    const mine = await agent.get("/api/activity").expect(200);
    expect((mine.body.entries as ActivityEntry[]).every((e) => e.actorId === user.id)).toBe(true);

    // Bare request = admin test-user → whole system.
    const all = await request(app).get("/api/activity").expect(200);
    const entries = all.body.entries as ActivityEntry[];
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.some((e) => e.projectName === "Other CV")).toBe(true);
  });
});
