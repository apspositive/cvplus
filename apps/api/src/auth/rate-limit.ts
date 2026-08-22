import type { NextFunction, Request, Response } from "express";
import { HttpError } from "../utils/errors";

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 10;

function keyOf(req: Request): string {
  return `${req.ip ?? "unknown"}|${String(req.body?.email ?? "").toLowerCase()}`;
}

/**
 * Minimal in-memory rate limiter for auth endpoints (login/register).
 * Slows down credential-stuffing without adding external dependencies.
 */
export function rateLimit(req: Request, _res: Response, next: NextFunction): void {
  const key = keyOf(req);
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
    next();
    return;
  }
  bucket.count += 1;
  if (bucket.count > MAX_ATTEMPTS) {
    next(new HttpError(429, "Too many attempts. Please try again in a minute."));
    return;
  }
  next();
}

/** Drop stale buckets periodically so the map cannot grow unbounded. */
export function clearStaleBuckets(): void {
  const now = Date.now();
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt < now) buckets.delete(key);
  }
}
