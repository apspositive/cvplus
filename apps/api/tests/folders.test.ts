import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { FoldersResponse, ProjectMeta } from "@cvgood/shared";
import { registerUser, setupApi } from "./helpers";

describe("folders API", () => {
  let app: Express;
  let agent: ReturnType<typeof request.agent>;
  let projectId: string;

  beforeAll(async () => {
    ({ app } = await setupApi());
    ({ agent } = await registerUser(app, {
      email: "folders@example.com",
      password: "password123",
      name: "Folder User",
    }));
  });

  it("creates a document in a folder and exposes its parent folders", async () => {
    const created = await agent
      .post("/api/projects")
      .send({ name: "Nested CV", folder: "Work/2026" })
      .expect(201);
    projectId = (created.body as ProjectMeta).id;
    expect((created.body as ProjectMeta).folder).toBe("Work/2026");

    const res = await agent.get("/api/folders").expect(200);
    const folders = (res.body as FoldersResponse).folders;
    expect(folders).toEqual(expect.arrayContaining(["Work", "Work/2026"]));
  });

  it("creates folders (with parents), rejects duplicates and reserved system names", async () => {
    const created = await agent.post("/api/folders").send({ path: "Archive/Old" }).expect(201);
    expect((created.body as FoldersResponse).folders).toEqual(
      expect.arrayContaining(["Archive", "Archive/Old"]),
    );

    await agent.post("/api/folders").send({ path: "Archive/Old" }).expect(409);
    await agent.post("/api/folders").send({ path: "Templates" }).expect(400);
    await agent.post("/api/folders").send({ path: "Trash/2026" }).expect(400);
    await agent.post("/api/folders").send({ path: "   " }).expect(400);
  });

  it("renames a folder and cascades to nested folders and documents", async () => {
    const res = await agent
      .patch("/api/folders")
      .send({ from: "Work", to: "Jobs" })
      .expect(200);
    const folders = (res.body as FoldersResponse).folders;
    expect(folders).toContain("Jobs");
    expect(folders).toContain("Jobs/2026");
    expect(folders).not.toContain("Work");
    expect(folders).not.toContain("Work/2026");

    const list = await agent.get("/api/projects?archived=false").expect(200);
    const doc = (list.body as ProjectMeta[]).find((p) => p.id === projectId);
    expect(doc?.folder).toBe("Jobs/2026");
  });

  it("moves documents into a folder created by path and lists it", async () => {
    await agent.patch(`/api/projects/${projectId}`).send({ folder: "Tailored/By Role" }).expect(200);
    const res = await agent.get("/api/folders").expect(200);
    expect((res.body as FoldersResponse).folders).toEqual(
      expect.arrayContaining(["Tailored", "Tailored/By Role"]),
    );
  });

  it("deletes a folder recursively and moves its documents to trash", async () => {
    const res = await agent.delete(`/api/folders?path=${encodeURIComponent("Tailored")}`).expect(200);
    expect(res.body.folders).not.toContain("Tailored");
    expect(res.body.folders).not.toContain("Tailored/By Role");
    expect(res.body.trashedCount).toBe(1);

    const active = await agent.get("/api/projects?archived=false").expect(200);
    expect((active.body as ProjectMeta[]).some((p) => p.id === projectId)).toBe(false);

    const trash = await agent.get("/api/projects?trashed=true").expect(200);
    const trashed = (trash.body as ProjectMeta[]).find((p) => p.id === projectId);
    expect(trashed).toBeTruthy();
    expect(trashed?.folder).toBeNull();
  });

  it("scopes folders per owner", async () => {
    const { agent: other } = await registerUser(app, {
      email: "folders-other@example.com",
      password: "password123",
      name: "Other Folder User",
    });
    const otherFolders = await other.get("/api/folders").expect(200);
    expect((otherFolders.body as FoldersResponse).folders).toEqual([]);

    await other.post("/api/folders").send({ path: "Personal" }).expect(201);
    const mine = await agent.get("/api/folders").expect(200);
    expect((mine.body as FoldersResponse).folders).not.toContain("Personal");
    expect((mine.body as FoldersResponse).folders).toContain("Archive/Old");
  });
});
