import fs from "node:fs";
import path from "node:path";
import type { CostRating, DocFormat, PublishStatus, ProjectMeta, SalaryExpectation } from "@cvgood/shared";
import { costRating } from "@cvgood/shared";
import { HttpError } from "../utils/errors";
import { appendAudit } from "./audit";
import { appendVersion } from "./history";
import { invalidatePublishedCandidates } from "./published";
import { PROJECTS_DIR, getProject, readFile, saveProjectMeta } from "./storage";
import { inlineProjectImages } from "../utils/images";
import { atomicWriteFileSync } from "../utils/atomic";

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
  /** Mandatory salary expectation attached by the candidate at publish time. */
  salary: SalaryExpectation;
  /** Internal 1..5 cost rating derived from the salary expectation (for HR). */
  costRating: CostRating;
  /** Document tags (auto-generated + manual) frozen at publish time. */
  tags: string[];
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

export function publishProject(projectId: string, actorId: string, salary: SalaryExpectation): PublishedSnapshot {
  const meta = getProject(projectId);
  if (!meta.mainFile) throw new HttpError(400, "Project has no main file to publish");
  const { content } = readFile(projectId, meta.mainFile);

  // Freeze a *self-contained* snapshot: local image references (markdown
  // `![alt](assets/x.png)` / HTML `<img src="assets/x.png">`) become data
  // URIs, so the published document renders anywhere (the web "published"
  // view, the HR modal) without depending on the live project folder — and a
  // stale reference becomes an inline placeholder instead of a 404 in the HR
  // console. LaTeX refs are left alone (includegraphics is a converter concern).
  const snapshotContent =
    meta.format === "html" || meta.format === "markdown" ? inlineProjectImages(projectId, content, true) : content;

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
    content: snapshotContent,
    format: meta.format,
    publishedAt: new Date().toISOString(),
    publishedBy: actorId,
    salary,
    costRating: costRating(salary),
    tags: meta.tags ?? [],
  };
  atomicWriteFileSync(path.join(projectDir0(projectId), PUBLISHED_FILE), JSON.stringify(snapshot, null, 2));

  const fresh = getProject(projectId);
  fresh.published = true;
  fresh.publishedAt = snapshot.publishedAt;
  saveProjectMeta(fresh);
  appendAudit(projectId, actorId, "publish", snapshot.publishedAt);
  invalidatePublishedCandidates();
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
  invalidatePublishedCandidates();
  return meta;
}

export function publishStatus(projectId: string): PublishStatus {
  const meta = getProject(projectId);
  const snapshot = publishedSnapshot(projectId);
  return {
    published: meta.published === true && snapshot !== null,
    publishedAt: meta.publishedAt ?? null,
    versionId: snapshot?.versionId ?? null,
    salary: snapshot?.salary ?? null,
    costRating: snapshot?.costRating ?? null,
    tags: snapshot?.tags ?? [],
  };
}
