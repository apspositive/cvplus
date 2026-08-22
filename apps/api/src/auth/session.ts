import type { Response } from "express";
import { SESSION_TTL_SECONDS } from "../config";
import { authCookieName } from "./middleware";

/** `?token=true` switches from cookie sessions to a bearer token response (mobile apps). */
export function wantsToken(req: { query: { token?: string } }): boolean {
  return req.query.token === "true";
}

/** Set the httpOnly session cookie (web flow). */
export function setSessionCookie(res: Response, token: string): void {
  res.cookie(authCookieName(), token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    maxAge: SESSION_TTL_SECONDS * 1000,
    path: "/",
  });
}
