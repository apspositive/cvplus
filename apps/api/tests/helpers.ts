import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Express } from "express";
import request from "supertest";
import type { User, UserRole } from "@cvgood/shared";

/**
 * Set up the API against a fresh temp DATA_DIR with the converter pointed at a
 * never-listening port (port 1 → connection refused → graceful degradation).
 * Uses a dynamic import so src/config.ts reads the env we just set.
 */
export async function setupApi(): Promise<{ app: Express; dataDir: string }> {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "cvgood-api-"));
  process.env.DATA_DIR = dataDir;
  process.env.CLOUD_LOCAL_DIR = path.join(dataDir, "cloud");
  process.env.CONVERTER_URL = "http://127.0.0.1:1";
  process.env.SEED_DEMO = "false";
  process.env.NODE_ENV = "test";
  const mod = await import("../src/index");
  return { app: mod.app, dataDir };
}

/** supertest parser that buffers the raw body as text (for SSE responses). */
export function sseParser() {
  return (res: any, callback: any) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: any) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    res.on("end", () => callback(null, Buffer.concat(chunks).toString("utf8")));
  };
}

/** Register a real user through the API; returns the public user + authed agent. */
export async function registerUser(
  app: Express,
  input: { email: string; password: string; name?: string },
): Promise<{ user: User; agent: ReturnType<typeof request.agent> }> {
  const res = await request(app)
    .post("/api/auth/register")
    .send({ email: input.email, password: input.password, name: input.name })
    .expect(201);
  const agent = request.agent(app);
  // The register endpoint sets the session cookie; the agent now carries it.
  const login = await agent.post("/api/auth/login").send({ email: input.email, password: input.password }).expect(200);
  return { user: login.body.user as User, agent };
}

/** Register a user and promote them to a role via the (admin) test bypass. */
export async function registerWithRole(
  app: Express,
  input: { email: string; password: string; name?: string; role: UserRole },
): Promise<{ user: User; agent: ReturnType<typeof request.agent> }> {
  const { user, agent } = await registerUser(app, input);
  await request(app).patch(`/api/admin/users/${user.id}`).send({ role: input.role }).expect(200);
  return { user, agent };
}

/** Impersonate a user via the test-mode bypass headers. */
export function asUser(app: Express, id: string, role: UserRole = "candidate") {
  return request.agent(app).set("x-test-user-id", id).set("x-test-role", role);
}
