/**
 * Minimal client-side logger.
 *
 * The user-facing error channel is the toast system; this logger is for
 * *diagnostics* — best-effort failures that must not bother the user (e.g. a
 * structure refresh that silently degrades) and unexpected error details that
 * the UI should not show. Output goes to the browser console with a stable
 * `[cvgood]` prefix; debug/info are dropped in production builds.
 */

type Level = "debug" | "info" | "warn" | "error";

function write(level: Level, context: string, err?: unknown): void {
  const tag = `[cvgood] ${level.toUpperCase()} ${context}`;
  const detail = err instanceof Error ? err : err === undefined ? undefined : new Error(String(err));
  if (level === "error") console.error(tag, detail ?? "");
  else if (level === "warn") console.warn(tag, detail ?? "");
  else if (import.meta.env?.DEV) console.log(tag, detail ?? "");
}

export const logger = {
  debug: (context: string, err?: unknown) => write("debug", context, err),
  info: (context: string, err?: unknown) => write("info", context, err),
  warn: (context: string, err?: unknown) => write("warn", context, err),
  error: (context: string, err?: unknown) => write("error", context, err),
};
