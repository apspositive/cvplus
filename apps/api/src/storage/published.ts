import type { ProjectMeta } from "@cvgood/shared";
import type { PublishedSnapshot } from "./publishing";

/**
 * One published CV: the project meta + the frozen snapshot HRs are allowed to
 * see. The full scan lives in `../search`; this module only owns the cache so
 * `publishing` can invalidate it without a circular import.
 */
export interface PublishedCandidate {
  meta: ProjectMeta;
  snapshot: PublishedSnapshot;
}

let cached: PublishedCandidate[] | null = null;

/** Drop the cached index after a publish/unpublish/project-deletion. */
export function invalidatePublishedCandidates(): void {
  cached = null;
}

export function getPublishedCandidatesCache(): PublishedCandidate[] | null {
  return cached;
}

export function setPublishedCandidatesCache(items: PublishedCandidate[] | null): void {
  cached = items;
}
