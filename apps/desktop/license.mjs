/**
 * CV Plus desktop licensing — mirrors Interview Assistant's contract with the
 * Second Life storefront (second-life-web):
 *
 *   POST /api/license/activate   { licenseKey, productSlug, deviceId, deviceName, appVersion }
 *   POST /api/license/heartbeat  { licenseKey, productSlug, deviceId, sessionId, sessionToken }
 *   POST /api/license/deactivate { licenseKey, deviceId, sessionId, sessionToken }
 *
 * The storefront signs a short-lived Ed25519 lease (60s by default) and
 * enforces one active session per license. The app verifies the lease with the
 * pinned public key, binds it to this installation's device ID, and renews it
 * on the heartbeat interval. When the lease cannot be renewed it locks until
 * the license is activated again.
 *
 * The license key and installation ID are stored through Electron's
 * `safeStorage` (OS keychain-backed encryption); when safeStorage is not
 * available in dev they fall back to a local file with 0600 permissions.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const PRODUCT_SLUG = "cv-plus";
/** Development key matching second-life-web/server/dev-license-key.json. */
export const DEV_PUBLIC_KEY_BASE64 = "90tntMnQIYPerKe7it+mJLOxU5i+dsZy4UZsj+/vny8=";
export const DEFAULT_LICENSE_SERVER = "http://127.0.0.1:8788";
export const APP_VERSION = "0.1.0";

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const KEY_PATTERN = /^SL(-[0-9A-HJKMNP-TV-Z]{4}){6}$/;

/** Normalise a pasted license key (`SL-XXXX-...`); returns null when invalid. */
export function normalizedKey(input) {
  if (typeof input !== "string") return null;
  let compact = "";
  for (const ch of input.toUpperCase()) {
    const code = ch.charCodeAt(0);
    if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90)) compact += ch;
  }
  if (!compact.startsWith("SL")) return null;
  const body = compact.slice(2);
  if (body.length !== 24) return null;
  const allowed = "0123456789ABCDEFGHJKMNPQRSTUVWXYZ".replace("I", "").replace("L", "").replace("O", "").replace("U", "");
  for (const ch of body) {
    if (!allowed.includes(ch)) return null;
  }
  const groups = body.match(/.{4}/g) ?? [];
  const key = ["SL", ...groups].join("-");
  return KEY_PATTERN.test(key) ? key : null;
}

/** Verify a signed lease token; returns the payload or throws a stable code. */
export function verifyLeaseToken(
  token,
  { expectedProduct = PRODUCT_SLUG, expectedDeviceId, publicKeyBase64 = DEV_PUBLIC_KEY_BASE64, nowSeconds },
) {
  const parts = typeof token === "string" ? token.split(".") : [];
  if (parts.length !== 3) throw new Error("malformed");
  const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  if (header?.alg !== "EdDSA") throw new Error("unsupported_algorithm");
  const raw = Buffer.from(publicKeyBase64, "base64");
  if (raw.length !== 32) throw new Error("malformed");
  const publicKey = crypto.createPublicKey({
    key: Buffer.concat([SPKI_PREFIX, raw]),
    format: "der",
    type: "spki",
  });
  const signature = Buffer.from(parts[2], "base64url");
  const ok = crypto.verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), publicKey, signature);
  if (!ok) throw new Error("invalid_signature");
  const lease = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  if (lease?.v !== 1 || lease?.iss !== "second-life") throw new Error("wrong_issuer");
  if (lease?.aud !== expectedProduct) throw new Error("wrong_product");
  if (lease?.did !== expectedDeviceId) throw new Error("wrong_device");
  if (!(lease.exp > lease.iat)) throw new Error("malformed");
  if (!(lease.exp > nowSeconds)) throw new Error("expired");
  if (lease.iat > nowSeconds + 300) throw new Error("not_yet_valid");
  return lease;
}

function isLoopbackHost(host) {
  const value = String(host || "").toLowerCase();
  return value === "127.0.0.1" || value === "localhost" || value === "::1" || value === "[::1]";
}

/**
 * Linux safeStorage backends that genuinely protect the secret with an OS
 * keyring / secret service. `basic_text` (fixed password, no keyring) and any
 * unrecognized backend are NOT protected.
 */
const LINUX_PROTECTED_BACKENDS = new Set(["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"]);

