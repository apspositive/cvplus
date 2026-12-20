import fs from "node:fs";
import path from "node:path";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { CloudItem, CloudStatus } from "@cvgood/shared";
import {
  CLOUD_LOCAL_DIR,
  CLOUD_PROVIDER,
  S3_ACCESS_KEY_ID,
  S3_BUCKET,
  S3_ENDPOINT,
  S3_REGION,
  S3_SECRET_ACCESS_KEY,
  WEBDAV_DIR,
  WEBDAV_PASSWORD,
  WEBDAV_URL,
  WEBDAV_USERNAME,
} from "../config";
import { HttpError } from "../utils/errors";
import { newId } from "../utils/ids";

export interface CloudStorage {
  status(): Promise<CloudStatus>;
  list(): Promise<CloudItem[]>;
  /** Store a zip buffer; returns the object key. */
  push(buf: Buffer, name: string): Promise<string>;
  /** Download a zip buffer by key. */
  pull(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}

function validateKey(key: string): string {
  if (typeof key !== "string" || !key.trim()) throw new HttpError(400, "Key is required");
  const clean = key.replace(/\.zip$/i, "");
  if (
    !clean ||
    clean.includes("/") ||
    clean.includes("\\") ||
    clean.includes("..") ||
    clean.includes("\0") ||
    clean.startsWith(".")
  ) {
    throw new HttpError(400, "Invalid cloud object key");
  }
  return clean;
}

function safeName(name: string): string {
  return (name || "project").replace(/[^a-zA-Z0-9._-]/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "project";
}

/* ------------------------------------------------------------------ */
/* Local cloud — zips stored under CLOUD_LOCAL_DIR, zero config        */
/* ------------------------------------------------------------------ */

class LocalCloud implements CloudStorage {
  private dir = CLOUD_LOCAL_DIR;

  async list(): Promise<CloudItem[]> {
    await fs.promises.mkdir(this.dir, { recursive: true });
    const entries = await fs.promises.readdir(this.dir);
    const items: CloudItem[] = [];
    for (const entry of entries) {
      if (!entry.endsWith(".zip")) continue;
      const stat = await fs.promises.stat(path.join(this.dir, entry));
      const key = entry.slice(0, -4);
      items.push({ key, name: key, size: stat.size, updatedAt: stat.mtime.toISOString() });
    }
    items.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    return items;
  }

  async push(buf: Buffer, name: string): Promise<string> {
    await fs.promises.mkdir(this.dir, { recursive: true });
    const key = `${newId()}-${safeName(name)}`;
    await fs.promises.writeFile(path.join(this.dir, `${key}.zip`), buf);
    return key;
  }

  async pull(key: string): Promise<Buffer> {
    const clean = validateKey(key);
    try {
      return await fs.promises.readFile(path.join(this.dir, `${clean}.zip`));
    } catch {
      throw new HttpError(404, `Cloud object not found: ${clean}`);
    }
  }

  async delete(key: string): Promise<void> {
    const clean = validateKey(key);
    await fs.promises.rm(path.join(this.dir, `${clean}.zip`), { force: true });
  }

  async status(): Promise<CloudStatus> {
    let items: CloudItem[] = [];
    try {
      items = await this.list();
    } catch {
      items = [];
    }
    return { configured: true, provider: "local", location: this.dir, items };
  }
}

/* ------------------------------------------------------------------ */
/* S3 cloud (MinIO / AWS S3 / any S3-compatible endpoint)              */
/* ------------------------------------------------------------------ */

class S3Cloud implements CloudStorage {
  private client: S3Client;
  private bucket: string;

  constructor() {
    this.bucket = S3_BUCKET;
    this.client = new S3Client({
      region: S3_REGION,
      forcePathStyle: true,
      ...(S3_ENDPOINT ? { endpoint: S3_ENDPOINT } : {}),
      ...(S3_ACCESS_KEY_ID && S3_SECRET_ACCESS_KEY
        ? { credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY } }
        : {}),
    });
  }

  private configured(): boolean {
    return this.bucket !== "";
  }

  async list(): Promise<CloudItem[]> {
    if (!this.configured()) return [];
    const res = await this.client.send(new ListObjectsV2Command({ Bucket: this.bucket }));
    const items: CloudItem[] = [];
    for (const obj of res.Contents ?? []) {
      const key = obj.Key ?? "";
      if (!key.endsWith(".zip")) continue;
      items.push({
        key: key.slice(0, -4),
        name: key.slice(0, -4),
        size: obj.Size ?? 0,
        updatedAt: obj.LastModified?.toISOString() ?? new Date(0).toISOString(),
      });
    }
    return items;
  }

  async push(buf: Buffer, name: string): Promise<string> {
    const key = `${newId()}-${safeName(name)}`;
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: `${key}.zip`, Body: buf, ContentType: "application/zip" }),
    );
    return key;
  }

  async pull(key: string): Promise<Buffer> {
    const clean = validateKey(key);
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: `${clean}.zip` }));
      const body = res.Body as any;
      if (body instanceof Uint8Array) return Buffer.from(body);
      if (body && typeof body.transformToByteArray === "function") {
        return Buffer.from(await body.transformToByteArray());
      }
      return Buffer.alloc(0);
    } catch (err) {
      if ((err as any)?.$metadata?.httpStatusCode === 404) throw new HttpError(404, `Cloud object not found: ${clean}`);
      throw new HttpError(502, `S3 error: ${(err as Error)?.message ?? String(err)}`);
    }
  }

  async delete(key: string): Promise<void> {
    const clean = validateKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: `${clean}.zip` }));
  }

  async status(): Promise<CloudStatus> {
    if (!this.configured()) {
      return { configured: false, provider: "s3", location: "s3://(bucket not configured)", items: [] };
    }
    try {
      const items = await this.list();
      return { configured: true, provider: "s3", location: `s3://${this.bucket}`, items };
    } catch {
      return { configured: false, provider: "s3", location: `s3://${this.bucket}`, items: [] };
    }
  }
}

