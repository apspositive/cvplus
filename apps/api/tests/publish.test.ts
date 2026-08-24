import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { ProjectMeta, User } from "@cvgood/shared";
import { asUser, registerUser, setupApi } from "./helpers";

const SALARY = { amount: 4000, currency: "USD", rate: "month" };

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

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
    await candidateAgent.patch(`/api/projects/${project.id}`).send({ tags: ["node", "backend"] }).expect(200);
  });

  it("is invisible to HRs before publishing", async () => {
    const search = await hrAgent.get("/api/hr/candidates").expect(200);
    expect(search.body.total).toBe(0);
    await hrAgent.get(`/api/hr/candidates/${project.id}`).expect(404);
  });

  it("publishes and becomes searchable (consent)", async () => {
    const pub = await candidateAgent.post(`/api/projects/${project.id}/publish`).send({ salary: SALARY }).expect(200);
    expect(pub.body.status.published).toBe(true);
    expect(pub.body.status.salary).toMatchObject(SALARY);
    expect(pub.body.status.costRating.level).toBeGreaterThanOrEqual(1);
    expect(pub.body.status.tags).toEqual(expect.arrayContaining(["node", "backend"]));
    expect(pub.body.snapshot.versionId).toBeTruthy();

    const search = await hrAgent.get("/api/hr/candidates").expect(200);
    expect(search.body.total).toBe(1);
    const item = search.body.items[0] as { projectId: string; ownerName: string; publishedAt: string; salary: { amount: number }; costRating: { level: number }; tags: string[] };
    expect(item.projectId).toBe(project.id);
    expect(item.ownerName).toBe("Cand");
    expect(item.salary).toMatchObject(SALARY);
    expect(item.costRating.level).toBeGreaterThanOrEqual(1);
    // Tags are part of the publish metadata — HRs can filter by them.
    expect(item.tags).toEqual(expect.arrayContaining(["node", "backend"]));

    const detail = await hrAgent.get(`/api/hr/candidates/${project.id}`).expect(200);
    expect(detail.body.content).toContain("Node expert");
    expect(detail.body.salary).toMatchObject(SALARY);
    expect(detail.body.tags).toEqual(expect.arrayContaining(["node", "backend"]));
    expect(detail.body).not.toHaveProperty("email"); // no PII in HR payloads
  });

  it("requires salary expectations to publish (mandatory)", async () => {
    // Missing salary → 400 (publishing is impossible without expectations).
    await candidateAgent.post(`/api/projects/${project.id}/publish`).expect(400);
    await candidateAgent.post(`/api/projects/${project.id}/publish`).send({ salary: { amount: -5, currency: "USD", rate: "month" } }).expect(400);
    await candidateAgent.post(`/api/projects/${project.id}/publish`).send({ salary: { amount: 100, currency: "USD" } }).expect(400);
    await candidateAgent.post(`/api/projects/${project.id}/publish`).send({ salary: { amount: 100, currency: "USD", rate: "weekly" } }).expect(400);
  });

  it("publishing again refreshes the snapshot", async () => {
    await candidateAgent.put(`/api/projects/${project.id}/files/main.md`).send({ content: "# Consented CV v2\n\nNow with Rust.\n" }).expect(200);
    await candidateAgent.post(`/api/projects/${project.id}/publish`).send({ salary: SALARY }).expect(200);
    const detail = await hrAgent.get(`/api/hr/candidates/${project.id}`).expect(200);
    expect(detail.body.content).toContain("Rust");
  });

  it("freezes a self-contained snapshot: images inlined, missing refs become a placeholder", async () => {
    const p = (await candidateAgent.post("/api/projects").send({ name: "CV with pics" }).expect(201)).body as ProjectMeta;
    await candidateAgent
      .put(`/api/projects/${p.id}/files/main.md`)
      .send({ content: "# Pics\n\n![Logo](assets/logo.png)\n\n![Gone](assets/gone.png)\n" })
      .expect(200);
    await candidateAgent.post(`/api/projects/${p.id}/files/upload`).attach("file", PNG, "logo.png").expect(201);
    await candidateAgent.post(`/api/projects/${p.id}/publish`).send({ salary: SALARY }).expect(200);

    const detail = await hrAgent.get(`/api/hr/candidates/${p.id}`).expect(200);
    // The existing image is frozen as a data URI — the snapshot renders
    // anywhere without the project folder…
    expect(detail.body.content).toContain("data:image/png;base64,");
    // …and a stale reference becomes an inline placeholder instead of a 404.
    expect(detail.body.content).toContain("data:image/svg+xml;utf8,");
    expect(detail.body.content).not.toContain("/raw");

    // Clean up so the "total" counts in sibling tests stay stable.
    await candidateAgent.post(`/api/projects/${p.id}/unpublish`).expect(200);
  });

  it("unpublishing withdraws consent immediately", async () => {
    await candidateAgent.post(`/api/projects/${project.id}/unpublish`).expect(200);
    const search = await hrAgent.get("/api/hr/candidates").expect(200);
    expect(search.body.total).toBe(0);
    await hrAgent.get(`/api/hr/candidates/${project.id}`).expect(404);
    // the candidate can re-publish later
    await candidateAgent.post(`/api/projects/${project.id}/publish`).send({ salary: SALARY }).expect(200);
  });

  it("records publish/unpublish in the project audit trail", async () => {
    const audit = await candidateAgent.get(`/api/projects/${project.id}/audit`).expect(200);
    const actions = (audit.body.entries as Array<{ action: string }>).map((e) => e.action);
    expect(actions).toContain("publish");
    expect(actions).toContain("unpublish");
  });

  it("only the owner (or admin) can publish", async () => {
    await asUser(app, "stranger", "candidate").post(`/api/projects/${project.id}/publish`).send({ salary: SALARY }).expect(403);
    await hrAgent.post(`/api/projects/${project.id}/unpublish`).expect(403);
  });

  it("manages document tags via PATCH and auto-tag degrades gracefully", async () => {
    // PATCH replaces + normalizes (trim + case-insensitive dedupe).
    const patched = await candidateAgent
      .patch(`/api/projects/${project.id}`)
      .send({ tags: [" node ", "node", "backend"] })
      .expect(200);
    expect(patched.body.tags).toEqual(["node", "backend"]);
    // Auto-tag runs against the (unreachable) converter: best-effort, keeps
    // the current tags and never fails the request.
    const auto = await candidateAgent.post(`/api/projects/${project.id}/auto-tags`).expect(200);
    expect(Array.isArray(auto.body.tags)).toBe(true);
    expect(auto.body.tags).toEqual(expect.arrayContaining(["node", "backend"]));
  });
});
