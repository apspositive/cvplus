import fs from "node:fs";
import path from "node:path";
import type { TemplateDetail, TemplateInfo } from "@cvgood/shared";
import { TEMPLATES_DIR } from "./config";

/**
 * Pre-installed document templates live in the repo/bundle `Templates/`
 * folder:
 *
 *   Templates/
 *     manifest.json          # metadata for every template
 *     jakes-resume/main.tex
 *     modern-html/index.html
 *     ...
 *
 * Adding a template = adding a folder + an entry in manifest.json.
 */

interface ManifestEntry {
  id: string;
  folder?: string;
  file: string;
  name: string;
  description: string;
  format: TemplateDetail["format"];
  category: TemplateDetail["category"];
  style: string;
  promptHint: string;
  accent?: string;
  tags?: string[];
}

interface Manifest {
  version?: number;
  templates: ManifestEntry[];
}

let cache: TemplateDetail[] | null = null;

function isSafeRelPath(p: string): boolean {
  if (!p || path.isAbsolute(p) || p.includes("\0")) return false;
  const segments = p.split(/[\\/]+/).filter(Boolean);
  return segments.length > 0 && !segments.some((s) => s === ".." || s === ".");
}

function readTemplatesFromDisk(): TemplateDetail[] {
  const manifestPath = path.join(TEMPLATES_DIR, "manifest.json");
  let manifest: Manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Manifest;
  } catch {
    return [];
  }
  if (!manifest || !Array.isArray(manifest.templates)) return [];

  const out: TemplateDetail[] = [];
  for (const entry of manifest.templates) {
    if (!entry || typeof entry.id !== "string" || typeof entry.file !== "string") continue;
    if (entry.format !== "markdown" && entry.format !== "latex" && entry.format !== "html") continue;
    const folder = entry.folder || entry.id;
    const rel = folder ? `${folder}/${entry.file}` : entry.file;
    if (!isSafeRelPath(rel)) continue;
    const full = path.resolve(TEMPLATES_DIR, rel);
    const root = path.resolve(TEMPLATES_DIR);
    if (!full.startsWith(root + path.sep)) continue;
    let content: string;
    try {
      content = fs.readFileSync(full, "utf8");
    } catch {
      continue;
    }
    out.push({
      id: entry.id,
      name: entry.name || entry.id,
      description: entry.description ?? "",
      format: entry.format,
      category: entry.category === "resume" || entry.category === "letter" ? entry.category : "cv",
      style: entry.style ?? "Classic",
      promptHint: entry.promptHint ?? "",
      ...(typeof entry.accent === "string" && entry.accent ? { accent: entry.accent } : {}),
      tags: Array.isArray(entry.tags) ? entry.tags.filter((t): t is string => typeof t === "string") : [],
      content,
    });
  }
  return out;
}

function allTemplates(): TemplateDetail[] {
  if (!cache) cache = readTemplatesFromDisk();
  return cache;
}

export function listTemplates(): TemplateInfo[] {
  return allTemplates().map(({ content: _content, ...info }) => info);
}

export function getTemplate(id: string): TemplateDetail | null {
  return allTemplates().find((t) => t.id === id) ?? null;
}

export function clearTemplatesCache(): void {
  cache = null;
}

/** Folder where the pre-installed templates live (for diagnostics/docs). */
export function templatesDirectory(): string {
  return TEMPLATES_DIR;
}