let instance: CloudStorage | null = null;

/* ------------------------------------------------------------------ */
/* WebDAV cloud (Nextcloud, ownCloud, Box, Koofr, …)                   */
/* ------------------------------------------------------------------ */

/**
 * Minimal WebDAV storage using the standard HTTP verbs (PROPFIND/PUT/GET/
 * DELETE) — no SDK. Works with any WebDAV server (Nextcloud, ownCloud, Box,
 * Koofr, Apache mod_dav, …). Objects live in `WEBDAV_URL/<WEBDAV_DIR>/<key>.zip`.
 */
class WebDavCloud implements CloudStorage {
  private base = WEBDAV_URL;
  private dir = WEBDAV_DIR;

  private configured(): boolean {
    return this.base !== "";
  }

  /** Base directory URL (`<WEBDAV_URL>/<dir>`), normalized without trailing slash. */
  private dirUrl(): string {
    return `${this.base}/${encodeURIComponent(this.dir)}`;
  }

  private objectUrl(key: string): string {
    return `${this.dirUrl()}/${encodeURIComponent(key)}.zip`;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { ...extra };
    if (WEBDAV_USERNAME || WEBDAV_PASSWORD) {
      h.Authorization = `Basic ${Buffer.from(`${WEBDAV_USERNAME}:${WEBDAV_PASSWORD}`).toString("base64")}`;
    }
    return h;
  }

  /** Create the collection (and ignore "already exists"). */
  private async ensureDir(): Promise<void> {
    const res = await fetch(this.dirUrl() + "/", { method: "MKCOL", headers: this.headers() });
    // 201 created, 405 already exists, 301/409 for existing parents — all fine.
    if (res.ok || res.status === 405 || res.status === 409 || res.status === 301 || res.status === 302) return;
    if (res.status === 401 || res.status === 403) throw new HttpError(502, `WebDAV authentication failed (${res.status})`);
    throw new HttpError(502, `WebDAV could not create the cloud folder (${res.status})`);
  }

