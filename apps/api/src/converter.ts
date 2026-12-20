import type {
  ApplySectionsResult,
  ConversionRequest,
  ConversionResult,
  DocFormat,
  ExtractTextRequest,
  ExtractTextResult,
  ParseResult,
  SectionOperation,
  ToolsInfo,
} from "@cvgood/shared";
import { CONVERTER_URL } from "./config";
import { HttpError } from "./utils/errors";

const TIMEOUT_PARSE = 15_000;
const TIMEOUT_CONVERT = 60_000; // PDF conversion can be slow
const TIMEOUT_HEALTH = 2_000;

export interface ConverterClient {
  parse(content: string, format: DocFormat): Promise<ParseResult>;
  applySections(format: DocFormat, content: string, operations: SectionOperation[]): Promise<ApplySectionsResult>;
  convert(req: ConversionRequest): Promise<ConversionResult>;
  extractText(req: ExtractTextRequest): Promise<ExtractTextResult>;
  textToMarkdown(text: string): Promise<{ content: string; warnings: string[] }>;
  tags(text: string): Promise<{ tags: string[] }>;
  /** Rendered page count + extractable text length of a PDF (base64). */
  pdfInfo(base64: string): Promise<{ pages: number; text_len: number; has_text: boolean }>;
  tools(): Promise<ToolsInfo>;
  health(): Promise<{ reachable: boolean; error?: string; status?: string; version?: string }>;
}

function jsonPost(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

/**
 * Fetch the converter, converting network errors and non-2xx responses into
 * HttpErrors. The converter's JSON body (FastAPI `{ detail: ... }`) is kept on
 * `err.detail` so proxies can propagate status + body as-is.
 */
async function converterFetch(path: string, init: RequestInit, timeoutMs: number): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${CONVERTER_URL}${path}`, { ...init, signal: controller.signal });
  } catch (err) {
    clearTimeout(timer);
    if ((err as Error)?.name === "AbortError") {
      throw new HttpError(502, `Converter request timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw new HttpError(502, `Converter unreachable: ${(err as Error)?.message ?? String(err)}`);
  }
  clearTimeout(timer);

  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON response (e.g. HTML error page)
  }

  if (!res.ok) {
    let detail = "";
    if (body && typeof body === "object") {
      detail = String(body["detail"] ?? body["error"] ?? "");
    }
    throw new HttpError(res.status, detail || `Converter error (HTTP ${res.status})`, body ?? { detail: detail || text.slice(0, 200) });
  }
  return body;
}

/** Shared client object — tests stub its methods. */
export const converterClient: ConverterClient = {
  parse: (content, format) => converterFetch("/parse", jsonPost({ format, content }), TIMEOUT_PARSE),
  applySections: (format, content, operations) =>
    converterFetch("/sections/apply", jsonPost({ format, content, operations }), TIMEOUT_PARSE),
  convert: (req) => converterFetch("/convert/to", jsonPost(req), TIMEOUT_CONVERT),
  extractText: (req) => converterFetch("/extract-text", jsonPost(req), TIMEOUT_CONVERT),
  textToMarkdown: (text) => converterFetch("/convert/text-to-markdown", jsonPost({ text }), TIMEOUT_PARSE),
  tags: (text) => converterFetch("/convert/tags", jsonPost({ text }), TIMEOUT_PARSE),
  pdfInfo: (base64) => converterFetch("/pdf/info", jsonPost({ base64 }), TIMEOUT_CONVERT),
  tools: () => converterFetch("/tools", { method: "GET", headers: { accept: "application/json" } }, TIMEOUT_PARSE),

  async health() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_HEALTH);
    try {
      const res = await fetch(`${CONVERTER_URL}/health`, { signal: controller.signal });
      if (!res.ok) return { reachable: false, error: `Converter responded with HTTP ${res.status}` };
      const body: any = await res.json().catch(() => ({}));
      return { reachable: true, status: body["status"] ?? "ok", version: body["version"] ?? "unknown" };
    } catch (err) {
      const message =
        (err as Error)?.name === "AbortError"
          ? "Converter health check timed out"
          : `Converter unreachable: ${(err as Error)?.message ?? String(err)}`;
      return { reachable: false, error: message };
    } finally {
      clearTimeout(timer);
    }
  },
};
