import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { ProjectMeta, User } from "@cvgood/shared";
import { asUser, registerUser, setupApi } from "./helpers";

describe("messaging", () => {
  let app: Express;
  let hr: User;
  let hrAgent: ReturnType<typeof request.agent>;
  let candidate: User;
  let candidateAgent: ReturnType<typeof request.agent>;
  let otherCandidate: User;

  beforeAll(async () => {
    ({ app } = await setupApi());
    const hrReg = await registerUser(app, { email: "hr@msg.dev", password: "password123", name: "HR" });
    hr = hrReg.user;
    await request(app).patch(`/api/admin/users/${hr.id}`).send({ role: "hr" }).expect(200);
    hrAgent = asUser(app, hr.id, "hr");

    const candReg = await registerUser(app, { email: "cand@msg.dev", password: "password123", name: "Cand" });
    candidate = candReg.user;
    candidateAgent = candReg.agent;

    const other = await registerUser(app, { email: "other@msg.dev", password: "password123", name: "Other" });
    otherCandidate = other.user;
  });

  it("forbids HRs from contacting candidates without a published CV", async () => {
    await hrAgent.post("/api/messages").send({ recipientId: candidate.id, text: "Hi!" }).expect(403);
  });

  it("allows messaging a candidate once their CV is published", async () => {
    const p = (await candidateAgent.post("/api/projects").send({ name: "CV" }).expect(201)).body as ProjectMeta;
    await candidateAgent.put(`/api/projects/${p.id}/files/main.md`).send({ content: "# CV\n" }).expect(200);
    await candidateAgent.post(`/api/projects/${p.id}/publish`).send({ salary: { amount: 3000, currency: "USD", rate: "month" } }).expect(200);

    const started = await hrAgent.post("/api/messages").send({ recipientId: candidate.id, text: "Hi Cand, saw your CV!" }).expect(201);
    const conversationId = started.body.conversationId as string;
    expect(started.body.message.text).toBe("Hi Cand, saw your CV!");

    // Candidate replies.
    const reply = await candidateAgent.post(`/api/messages/${conversationId}`).send({ text: "Thanks, happy to chat." }).expect(201);
    expect(reply.body.message.senderId).toBe(candidate.id);

    // Thread visible to both participants.
    const thread = await hrAgent.get(`/api/messages/${conversationId}`).expect(200);
    expect(thread.body.messages).toHaveLength(2);

    // A stranger cannot read or reply in the conversation.
    const stranger = asUser(app, otherCandidate.id, "candidate");
    await stranger.get(`/api/messages/${conversationId}`).expect(403);
    await stranger.post(`/api/messages/${conversationId}`).send({ text: "intrude" }).expect(403);
  });

  it("marks incoming messages as read for the viewer", async () => {
    const conversations = await hrAgent.get("/api/messages/conversations").expect(200);
    const conv = conversations.body.conversations[0] as { id: string; unread: number };
    // The HR read the thread already, candidate's reply was read too — verify a fresh view marks read.
    const before = await hrAgent.get("/api/messages/conversations").expect(200);
    void before;
    await hrAgent.get(`/api/messages/${conv.id}`).expect(200);
    const after = await hrAgent.get("/api/messages/conversations").expect(200);
    expect((after.body.conversations[0] as { unread: number }).unread).toBe(0);
    void conv;
  });

  it("lists conversations with last message", async () => {
    const res = await candidateAgent.get("/api/messages/conversations").expect(200);
    const list = res.body.conversations as Array<{ id: string; participants: Array<{ id: string; name: string }>; lastMessage: { text: string } | null }>;
    expect(list.length).toBeGreaterThan(0);
    expect(list[0].lastMessage?.text).toBe("Thanks, happy to chat.");
    expect(list[0].participants.map((p) => p.name)).toContain("HR");
  });

  it("validates payloads", async () => {
    await hrAgent.post("/api/messages").send({ recipientId: candidate.id, text: "" }).expect(400);
    await hrAgent.post("/api/messages").send({ recipientId: "missing-user", text: "hi" }).expect(404);
    await hrAgent.post("/api/messages").send({ recipientId: hr.id, text: "self" }).expect(400);
  });
});
