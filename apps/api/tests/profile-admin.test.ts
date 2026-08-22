import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { ProjectMeta, User } from "@cvgood/shared";
import { registerUser, setupApi } from "./helpers";

describe("profile & admin routes", () => {
  let app: Express;
  let user: User;
  let agent: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    ({ app } = await setupApi());
    ({ user, agent } = await registerUser(app, { email: "profile@cvgood.dev", password: "password123", name: "P" }));
  });

  it("serves the public profile of any user", async () => {
    const res = await agent.get(`/api/users/${user.id}`).expect(200);
    expect(res.body.user.email).toBe("profile@cvgood.dev");
    expect(res.body.user).not.toHaveProperty("passwordHash");
  });

  it("validates profile patches", async () => {
    await agent.patch("/api/me").send({ skills: "not-an-array" }).expect(400);
    await agent.patch("/api/me").send({ name: "x".repeat(500) }).expect(400);
  });

  it("lists users for admins and forbids others", async () => {
    const adminAgent = request.agent(app).set("x-test-user-id", "admin-1").set("x-test-role", "admin");
    const res = await adminAgent.get("/api/admin/users").expect(200);
    expect(res.body.users.map((u: User) => u.id)).toContain(user.id);
    expect(res.body.users[0]).not.toHaveProperty("passwordHash");

    await request(app)
      .get("/api/admin/users")
      .set("x-test-user-id", "cand-1")
      .set("x-test-role", "candidate")
      .expect(403);
  });

  it("promotes and demotes roles via the admin endpoint", async () => {
    const adminAgent = request.agent(app).set("x-test-user-id", "admin-2").set("x-test-role", "admin");
    const promoted = await adminAgent.patch(`/api/admin/users/${user.id}`).send({ role: "hr" }).expect(200);
    expect(promoted.body.user.role).toBe("hr");
    // the change is effective immediately for the user's existing session (role re-read)
    const me = await agent.get("/api/auth/me").expect(200);
    expect(me.body.user.role).toBe("hr");
  });
});

describe("single-format export", () => {
  let app: Express;
  let agent: ReturnType<typeof request.agent>;
  let project: ProjectMeta;

  beforeAll(async () => {
    ({ app } = await setupApi());
    ({ agent } = await registerUser(app, { email: "exp@cvgood.dev", password: "password123" }));
    const created = await agent.post("/api/projects").send({ name: "Export Me" }).expect(201);
    project = created.body as ProjectMeta;
  });

  it("exports the main file as-is when the target equals the project format", async () => {
    const res = await agent.get(`/api/projects/${project.id}/export?format=md`).expect(200);
    expect(res.headers["content-type"]).toContain("text/");
    expect(res.text).toContain("# Export Me");
  });

  it("returns 502 when exporting a converted format while the converter is down", async () => {
    const res = await agent.get(`/api/projects/${project.id}/export?format=latex`).expect(502);
    expect(res.body.error).toMatch(/converter/i);
  });

  it("returns 502 for PDF export while the converter is down", async () => {
    await agent.get(`/api/projects/${project.id}/export?format=pdf`).expect(502);
  });

  it("rejects unknown export formats", async () => {
    await agent.get(`/api/projects/${project.id}/export?format=docx`).expect(400);
  });
});
