/**
 * Minimal leveled logger for the API.
 *
 * Output format: `[api] <ISO timestamp> <LEVEL> <message>` (+ optional
 * structured fields). In test mode only warnings and errors are printed, so
 * the supertest suites don't get spammed by request logs.
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

const TEST_MODE = process.env.NODE_ENV === "test";
const MIN_LEVEL: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function write(level: LogLevel, msg: string, meta?: unknown): void {
  if (TEST_MODE && level !== "warn" && level !== "error") return;
  const ts = new Date().toISOString();
  const line = `[api] ${ts} ${level.toUpperCase()} ${msg}`;
  const detail = meta === undefined ? "" : ` ${safeJson(meta)}`;
  if (level === "error") console.error(line + detail);
  else if (level === "warn") console.warn(line + detail);
  else console.log(line + detail);
}

/** Serialize metadata without throwing (circular refs, huge objects). */
function safeJson(meta: unknown): string {
  try {
    return JSON.stringify(meta, (_k, v) => (v instanceof Error ? { name: v.name, message: v.message, stack: v.stack } : v));
  } catch {
    return String(meta);
  }
}

export const logger = {
  debug: (msg: string, meta?: unknown) => write("debug", msg, meta),
  info: (msg: string, meta?: unknown) => write("info", msg, meta),
  warn: (msg: string, meta?: unknown) => write("warn", msg, meta),
  error: (msg: string, meta?: unknown) => write("error", msg, meta),
};

/** Run `fn`, logging the duration. Used for slow operations worth timing. */
export function timed<T>(label: string, fn: () => T): T {
  const start = Date.now();
  try {
    return fn();
  } finally {
    logger.debug(`${label} took ${Date.now() - start}ms`);
  }
}
