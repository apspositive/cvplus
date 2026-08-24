import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { HrCandidateItem, ProjectMeta, User } from "@cvgood/shared";
import { asUser, registerUser, setupApi } from "./helpers";

describe("HR API — search, notes, shortlist", () => {
  let app: Express;
  let hr: User;
  let hr2: User;
  let hrAgent: ReturnType<typeof request.agent>;
  let hr2Agent: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    ({ app } = await setupApi());
    const mkHr = async (email: string, name: string) => {
      const reg = await registerUser(app, { email, password: "password123", name });
      await request(app).patch(`/api/admin/users/${reg.user.id}`).send({ role: "hr" }).expect(200);
      return { user: reg.user, agent: asUser(app, reg.user.id, "hr") };
    };
    ({ user: hr, agent: hrAgent } = await mkHr("hr1@cvgood.dev", "H1"));
    ({ user: hr2, agent: hr2Agent } = await mkHr("hr2@cvgood.dev", "H2"));

    // Two candidates with different profiles.
    const cand1 = await registerUser(app, { email: "c1@cvgood.dev", password: "password123", name: "Alice" });
    await request(app).patch(`/api/admin/users/${cand1.user.id}`).send({ role: "candidate" }).expect(200);
    await cand1.agent.patch("/api/me").send({ headline: "Backend dev", skills: ["TypeScript", "Go"], location: "Berlin", tags: ["backend"] }).expect(200);
    const p1 = (await cand1.agent.post("/api/projects").send({ name: "Alice CV" }).expect(201)).body as ProjectMeta;
    await cand1.agent.put(`/api/projects/${p1.id}/files/main.md`).send({ content: "# Alice\n\nGo microservices expert.\n" }).expect(200);
    await cand1.agent.patch(`/api/projects/${p1.id}`).send({ tags: ["backend", "golang"] }).expect(200);
    await cand1.agent.post(`/api/projects/${p1.id}/publish`).send({ salary: { amount: 60000, currency: "EUR", rate: "year" } }).expect(200);

    const cand2 = await registerUser(app, { email: "c2@cvgood.dev", password: "password123", name: "Bob" });
    await cand2.agent.patch("/api/me").send({ headline: "Frontend dev", skills: ["React"], location: "Lisbon", tags: ["frontend"] }).expect(200);
    const p2 = (await cand2.agent.post("/api/projects").send({ name: "Bob CV" }).expect(201)).body as ProjectMeta;
    await cand2.agent.put(`/api/projects/${p2.id}/files/main.md`).send({ content: "# Bob\n\nReact UI specialist.\n" }).expect(200);
    await cand2.agent.patch(`/api/projects/${p2.id}`).send({ tags: ["frontend"] }).expect(200);
    await cand2.agent.post(`/api/projects/${p2.id}/publish`).send({ salary: { amount: 50, currency: "USD", rate: "hour" } }).expect(200);
  });

  it("lists all published candidates with profile fields (no PII)", async () => {
    const res = await hrAgent.get("/api/hr/candidates").expect(200);
    expect(res.body.total).toBe(2);
    const alice = res.body.items.find((i: HrCandidateItem) => i.ownerName === "Alice");
    expect(alice.skills).toContain("TypeScript");
    expect(alice.location).toBe("Berlin");
    expect(alice.salary).toMatchObject({ amount: 60000, currency: "EUR", rate: "year" });
    expect(alice.costRating.level).toBeGreaterThanOrEqual(1);
    // `tags` come from the published snapshot (document tags frozen at publish).
    expect(alice.tags).toContain("backend");
    expect(alice).not.toHaveProperty("email");
    expect(alice).not.toHaveProperty("content"); // search items never carry the full CV
  });

  it("filters by query, skills, location, format and tags", async () => {
    const byQ = await hrAgent.get("/api/hr/candidates?q=microservices").expect(200);
    expect(byQ.body.total).toBe(1);
    expect(byQ.body.items[0].ownerName).toBe("Alice");

    const bySkill = await hrAgent.get("/api/hr/candidates?skills=react").expect(200);
    expect(bySkill.body.total).toBe(1);
    expect(bySkill.body.items[0].ownerName).toBe("Bob");

    const byLocation = await hrAgent.get("/api/hr/candidates?location=berlin").expect(200);
    expect(byLocation.body.total).toBe(1);

    const byTags = await hrAgent.get("/api/hr/candidates?tags=frontend").expect(200);
    expect(byTags.body.total).toBe(1);

    const noMatch = await hrAgent.get("/api/hr/candidates?q=quantum-physics").expect(200);
    expect(noMatch.body.total).toBe(0);
  });

  it("paginates results", async () => {
    const page1 = await hrAgent.get("/api/hr/candidates?pageSize=1&page=1").expect(200);
    expect(page1.body.items).toHaveLength(1);
    expect(page1.body.total).toBe(2);
    const page2 = await hrAgent.get("/api/hr/candidates?pageSize=1&page=2").expect(200);
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.items[0].ownerName).not.toBe(page1.body.items[0].ownerName);
  });

  it("keeps notes private per HR", async () => {
    const search = await hrAgent.get("/api/hr/candidates").expect(200);
    const projectId = search.body.items[0].projectId as string;

    const note = await hrAgent.post("/api/hr/notes").send({ projectId, text: "Strong Go skills, ask about scale." }).expect(201);
    const noteId = note.body.note.id as string;

    const mine = await hrAgent.get(`/api/hr/notes?projectId=${projectId}`).expect(200);
    expect(mine.body.notes).toHaveLength(1);

    // The other HR does not see them, and cannot delete them.
    const theirs = await hr2Agent.get(`/api/hr/notes?projectId=${projectId}`).expect(200);
    expect(theirs.body.notes).toHaveLength(0);
    await hr2Agent.delete(`/api/hr/notes/${noteId}?projectId=${projectId}`).expect(404);

    await hrAgent.delete(`/api/hr/notes/${noteId}?projectId=${projectId}`).expect(200, { ok: true });
  });

  it("only allows notes on published CVs", async () => {
    const { agent } = await registerUser(app, { email: "c3@cvgood.dev", password: "password123" });
    const p = (await agent.post("/api/projects").send({ name: "Private" }).expect(201)).body as ProjectMeta;
    await hrAgent.post("/api/hr/notes").send({ projectId: p.id, text: "nope" }).expect(404);
  });

  it("saves and lists a shortlist", async () => {
    const search = await hrAgent.get("/api/hr/candidates").expect(200);
    const projectId = search.body.items[0].projectId as string;
    await hrAgent.post("/api/hr/saved").send({ projectId }).expect(200);
    const saved = await hrAgent.get("/api/hr/saved").expect(200);
    expect(saved.body.items.some((i: HrCandidateItem) => i.projectId === projectId)).toBe(true);
    await hrAgent.delete(`/api/hr/saved/${projectId}`).expect(200);
    const after = await hrAgent.get("/api/hr/saved").expect(200);
    expect(after.body.items).toHaveLength(0);
  });

  it("rejects non-HR roles", async () => {
    await asUser(app, "cand-role", "candidate").get("/api/hr/candidates").expect(403);
  });
});
