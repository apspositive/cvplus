import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { ProjectMeta } from "@cvgood/shared";
import { setupApi } from "./helpers";

describe("files API", () => {
  let app: Express;

  beforeAll(async () => {
    ({ app } = await setupApi());
  });

  async function makeProject(name = "Files"): Promise<ProjectMeta> {
    const res = await request(app).post("/api/projects").send({ name }).expect(201);
    return res.body as ProjectMeta;
  }

  it("writes and reads a file round trip", async () => {
    const p = await makeProject();
    const content = "# Hello\n\nWorld\n";
    await request(app).put(`/api/projects/${p.id}/files/main.md`).send({ content }).expect(200);

    const got = await request(app).get(`/api/projects/${p.id}/files/main.md`).expect(200);
    expect(got.body.content).toBe(content);
    expect(got.body.name).toBe("main.md");
    expect(got.body.path).toBe("main.md");
    expect(got.body.size).toBe(Buffer.byteLength(content));
    expect(got.body.updatedAt).toBeTruthy();
  });

  it("requires content on PUT", async () => {
    const p = await makeProject();
    await request(app).put(`/api/projects/${p.id}/files/main.md`).send({}).expect(400);
  });

  it("creates files with header comments and nested folders", async () => {
    const p = await makeProject();
    const notes = await request(app).post(`/api/projects/${p.id}/files`).send({ name: "notes.md" }).expect(201);
    expect(notes.body.path).toBe("notes.md");
    const notesContent = await request(app).get(`/api/projects/${p.id}/files/notes.md`).expect(200);
    expect(notesContent.body.content).toContain("<!-- notes.md -->");

    const nested = await request(app)
      .post(`/api/projects/${p.id}/files`)
      .send({ name: "intro.md", parentDir: "chapters" })
      .expect(201);
    expect(nested.body.path).toBe("chapters/intro.md");
    await request(app).get(`/api/projects/${p.id}/files/chapters/intro.md`).expect(200);
  });

  it("renames the main file and updates meta.mainFile", async () => {
    const p = await makeProject();
    const renamed = await request(app)
      .post(`/api/projects/${p.id}/files/main.md/rename`)
      .send({ name: "renamed.md" })
      .expect(200);
    expect(renamed.body.path).toBe("renamed.md");

    const detail = await request(app).get(`/api/projects/${p.id}`).expect(200);
    expect(detail.body.meta.mainFile).toBe("renamed.md");
    await request(app).get(`/api/projects/${p.id}/files/renamed.md`).expect(200);
    await request(app).get(`/api/projects/${p.id}/files/main.md`).expect(404);
  });

  it("refuses to rename onto an existing file", async () => {
    const p = await makeProject();
    await request(app).post(`/api/projects/${p.id}/files`).send({ name: "notes.md" }).expect(201);
    await request(app)
      .post(`/api/projects/${p.id}/files/notes.md/rename`)
      .send({ name: "main.md" })
      .expect(409);
  });

  it("deletes files and refuses to delete the main file while others exist", async () => {
    const p = await makeProject();
    await request(app).post(`/api/projects/${p.id}/files`).send({ name: "other.md" }).expect(201);

    // main.md is the main file and other files exist → 409.
    const refused = await request(app).delete(`/api/projects/${p.id}/files/main.md`).expect(409);
    expect(refused.body.error).toBeTruthy();

    await request(app).delete(`/api/projects/${p.id}/files/other.md`).expect(200, { ok: true });

    // main.md is now the only file → allowed; meta.mainFile gets cleared.
    await request(app).delete(`/api/projects/${p.id}/files/main.md`).expect(200, { ok: true });
    const detail = await request(app).get(`/api/projects/${p.id}`).expect(200);
    expect(detail.body.meta.mainFile).toBe("");
    expect(detail.body.files).toHaveLength(0);
  });

  it("handles file names containing a literal %", async () => {
    const p = await makeProject();
    const created = await request(app)
      .post(`/api/projects/${p.id}/files`)
      .send({ name: "100%_done.md" })
      .expect(201);
    expect(created.body.path).toBe("100%_done.md");

    await request(app)
      .put(`/api/projects/${p.id}/files/100%25_done.md`)
      .send({ content: "# done\n" })
      .expect(200);
    const got = await request(app).get(`/api/projects/${p.id}/files/100%25_done.md`).expect(200);
    expect(got.body.content).toBe("# done\n");
  });

  it("rejects path traversal", async () => {
    const p = await makeProject();
    // Traversal via the wildcard URL path (sent raw, as browsers/proxies may do).
    // Note: most HTTP clients normalize ".." client-side, so we also cover the
    // JSON-body vectors below which always reach the server unchanged.
    await request(app).post(`/api/projects/${p.id}/files`).send({ name: "../evil.md" }).expect(400);
    await request(app).post(`/api/projects/${p.id}/files`).send({ name: "evil.md", parentDir: "../" }).expect(400);
    await request(app).post(`/api/projects/${p.id}/files`).send({ name: "/etc/passwd" }).expect(400);
    await request(app).put(`/api/projects/${p.id}/files/%252e%252e/evil`).send({ content: "x" }).expect(400);
    await request(app).put(`/api/projects/${p.id}/files/ok.txt`).send({ content: "x" }).expect(200);
    await request(app).get(`/api/projects/${p.id}/files/ok.txt`).expect(200);
  });

  it("overwriting an image records a version and restores the previous bytes", async () => {
    const p = await makeProject();
    // Upload an image asset (any bytes — the name decides the type).
    const uploaded = await request(app)
      .post(`/api/projects/${p.id}/files/upload`)
      .attach("file", Buffer.from("original-bytes"), "photo.png")
      .expect(201);
    expect(uploaded.body.file.path).toBe("assets/photo.png");

    // Edit it in place — same path, new bytes.
    const edited = Buffer.from("edited-bytes-v2");
    await request(app)
      .post(`/api/projects/${p.id}/files/assets/photo.png/overwrite`)
      .attach("file", edited, "photo.png")
      .expect(200);

    // The edit is versioned like a document save.
    const history = await request(app).get(`/api/projects/${p.id}/history`).expect(200);
    const imgVersions = history.body.versions.filter((v: { filePath: string }) => v.filePath === "assets/photo.png");
    expect(imgVersions).toHaveLength(1);
    expect(imgVersions[0].message).toBe("Edited photo.png");
    expect(imgVersions[0].size).toBe(edited.byteLength);
    const versionId = imgVersions[0].id as string;

    // The stored version payload is the edited bytes as base64.
    const full = await request(app).get(`/api/projects/${p.id}/history/${versionId}`).expect(200);
    expect(full.body.version.content).toBe(edited.toString("base64"));

    // Restoring it decodes the bytes back into the file.
    await request(app).post(`/api/projects/${p.id}/history/${versionId}/restore`).expect(200);
    const raw = await request(app).get(`/api/projects/${p.id}/files/assets/photo.png/raw`).expect(200);
    expect(Buffer.from(raw.body).equals(edited)).toBe(true);
  });
});
