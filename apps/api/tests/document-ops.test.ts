import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { ProjectMeta, ShareLink, SharedDocument } from "@cvgood/shared";
import { registerUser, setupApi } from "./helpers";

describe("document management operations", () => {
  let app: Express;
  let agent: ReturnType<typeof request.agent>;
  let projectId: string;

  beforeAll(async () => {
    ({ app } = await setupApi());
    ({ agent } = await registerUser(app, {
      email: "ops@example.com",
      password: "password123",
      name: "Ops User",
    }));
    const created = await agent.post("/api/projects").send({ name: "Master CV" }).expect(201);
    projectId = (created.body as ProjectMeta).id;
    await agent
      .put(`/api/projects/${projectId}/files/main.md`)
      .send({ content: "# Master CV\n\nSecret shared content." })
      .expect(200);
  });

  it("stars a document for quick select and moves it between folders", async () => {
    const starred = await agent
      .patch(`/api/projects/${projectId}`)
      .send({ starred: true, folder: "Job Applications/2026" })
      .expect(200);
    expect(starred.body.starred).toBe(true);
    expect(starred.body.folder).toBe("Job Applications/2026");

    const list = await agent.get("/api/projects?archived=false").expect(200);
    const found = (list.body as ProjectMeta[]).find((p) => p.id === projectId);
    expect(found?.starred).toBe(true);
    expect(found?.folder).toBe("Job Applications/2026");

    // Bad folder segments are normalized away.
    const normalized = await agent
      .patch(`/api/projects/${projectId}`)
      .send({ folder: " ../Work//2026/ " })
      .expect(200);
    expect(normalized.body.folder).toBe("Work/2026");

    // Back to root.
    const root = await agent.patch(`/api/projects/${projectId}`).send({ folder: null }).expect(200);
    expect(root.body.folder).toBeNull();
  });

  it("soft-deletes to trash and restores", async () => {
    const trashed = await agent
      .patch(`/api/projects/${projectId}`)
      .send({ trashed: true })
      .expect(200);
    expect(trashed.body.trashedAt).toBeTruthy();

    const active = await agent.get("/api/projects?archived=false").expect(200);
    expect((active.body as ProjectMeta[]).some((p) => p.id === projectId)).toBe(false);

    const trash = await agent.get("/api/projects?trashed=true").expect(200);
    expect((trash.body as ProjectMeta[]).some((p) => p.id === projectId)).toBe(true);

    const restored = await agent
      .patch(`/api/projects/${projectId}`)
      .send({ trashed: false })
      .expect(200);
    expect(restored.body.trashedAt).toBeNull();
    const again = await agent.get("/api/projects?archived=false").expect(200);
    expect((again.body as ProjectMeta[]).some((p) => p.id === projectId)).toBe(true);
  });

  it("copies a document (files copied, new owner/folder, no publish/share state)", async () => {
    const copy = await agent
      .post(`/api/projects/${projectId}/copy`)
      .send({ name: "Master CV (Tailored)", folder: "Tailored" })
      .expect(201);
    const meta = copy.body as ProjectMeta;
    expect(meta.id).not.toBe(projectId);
    expect(meta.name).toBe("Master CV (Tailored)");
    expect(meta.folder).toBe("Tailored");
    expect(meta.starred).toBe(false);
    expect(meta.published).toBe(false);
    expect(meta.shareToken).toBeNull();

    const file = await agent.get(`/api/projects/${meta.id}/files/main.md`).expect(200);
    expect(file.body.content).toContain("Secret shared content.");
  });

  it("creates, refreshes, serves publicly and revokes a share link", async () => {
    const linkRes = await agent.post(`/api/projects/${projectId}/share`).expect(200);
    const link = linkRes.body as ShareLink;
    expect(link.token).toBeTruthy();
    expect(link.path).toBe(`/share/${link.token}`);

    // Public endpoint requires no session.
    const shared = await request(app).get(`/api/shared/${link.token}`).expect(200);
    const doc = shared.body as SharedDocument;
    expect(doc.name).toBe("Master CV");
    expect(doc.content).toContain("Secret shared content.");

    // Updating the document does not change the snapshot until refreshed.
    await agent
      .put(`/api/projects/${projectId}/files/main.md`)
      .send({ content: "# Master CV\n\nUpdated content." })
      .expect(200);
    const before = await request(app).get(`/api/shared/${link.token}`).expect(200);
    expect(before.body.content).toContain("Secret shared content.");

    const refreshed = await agent.post(`/api/projects/${projectId}/share`).expect(200);
    expect(refreshed.body.token).toBe(link.token);
    const after = await request(app).get(`/api/shared/${link.token}`).expect(200);
    expect(after.body.content).toContain("Updated content.");

    await agent.delete(`/api/projects/${projectId}/share`).expect(200);
    await request(app).get(`/api/shared/${link.token}`).expect(404);
  });

  it("only lets the owner manage a document (copy/share/trash)", async () => {
    const { agent: other } = await registerUser(app, {
      email: "other-ops@example.com",
      password: "password123",
      name: "Other",
    });
    await other.post(`/api/projects/${projectId}/copy`).send({}).expect(403);
    await other.post(`/api/projects/${projectId}/share`).expect(403);
    await other.patch(`/api/projects/${projectId}`).send({ trashed: true }).expect(403);
  });
});
