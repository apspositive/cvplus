import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import type { Express } from "express";
import type { ProjectMeta } from "@cvgood/shared";
import { setupApi } from "./helpers";

describe("cloud API (local provider)", () => {
  let app: Express;
  let dataDir: string;

  beforeAll(async () => {
    ({ app, dataDir } = await setupApi());
  });

  it("reports local cloud status with zero config", async () => {
    const res = await request(app).get("/api/cloud/status").expect(200);
    expect(res.body.provider).toBe("local");
    expect(res.body.configured).toBe(true);
    expect(typeof res.body.location).toBe("string");
    expect(Array.isArray(res.body.items)).toBe(true);
  });

  it("pushes, lists and pulls a project round trip", async () => {
    const created = await request(app).post("/api/projects").send({ name: "Cloud Doc" }).expect(201);
    const meta = created.body as ProjectMeta;
    await request(app)
      .put(`/api/projects/${meta.id}/files/main.md`)
      .send({ content: "# Cloud Doc\n\nPushed to the cloud.\n" })
      .expect(200);

    const pushed = await request(app).post("/api/cloud/push").send({ projectId: meta.id }).expect(200);
    expect(typeof pushed.body.key).toBe("string");
    expect(pushed.body.key.length).toBeGreaterThan(0);

    const status = await request(app).get("/api/cloud/status").expect(200);
    expect(status.body.items.some((i: any) => i.key === pushed.body.key)).toBe(true);
    const item = status.body.items.find((i: any) => i.key === pushed.body.key);
    expect(item.size).toBeGreaterThan(0);
    expect(item.updatedAt).toBeTruthy();

    const pulled = await request(app).post("/api/cloud/pull").send({ key: pushed.body.key }).expect(201);
    const newMeta = pulled.body as ProjectMeta;
    expect(newMeta.id).not.toBe(meta.id);
    expect(newMeta.name).toBe("Cloud Doc");
    expect(newMeta.mainFile).toBe("main.md");

    const detail = await request(app).get(`/api/projects/${newMeta.id}`).expect(200);
    expect(detail.body.files.some((f: any) => f.path === "main.md")).toBe(true);

    const file = await request(app).get(`/api/projects/${newMeta.id}/files/main.md`).expect(200);
    expect(file.body.content).toBe("# Cloud Doc\n\nPushed to the cloud.\n");

    // Pull creates an independent project — the original still exists.
    await request(app).get(`/api/projects/${meta.id}`).expect(200);
  });

  it("validates push/pull payloads", async () => {
    await request(app).post("/api/cloud/push").send({}).expect(400);
    await request(app).post("/api/cloud/pull").send({ key: "" }).expect(400);
    await request(app).post("/api/cloud/pull").send({ key: "missing-key" }).expect(404);
  });

  it("returns 400 for an invalid archive instead of a 500", async () => {
    const cloudDir = path.join(dataDir, "cloud");
    fs.mkdirSync(cloudDir, { recursive: true });
    fs.writeFileSync(path.join(cloudDir, "broken-key.zip"), "this is not a real zip");

    const res = await request(app).post("/api/cloud/pull").send({ key: "broken-key" }).expect(400);
    expect(res.body.error).toMatch(/invalid archive/i);
  });
});
