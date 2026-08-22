import { randomUUID } from "node:crypto";

/** Generate a fresh UUID v4 (project ids, cloud keys, ...). */
export function newId(): string {
  return randomUUID();
}
