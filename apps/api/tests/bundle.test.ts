import { beforeAll, describe, expect, it } from "vitest";
import archiver from "archiver";
import request from "supertest";
import type { Express } from "express";
import type { BundleImportResult, BundleManifest, FoldersResponse, ProjectMeta, User } from "@cvgood/shared";
import { BUNDLE_FORMAT } from "@cvgood/shared";
import { readZip } from "../src/utils/unzip";
import { registerUser, setupApi } from "./helpers";

/** Build a zip fixture with archiver (mirrors the API's own bundle writer). */
function makeZip(files: Record<string, string | Buffer>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const archive = archiver("zip", { zlib: { level: 9 } });
    archive.on("error", reject);
    archive.on("data", (c: any) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    archive.on("end", () => resolve(Buffer.concat(chunks)));
    for (const [name, content] of Object.entries(files)) archive.append(content, { name });
    archive.finalize();
  });
}

/** Minimal stored-only zip writer that keeps raw names (including "..") verbatim. */
function makeStoredZip(files: Record<string, string | Buffer>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10); // stored
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

/** CRC-32 (IEEE) needed for stored zip entries. */
function crc32(buf: Buffer): number {
  let c: number;
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** supertest binary parser: returns the raw response body as a Buffer. */
function binaryParser(res: any, callback: any) {
  const chunks: Buffer[] = [];
  res.on("data", (c: any) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
  res.on("end", () => callback(null, Buffer.concat(chunks)));
}

describe("migration bundle API", () => {
  let app: Express;
  let owner: User;
  let other: User;
  let ownerAgent: ReturnType<typeof request.agent>;
  let otherAgent: ReturnType<typeof request.agent>;
  let cv: ProjectMeta;
  let archived: ProjectMeta;

  beforeAll(async () => {
    ({ app } = await setupApi());
    ({ user: owner, agent: ownerAgent } = await registerUser(app, { email: "bundle-owner@example.com", password: "password123" }));
    ({ user: other, agent: otherAgent } = await registerUser(app, { email: "bundle-other@example.com", password: "password123" }));

    const created = await ownerAgent
      .post("/api/projects")
      .send({ name: "Migration CV", folder: "Work/2026" })
      .expect(201);
    cv = created.body as ProjectMeta;
    await ownerAgent
      .put(`/api/projects/${cv.id}/files/main.md`)
      .send({ content: "# Migration CV\n\nFirst version.\n" })
      .expect(200);
    await ownerAgent
      .put(`/api/projects/${cv.id}/files/main.md`)
      .send({ content: "# Migration CV\n\nSecond version — the real one.\n" })
      .expect(200);
    await ownerAgent
      .post(`/api/projects/${cv.id}/files`)
      .send({ name: "notes.md", parentDir: "attachments" })
      .expect(201);
    await ownerAgent
      .put(`/api/projects/${cv.id}/files/attachments/notes.md`)
      .send({ content: "Nested note content\n" })
      .expect(200);
    await ownerAgent.patch(`/api/projects/${cv.id}`).send({ starred: true }).expect(200);

    const arch = await ownerAgent
      .post("/api/projects")
      .send({ name: "Old CV (archived)", folder: "Archive" })
      .expect(201);
    archived = arch.body as ProjectMeta;
    await ownerAgent.patch(`/api/projects/${archived.id}`).send({ archived: true }).expect(200);

    // A trashed document must NOT travel in the bundle.
    const trashed = await ownerAgent.post("/api/projects").send({ name: "Deleted CV" }).expect(201);
    await ownerAgent.patch(`/api/projects/${(trashed.body as ProjectMeta).id}`).send({ trashed: true }).expect(200);
  });

  async function exportBundle(agent: ReturnType<typeof request.agent>) {
    const res = await agent.get("/api/bundle/export").buffer(true).parse(binaryParser).expect(200);
    return {
      buffer: res.body as Buffer,
      headers: res.headers as Record<string, string>,
    };
  }

  function importBundle(agent: ReturnType<typeof request.agent>, buffer: Buffer, filename = "bundle.cvplus.zip") {
    return agent.post("/api/bundle/import").attach("file", buffer, filename);
  }

  it("exports a zip archive with manifest, folders, files and history", async () => {
    const { buffer, headers } = await exportBundle(ownerAgent);
    expect(headers["content-type"]).toMatch(/application\/zip/);
    expect(headers["content-disposition"]).toMatch(/attachment; filename="cvplus-bundle-.*\.cvplus\.zip"/);
    expect(headers["x-bundle-projects"]).toBe("2");
    expect(Number(headers["x-bundle-folders"])).toBeGreaterThanOrEqual(3);

    const entries = readZip(buffer);
    expect(entries.has("bundle.json")).toBe(true);
    expect(entries.has("folders.json")).toBe(true);

    const manifest = JSON.parse(entries.get("bundle.json")!.toString("utf8")) as BundleManifest;
    expect(manifest.format).toBe(BUNDLE_FORMAT);
    expect(manifest.version).toBe(1);
    expect(manifest.projects.map((p) => p.name).sort()).toEqual(["Migration CV", "Old CV (archived)"]);
    expect(manifest.projects.some((p) => p.name === "Deleted CV")).toBe(false);
    expect(manifest.folders).toEqual(expect.arrayContaining(["Work", "Work/2026", "Archive"]));

    const cvDir = `projects/${cv.id}`;
    expect(entries.get(`${cvDir}/files/main.md`)?.toString("utf8")).toBe(
      "# Migration CV\n\nSecond version — the real one.\n",
    );
    expect(entries.get(`${cvDir}/files/attachments/notes.md`)?.toString("utf8")).toBe("Nested note content\n");
    expect(entries.has(`${cvDir}/history.jsonl`)).toBe(true);
    const historyLines = entries
      .get(`${cvDir}/history.jsonl`)!
      .toString("utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { content: string });
    expect(historyLines.map((v) => v.content)).toEqual(
      expect.arrayContaining([
        "# Migration CV\n\nFirst version.\n",
        "# Migration CV\n\nSecond version — the real one.\n",
      ]),
    );

    // Sanitized metadata: public/share flags never travel.
    const meta = JSON.parse(entries.get(`${cvDir}/project.json`)!.toString("utf8")) as ProjectMeta;
    expect(meta.starred).toBe(true);
    expect(meta.folder).toBe("Work/2026");
    expect(meta.shareToken).toBeNull();
    expect(meta.published).toBe(false);
    expect(meta.trashedAt).toBeNull();
  });

  it("requires authentication", async () => {
    // A bare request with no cookie/header is rejected once demo bypass is off;
    // the test-mode auth fallback impersonates an admin, so verify that an
    // explicit invalid bearer token is refused instead.
    const res = await request(app).get("/api/bundle/export").set("Authorization", "Bearer not-a-token");
    expect(res.status).toBe(401);
  });

  it("imports a bundle into another user as new projects and restores folders/history", async () => {
    const { buffer } = await exportBundle(ownerAgent);
    const res = await importBundle(otherAgent, buffer).expect(200);
    const result = res.body as BundleImportResult;
    expect(result.total).toBe(2);
    expect(result.errors).toEqual([]);
    expect(result.imported).toHaveLength(2);
    expect(result.folders).toEqual(expect.arrayContaining(["Work", "Work/2026", "Archive"]));

    // Fresh ids owned by the importer.
    const byName = new Map(result.imported.map((p) => [p.name, p]));
    const importedCv = byName.get("Migration CV")!;
    const importedArchived = byName.get("Old CV (archived)")!;
    expect(importedCv.id).not.toBe(cv.id);
    expect(importedArchived.id).not.toBe(archived.id);
    expect(importedCv.ownerId).toBe(other.id);
    expect(importedCv.folder).toBe("Work/2026");
    expect(importedCv.starred).toBe(true);
    expect(importedArchived.archived).toBe(true);
    expect(importedArchived.folder).toBe("Archive");

    // The importer owns them and can read the restored content and history.
    const mine = await otherAgent.get("/api/projects").expect(200);
    expect((mine.body as ProjectMeta[]).map((p) => p.id)).toEqual(
      expect.arrayContaining([importedCv.id, importedArchived.id]),
    );
    const main = await otherAgent.get(`/api/projects/${importedCv.id}/files/main.md`).expect(200);
    expect(main.body.content).toBe("# Migration CV\n\nSecond version — the real one.\n");
    const nested = await otherAgent.get(`/api/projects/${importedCv.id}/files/attachments/notes.md`).expect(200);
    expect(nested.body.content).toBe("Nested note content\n");
    const versions = await otherAgent.get(`/api/projects/${importedCv.id}/history`).expect(200);
    expect(versions.body.versions.length).toBeGreaterThanOrEqual(2);

    // Folders are listed for the importer.
    const folders = await otherAgent.get("/api/folders").expect(200);
    expect((folders.body as FoldersResponse).folders).toEqual(expect.arrayContaining(["Work/2026", "Archive"]));

    // Original owner's data is untouched and the original project still exists.
    await ownerAgent.get(`/api/projects/${cv.id}`).expect(200);
    await otherAgent.get(`/api/projects/${cv.id}`).expect(403);
  });

  it("never overwrites: importing the same bundle twice creates two independent copies", async () => {
    const { buffer } = await exportBundle(ownerAgent);
    const first = (await importBundle(otherAgent, buffer).expect(200)).body as BundleImportResult;
    const second = (await importBundle(otherAgent, buffer).expect(200)).body as BundleImportResult;
    const firstIds = first.imported.map((p) => p.id);
    const secondIds = second.imported.map((p) => p.id);
    expect(secondIds.some((id) => firstIds.includes(id))).toBe(false);

    const mine = (await otherAgent.get("/api/projects").expect(200)).body as ProjectMeta[];
    const ids = mine.map((p) => p.id);
    for (const id of [...firstIds, ...secondIds]) expect(ids).toContain(id);
  });

  it("rejects invalid, non-bundle, truncated and newer-version archives with 400", async () => {
    const notZip = await importBundle(otherAgent, Buffer.from("definitely not a zip")).expect(400);
    expect(notZip.body.error).toMatch(/invalid bundle archive/i);

    const empty = await otherAgent.post("/api/bundle/import").attach("file", Buffer.alloc(0), "empty.zip").expect(400);
    expect(empty.body.error).toBeTruthy();

    const plainZip = await makeZip({ "main.md": "# Just a document" });
    const notBundle = await importBundle(otherAgent, plainZip).expect(400);
    expect(notBundle.body.error).toMatch(/bundle\.json is missing/i);

    const badJson = await makeZip({ "bundle.json": "{ not json" });
    await importBundle(otherAgent, badJson).expect(400);

    const wrongFormat = await makeZip({ "bundle.json": JSON.stringify({ format: "something-else", version: 1 }) });
    await importBundle(otherAgent, wrongFormat).expect(400);

    const newer = await makeZip({
      "bundle.json": JSON.stringify({ format: BUNDLE_FORMAT, version: 99, app: "CV Plus", projects: [], folders: [] }),
    });
    const newerRes = await importBundle(otherAgent, newer).expect(400);
    expect(newerRes.body.error).toMatch(/newer CV Plus/i);

    // A missing multipart file is a 400, not a crash.
    await otherAgent.post("/api/bundle/import").expect(400);
  });

  it("reports per-project errors (path traversal) without writing outside the project dir", async () => {
    const manifest = {
      format: BUNDLE_FORMAT,
      version: 1,
      app: "CV Plus",
      exportedAt: new Date().toISOString(),
      projects: [
        { id: "bad", name: "Evil Doc", format: "markdown", folder: null, starred: false, archived: false },
        { id: "good", name: "Good Doc", format: "markdown", folder: null, starred: false, archived: false },
      ],
      folders: [],
    };
    // Hand-crafted stored zip: archiver sanitizes ".." names, so a malicious
    // bundle has to be written directly to exercise the importer's own guard.
    const tampered = makeStoredZip({
      "bundle.json": JSON.stringify(manifest),
      "projects/bad/project.json": JSON.stringify({ name: "Evil Doc", format: "markdown", mainFile: "main.md" }),
      "projects/bad/files/main.md": "# Evil\n",
      "projects/bad/files/../../../../escape.md": "should never land outside",
      "projects/good/project.json": JSON.stringify({ name: "Good Doc", format: "markdown", mainFile: "main.md" }),
      "projects/good/files/main.md": "# Good\n",
    });
    expect([...readZip(tampered).keys()].some((k) => k.includes(".."))).toBe(true);

    const res = await importBundle(otherAgent, tampered).expect(200);
    const result = res.body as BundleImportResult;
    // The Good Doc still imports even though the Evil Doc failed.
    expect(result.imported.map((p) => p.name)).toEqual(["Good Doc"]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].project).toBe("Evil Doc");
    expect(result.errors[0].error).toMatch(/unsafe file path/i);

    // No escaped file and no partial Evil project directory remain.
    const { listProjects, projectDir } = await import("../src/storage/storage");
    const all = listProjects(false, other.id, false);
    expect(all.some((p) => p.name === "Evil Doc")).toBe(false);
    expect(all.some((p) => p.name === "Good Doc")).toBe(true);
    const fs = await import("node:fs");
    const path = await import("node:path");
    const dataDir = path.dirname(projectDir("x"));
    expect(fs.existsSync(path.join(dataDir, "escape.md"))).toBe(false);
  });

  it("skips projects without any document files and reports them in errors", async () => {
    const noFiles = await makeZip({
      "bundle.json": JSON.stringify({
        format: BUNDLE_FORMAT,
        version: 1,
        app: "CV Plus",
        exportedAt: new Date().toISOString(),
        projects: [{ id: "empty-p", name: "Empty", format: "markdown", folder: null, starred: false, archived: false }],
        folders: [],
      }),
      "projects/empty-p/project.json": JSON.stringify({ name: "Empty", format: "markdown" }),
    });
    const res = await importBundle(ownerAgent, noFiles).expect(200);
    const result = res.body as BundleImportResult;
    expect(result.imported).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].project).toBe("Empty");
    expect(result.errors[0].error).toMatch(/no document files/i);
  });

  it("pushes the whole workspace bundle to cloud storage and restores it", async () => {
    const pushed = await ownerAgent.post("/api/cloud/push-bundle").send({}).expect(200);
    expect(typeof pushed.body.key).toBe("string");
    expect(pushed.body.key.length).toBeGreaterThan(0);
    expect(pushed.body.projects).toBe(2);

    const status = await ownerAgent.get("/api/cloud/status").expect(200);
    const item = status.body.items.find((i: any) => i.key === pushed.body.key);
    expect(item).toBeTruthy();
    expect(item.key).toMatch(/cvplus-bundle/);

    const pulled = await otherAgent.post("/api/cloud/pull-bundle").send({ key: pushed.body.key }).expect(201);
    const result = pulled.body as BundleImportResult;
    expect(result.imported.map((p) => p.name).sort()).toEqual(["Migration CV", "Old CV (archived)"]);
    expect(result.imported.every((p) => p.ownerId === other.id)).toBe(true);

    // Pulling a single-document archive as a bundle is refused with a clear 400.
    const single = await request(app).post("/api/cloud/push").send({ projectId: cv.id }).expect(200);
    const badPull = await otherAgent.post("/api/cloud/pull-bundle").send({ key: single.body.key }).expect(400);
    expect(badPull.body.error).toMatch(/not a migration bundle/i);

    await otherAgent.post("/api/cloud/pull-bundle").send({ key: "" }).expect(400);
    await otherAgent.post("/api/cloud/pull-bundle").send({ key: "does-not-exist" }).expect(404);
  });

  it("never exposes another user's projects in an export", async () => {
    // A brand-new user's export contains none of the owner's or other's project ids.
    const { agent: freshAgent } = await registerUser(app, { email: "bundle-fresh@example.com", password: "password123" });
    const { buffer } = await exportBundle(freshAgent);
    const manifest = JSON.parse(readZip(buffer).get("bundle.json")!.toString("utf8")) as BundleManifest;
    expect(manifest.projects).toEqual([]);
    expect(manifest.folders).toEqual([]);
    expect(manifest.format).toBe(BUNDLE_FORMAT);

    const { buffer: otherBuffer } = await exportBundle(otherAgent);
    const otherManifest = JSON.parse(readZip(otherBuffer).get("bundle.json")!.toString("utf8")) as BundleManifest;
    expect(otherManifest.projects.some((p) => p.id === cv.id)).toBe(false);
    expect(otherManifest.projects.some((p) => p.id === archived.id)).toBe(false);
    expect(otherManifest.projects.length).toBeGreaterThan(0);
  });
});
