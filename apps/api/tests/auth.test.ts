import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import request from "supertest";
import type { Express } from "express";
import { registerUser, setupApi } from "./helpers";

let app: Express;
let dataDir: string;

beforeAll(async () => {
  ({ app, dataDir } = await setupApi());
});

describe("auth API", () => {
  it("registers an account (first user becomes admin) and sets a session cookie", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ email: "First@Example.com", password: "password123", name: "First User" })
      .expect(201);
    expect(res.body.user.email).toBe("first@example.com"); // normalized
    expect(res.body.user.role).toBe("admin"); // very first account
    expect(res.headers["set-cookie"]).toBeDefined();
    expect(res.body.user).not.toHaveProperty("passwordHash");
  });

  it("rejects weak passwords and invalid emails", async () => {
    await request(app).post("/api/auth/register").send({ email: "a@b.co", password: "short" }).expect(400);
    await request(app).post("/api/auth/register").send({ email: "not-an-email", password: "longenough" }).expect(400);
  });

  it("rejects duplicate emails", async () => {
    await registerUser(app, { email: "dup@cvgood.dev", password: "password123" });
    await request(app).post("/api/auth/register").send({ email: "dup@cvgood.dev", password: "password123" }).expect(409);
  });

  it("logs in, exposes /me and logs out", async () => {
    const { agent } = await registerUser(app, { email: "cand@cvgood.dev", password: "password123", name: "Cand" });
    await request(app).post("/api/auth/login").send({ email: "cand@cvgood.dev", password: "wrong-password" }).expect(401);
    const me = await agent.get("/api/auth/me").expect(200);
    expect(me.body.user.email).toBe("cand@cvgood.dev");
    expect(me.body.user.role).toBe("candidate");

    await agent.post("/api/auth/logout").expect(200);
    await agent.get("/api/auth/me").expect(401);
  });

  it("rate-limits repeated failed logins", async () => {
    const email = "ratelimit@cvgood.dev";
    await registerUser(app, { email, password: "password123" });
    const agent = request.agent(app);
    let saw429 = false;
    for (let i = 0; i < 12; i++) {
      const res = await agent.post("/api/auth/login").send({ email, password: "nope" });
      if (res.status === 429) {
        saw429 = true;
        break;
      }
      expect(res.status).toBe(401);
    }
    expect(saw429).toBe(true);
  });

  it("updates the profile via PATCH /me", async () => {
    const { agent } = await registerUser(app, { email: "profile@cvgood.dev", password: "password123", name: "P" });
    const res = await agent
      .patch("/api/me")
      .send({ headline: "Dev", skills: ["Go", "Rust"], location: "Oslo", tags: ["backend"] })
      .expect(200);
    expect(res.body.user.profile.headline).toBe("Dev");
    expect(res.body.user.profile.skills).toEqual(["Go", "Rust"]);
    const me = await agent.get("/api/auth/me").expect(200);
    expect(me.body.user.profile.location).toBe("Oslo");
  });

  it("rejects invalid or expired sessions", async () => {
    await request(app).get("/api/projects").set("Cookie", "cvgood_session=not-a-real-token").expect(401);
  });

  it("issues bearer tokens for mobile/API clients", async () => {
    await registerUser(app, { email: "mobile@cvgood.dev", password: "password123" });
    const login = await request(app)
      .post("/api/auth/login?token=true")
      .send({ email: "mobile@cvgood.dev", password: "password123" })
      .expect(200);
    const token = login.body.token as string;
    expect(typeof token).toBe("string");
    expect(login.body.user.email).toBe("mobile@cvgood.dev");

    // The bearer token authenticates API calls without any cookie.
    const res = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`).expect(200);
    expect(res.body.user.email).toBe("mobile@cvgood.dev");

    // Projects created via bearer belong to the same user.
    const created = await request(app)
      .post("/api/projects")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "From Mobile" })
      .expect(201);
    expect(created.body.ownerId).toBe(login.body.user.id);

    // A garbage bearer token is rejected.
    await request(app).get("/api/auth/me").set("Authorization", "Bearer not-a-token").expect(401);
  });

  it("register supports token mode too", async () => {
    const res = await request(app)
      .post("/api/auth/register?token=true")
      .send({ email: "mobile2@cvgood.dev", password: "password123", name: "M2" })
      .expect(201);
    expect(typeof res.body.token).toBe("string");
    expect(res.headers["set-cookie"]).toBeUndefined(); // no cookie in token mode
  });

  it("lets an admin change roles and refuses self-demotion", async () => {
    const { user: boss, agent: bossAgent } = await registerUser(app, { email: "boss@cvgood.dev", password: "password123" });
    // promote the freshly registered candidate to admin first
    await request(app).patch(`/api/admin/users/${boss.id}`).send({ role: "admin" }).expect(200);
    await bossAgent.patch(`/api/admin/users/${boss.id}`).send({ role: "hr" }).expect(400); // self-demotion refused
    // non-admins cannot change roles
    await request(app)
      .patch("/api/admin/users/anything")
      .send({ role: "hr" })
      .set("x-test-user-id", "cand1")
      .set("x-test-role", "candidate")
      .expect(403);
  });
});

describe("password reset (forgot password)", () => {
  it("issues a reset link for an existing account and lets it change the password", async () => {
    await registerUser(app, { email: "reset@cvgood.dev", password: "password123" });
    const forgot = await request(app)
      .post("/api/auth/forgot-password")
      .send({ email: "reset@cvgood.dev" })
      .expect(200);
    expect(forgot.body.ok).toBe(true);
    expect(forgot.body.message).toContain("reset link");
    // Dev/test mode returns the link so the flow works without a mail server.
    const resetLink = forgot.body.resetLink as string;
    expect(resetLink).toContain("/login?reset=");
    const token = new URL(resetLink).searchParams.get("reset")!;
    expect(token.length).toBeGreaterThan(16);

    // Weak passwords are rejected before touching the account.
    await request(app).post("/api/auth/reset-password").send({ token, password: "short" }).expect(400);
    await request(app).post("/api/auth/reset-password").send({ token, password: "newpassword456" }).expect(200);

    // The new password signs in; the old one no longer works.
    await request(app).post("/api/auth/login").send({ email: "reset@cvgood.dev", password: "newpassword456" }).expect(200);
    await request(app).post("/api/auth/login").send({ email: "reset@cvgood.dev", password: "password123" }).expect(401);

    // A used token cannot be reused.
    await request(app).post("/api/auth/reset-password").send({ token, password: "another123" }).expect(400);
  });

  it("does not reveal whether the email exists", async () => {
    const res = await request(app)
      .post("/api/auth/forgot-password")
      .send({ email: "nobody@cvgood.dev" })
      .expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.message).toContain("reset link");
    expect(res.body.resetLink).toBeUndefined();
  });

  it("rejects malformed requests", async () => {
    await request(app).post("/api/auth/forgot-password").send({ email: "not-an-email" }).expect(400);
    await request(app).post("/api/auth/reset-password").send({ token: "", password: "longenough123" }).expect(400);
  });

  it("rejects expired reset tokens", async () => {
    const { user } = await registerUser(app, { email: "expired@cvgood.dev", password: "password123" });
    const forgot = await request(app)
      .post("/api/auth/forgot-password")
      .send({ email: "expired@cvgood.dev" })
      .expect(200);
    const token = new URL(forgot.body.resetLink as string).searchParams.get("reset")!;

    // Age the stored token: rewrite the user record with an already-expired expiry.
    const file = path.join(dataDir, "users", `${user.id}.json`);
    const raw = JSON.parse(readFileSync(file, "utf8")) as { passwordReset?: { token: string; expiresAt: number } };
    if (!raw.passwordReset) throw new Error("expected a stored reset token");
    raw.passwordReset.expiresAt = Date.now() - 1000;
    writeFileSync(file, JSON.stringify(raw, null, 2));

    await request(app).post("/api/auth/reset-password").send({ token, password: "newpassword123" }).expect(400);
  });
});
