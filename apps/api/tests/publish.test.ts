import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { ProjectMeta, User } from "@cvgood/shared";
import { asUser, registerUser, setupApi } from "./helpers";

describe("publishing & HR visibility", () => {
  let app: Express;
  let candidate: User;
  let candidateAgent: ReturnType<typeof request.agent>;
  let hr: User;
  let hrAgent: ReturnType<typeof request.agent>;
  let project: ProjectMeta;

  beforeAll(async () => {
    ({ app } = await setupApi());
    ({ user: candidate, agent: candidateAgent } = await registerUser(app, { email: "c@cvgood.dev", password: "password123", name: "Cand" }));
    const hrReg = await registerUser(app, { email: "h@cvgood.dev", password: "password123", name: "H" });
    hr = hrReg.user;
    await request(app).patch(`/api/admin/users/${hr.id}`).send({ role: "hr" }).expect(200);
    hrAgent = asUser(app, hr.id, "hr");
    const created = await candidateAgent.post("/api/projects").send({ name: "Consented CV" }).expect(201);
    project = created.body as ProjectMeta;
    await candidateAgent.put(`/api/projects/${project.id}/files/main.md`).send({ content: "# Consented CV\n\nNode expert.\n" }).expect(200);
  });

  it("is invisible to HRs before publishing", async () => {
    const search = await hrAgent.get("/api/hr/candidates").expect(200);
    expect(search.body.total).toBe(0);
    await hrAgent.get(`/api/hr/candidates/${project.id}`).expect(404);
  });

  it("publishes and becomes searchable (consent)", async () => {
    const pub = await candidateAgent.post(`/api/projects/${project.id}/publish`).expect(200);
    expect(pub.body.status.published).toBe(true);
    expect(pub.body.snapshot.versionId).toBeTruthy();

    const search = await hrAgent.get("/api/hr/candidates").expect(200);
    expect(search.body.total).toBe(1);
    const item = search.body.items[0] as { projectId: string; ownerName: string; publishedAt: string };
    expect(item.projectId).toBe(project.id);
    expect(item.ownerName).toBe("Cand");

    const detail = await hrAgent.get(`/api/hr/candidates/${project.id}`).expect(200);
    expect(detail.body.content).toContain("Node expert");
    expect(detail.body).not.toHaveProperty("email"); // no PII in HR payloads
  });

  it("publishing again refreshes the snapshot", async () => {
    await candidateAgent.put(`/api/projects/${project.id}/files/main.md`).send({ content: "# Consented CV v2\n\nNow with Rust.\n" }).expect(200);
    await candidateAgent.post(`/api/projects/${project.id}/publish`).expect(200);
    const detail = await hrAgent.get(`/api/hr/candidates/${project.id}`).expect(200);
    expect(detail.body.content).toContain("Rust");
  });

  it("unpublishing withdraws consent immediately", async () => {
    await candidateAgent.post(`/api/projects/${project.id}/unpublish`).expect(200);
    const search = await hrAgent.get("/api/hr/candidates").expect(200);
    expect(search.body.total).toBe(0);
    await hrAgent.get(`/api/hr/candidates/${project.id}`).expect(404);
    // the candidate can re-publish later
    await candidateAgent.post(`/api/projects/${project.id}/publish`).expect(200);
  });

  it("records publish/unpublish in the project audit trail", async () => {
    const audit = await candidateAgent.get(`/api/projects/${project.id}/audit`).expect(200);
    const actions = (audit.body.entries as Array<{ action: string }>).map((e) => e.action);
    expect(actions).toContain("publish");
    expect(actions).toContain("unpublish");
  });

  it("only the owner (or admin) can publish", async () => {
    await asUser(app, "stranger", "candidate").post(`/api/projects/${project.id}/publish`).expect(403);
    await hrAgent.post(`/api/projects/${project.id}/unpublish`).expect(403);
  });
});
