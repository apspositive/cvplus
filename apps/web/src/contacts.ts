export type ContactItem =
  | { type: "email"; value: string }
  | { type: "phone"; value: string }
  | { type: "link"; value: string; provider?: "linkedin" | "github" | "gitlab" | "google" | "apple" | "other" };

const EMAIL_RE = /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;
const PHONE_RE = /(?:\+?[0-9][0-9 .\-()]{6,}[0-9])/g;
const URL_RE = /(https?:\/\/[\w\-._~:/?#[\]@!$&'()*+,;=%]+)/g;

function identifyProvider(url: string): "linkedin" | "github" | "gitlab" | "google" | "apple" | "other" | undefined {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (host.includes("linkedin.")) return "linkedin";
    if (host.includes("github.")) return "github";
    if (host.includes("gitlab.")) return "gitlab";
    if (host.includes("google.")) return "google";
    if (host.includes("apple.")) return "apple";
    return "other";
  } catch {
    return undefined;
  }
}

/**
 * Extract contact items (emails, phones, profile links) from a free-text document.
 * Returns unique items in order of appearance.
 */
export function detectContacts(text: string): ContactItem[] {
  if (!text) return [];
  const seen = new Set<string>();
  const out: ContactItem[] = [];

  // Scan for emails and URLs and phones in order by finding all matches and sorting by index.
  const matches: { idx: number; kind: "email" | "phone" | "url"; text: string }[] = [];

  for (const m of text.matchAll(EMAIL_RE)) {
    matches.push({ idx: m.index ?? 0, kind: "email", text: m[1] });
  }
  for (const m of text.matchAll(URL_RE)) {
    matches.push({ idx: m.index ?? 0, kind: "url", text: m[1] });
  }
  for (const m of text.matchAll(PHONE_RE)) {
    matches.push({ idx: m.index ?? 0, kind: "phone", text: m[0].trim() });
  }

  matches.sort((a, b) => a.idx - b.idx);

  for (const m of matches) {
    if (m.kind === "email") {
      const v = m.text.toLowerCase();
      if (seen.has(`email:${v}`)) continue;
      seen.add(`email:${v}`);
      out.push({ type: "email", value: v });
    } else if (m.kind === "phone") {
      // Normalize phone: remove spaces/dots/dashes
      const norm = m.text.replace(/[ .\-()]/g, "");
      if (seen.has(`phone:${norm}`)) continue;
      seen.add(`phone:${norm}`);
      out.push({ type: "phone", value: norm });
    } else if (m.kind === "url") {
      const v = m.text;
      // avoid duplicates and anchors
      if (seen.has(`url:${v}`)) continue;
      seen.add(`url:${v}`);
      const provider = identifyProvider(v);
      out.push({ type: "link", value: v, provider });
    }
  }

  return out;
}
