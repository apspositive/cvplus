import crypto from "node:crypto";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { setupApi } from "./helpers";
// The desktop license module is plain ESM shared with the Electron main process.
import {
  LicenseManager,
  createFileStorage,
  normalizedKey,
  verifyLeaseToken,
  isProtectedSafeStorage,
  PRODUCT_SLUG,
} from "../../desktop/license.mjs";

/* ------------------------------------------------------------------ */
/* Lease signing helpers (Ed25519, same dev key as second-life-web)     */
/* ------------------------------------------------------------------ */

const DEV_SEED_B64 = "Q9B+kBHm3Cv7KXiSTMsxWacOWuyNt0KPJije3l0NXJ8=";
const DEV_PUBLIC_B64 = "90tntMnQIYPerKe7it+mJLOxU5i+dsZy4UZsj+/vny8=";

function signingKey() {
  // Ed25519 PKCS8 prefix for a raw 32-byte seed.
  const prefix = Buffer.from("302e020100300506032b657004220420", "hex");
  return crypto.createPrivateKey({
    key: Buffer.concat([prefix, Buffer.from(DEV_SEED_B64, "base64")]),
    format: "der",
    type: "pkcs8",
  });
}

function signLease(
  payload: Record<string, unknown>,
  opts: { header?: Record<string, unknown>; key?: crypto.KeyObject } = {},
): string {
  const header = { alg: "EdDSA", typ: "SL-LIC", kid: "sl-v1", ...(opts.header ?? {}) };
  const h = Buffer.from(JSON.stringify(header)).toString("base64url");
  const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.sign(null, Buffer.from(`${h}.${p}`), opts.key ?? signingKey());
  return `${h}.${p}.${sig.toString("base64url")}`;
}

function leasePayload(overrides: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    v: 1,
    iss: "second-life",
    aud: PRODUCT_SLUG,
    sub: "lic_1",
    plan: "lifetime",
    sid: "sess_1",
    did: "device-1",
    iat: now,
    exp: now + 60,
    jti: "j1",
    ...overrides,
  };
}

const VALID_KEY = "SL-ABCD-EFGH-JKMN-PQRS-TVWX-YZ23";

/* ------------------------------------------------------------------ */
/* Pure helpers                                                         */
/* ------------------------------------------------------------------ */

describe("normalizedKey", () => {
  it("normalises lowercase and spacing", () => {
    expect(normalizedKey("  sl abcd efgh jkmn pqrs tvwx yz23 ")).toBe(VALID_KEY);
  });
  it("rejects ambiguous characters and wrong lengths", () => {
    expect(normalizedKey("SL-ABCD-EFGH-JKMN-PQRS-TVWX-YZ2I")).toBeNull(); // I not allowed
    expect(normalizedKey("SL-ABCD")).toBeNull();
    expect(normalizedKey("XX-ABCD-EFGH-JKMN-PQRS-TVWX-YZ23")).toBeNull();
  });
});

