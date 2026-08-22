import { createHmac, timingSafeEqual } from "node:crypto";
import type { UserRole } from "@cvgood/shared";
import { JWT_SECRET, SESSION_TTL_SECONDS } from "../config";

export interface SessionPayload {
  sub: string; // user id
  role: UserRole;
  exp: number; // unix seconds
}

function b64url(input: string): string {
  return Buffer.from(input).toString("base64url");
}

function encode(header: Record<string, unknown>, payload: Record<string, unknown>): { header: string; body: string; sig: string } {
  const h = b64url(JSON.stringify(header));
  const b = b64url(JSON.stringify(payload));
  const sig = createHmac("sha256", JWT_SECRET).update(`${h}.${b}`).digest("base64url");
  return { header: h, body: b, sig };
}

/** Sign a session token containing the user id and role. */
export function signSession(userId: string, role: UserRole): string {
  const { header, body, sig } = encode(
    { alg: "HS256", typ: "JWT" },
    { sub: userId, role, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS },
  );
  return `${header}.${body}.${sig}`;
}

/** Verify and decode a session token; returns null when invalid/expired. */
export function verifySession(token: string): SessionPayload | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [h, b, sig] = parts;
  const expected = createHmac("sha256", JWT_SECRET).update(`${h}.${b}`).digest();
  let provided: Buffer;
  try {
    provided = Buffer.from(sig, "base64url");
  } catch {
    return null;
  }
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;
  let payload: { sub?: unknown; role?: unknown; exp?: unknown };
  try {
    payload = JSON.parse(Buffer.from(b, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof payload.sub !== "string" || typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) {
    return null;
  }
  const role = payload.role;
  if (role !== "candidate" && role !== "hr" && role !== "admin") return null;
  return { sub: payload.sub, role, exp: payload.exp };
}
