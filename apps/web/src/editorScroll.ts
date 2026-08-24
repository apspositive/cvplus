/**
 * Centered section reveal in the editor: how far to scroll so the section
 * heading lands a bit above the center, leaving a couple of lines of context
 * above it. Clamped to the scrollable range; returns the current position
 * unchanged when the document does not overflow.
 */
export function sectionScrollTop(
  blockTop: number,
  clientHeight: number,
  scrollHeight: number,
  currentScrollTop: number,
  fraction = 0.4,
): number {
  const max = Math.max(0, scrollHeight - clientHeight);
  if (max <= 0) return currentScrollTop;
  return Math.min(max, Math.max(0, blockTop - clientHeight * fraction));
}