describe("verifyLeaseToken", () => {
  const now = Math.floor(Date.now() / 1000);
  const expected = { expectedProduct: PRODUCT_SLUG, expectedDeviceId: "device-1", publicKeyBase64: DEV_PUBLIC_B64 };

  it("accepts a valid lease signed by the pinned dev key", () => {
    const lease = verifyLeaseToken(signLease(leasePayload()), { ...expected, nowSeconds: now });
    expect(lease.did).toBe("device-1");
    expect(lease.aud).toBe(PRODUCT_SLUG);
  });

  it("rejects a lease for another product (IA key in the CV Plus app)", () => {
    const token = signLease(leasePayload({ aud: "interview-assistant" }));
    expect(() => verifyLeaseToken(token, { ...expected, nowSeconds: now })).toThrow("wrong_product");
  });

  it("rejects a lease issued for another device", () => {
    const token = signLease(leasePayload({ did: "other-device" }));
    expect(() => verifyLeaseToken(token, { ...expected, nowSeconds: now })).toThrow("wrong_device");
  });

  it("rejects an expired lease", () => {
    const token = signLease(leasePayload({ iat: now - 120, exp: now - 60 }));
    expect(() => verifyLeaseToken(token, { ...expected, nowSeconds: now })).toThrow("expired");
  });

  it("rejects a wrong issuer and a tampered payload", () => {
    expect(() =>
      verifyLeaseToken(signLease(leasePayload({ iss: "evil" })), { ...expected, nowSeconds: now }),
    ).toThrow("wrong_issuer");
    const token = signLease(leasePayload());
    const [h, , s] = token.split(".");
    const tampered = Buffer.from(JSON.stringify(leasePayload({ did: "device-2" }))).toString("base64url");
    expect(() => verifyLeaseToken(`${h}.${tampered}.${s}`, { ...expected, nowSeconds: now })).toThrow(
      "invalid_signature",
    );
  });

  it("rejects a token signed by a different key and malformed input", () => {
    const { privateKey } = crypto.generateKeyPairSync("ed25519");
    const token = signLease(leasePayload(), { key: privateKey });
    expect(() => verifyLeaseToken(token, { ...expected, nowSeconds: now })).toThrow("invalid_signature");
    expect(() => verifyLeaseToken("not-a-token", { ...expected, nowSeconds: now })).toThrow("malformed");
    const badAlg = signLease(leasePayload(), { header: { alg: "none" } });
    expect(() => verifyLeaseToken(badAlg, { ...expected, nowSeconds: now })).toThrow("unsupported_algorithm");
  });
});

describe("isProtectedSafeStorage", () => {
  const keyring = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
  };
  const basicText = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "basic_text",
  };
  const unavailable = { isEncryptionAvailable: () => false };

  it("accepts a real OS keyring backend", () => {
    expect(isProtectedSafeStorage(keyring, "linux")).toBe(true);
    expect(isProtectedSafeStorage(keyring, "darwin")).toBe(true);
  });

  it("rejects Linux basic_text even though isEncryptionAvailable() is true", () => {
    expect(isProtectedSafeStorage(basicText, "linux")).toBe(false);
  });

  it("fails closed on Linux when the backend is missing or unrecognized", () => {
    expect(isProtectedSafeStorage({ isEncryptionAvailable: () => true }, "linux")).toBe(false);
    expect(
      isProtectedSafeStorage({ isEncryptionAvailable: () => true, getSelectedStorageBackend: () => "unknown" }, "linux"),
    ).toBe(false);
    expect(
      isProtectedSafeStorage({ isEncryptionAvailable: () => true, getSelectedStorageBackend: () => "" }, "linux"),
    ).toBe(false);
    expect(
      isProtectedSafeStorage(
        { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => "kwallet5" },
        "linux",
      ),
    ).toBe(true);
  });

  it("rejects unavailable or missing safeStorage", () => {
    expect(isProtectedSafeStorage(unavailable, "darwin")).toBe(false);
    expect(isProtectedSafeStorage(undefined, "darwin")).toBe(false);
    expect(
      isProtectedSafeStorage(
        {
          isEncryptionAvailable: () => {
            throw new Error("boom");
          },
        },
        "darwin",
      ),
    ).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Secure storage                                                       */
/* ------------------------------------------------------------------ */

describe("createFileStorage", () => {
  it("refuses to persist the license key without encryption unless explicitly allowed", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "cvplus-store-"));
    const storage = createFileStorage(dir);
    expect(() => storage.set("licenseKey", VALID_KEY)).toThrow("secure_storage_unavailable");
    expect(existsSync(path.join(dir, "license.json"))).toBe(false);
    // Non-secret values (installation id) may still be stored.
    storage.set("installationId", "abc123");
    expect(storage.get("installationId")).toBe("abc123");
  });

  it("stores the key encrypted when encrypt/decrypt are supplied", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "cvplus-store-"));
    const enc = (v: string) => Buffer.from(`x:${v}`).toString("base64");
    const dec = (v: string) => Buffer.from(v, "base64").toString("utf8").replace(/^x:/, "");
    const storage = createFileStorage(dir, { encrypt: enc, decrypt: dec });
    storage.set("licenseKey", VALID_KEY);
    expect(storage.get("licenseKey")).toBe(VALID_KEY);
    const raw = readFileSync(path.join(dir, "license.json"), "utf8");
    expect(raw).not.toContain(VALID_KEY);
    expect(raw).toContain("enc:");
  });
});