/**
 * Whether Electron's safeStorage is actually protected.
 *
 * On Linux `isEncryptionAvailable()` can be true while the selected backend is
 * `basic_text` (a fixed password, no OS keyring — effectively plaintext).
 * Fail closed: if the backend cannot be confirmed as a genuine keyring, the
 * key must stay memory-only.
 */
export function isProtectedSafeStorage(safeStorage, platform = process.platform) {
  try {
    if (!safeStorage || typeof safeStorage.isEncryptionAvailable !== "function") return false;
    if (!safeStorage.isEncryptionAvailable()) return false;
    if (platform === "linux") {
      if (typeof safeStorage.getSelectedStorageBackend !== "function") return false;
      const backend = safeStorage.getSelectedStorageBackend();
      return typeof backend === "string" && LINUX_PROTECTED_BACKENDS.has(backend);
    }
    return true;
  } catch {
    return false;
  }
}

/** Non-loopback servers must be HTTPS, mirroring Interview Assistant. */
export function insecureServerProblem(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return "The license server URL is invalid.";
  }
  if (url.protocol === "https:") return null;
  if (url.protocol === "http:" && isLoopbackHost(url.hostname)) return null;
  return "The license server must use HTTPS.";
}

export function friendlyActivationError(statusCode, body) {
  const code = body?.error;
  switch (code) {
    case "license_in_use": {
      const seconds = Number(body?.retryAfterSeconds);
      if (Number.isFinite(seconds) && seconds > 0) {
        return `This license is already active on another computer. Close the other copy or release it in the license portal (lease expires in about ${seconds} seconds).`;
      }
      return "This license is already active on another computer. Close the other copy or release it in the license portal.";
    }
    case "license_revoked":
      return "This license has been revoked.";
    case "license_expired":
      return "This license has expired.";
    case "product_mismatch":
      return "This license key is for a different product.";
    case "invalid_license":
      return "That license key was not recognized.";
    case "invalid_device":
      return "This computer could not be identified for license activation.";
    case "rate_limited":
      return "Too many activation attempts. Please try again shortly.";
    default:
      if (statusCode === 429) return "Too many activation attempts. Please try again shortly.";
      if (statusCode >= 500) return "The license server is temporarily unavailable. Please try again.";
      return "Activation failed. Please check the license key and try again.";
  }
}

export function friendlyHeartbeatError(statusCode, body) {
  switch (body?.error) {
    case "license_revoked":
      return "This license has been revoked.";
    case "license_expired":
      return "This license has expired.";
    case "license_in_use":
      return "This license was activated on another computer.";
    case "license_not_found":
    case "invalid_license":
      return "That license key was not recognized.";
    case "product_mismatch":
      return "This license key is for a different product.";
    case "session_invalid":
      return "The online license session ended. Activate again to continue.";
    default:
      return `The online license check failed (${statusCode}).`;
  }
}

export function friendlyVerificationError(err) {
  switch (err?.message) {
    case "expired":
      return "The license lease has expired. Check your internet connection and try again.";
    case "wrong_product":
      return "The license token is for a different product.";
    case "wrong_device":
      return "The license token was issued for a different computer.";
    case "wrong_issuer":
      return "The license token came from an unknown issuer.";
    case "invalid_signature":
      return "The license token signature was invalid.";
    case "not_yet_valid":
      return "The license token is not valid yet. Check your clock.";
    default:
      return "The license token was malformed.";
  }
}

const STATUSES = new Set(["checking", "unlicensed", "activating", "licensed", "blocked"]);

/**
 * License state machine. Storage, fetch and clock are injectable so tests run
 * without Electron or a network.
 */
