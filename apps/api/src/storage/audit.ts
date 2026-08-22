import fs from "node:fs";
import path from "node:path";
import type { AuditEntry } from "@cvgood/shared";
import { newId } from "../utils/ids";
import { projectDir } from "./storage";

/** Append an audit entry to a project's append-only audit log. */
export function appendAudit(projectId: string, actorId: string, action: string, detail = ""): void {
  const entry: AuditEntry = {
    id: newId(),
    actorId,
    action,
    detail,
    createdAt: new Date().toISOString(),
  };
  const file = path.join(projectDir(projectId), "audit.jsonl");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
}

/** Recent audit entries, newest first. */
export function listAudit(projectId: string, limit = 200): AuditEntry[] {
  const file = path.join(projectDir(projectId), "audit.jsonl");
  if (!fs.existsSync(file)) return [];
  const entries: AuditEntry[] = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    try {
      entries.push(JSON.parse(line) as AuditEntry);
    } catch {
      // skip corrupt lines
    }
  }
  return entries.reverse().slice(0, limit);
}
