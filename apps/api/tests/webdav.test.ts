import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * WebDAV cloud provider unit tests — no network. `globalThis.fetch` is stubbed
 * with an in-memory fake that understands the handful of methods the provider
 * uses (MKCOL, PUT, GET, DELETE, PROPFIND) plus HTTP Basic auth.
 */

interface Call {
  url: string;
  method: string;
  auth: string | null;
  body?: unknown;
}

const calls: Call[] = [];
const objects = new Map<string, Buffer>();
let dirExists = false;

function xmlEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function propfindXml(dirUrl: string): string {
  const entries = [...objects.entries()]
    .filter(([url]) => url.startsWith(dirUrl + "/"))
    .map(([url, buf]) => {
      const name = url.slice(dirUrl.length + 1);
      return (
        `<d:response><d:href>${xmlEscape(new URL(url).pathname)}</d:href>` +
        `<d:propstat><d:prop><d:resourcetype/>` +
        `<d:getcontentlength>${buf.length}</d:getcontentlength>` +
        `<d:getlastmodified>Mon, 01 Jun 2026 10:00:00 GMT</d:getlastmodified>` +
        `</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
      );
    })
    .join("");
  return (
    `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">` +
    `<d:response><d:href>${xmlEscape(new URL(dirUrl).pathname)}/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>` +
    entries +
    `</d:multistatus>`
  );
}

function jsonResponse(status: number, body = ""): Response {
  return new Response(status === 204 ? null : body, { status });
}

const expectedAuth = `Basic ${Buffer.from("alice:app-password").toString("base64")}`;

beforeEach(() => {
  calls.length = 0;
  objects.clear();
  dirExists = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: any, init: any = {}) => {
      const url = String(input);
      const method = (init.method ?? "GET").toUpperCase();
      const headers = (init.headers ?? {}) as Record<string, string>;
      calls.push({ url, method, auth: headers.Authorization ?? null, body: init.body });
      if (headers.Authorization !== expectedAuth) return jsonResponse(401);
      const dirUrl = url.endsWith("/") ? url.slice(0, -1) : url;
      if (method === "MKCOL") {
        if (dirExists) return jsonResponse(405);
        dirExists = true;
        return jsonResponse(201);
      }
      if (method === "PUT") {
        if (!dirExists) return jsonResponse(409);
        const buf = Buffer.isBuffer(init.body) ? init.body : Buffer.from(init.body ?? "");
        objects.set(url, buf);
        return jsonResponse(201);
      }
      if (method === "GET") {
        const buf = objects.get(url);
        if (!buf) return jsonResponse(404);
        return new Response(new Uint8Array(buf), { status: 200 });
      }
      if (method === "DELETE") {
        if (!objects.has(url)) return jsonResponse(404);
        objects.delete(url);
        return jsonResponse(204);
      }
      if (method === "PROPFIND") {
        if (!dirExists) return jsonResponse(404);
        return new Response(propfindXml(dirUrl), { status: 207 });
      }
      return jsonResponse(405);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function loadProvider() {
  process.env.CLOUD_PROVIDER = "webdav";
  process.env.WEBDAV_URL = "https://dav.example.com/remote.php/dav/files/alice/";
  process.env.WEBDAV_USERNAME = "alice";
  process.env.WEBDAV_PASSWORD = "app-password";
  process.env.WEBDAV_DIR = "cvplus";
  vi.resetModules();
  const mod = await import("../src/storage/cloud");
  return mod.getCloudStorage();
}

describe("WebDAV cloud provider", () => {
  it("is selected when CLOUD_PROVIDER=webdav and reports status + location", async () => {
    const cloud = await loadProvider();
    const status = await cloud.status();
    expect(status.provider).toBe("webdav");
    expect(status.configured).toBe(true);
    expect(status.location).toBe("https://dav.example.com/remote.php/dav/files/alice/cvplus");
    expect(status.items).toEqual([]);
    // PROPFIND hit the folder URL with Basic auth.
    expect(calls.at(-1)).toMatchObject({
      method: "PROPFIND",
      url: "https://dav.example.com/remote.php/dav/files/alice/cvplus/",
      auth: expectedAuth,
    });
  });

  it("pushes (MKCOL + PUT), lists (PROPFIND), pulls (GET) and deletes (DELETE)", async () => {
    const cloud = await loadProvider();
    const payload = Buffer.from("PK\u0003\u0004 fake zip bytes");
    const key = await cloud.push(payload, "My CV Backup");
    expect(key).toMatch(/-My-CV-Backup$/);
    expect(calls.map((c) => c.method).slice(0, 2)).toEqual(["MKCOL", "PUT"]);
    expect(calls[0].url).toBe("https://dav.example.com/remote.php/dav/files/alice/cvplus/");
    expect(calls[1].url).toBe(`https://dav.example.com/remote.php/dav/files/alice/cvplus/${encodeURIComponent(key)}.zip`);
    expect(calls.every((c) => c.auth === expectedAuth)).toBe(true);

    const items = await cloud.list();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ key, name: key, size: payload.length });
    expect(items[0].updatedAt).toBe("2026-06-01T10:00:00.000Z");

    const pulled = await cloud.pull(key);
    expect(Buffer.compare(pulled, payload)).toBe(0);

    await cloud.delete(key);
    expect(objects.size).toBe(0);
    expect(calls.at(-1)!.method).toBe("DELETE");
  });

  it("surfaces 401 as an authentication failure instead of silent success", async () => {
    const cloud = await loadProvider();
    process.env.WEBDAV_PASSWORD = "wrong-password";
    vi.resetModules();
    // fetch stub reads the closed-over expectedAuth; allow a wrong-auth path.
    const fetchMock = vi.fn(async () => jsonResponse(401));
    vi.stubGlobal("fetch", fetchMock);
    const mod = await import("../src/storage/cloud");
    const bad = mod.getCloudStorage();
    await expect(bad.push(Buffer.from("x"), "x")).rejects.toThrow(/authentication failed/i);
    // status() degrades to configured:false rather than claiming the cloud works.
    const status = await bad.status();
    expect(status.configured).toBe(false);
    expect(status.provider).toBe("webdav");
    expect(cloud).toBeTruthy();
  });

  it("reports a missing object (404) and refuses path-traversal keys", async () => {
    const cloud = await loadProvider();
    await expect(cloud.pull("does-not-exist")).rejects.toThrow(/not found/i);
    await expect(cloud.pull("../../etc/passwd")).rejects.toThrow();
    await expect(cloud.delete("a/b")).rejects.toThrow();
  });

  it("is unconfigured without WEBDAV_URL and refuses operations", async () => {
    process.env.CLOUD_PROVIDER = "webdav";
    process.env.WEBDAV_URL = "";
    vi.resetModules();
    const mod = await import("../src/storage/cloud");
    const cloud = mod.getCloudStorage();
    const status = await cloud.status();
    expect(status).toEqual({ configured: false, provider: "webdav", location: "webdav://(not configured)", items: [] });
    expect(await cloud.list()).toEqual([]);
    await expect(cloud.push(Buffer.from("x"), "x")).rejects.toThrow(/not configured/i);
    await expect(cloud.pull("k")).rejects.toThrow(/not configured/i);
  });
});
