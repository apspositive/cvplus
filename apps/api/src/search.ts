import fs from "node:fs";
import path from "node:path";
import type { DocFormat, HrCandidateItem, HrSearchResult, ProjectMeta } from "@cvgood/shared";
import { PROJECTS_DIR } from "./storage/storage";
import { publishedSnapshot, type PublishedSnapshot } from "./storage/publishing";
import { countNotes } from "./storage/notes";
import { findUser } from "./storage/users";

/**
 * HR search over *published* CVs.
 *
 * Safety: only projects with an explicit publish (consent) and a live snapshot
 * are searchable. Only the frozen snapshot + curated profile fields are
 * exposed — never live files, history, notes or contact details.
 */

export interface PublishedCandidate {
  meta: ProjectMeta;
  snapshot: PublishedSnapshot;
}

/** Scan the project store for published projects with a snapshot. */
export function publishedCandidates(): PublishedCandidate[] {
  if (!fs.existsSync(PROJECTS_DIR)) return [];
  const out: PublishedCandidate[] = [];
  for (const entry of fs.readdirSync(PROJECTS_DIR)) {
    const dir = path.join(PROJECTS_DIR, entry);
    const metaFile = path.join(dir, "project.json");
    if (!fs.existsSync(metaFile)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(metaFile, "utf8")) as ProjectMeta;
      if (meta.published !== true) continue;
      const snapshot = publishedSnapshot(meta.id);
      if (snapshot) out.push({ meta, snapshot });
    } catch {
      // skip corrupt project dirs
    }
  }
  return out;
}

export interface HrFilters {
  q?: string;
  format?: DocFormat;
  skills?: string[];
  location?: string;
  tags?: string[];
  sort?: "recent" | "name" | "relevance";
  page?: number;
  pageSize?: number;
}

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

function matchesQuery(item: HrCandidateItem, q: string, snapshot: PublishedSnapshot): boolean {
  const needle = q.toLowerCase();
  const haystack = [
    item.title,
    item.ownerName,
    item.headline,
    item.location,
    ...item.skills,
    ...item.tags,
    snapshot.content,
  ]
    .join("\n")
    .toLowerCase();
  return needle.split(/\s+/).filter(Boolean).every((term) => haystack.includes(term));
}

function toItem(c: PublishedCandidate, viewerId: string): HrCandidateItem {
  const owner = findUser(c.meta.ownerId);
  const profile = owner?.profile ?? { headline: "", skills: [], location: "", tags: [], bio: "" };
  return {
    projectId: c.meta.id,
    title: c.meta.name,
    ownerId: c.meta.ownerId,
    ownerName: owner?.name ?? c.meta.ownerId.slice(0, 8),
    headline: profile.headline ?? "",
    skills: profile.skills ?? [],
    location: profile.location ?? "",
    tags: profile.tags ?? [],
    format: c.meta.format,
    words: c.snapshot.content.split(/\s+/).filter(Boolean).length,
    updatedAt: c.meta.updatedAt,
    publishedAt: c.snapshot.publishedAt,
    savedByMe: false, // filled in by the route (shortlist lives in the HR route)
    notesCount: countNotes(c.meta.id, viewerId),
  };
}

/** Run a search over the published index with filters + pagination. */
export function searchCandidates(filters: HrFilters, viewerId: string): HrSearchResult {
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, filters.pageSize ?? DEFAULT_PAGE_SIZE));
  const format = filters.format;
  const skills = (filters.skills ?? []).map((s) => s.toLowerCase()).filter(Boolean);
  const location = (filters.location ?? "").toLowerCase();
  const tags = (filters.tags ?? []).map((t) => t.toLowerCase()).filter(Boolean);
  const q = (filters.q ?? "").trim();

  let items = publishedCandidates().map((c) => toItem(c, viewerId));

  if (format && format !== "pdf") items = items.filter((i) => i.format === format);
  if (skills.length > 0) {
    items = items.filter((i) => skills.every((s) => i.skills.some((sk) => sk.toLowerCase().includes(s))));
  }
  if (tags.length > 0) {
    items = items.filter((i) => tags.every((t) => i.tags.some((tg) => tg.toLowerCase().includes(t))));
  }
  if (location) items = items.filter((i) => i.location.toLowerCase().includes(location));
  if (q) {
    const byId = new Map(publishedCandidates().map((c) => [c.meta.id, c.snapshot]));
    items = items.filter((i) => {
      const snapshot = byId.get(i.projectId);
      return snapshot ? matchesQuery(i, q, snapshot) : false;
    });
  }

  // relevance = how many query terms appear in the item's searchable fields
  const relevance = (i: HrCandidateItem): number => {
    if (!q) return 0;
    const hay = [i.title, i.ownerName, i.headline, ...i.skills, ...i.tags].join(" ").toLowerCase();
    return q.toLowerCase().split(/\s+/).filter((t) => hay.includes(t)).length;
  };

  const sort = filters.sort ?? "recent";
  items.sort((a, b) => {
    if (sort === "name") return a.ownerName.localeCompare(b.ownerName) || a.title.localeCompare(b.title);
    if (sort === "relevance") {
      const ra = relevance(a);
      const rb = relevance(b);
      if (ra !== rb) return rb - ra;
    }
    return Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
  });

  const total = items.length;
  const start = (page - 1) * pageSize;
  return { total, page, pageSize, items: items.slice(start, start + pageSize) };
}