export class LicenseManager {
  constructor(options = {}) {
    this.serverUrl = (options.serverUrl || process.env.CVPLUS_LICENSE_SERVER || DEFAULT_LICENSE_SERVER).replace(/\/+$/, "");
    this.productSlug = options.productSlug || PRODUCT_SLUG;
    this.publicKeyBase64 = options.publicKeyBase64 || process.env.CVPLUS_LICENSE_PUBLIC_KEY || DEV_PUBLIC_KEY_BASE64;
    this.appVersion = options.appVersion || APP_VERSION;
    this.fetchImpl = options.fetch || globalThis.fetch;
    this.now = options.now || (() => Date.now());
    this.storage = options.storage || createFileStorage(options.storageDir);
    this.deviceName = options.deviceName || os.hostname() || "Computer";
    this.onChange = options.onChange || (() => {});
    this.heartbeatIntervalMs = options.heartbeatIntervalMs || 0; // 0 = use server value
    this.setTimer = options.setInterval || setInterval;
    this.clearTimer = options.clearInterval || clearInterval;
    // True only when the key may be written to disk encrypted (OS-protected
    // storage). When false the key stays in memory for this session only.
    this.keyPersisted = options.keyPersisted !== false;

    this.status = options.initialStatus || "checking";
    /** @type {{keyHint?: string, productName?: string, planName?: string, planCode?: string, expiresAt?: number|null}|null} */
    this.licenseInfo = options.initialInfo || null;
    this.reason = null;
    this.deviceId = options.deviceId || this.#loadOrCreateDeviceId();
    this.activeKey = null;
    this.sessionId = null;
    this.sessionToken = null;
    this.heartbeatMs = 15_000;
    this.leaseDeadlineMs = 0;
    this.heartbeatTimer = null;
    this.guardTimer = null;
    this.generation = 0;
  }