/* ------------------------------------------------------------------ */
/* LicenseManager state machine with fake fetch                         */
/* ------------------------------------------------------------------ */

describe("LicenseManager", () => {
  let clock = 1_700_000_000_000;
  let notify: (data: unknown) => void;
  let calls: { path: string; body: Record<string, unknown> }[];
  let responses: Record<string, (body: Record<string, unknown>) => { status: number; data: unknown }>;
  let storageMap: Map<string, string>;
  let fetchImpl: any;

  const fakeStorage = () => ({
    get: (name: string) => storageMap.get(name) ?? null,
    set: (name: string, value: string) => void storageMap.set(name, value),
    remove: (name: string) => void storageMap.delete(name),
  });

  const manager = (opts: Record<string, unknown> = {}) =>
    new LicenseManager({
      storage: fakeStorage(),
      fetch: fetchImpl,
      now: () => clock,
      storageDir: mkdtempSync(path.join(os.tmpdir(), "cvplus-lic-")),
      deviceId: "device-1",
      setInterval: (() => ({ unref() {}, id: 1 })) as unknown as typeof setInterval,
      clearInterval: (() => {}) as typeof clearInterval,
      ...opts,
    });

  const okActivation = (body: Record<string, unknown>) => {
    const nowSec = Math.floor(clock / 1000);
    return {
      status: 200,
      data: {
        ok: true,
        license: {
          keyHint: "YZ23",
          productSlug: PRODUCT_SLUG,
          productName: "CV Plus",
          planCode: "lifetime",
          planName: "Lifetime",
          status: "active",
          expiresAt: null,
          maxConcurrent: 1,
        },
        session: {
          id: "sess_1",
          token: "session-token-secret",
          expiresAt: nowSec + 300,
          leaseSeconds: 60,
          heartbeatIntervalSeconds: 15,
        },
        token: signLease(
          leasePayload({
            did: "device-1",
            aud: String(body.productSlug ?? PRODUCT_SLUG),
            iat: nowSec,
            exp: nowSec + 60,
          }),
        ),
        serverTime: nowSec,
      },
    };
  };

  beforeEach(() => {
    clock = 1_700_000_000_000;
    storageMap = new Map();
    calls = [];
    notify = () => {};
    responses = {};
    fetchImpl = async (url: string, init: { body: string }) => {
      const p = new URL(url).pathname;
      const body = JSON.parse(init.body);
      calls.push({ path: p, body });
      const handler = responses[p];
      const out = handler ? handler(body) : { status: 500, data: { error: "unexpected" } };
      return { status: out.status, json: async () => out.data };
    };
  });

  it("activates, stores the key and snapshots no secrets", async () => {
    responses["/api/license/activate"] = okActivation;
    const m = manager({ onChange: (s: unknown) => notify(s) });
    const snap = await m.activate(VALID_KEY);
    expect(snap.status).toBe("licensed");
    expect(snap.isLicensed).toBe(true);
    expect(snap.license?.productName).toBe("CV Plus");
    expect(snap.license?.keyHint).toBe("YZ23");
    expect(snap.productSlug).toBe(PRODUCT_SLUG);
    expect(snap.keyPersisted).toBe(true);
    expect(storageMap.get("licenseKey")).toBe(VALID_KEY);
    expect(snap.purchaseUrl).toMatch(/#pricing$/);
    const json = JSON.stringify(snap);
    expect(json).not.toContain(VALID_KEY);
    expect(json).not.toContain("session-token-secret");
    expect(json).not.toContain("sessionToken");
    expect(json).not.toContain('"token"');
    // The activation sent the CV Plus product slug.
    expect(calls[0].body.productSlug).toBe("cv-plus");
    m.shutdown();
  });

  it("surfaces a product mismatch as a blocked state (IA key in CV Plus)", async () => {
    responses["/api/license/activate"] = () => ({ status: 403, data: { error: "product_mismatch" } });
    const m = manager();
    const snap = await m.activate(VALID_KEY);
    expect(snap.status).toBe("blocked");
    expect(snap.isLicensed).toBe(false);
    expect(snap.reason).toBe("This license key is for a different product.");
    expect(storageMap.has("licenseKey")).toBe(false);
    m.shutdown();
  });

  it("maps license_in_use with retry hint and transient server errors", async () => {
    responses["/api/license/activate"] = () => ({
      status: 409,
      data: { error: "license_in_use", retryAfterSeconds: 45 },
    });
    let m = manager();
    let snap = await m.activate(VALID_KEY);
    expect(snap.status).toBe("blocked");
    expect(snap.reason).toContain("another computer");
    expect(snap.reason).toContain("45 seconds");

    responses["/api/license/activate"] = () => ({ status: 503, data: { error: "unavailable" } });
    m = manager();
    snap = await m.activate(VALID_KEY);
    expect(snap.reason).toBe("The license server is temporarily unavailable. Please try again.");
  });

  it("blocks on offline network failure and on an invalid key without calling the server", async () => {
    fetchImpl = async () => {
      throw new TypeError("fetch failed");
    };
    let m = manager();
    let snap = await m.activate(VALID_KEY);
    expect(snap.status).toBe("blocked");
    expect(snap.reason).toBe("Could not reach the license server. Check your internet connection and try again.");

    calls = [];
    m = manager();
    snap = await m.activate("not-a-key");
    expect(snap.status).toBe("blocked");
    expect(snap.reason).toContain("SL-XXXX");
    expect(calls).toHaveLength(0);
  });

  it("blocks when the lease is for a different product or device even if the server answered 200", async () => {
    responses["/api/license/activate"] = (body) => {
      const nowSec = Math.floor(clock / 1000);
      const base = okActivation(body);
      return {
        status: 200,
        data: {
          ...(base.data as Record<string, unknown>),
          token: signLease(leasePayload({ did: "device-1", aud: "interview-assistant", iat: nowSec, exp: nowSec + 60 })),
        },
      };
    };
    let m = manager();
    let snap = await m.activate(VALID_KEY);
    expect(snap.status).toBe("blocked");
    expect(snap.reason).toBe("The license token is for a different product.");
    expect(storageMap.has("licenseKey")).toBe(false);

    responses["/api/license/activate"] = (body) => {
      const nowSec = Math.floor(clock / 1000);
      const base = okActivation(body);
      return {
        status: 200,
        data: {
          ...(base.data as Record<string, unknown>),
          token: signLease(leasePayload({ did: "another-device", iat: nowSec, exp: nowSec + 60 })),
        },
      };
    };
    m = manager();
    snap = await m.activate(VALID_KEY);
    expect(snap.reason).toBe("The license token was issued for a different computer.");
  });

  it("rechecks a stored key on every launch and blocks after sleep before the timer ticks", async () => {
    responses["/api/license/activate"] = okActivation;
    storageMap.set("licenseKey", VALID_KEY);
    for (const appVersion of ["1.0", "2.0"]) {
      const m = manager({ appVersion });
      await m.bootstrap();
      expect(m.snapshot().isLicensed).toBe(true);
      expect(calls.at(-1)?.body.appVersion).toBe(appVersion);
      clock += 61_000;
      expect(m.snapshot().isLicensed).toBe(false);
      m.shutdown();
    }
  });

  it("locks when the heartbeat reports the session ended", async () => {
    responses["/api/license/activate"] = okActivation;
    responses["/api/license/heartbeat"] = () => ({ status: 401, data: { error: "session_invalid" } });
    const m = manager();
    await m.activate(VALID_KEY);
    await m.heartbeatNow();
    expect(m.snapshot().status).toBe("blocked");
    expect(m.snapshot().reason).toBe("The online license session ended. Activate again to continue.");
    m.shutdown();
  });

  function managerWithTick() {
    let tick: (() => void) | null = null;
    const m = new LicenseManager({
      storage: fakeStorage(),
      fetch: fetchImpl,
      now: () => clock,
      deviceId: "device-1",
      setInterval: ((fn: () => void, ms: number) => {
        if (ms <= 300) tick = fn;
        return { unref() {}, id: 1 };
      }) as unknown as typeof setInterval,
      clearInterval: (() => {}) as typeof clearInterval,
    });
    return {
      tick: async () => {
        tick?.();
      },
      manager: m,
    };
  }

  it("locks when the signed lease expires without a successful heartbeat", async () => {
    responses["/api/license/activate"] = okActivation;
    fetchImpl = async (url: string, init: { body: string }) => {
      const p = new URL(url).pathname;
      const body = JSON.parse(init.body);
      if (p === "/api/license/activate") return { status: 200, json: async () => okActivation(body).data };
      throw new TypeError("network down");
    };
    const { tick, manager: m } = managerWithTick();
    await m.activate(VALID_KEY);
    expect(m.snapshot().status).toBe("licensed");
    clock += 61_000;
    await tick();
    expect(m.snapshot().status).toBe("blocked");
    expect(m.snapshot().reason).toContain("online license check expired");
  });

  it("keeps the key memory-only when keyPersisted is false (no secure storage)", async () => {
    responses["/api/license/activate"] = okActivation;
    const m = manager({ keyPersisted: false });
    const snap = await m.activate(VALID_KEY);
    expect(snap.status).toBe("licensed");
    expect(snap.keyPersisted).toBe(false);
    expect(storageMap.has("licenseKey")).toBe(false);
    m.shutdown();
  });

  it("bootstrap with a stored key re-validates it; deactivate clears it", async () => {
    storageMap.set("licenseKey", VALID_KEY);
    responses["/api/license/activate"] = okActivation;
    responses["/api/license/deactivate"] = () => ({ status: 200, data: { ok: true } });
    const m = manager();
    await m.bootstrap();
    expect(m.snapshot().status).toBe("licensed");
    await m.deactivate();
    expect(m.snapshot().status).toBe("unlicensed");
    expect(storageMap.has("licenseKey")).toBe(false);
    expect(calls.some((c) => c.path === "/api/license/deactivate")).toBe(true);
    expect(calls.find((c) => c.path === "/api/license/deactivate")?.body.sessionToken).toBe("session-token-secret");
    m.shutdown();
  });

  it("bootstrap with no stored key reports unlicensed without a network call", async () => {
    const m = manager();
    const snap = await m.bootstrap();
    expect(snap.status).toBe("unlicensed");
    expect(calls).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ */
/* API trust boundary + gating                                          */
/* ------------------------------------------------------------------ */

describe("desktop license API", () => {
  let app: Express;
  let previousFlag: string | undefined;
  const licensedSnapshot = {
    status: "licensed" as const,
    isLicensed: true,
    reason: null,
    license: { keyHint: "YZ23", productName: "CV Plus", planName: "Lifetime", planCode: "lifetime", expiresAt: null },
    serverUrl: "http://127.0.0.1:8788",
    productSlug: "cv-plus",
    appVersion: "0.1.0",
    keyPersisted: true,
    purchaseUrl: "http://127.0.0.1:8788/#pricing",
    portalUrl: "http://127.0.0.1:8788/license.html",
  };
  const blockedSnapshot = {
    ...licensedSnapshot,
    status: "blocked" as const,
    isLicensed: false,
    reason: "This license key is for a different product.",
    license: null,
  };

  beforeAll(async () => {
    previousFlag = process.env.CVPLUS_DESKTOP_LICENSE;
    // Set the desktop flag before the API module builds its app so CORS is
    // configured in desktop mode (no permissive headers) for this suite.
    process.env.CVPLUS_DESKTOP_LICENSE = "1";
    ({ app } = await setupApi());
    const mod = await import("../src/index");
    const licenseMod = await import("../src/license");
    mod.setLicenseBridge({
      snapshot: () => licensedSnapshot as any,
      activate: async () => licensedSnapshot as any,
      deactivate: async () => licensedSnapshot as any,
      retry: async () => licensedSnapshot as any,
    });
    void licenseMod;
  });
  afterAll(() => {
    if (previousFlag === undefined) delete process.env.CVPLUS_DESKTOP_LICENSE;
    else process.env.CVPLUS_DESKTOP_LICENSE = previousFlag;
  });

  beforeEach(() => {
    process.env.CVPLUS_DESKTOP_LICENSE = "1";
  });
  afterEach(() => {
    process.env.CVPLUS_DESKTOP_LICENSE = "1";
  });

  it("rejects license requests from an unrelated web origin", async () => {
    const res = await request(app)
      .post("/api/license/activate")
      .set("Origin", "https://evil.example")
      .send({ key: VALID_KEY });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("License requests must come from the CV Plus app.");

    const status = await request(app).get("/api/license/status").set("Origin", "https://evil.example");
    expect(status.status).toBe(403);

    const deactivate = await request(app)
      .post("/api/license/deactivate")
      .set("Origin", "http://127.0.0.1:9999") // loopback origin, but different host:port
      .send({});
    expect(deactivate.status).toBe(403);
  });

  it("rejects cross-origin access to other API routes in desktop mode (no CORS headers)", async () => {
    const res = await request(app).get("/api/projects").set("Origin", "https://evil.example");
    expect(res.status).toBe(403);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("accepts same-origin (loopback, matching host) and no-Origin native requests", async () => {
    const sameOrigin = await request(app)
      .get("/api/license/status")
      .set("Host", "127.0.0.1:4321")
      .set("Origin", "http://127.0.0.1:4321");
    expect(sameOrigin.status).toBe(200);
    expect(sameOrigin.body).toMatchObject({ gated: true, status: "licensed", isLicensed: true });

    const native = await request(app).get("/api/license/status");
    expect(native.status).toBe(200);
    expect(native.body.isLicensed).toBe(true);
  });

  it("never leaks the license key or session token in the status body", async () => {
    const res = await request(app).get("/api/license/status").expect(200);
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/SL-[0-9A-Z]{4}-/);
    expect(text).not.toContain("sessionToken");
    expect(text).not.toContain('"token"');
    expect(res.body.license.keyHint).toBe("YZ23");
  });

  it("allows public routes (health) without a license and gates other routes with 402", async () => {
    const licenseMod = await import("../src/license");
    licenseMod.setLicenseBridge({
      snapshot: () => blockedSnapshot as any,
      activate: async () => blockedSnapshot as any,
      deactivate: async () => blockedSnapshot as any,
      retry: async () => blockedSnapshot as any,
    });
    try {
      const health = await request(app).get("/api/health");
      expect(health.status).toBe(200);
      const status = await request(app).get("/api/license/status");
      expect(status.status).toBe(200);
      expect(status.body).toMatchObject({ gated: true, isLicensed: false, status: "blocked" });
      expect(status.body.reason).toBe("This license key is for a different product.");
      const projects = await request(app).get("/api/projects");
      expect(projects.status).toBe(402);
      const activate = await request(app).post("/api/license/activate").send({ key: "bad" });
      expect(activate.status).toBe(403);
      expect(activate.body.reason).toContain("different product");
    } finally {
      licenseMod.setLicenseBridge({
        snapshot: () => licensedSnapshot as any,
        activate: async () => licensedSnapshot as any,
        deactivate: async () => licensedSnapshot as any,
        retry: async () => licensedSnapshot as any,
      });
    }
  });

  it("does not gate or origin-check when the desktop flag is off (browser/dev)", async () => {
    delete process.env.CVPLUS_DESKTOP_LICENSE;
    const status = await request(app).get("/api/license/status").set("Origin", "https://example.org");
    // With the flag off there is no desktop gate; the routes fall through.
    // /api/license/status still answers (bridge registered) or 404/402 is never returned.
    expect([200]).toContain(status.status);
    // licenseRouter is mounted regardless of the flag; origin guard is a no-op.
    expect(status.body.isLicensed).toBe(true);
    process.env.CVPLUS_DESKTOP_LICENSE = "1";
  });
});
