import type { NextFunction, Request, Response } from "express";
import type { ZodError } from "zod";

/** An HTTP error carrying an explicit status code. */
export class HttpError extends Error {
  readonly status: number;
  /** Optional structured payload (e.g. the converter's JSON body) for passthrough proxies. */
  detail?: unknown;

  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.detail = detail;
  }
}

/** Human-readable zod validation message. */
export function zodMessage(err: ZodError): string {
  return err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
}

/** Wraps an async handler so rejections reach the error middleware. */
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

/** Express error middleware: maps errors to { error: message } JSON. */
export function errorMiddleware(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  let status = 500;
  let message = "Internal server error";

  if (err instanceof HttpError) {
    status = err.status;
    message = err.message;
  } else if (err && typeof err === "object") {
    const e = err as Record<string, unknown>;
    if (e["type"] === "entity.too.large") {
      status = 413;
      message = "Payload too large";
    } else if (e["name"] === "MulterError") {
      status = 400;
      message = `Upload error: ${String(e["message"] ?? e["code"] ?? "invalid file")}`;
    } else if (typeof e["message"] === "string") {
      message = e["message"];
    }
  }

  if (status >= 500) console.error("[api] error:", err);
  res.status(status).json({ error: message });
}