  #loadOrCreateDeviceId() {
    const stored = this.storage.get("installationId");
    let installId = stored;
    if (!installId || !/^[0-9a-f]{32,128}$/i.test(installId)) {
      installId = crypto.randomBytes(32).toString("hex");
      this.storage.set("installationId", installId);
    }
    const hardware = `${os.hostname()}|${os.platform()}|${os.arch()}`;
    return crypto.createHash("sha256").update(`${installId}:${hardware}`).digest("hex");
  }

  snapshot() {
    // A sleeping laptop may resume before the guard timer runs.
    if (this.status === "licensed" && this.leaseDeadlineMs && this.now() >= this.leaseDeadlineMs) {
      this.#lock("The online license check expired. Connect to the internet and try again.");
    }
    const status = STATUSES.has(this.status) ? this.status : "unlicensed";
    return {
      status,
      isLicensed: status === "licensed",
      reason: this.reason,
      license: this.licenseInfo,
      serverUrl: this.serverUrl,
      productSlug: this.productSlug,
      appVersion: this.appVersion,
      deviceIdHint: this.deviceId.slice(0, 8),
      storedKeyPresent: Boolean(this.storage.get("licenseKey")),
      keyPersisted: this.keyPersisted,
      purchaseUrl: `${this.serverUrl}/#pricing`,
      portalUrl: `${this.serverUrl}/license.html`,
    };
  }

  #setStatus(status, reason = null) {
    this.status = status;
    this.reason = reason;
    this.onChange(this.snapshot());
  }

  #stopTimers() {
    if (this.heartbeatTimer) this.clearTimer(this.heartbeatTimer);
    if (this.guardTimer) this.clearTimer(this.guardTimer);
    this.heartbeatTimer = null;
    this.guardTimer = null;
  }

  #lock(reason) {
    this.#stopTimers();
    this.generation += 1;
    this.activeKey = null;
    this.sessionId = null;
    this.sessionToken = null;
    this.leaseDeadlineMs = 0;
    this.#setStatus("blocked", reason);
  }

  async #post(pathname, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await this.fetchImpl(`${this.serverUrl}${pathname}`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      return { statusCode: res.status, data };
    } finally {
      clearTimeout(timer);
    }
  }

  /** On launch: verify any stored key with the server. */
  async bootstrap() {
    const key = this.storage.get("licenseKey");
    if (!key) {
      this.#setStatus("unlicensed", null);
      return this.snapshot();
    }
    await this.activate(key, { persist: false });
    return this.snapshot();
  }

  async retry() {
    const key = this.activeKey || this.storage.get("licenseKey");
    if (key) return this.activate(key, { persist: false });
    return this.bootstrap();
  }

  /** Activate (or re-activate) a license key. Never throws. */
  async activate(input, { persist = true } = {}) {
    const generation = ++this.generation;
    this.#stopTimers();
    const key = normalizedKey(input);
    if (!key) {
      this.#setStatus("blocked", "Enter a valid license key in the form SL-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX.");
      return this.snapshot();
    }
    this.#setStatus("activating", null);
    this.licenseInfo = null;
    this.activeKey = null;
    this.sessionId = null;
    this.sessionToken = null;
    const insecure = insecureServerProblem(this.serverUrl);
    if (insecure) {
      this.#setStatus("blocked", insecure);
      return this.snapshot();
    }
    try {
      const started = this.now();
      const response = await this.#post("/api/license/activate", {
        licenseKey: key,
        productSlug: this.productSlug,
        deviceId: this.deviceId,
        deviceName: this.deviceName,
        appVersion: this.appVersion,
      });
      if (generation !== this.generation) return this.snapshot();
      if (response.statusCode !== 200 || !response.data?.token) {
        this.#setStatus("blocked", friendlyActivationError(response.statusCode, response.data));
        return this.snapshot();
      }
      const payload = response.data;
      const nowSeconds = Number.isFinite(payload.serverTime) ? payload.serverTime : Math.floor(this.now() / 1000);
      let lease;
      try {
        lease = verifyLeaseToken(payload.token, {
          expectedProduct: this.productSlug,
          expectedDeviceId: this.deviceId,
          publicKeyBase64: this.publicKeyBase64,
          nowSeconds,
        });
      } catch (err) {
        this.#setStatus("blocked", friendlyVerificationError(err));
        return this.snapshot();
      }
      if (persist && this.keyPersisted) {
        try {
          this.storage.set("licenseKey", key);
        } catch {
          // Secure storage refused the write: keep the key in memory only.
          this.keyPersisted = false;
        }
      }
      this.activeKey = key;
      this.sessionId = payload.session?.id ?? null;
      this.sessionToken = payload.session?.token ?? null;
      const serverHeartbeat = Number(payload.session?.heartbeatIntervalSeconds);
      this.heartbeatMs =
        this.heartbeatIntervalMs ||
        (Number.isFinite(serverHeartbeat) && serverHeartbeat >= 3 ? serverHeartbeat * 1000 : 15_000);
      const info = payload.license || {};
      this.licenseInfo = {
        keyHint: info.keyHint ?? key.slice(-4),
        productName: info.productName ?? "CV Plus",
        planName: info.planName ?? null,
        planCode: info.planCode ?? null,
        expiresAt: info.expiresAt ?? null,
      };
      this.#setLease(lease, started);
      this.generation += 1;
      this.#setStatus("licensed", null);
      this.#startHeartbeat(this.generation);
      this.#startLeaseGuard(this.generation);
    } catch (err) {
      if (generation !== this.generation) return this.snapshot();
      const message =
        err?.name === "AbortError"
          ? "The license server did not respond in time. Check your internet connection and try again."
          : "Could not reach the license server. Check your internet connection and try again.";
      this.#setStatus("blocked", message);
    }
    return this.snapshot();
  }

  async deactivate({ clearStoredKey = true } = {}) {
    const key = this.activeKey;
    const sid = this.sessionId;
    const token = this.sessionToken;
    this.#stopTimers();
    this.generation += 1;
    this.activeKey = null;
    this.sessionId = null;
    this.sessionToken = null;
    this.leaseDeadlineMs = 0;
    this.licenseInfo = null;
    if (clearStoredKey) {
      try {
        this.storage.remove("licenseKey");
      } catch {
        // ignore
      }
    }
    this.#setStatus("unlicensed", null);
    if (key && sid && token && !insecureServerProblem(this.serverUrl)) {
      try {
        await this.#post("/api/license/deactivate", {
          licenseKey: key,
          deviceId: this.deviceId,
          sessionId: sid,
          sessionToken: token,
        });
      } catch {
        // Best-effort: the lease expires on its own if the server is unreachable.
      }
    }
    return this.snapshot();
  }

  #setLease(lease, started) {
    // Use the signed lifetime (exp - iat), not unsigned metadata, so a tampered
    // response cannot extend the monotonic lease deadline.
    const signedLifetime = Math.max(0, Math.min(lease.exp - lease.iat, 600)) * 1000;
    this.leaseDeadlineMs = started + signedLifetime;
  }

  #startHeartbeat(generation) {
    if (this.heartbeatTimer) this.clearTimer(this.heartbeatTimer);
    this.heartbeatTimer = this.setTimer(() => {
      void this.#heartbeatOnce(generation);
    }, Math.max(3000, this.heartbeatMs));
    if (typeof this.heartbeatTimer?.unref === "function") this.heartbeatTimer.unref();
  }

  #startLeaseGuard(generation) {
    if (this.guardTimer) this.clearTimer(this.guardTimer);
    this.guardTimer = this.setTimer(() => {
      if (generation !== this.generation) return;
      if (this.status === "licensed" && this.now() >= this.leaseDeadlineMs) {
        this.#lock("The online license check expired. Connect to the internet and try again.");
      }
    }, 300);
    if (typeof this.guardTimer?.unref === "function") this.guardTimer.unref();
  }

  /** One heartbeat round — also callable directly from tests. */
  async #heartbeatOnce(generation) {
    if (generation !== this.generation) return false;
    const key = this.activeKey;
    const sid = this.sessionId;
    const token = this.sessionToken;
    if (!key || !sid || !token) return false;
    const started = this.now();
    if (started >= this.leaseDeadlineMs) {
      this.#lock("The online license check expired. Connect to the internet and try again.");
      return false;
    }
    let response;
    try {
      response = await this.#post("/api/license/heartbeat", {
        licenseKey: key,
        productSlug: this.productSlug,
        deviceId: this.deviceId,
        sessionId: sid,
        sessionToken: token,
      });
    } catch {
      // Network error: the lease guard locks once the signed lease expires.
      return generation === this.generation;
    }
    if (generation !== this.generation) return false;
    if (response.statusCode === 200 && response.data?.token) {
      const payload = response.data;
      const nowSeconds = Number.isFinite(payload.serverTime) ? payload.serverTime : Math.floor(this.now() / 1000);
      try {
        const lease = verifyLeaseToken(payload.token, {
          expectedProduct: this.productSlug,
          expectedDeviceId: this.deviceId,
          publicKeyBase64: this.publicKeyBase64,
          nowSeconds,
        });
        if (payload.session?.token) this.sessionToken = payload.session.token;
        const info = payload.license;
        if (info) {
          this.licenseInfo = {
            keyHint: info.keyHint ?? this.licenseInfo?.keyHint,
            productName: info.productName ?? this.licenseInfo?.productName,
            planName: info.planName ?? this.licenseInfo?.planName,
            planCode: info.planCode ?? this.licenseInfo?.planCode,
            expiresAt: info.expiresAt ?? null,
          };
        }
        this.#setLease(lease, started);
        this.onChange(this.snapshot());
        return true;
      } catch (err) {
        this.#lock(friendlyVerificationError(err));
        return false;
      }
    }
    if ([401, 403, 409, 404].includes(response.statusCode)) {
      this.#lock(friendlyHeartbeatError(response.statusCode, response.data));
      return false;
    }
    // Transient server error: keep trying until the lease guard fires.
    return true;
  }

  /** Exposed for bounded tests: run one heartbeat immediately. */
  async heartbeatNow() {
    return this.#heartbeatOnce(this.generation);
  }

  /** Stop background timers (app quit / tests). */
  shutdown() {
    this.#stopTimers();
  }
}