  async list(): Promise<CloudItem[]> {
    if (!this.configured()) return [];
    const res = await fetch(this.dirUrl() + "/", {
      method: "PROPFIND",
      headers: this.headers({ Depth: "1", "Content-Type": "application/xml; charset=utf-8" }),
      body:
        '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/></d:prop></d:propfind>',
    });
    if (res.status === 404) return [];
    if (res.status === 401 || res.status === 403) throw new HttpError(502, `WebDAV authentication failed (${res.status})`);
    if (!res.ok && res.status !== 207) throw new HttpError(502, `WebDAV list failed (${res.status})`);
    const xml = await res.text();
    const items: CloudItem[] = [];
    for (const response of xml.split(/<(?:\w+:)?response\b/i).slice(1)) {
      if (/<(?:\w+:)?collection\b/i.test(response)) continue; // directories
      const hrefMatch = response.match(/<(?:\w+:)?href>([^<]+)<\/(?:\w+:)?href>/i);
      if (!hrefMatch) continue;
      let href = decodeURIComponent(hrefMatch[1].trim());
      href = href.replace(/\/+$/, "");
      const file = href.slice(href.lastIndexOf("/") + 1);
      if (!file.endsWith(".zip")) continue;
      const key = file.slice(0, -4);
      const lenMatch = response.match(/<(?:\w+:)?getcontentlength>([^<]+)<\/(?:\w+:)?getcontentlength>/i);
      const modMatch = response.match(/<(?:\w+:)?getlastmodified>([^<]+)<\/(?:\w+:)?getlastmodified>/i);
      const updated = modMatch ? new Date(modMatch[1]) : new Date(0);
      items.push({
        key,
        name: key,
        size: lenMatch ? Number(lenMatch[1]) || 0 : 0,
        updatedAt: Number.isNaN(updated.getTime()) ? new Date(0).toISOString() : updated.toISOString(),
      });
    }
    items.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    return items;
  }

  async push(buf: Buffer, name: string): Promise<string> {
    if (!this.configured()) throw new HttpError(503, "WebDAV cloud is not configured (set WEBDAV_URL)");
    await this.ensureDir();
    const key = `${newId()}-${safeName(name)}`;
    const res = await fetch(this.objectUrl(key), {
      method: "PUT",
      headers: this.headers({ "Content-Type": "application/zip" }),
      body: buf,
    });
    if (!res.ok) throw new HttpError(502, `WebDAV upload failed (${res.status})`);
    return key;
  }

  async pull(key: string): Promise<Buffer> {
    if (!this.configured()) throw new HttpError(503, "WebDAV cloud is not configured (set WEBDAV_URL)");
    const clean = validateKey(key);
    const res = await fetch(this.objectUrl(clean), { method: "GET", headers: this.headers() });
    if (res.status === 404) throw new HttpError(404, `Cloud object not found: ${clean}`);
    if (!res.ok) throw new HttpError(502, `WebDAV download failed (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }

  async delete(key: string): Promise<void> {
    if (!this.configured()) throw new HttpError(503, "WebDAV cloud is not configured (set WEBDAV_URL)");
    const clean = validateKey(key);
    const res = await fetch(this.objectUrl(clean), { method: "DELETE", headers: this.headers() });
    if (!res.ok && res.status !== 404) throw new HttpError(502, `WebDAV delete failed (${res.status})`);
  }

  async status(): Promise<CloudStatus> {
    if (!this.configured()) {
      return { configured: false, provider: "webdav", location: "webdav://(not configured)", items: [] };
    }
    const location = `${this.base}/${this.dir}`;
    try {
      const items = await this.list();
      return { configured: true, provider: "webdav", location, items };
    } catch {
      return { configured: false, provider: "webdav", location, items: [] };
    }
  }
}

export function getCloudStorage(): CloudStorage {
  if (!instance) {
    instance =
      CLOUD_PROVIDER === "s3" ? new S3Cloud() : CLOUD_PROVIDER === "webdav" ? new WebDavCloud() : new LocalCloud();
  }
  return instance;
}
