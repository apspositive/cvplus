import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Port the HTTP API listens on. */
export const PORT = Number(process.env.PORT ?? 4000);

/**
 * Root of the data directory (projects/, cloud/, uploads/, settings.json).
 * Defaults to the repo-root `data/` regardless of the process working
 * directory, so `cd apps/api && npm run dev` and `npm run dev:api` from the
 * root behave identically. Overridable via env for tests.
 */
export const DATA_DIR = path.resolve(
  process.env.DATA_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "data"),
);

/** Base URL of the Python converter service (without trailing slash). */
export const CONVERTER_URL = (process.env.CONVERTER_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");

/**
 * Pre-installed document templates live in the repo/bundle `Templates/` folder
 * (one subfolder per template with `template.json` + content file).
 */
function resolveTemplatesDir(): string {
  const env = process.env.TEMPLATES_DIR?.trim();
  if (env) return path.resolve(env);
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "..", "..", "..", "Templates"),
    path.resolve(process.cwd(), "Templates"),
    path.resolve(process.cwd(), "..", "..", "Templates"),
    path.resolve(process.cwd(), "..", "Templates"),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) return candidate;
    } catch {
      // try the next candidate
    }
  }
  return candidates[0];
}

export const TEMPLATES_DIR = resolveTemplatesDir();

/** Cloud provider: "local" (default, zero config), "s3" or "webdav". */
export const CLOUD_PROVIDER = process.env.CLOUD_PROVIDER ?? "local";

/** Directory used by the local cloud provider. */
export const CLOUD_LOCAL_DIR = path.resolve(process.env.CLOUD_LOCAL_DIR ?? path.join(DATA_DIR, "cloud"));

export const S3_ENDPOINT = process.env.S3_ENDPOINT ?? "";
export const S3_REGION = process.env.S3_REGION ?? "us-east-1";
export const S3_BUCKET = process.env.S3_BUCKET ?? "";
export const S3_ACCESS_KEY_ID = process.env.S3_ACCESS_KEY_ID ?? "";
export const S3_SECRET_ACCESS_KEY = process.env.S3_SECRET_ACCESS_KEY ?? "";

/** WebDAV provider (Nextcloud, ownCloud, Box, Koofr, … anything speaking WebDAV). */
export const WEBDAV_URL = (process.env.WEBDAV_URL ?? "").replace(/\/+$/, "");
export const WEBDAV_USERNAME = process.env.WEBDAV_USERNAME ?? "";
export const WEBDAV_PASSWORD = process.env.WEBDAV_PASSWORD ?? "";
/** Remote directory inside the WebDAV root (created on demand; default `cvplus`). */
export const WEBDAV_DIR = (process.env.WEBDAV_DIR ?? "cvplus").replace(/^\/+|\/+$/g, "");

/* ------------------------------------------------------------------ */
/* Auth                                                                */
/* ------------------------------------------------------------------ */

/** Secret used to sign session tokens. Set a strong value in production. */
export const JWT_SECRET = process.env.JWT_SECRET ?? "dev-only-insecure-secret-change-me";

/* ------------------------------------------------------------------ */
/* OAuth / social sign-in (Google, Microsoft, Apple)                    */
/* ------------------------------------------------------------------ */

/**
 * Public base URL of the API (used to build OAuth redirect_uri values).
 * Defaults to the local dev URL. Behind a reverse proxy set this to the
 * public HTTPS origin, e.g. https://api.cvgood.example.
 */
export const OAUTH_BASE_URL = (process.env.OAUTH_BASE_URL ?? `http://127.0.0.1:${PORT}`).replace(/\/+$/, "");

/**
 * Where the browser is redirected after a successful (or failed) social
 * login. Must be the web app origin (or a custom scheme for mobile).
 */
export const OAUTH_FRONTEND_URL = (process.env.OAUTH_FRONTEND_URL ?? "http://localhost:5173").replace(/\/+$/, "");

export const OAUTH_GOOGLE_CLIENT_ID = process.env.OAUTH_GOOGLE_CLIENT_ID ?? "";
export const OAUTH_GOOGLE_CLIENT_SECRET = process.env.OAUTH_GOOGLE_CLIENT_SECRET ?? "";

export const OAUTH_MICROSOFT_CLIENT_ID = process.env.OAUTH_MICROSOFT_CLIENT_ID ?? "";
export const OAUTH_MICROSOFT_CLIENT_SECRET = process.env.OAUTH_MICROSOFT_CLIENT_SECRET ?? "";
/** Entra tenant: "common" (any MS account), "organizations", a tenant id, or "consumers". */
export const OAUTH_MICROSOFT_TENANT = process.env.OAUTH_MICROSOFT_TENANT ?? "common";

export const OAUTH_APPLE_CLIENT_ID = process.env.OAUTH_APPLE_CLIENT_ID ?? "";
/** Sign in with Apple service id (only needed when using the Services ID flow). */
export const OAUTH_APPLE_TEAM_ID = process.env.OAUTH_APPLE_TEAM_ID ?? "";
export const OAUTH_APPLE_KEY_ID = process.env.OAUTH_APPLE_KEY_ID ?? "";
/** PEM contents of the Sign in with Apple private key (.p8), or base64 of it. */
export const OAUTH_APPLE_PRIVATE_KEY = process.env.OAUTH_APPLE_PRIVATE_KEY ?? "";

/** How long a session stays valid, in seconds (default 7 days). */
export const SESSION_TTL_SECONDS = Number(process.env.SESSION_TTL_SECONDS ?? 60 * 60 * 24 * 7);

/** Send the session cookie only over HTTPS. Keep false for local dev. */
export const COOKIE_SECURE = process.env.COOKIE_SECURE === "true";

/** Create demo users (+ a sample published CV) when the user store is empty. */
export const SEED_DEMO = process.env.SEED_DEMO !== "false";

/**
 * Comma-separated list of allowed browser origins (e.g. your production web
 * origin). Empty = allow all origins (convenient for local dev; not for
 * production). Native mobile apps are unaffected by CORS.
 */
export const CORS_ORIGINS = (process.env.CORS_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
