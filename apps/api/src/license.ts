import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { asyncHandler, HttpError, zodMessage } from "./utils/errors";

/**
 * Desktop license bridge. The Electron main process registers it through
 * `setLicenseBridge` (the API bundle runs inside the same process), so the API
 * routes delegate to the main-process license manager.
 */
export interface LicenseSnapshot {
  status: "checking" | "unlicensed" | "activating" | "licensed" | "blocked";
  isLicensed: boolean;
  reason: string | null;
  license: {
    keyHint?: string;
    productName?: string;
    planName?: string;
    planCode?: string;
    expiresAt?: number | null;
  } | null;
  serverUrl: string;
  productSlug: string;
  appVersion: string;
  purchaseUrl: string;
  portalUrl: string;
  /** False when the OS-protected store is unavailable and the key is memory-only. */
  keyPersisted?: boolean;
}

export interface LicenseBridge {
  snapshot(): LicenseSnapshot;
  activate(key: string): Promise<LicenseSnapshot> | LicenseSnapshot;
  deactivate(): Promise<LicenseSnapshot> | LicenseSnapshot;
  retry(): Promise<LicenseSnapshot> | LicenseSnapshot;
}

let bridge: LicenseBridge | null = null;

export function setLicenseBridge(next: LicenseBridge | null): void {
  bridge = next;
}

export function licenseBridge(): LicenseBridge | null {
  return bridge;
}

/** True when the process runs as the desktop app with the license gate on. */
export function desktopLicenseEnabled(): boolean {
  return process.env.CVPLUS_DESKTOP_LICENSE === "1";
}

/** The origin this API is served from (same-origin requests have no Origin or it matches). */
const ALLOWED_ORIGIN_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/**
 * Reject cross-origin license requests. A web page loaded in the user's
 * browser (or any untrusted renderer) must not be able to activate, deactivate
 * or read the entitlement from another origin. Requests without an Origin
 * header (same-origin fetches in many engines, curl, Electron main) are
 * accepted only when they carry a loopback Host.
 */
export function isTrustedLicenseRequest(req: { headers: Record<string, unknown>; hostname?: string }): boolean {
  const origin = typeof req.headers["origin"] === "string" ? req.headers["origin"] : "";
  if (origin) {
    let url: URL;
    try {
      url = new URL(origin);
    } catch {
      return false;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (!ALLOWED_ORIGIN_HOSTS.has(url.hostname)) return false;
    // Must match the Host header (the loopback server that is actually serving).
    const host = typeof req.headers["host"] === "string" ? req.headers["host"] : "";
    return host === "" || url.host === host;
  }
  // No Origin: allow only loopback-host requests (Electron preload/main, curl).
  const host = typeof req.headers["host"] === "string" ? req.headers["host"] : "";
  const hostname = host.replace(/:\d+$/, "").toLowerCase();
  return hostname === "" || ALLOWED_ORIGIN_HOSTS.has(hostname);
}

/** Middleware: refuse cross-origin API calls in desktop builds. */
export const requireTrustedLicenseOrigin: RequestHandler = (req, _res, next) => {
  if (!desktopLicenseEnabled()) return next();
  if (!isTrustedLicenseRequest(req)) {
    // Health checks carry no sensitive data and are used by launchers.
    if (req.path === "/health") return next();
    next(new HttpError(403, "License requests must come from the CV Plus app."));
    return;
  }
  next();
};

/**
 * Gate for the desktop app: every `/api/*` route except health, the license
 * routes themselves and the SPA shell is refused until the license is active.
 * The renderer shows the activation gate based on `/api/license/status`.
 */
export const requireDesktopLicense: RequestHandler = (req, _res, next) => {
  if (!desktopLicenseEnabled() || !bridge) return next();
  const path = req.path;
  if (
    path === "/health" ||
    path.startsWith("/license/") ||
    path.startsWith("/auth/demo-accounts") ||
    path.startsWith("/auth/oauth")
  ) {
    return next();
  }
  const snapshot = bridge.snapshot();
  if (snapshot?.isLicensed) return next();
  next(new HttpError(402, snapshot?.reason || "An active CV Plus license is required."));
};

const activateSchema = z.object({ key: z.string().min(1, "License key is required") });

export const licenseRouter = Router();

// Every license route is origin-guarded in desktop builds (see above).
licenseRouter.use(requireTrustedLicenseOrigin);

licenseRouter.get(
  "/license/status",
  asyncHandler(async (req, res) => {
    if (!bridge) {
      // Non-desktop (browser/dev) builds are not license-gated.
      res.json({ gated: false, isLicensed: true, status: "licensed", reason: null });
      return;
    }
    res.json({ gated: true, ...bridge.snapshot() });
  }),
);

licenseRouter.post(
  "/license/activate",
  asyncHandler(async (req, res) => {
    if (!bridge) throw new HttpError(404, "License activation is only available in the desktop app.");
    const parsed = activateSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, zodMessage(parsed.error));
    const snapshot = await bridge.activate(parsed.data.key);
    res.status(snapshot.isLicensed ? 200 : 403).json({ gated: true, ...snapshot });
  }),
);

licenseRouter.post(
  "/license/deactivate",
  asyncHandler(async (_req, res) => {
    if (!bridge) throw new HttpError(404, "License deactivation is only available in the desktop app.");
    const snapshot = await bridge.deactivate();
    res.json({ gated: true, ...snapshot });
  }),
);

licenseRouter.post(
  "/license/retry",
  asyncHandler(async (_req, res) => {
    if (!bridge) throw new HttpError(404, "License retry is only available in the desktop app.");
    const snapshot = await bridge.retry();
    res.json({ gated: true, ...snapshot });
  }),
);
