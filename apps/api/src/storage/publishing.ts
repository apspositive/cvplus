import fs from "node:fs";
import path from "node:path";
import type { DocFormat, PublishStatus, ProjectMeta } from "@cvgood/shared";
import { HttpError } from "../utils/errors";
import { appendAudit } from "./audit";
import { appendVersion } from "./history";
import { PROJECTS_DIR, getProject, readFile, saveProjectMeta } from "./storage";

/**
 * Publishing = the candidate's explicit consent to be found by HRs.
 *
 * When a project is published, the *current* main file content is frozen into
 * a snapshot (`data/projects/<id>/published.json`). HRs only ever see that
 * snapshot — never live files, other files, notes, history or version diffs.
 * Unpublishing removes the snapshot immediately (consent withdrawal).
 */

const PUBLISHED_FILE = "published.json";

export interface PublishedSnapshot {
  versionId: string;
  content: string;
  format: DocFormat;
  publishedAt: string;
  publishedBy: string;
}

export function publishedSnapshot(projectId: string): PublishedSnapshot | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(projectDir0(projectId), PUBLISHED_FILE), "utf8")) as PublishedSnapshot;
  } catch {
    return null;
  }
}

function projectDir0(id: string): string {
  return path.join(PROJECTS_DIR, id);
}

export function publishProject(projectId: string, actorId: string): PublishedSnapshot {
  const meta = getProject(projectId);
  if (!meta.mainFile) throw new HttpError(400, "Project has no main file to publish");
  const { content } = readFile(projectId, meta.mainFile);

  // A publish is a meaningful checkpoint: keep it in the version history too.
  const version = appendVersion({
    projectId,
    filePath: meta.mainFile,
    content,
    message: "Published",
    authorId: actorId,
  });

  const snapshot: PublishedSnapshot = {
    versionId: version.id,
    content,
    format: meta.format,
    publishedAt: new Date().toISOString(),
    publishedBy: actorId,
  };
  fs.writeFileSync(path.join(projectDir0(projectId), PUBLISHED_FILE), JSON.stringify(snapshot, null, 2));

  const fresh = getProject(projectId);
  fresh.published = true;
  fresh.publishedAt = snapshot.publishedAt;
  saveProjectMeta(fresh);
  appendAudit(projectId, actorId, "publish", snapshot.publishedAt);
  return snapshot;
}

export function unpublishProject(projectId: string, actorId: string): ProjectMeta {
  const file = path.join(projectDir0(projectId), PUBLISHED_FILE);
  if (fs.existsSync(file)) fs.rmSync(file, { force: true });
  const meta = getProject(projectId);
  meta.published = false;
  meta.publishedAt = null;
  saveProjectMeta(meta);
  appendAudit(projectId, actorId, "unpublish");
  return meta;
}

export function publishStatus(projectId: string): PublishStatus {
  const meta = getProject(projectId);
  const snapshot = publishedSnapshot(projectId);
  return {
    published: meta.published === true && snapshot !== null,
    publishedAt: meta.publishedAt ?? null,
    versionId: snapshot?.versionId ?? null,
  };
}
