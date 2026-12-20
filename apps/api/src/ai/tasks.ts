/**
 * Background AI tasks (PDF structuring, tag generation) that reuse the active
 * provider from Settings — the same provider set as Interview Assistant,
 * including Browser (Gemini web). Every task returns `null` when AI is not
 * usable (internal-only, missing key, browser automation off, timeout or an
 * upstream error) so callers can fall back to the local converter.
 */
import { chatStream } from "./providers";
import { browserStatus } from "./browserProvider";
import { configFor, loadSettings, type InternalAiSettings } from "./settings";
import { PROVIDER_META } from "./providerMeta";

const TASK_TIMEOUT_MS = 90_000;
const MAX_INPUT_CHARS = 24_000;

/** True when the active provider can actually perform an LLM request. */
export function aiConfigured(settings: InternalAiSettings = loadSettings()): boolean {
  const provider = settings.activeProvider;
  if (provider === "internal") return false;
  const meta = PROVIDER_META[provider];
  if (!meta) return false;
  if (provider === "browser") {
    if (!settings.browser?.automation) return false;
    return browserStatus(settings.browser.executablePath).available;
  }
  const cfg = configFor(settings, provider);
  if (meta.requiresKey && !cfg.apiKey.trim()) return false;
  return true;
}

/** Run a one-shot prompt against the active provider (null on failure). */
export async function completeWithActiveProvider(
  system: string,
  user: string,
  opts: { timeoutMs?: number } = {},
): Promise<string | null> {
  const settings = loadSettings();
  if (!aiConfigured(settings)) return null;
  const provider = settings.activeProvider;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? TASK_TIMEOUT_MS);
  let text = "";
  let error: string | undefined;
  try {
    await chatStream(
      {
        provider,
        model: configFor(settings, provider).model,
        systemPrompt: system,
        messages: [{ role: "user", content: user }],
        settings,
        signal: controller.signal,
      },
      {
        onDelta: (delta) => {
          text += delta;
        },
        onError: (msg) => {
          error = msg;
        },
        onDone: () => {},
      },
    );
  } catch (err) {
    error = (err as Error)?.message ?? String(err);
  } finally {
    clearTimeout(timer);
  }
  if (error || controller.signal.aborted) return null;
  const cleaned = text.trim();
  return cleaned || null;
}

/** Remove a wrapping Markdown code fence the model may add around a document. */
export function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```[a-zA-Z0-9_-]*\s*\n?([\s\S]*?)\n?```$/);
  return (fenced ? fenced[1] : trimmed).trim();
}

const STRUCTURE_SYSTEM_PROMPT = `You convert raw text extracted from a PDF document (usually a CV/résumé) into clean, well-structured Markdown.

Rules:
- Preserve EVERY fact, name, contact detail, date, employer, job title, degree, skill, language, project and number from the source. Never invent, summarize away or omit content.
- Keep every URL, email address and label/URI pair exactly as written (e.g. "My Portfolio (https://…/work)"); never drop or rewrite link targets into different URLs.
- Use "# Full Name" for the person's name/heading when present, and "## Section" headings for sections such as Summary, Experience, Education, Skills, Languages, Projects, Certifications.
- Use "- " bullet lists for roles, achievements and skills. Keep dates and locations on the same line as the role when possible, e.g. "- **Job Title** — Company, City (Jan 2020 – Present)".
- Repair broken PDF line breaks: join words split across lines and keep each entry on its own line.
- Remove repeated page headers, footers and page numbers from the extraction.
- Do not add commentary, explanations or code fences; output only the Markdown document.
- If the source is not a CV, structure it with sensible headings while keeping all of its text.`;

/** Use the active AI provider to turn extracted PDF text into clean Markdown. */
export async function structurePdfTextWithAi(rawText: string, filename?: string): Promise<string | null> {
  const source = rawText.trim();
  if (!source) return null;
  const clipped = source.slice(0, MAX_INPUT_CHARS);
  const user = [
    filename ? `Source file: ${filename}` : "",
    "Extracted text:",
    '"""',
    clipped,
    '"""',
    "",
    "Return only the structured Markdown document.",
  ]
    .filter((line, index, lines) => line !== "" || (index > 0 && lines[index - 1] !== ""))
    .join("\n");
  const result = await completeWithActiveProvider(STRUCTURE_SYSTEM_PROMPT, user);
  if (!result) return null;
  const markdown = stripCodeFence(result);
  return markdown.length >= 10 ? markdown : null;
}

const TAGS_SYSTEM_PROMPT = `You generate concise metadata tags for a document in a CV/document manager.

Rules:
- Return 5 to 8 tags describing the document's role, seniority, key skills/technologies, languages and industry.
- Lowercase, 1-3 words each, no hashtags, no duplicates, at most 24 characters per tag.
- Only use tags supported by the document text; never invent skills or facts.
- Output ONLY a JSON array of strings, for example ["frontend developer","react","typescript"].`;

/** Parse a tag response from a model into a clean, deduplicated list. */
export function parseTagResponse(raw: string): string[] {
  const text = stripCodeFence(raw).trim();
  const seen = new Set<string>();
  const tags: string[] = [];
  const add = (value: string) => {
    const clean = value
      .replace(/^[\s"'`#*-]+|[\s"'`]+$/g, "")
      .replace(/^\d+[.)]\s*/, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    if (!clean || clean.length < 2 || clean.length > 32) return;
    if (["tags", "tag", "none"].includes(clean)) return;
    if (seen.has(clean)) return;
    seen.add(clean);
    tags.push(clean);
  };
  const bracket = text.match(/\[[\s\S]*\]/);
  if (bracket) {
    try {
      const parsed = JSON.parse(bracket[0].replace(/,\s*\]/, "]"));
      if (Array.isArray(parsed)) {
        for (const item of parsed) if (typeof item === "string") add(item);
        if (tags.length > 0) return tags.slice(0, 8);
      }
    } catch {
      // fall through to delimiter parsing
    }
  }
  for (const part of text.split(/[,\n;]+/)) add(part);
  return tags.slice(0, 8);
}

/** Use the active AI provider to generate document tags (null when unavailable). */
export async function generateTagsWithAi(content: string): Promise<string[] | null> {
  if (!content.trim()) return null;
  const result = await completeWithActiveProvider(TAGS_SYSTEM_PROMPT, content.slice(0, MAX_INPUT_CHARS));
  if (!result) return null;
  const tags = parseTagResponse(result);
  return tags.length > 0 ? tags : null;
}
