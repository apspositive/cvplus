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

export function getCloudStorage(): CloudStorage {
  if (!instance) {
    instance = CLOUD_PROVIDER === "s3" ? new S3Cloud() : new LocalCloud();
  }
  return instance;
}