/**
 * File-backed key/value store (one JSON file, 0600) with optional encryption.
 *
 * The license key is only persisted encrypted: when no `encrypt` function is
 * provided, `set("licenseKey", …)` throws unless `allowPlaintext: true` is
 * passed explicitly (tests only). Callers that cannot encrypt should use a
 * memory-only store instead of silently writing the key in plaintext.
 */
export function createFileStorage(dir, { encrypt, decrypt, allowPlaintext = false } = {}) {
  if (!dir) dir = path.join(os.homedir(), ".cvplus-license");
  const file = path.join(dir, "license.json");
  let cache = null;
  const read = () => {
    if (cache) return cache;
    try {
      cache = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      cache = {};
    }
    return cache;
  };
  const write = () => {
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, JSON.stringify(cache ?? {}, null, 2), { mode: 0o600 });
    } catch {
      // Storage failure is non-fatal: the license still works for this session.
    }
  };
  return {
    get(name) {
      const store = read();
      const value = store[name];
      if (typeof value !== "string") return null;
      if (encrypt && value.startsWith("enc:") && decrypt) {
        try {
          return decrypt(value.slice(4));
        } catch {
          return null;
        }
      }
      return value;
    },
    set(name, value) {
      const raw = typeof value === "string" ? value : String(value);
      if (name === "licenseKey") {
        if (encrypt) {
          const store = { ...read() };
          store[name] = `enc:${encrypt(raw)}`;
          cache = store;
          write();
          return;
        }
        if (!allowPlaintext) {
          throw new Error("secure_storage_unavailable");
        }
      }
      const store = { ...read() };
      store[name] = raw;
      cache = store;
      write();
    },
    remove(name) {
      const store = { ...read() };
      delete store[name];
      cache = store;
      write();
    },
    path: file,
  };
}
