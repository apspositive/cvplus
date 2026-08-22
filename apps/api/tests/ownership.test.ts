import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { ProjectMeta, User } from "@cvgood/shared";
import { asUser, registerUser, setupApi } from "./helpers";

describe("ownership & privacy", () => {
  let app: Express;
  let owner: User;
  let other: User;
  let ownerAgent: ReturnType<typeof request.agent>;
  let otherAgent: ReturnType<typeof request.agent>;
  let project: ProjectMeta;

  beforeAll(async () => {
    ({ app } = await setupApi());
    ({ user: owner, agent: ownerAgent } = await registerUser(app, { email: "owner@cvgood.dev", password: "password123" }));
    ({ user: other, agent: otherAgent } = await registerUser(app, { email: "other@cvgood.dev", password: "password123" }));
    const created = await ownerAgent.post("/api/projects").send({ name: "My Private CV" }).expect(201);
    project = created.body as ProjectMeta;
  });

  it("lists only the caller's own projects", async () => {
    const mine = await ownerAgent.get("/api/projects").expect(200);
    expect(mine.body.map((p: ProjectMeta) => p.id)).toContain(project.id);
    const theirs = await otherAgent.get("/api/projects").expect(200);
    expect(theirs.body.map((p: ProjectMeta) => p.id)).not.toContain(project.id);
  });

  it("blocks other users from reading project details and files", async () => {
    await otherAgent.get(`/api/projects/${project.id}`).expect(403);
    await otherAgent.get(`/api/projects/${project.id}/files/main.md`).expect(403);
    await otherAgent.get(`/api/projects/${project.id}/structure`).expect(403);
  });

  it("blocks other users from modifying or deleting", async () => {
    await otherAgent.patch(`/api/projects/${project.id}`).send({ name: "Hijacked" }).expect(403);
    await otherAgent.delete(`/api/projects/${project.id}`).expect(403);
    await otherAgent.put(`/api/projects/${project.id}/files/main.md`).send({ content: "# nope" }).expect(403);
    await otherAgent.post(`/api/projects/${project.id}/structure/sections`).send({ operations: [] }).expect(403);
    await otherAgent.get(`/api/projects/${project.id}/history`).expect(403);
  });

  it("lets HRs and candidates see nothing of an unpublished private CV", async () => {
    const hr = await registerUser(app, { email: "hrx@cvgood.dev", password: "password123" });
    const promoted = await request(app).patch(`/api/admin/users/${hr.user.id}`).send({ role: "hr" }).expect(200);
    void promoted;
    await asUser(app, hr.user.id, "hr").get(`/api/projects/${project.id}`).expect(403);
    // HR search never surfaces unpublished CVs
    const search = await asUser(app, hr.user.id, "hr").get("/api/hr/candidates").expect(200);
    expect(search.body.items).toHaveLength(0);
  });

  it("lets admins see everything", async () => {
    const adminAgent = asUser(app, "some-admin", "admin");
    const detail = await adminAgent.get(`/api/projects/${project.id}`).expect(200);
    expect(detail.body.meta.id).toBe(project.id);
    const all = await adminAgent.get("/api/projects").expect(200);
    expect(all.body.map((p: ProjectMeta) => p.id)).toContain(project.id);
  });

  it("creates projects owned by the caller", async () => {
    const created = await otherAgent.post("/api/projects").send({ name: "Theirs" }).expect(201);
    expect((created.body as ProjectMeta).ownerId).toBe(other.id);
  });
});
