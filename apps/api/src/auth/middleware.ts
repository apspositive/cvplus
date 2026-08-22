import type { RequestHandler } from "express";
import type { UserRole } from "@cvgood/shared";
import { HttpError } from "../utils/errors";
import { verifySession } from "./jwt";
import { findUser } from "../storage/users";

export interface AuthUser {
  id: string;
  role: UserRole;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const COOKIE_NAME = "cvgood_session";

export function authCookieName(): string {
  return COOKIE_NAME;
}

/**
 * Resolve the authenticated user from either a `Bearer` token (mobile apps /
 * API clients) or the session cookie (web app). Always uses the *current*
 * role from the user store so role changes apply immediately.
 */
function resolveFromToken(raw: string): AuthUser | null {
  const payload = verifySession(raw);
  if (!payload) return null;
  const current = findUser(payload.sub);
  if (!current) return null;
  return { id: current.id, role: current.role };
}

/**
 * Authenticate the request. Credentials may come from:
 *  1. `Authorization: Bearer <token>` — used by mobile apps and API clients;
 *  2. the `cvgood_session` httpOnly cookie — used by the web app.
 *
 * In test mode a request may impersonate a user via `x-test-user-id` /
 * `x-test-role` headers (never enabled outside NODE_ENV=test). When a test
 * request carries neither cookie nor headers it runs as a fixed admin
 * "test-user", which keeps legacy route tests unchanged while auth-specific
 * tests exercise the real flow.
 */
export const requireAuth: RequestHandler = (req, _res, next) => {
  if (process.env.NODE_ENV === "test") {
    const testId = req.header("x-test-user-id");
    if (testId) {
      const role = (req.header("x-test-role") ?? "candidate") as UserRole;
      if (role !== "candidate" && role !== "hr" && role !== "admin") {
        next(new HttpError(400, "Invalid test role"));
        return;
      }
      req.user = { id: testId, role };
      next();
      return;
    }
    if (!req.cookies?.[COOKIE_NAME] && !req.header("authorization")) {
      req.user = { id: "test-user", role: "admin" };
      next();
      return;
    }
  }

  const authHeader = req.header("authorization") ?? "";
  if (authHeader.startsWith("Bearer ")) {
    const user = resolveFromToken(authHeader.slice("Bearer ".length));
    if (!user) {
      next(new HttpError(401, "Session expired or invalid"));
      return;
    }
    req.user = user;
    next();
    return;
  }

  const token = req.cookies?.[COOKIE_NAME];
  if (!token) {
    next(new HttpError(401, "Not authenticated"));
    return;
  }
  const user = resolveFromToken(token);
  if (!user) {
    next(new HttpError(401, "Session expired or invalid"));
    return;
  }
  req.user = user;
  next();
};

/** Require one of the given roles (in addition to authentication). */
export function requireRole(...roles: UserRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) {
      next(new HttpError(401, "Not authenticated"));
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(new HttpError(403, "Insufficient permissions for this action"));
      return;
    }
    next();
  };
}

/** Assert the current user owns the resource or is an admin. */
export function assertOwner(ownerId: string | undefined, user: AuthUser, resource = "resource"): void {
  if (user.role === "admin") return;
  if (!ownerId || ownerId !== user.id) {
    throw new HttpError(403, `You do not have access to this ${resource}`);
  }
}
