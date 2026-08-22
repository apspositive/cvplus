/**
 * The offline "internal" AI provider: extractive summarization, outline,
 * word/char/reading-time stats, keyword extraction and best-effort question
 * answering. All capabilities return plain text and never throw.
 */

const STOPWORDS = new Set(
  "a,an,the,and,or,but,if,then,else,for,of,to,in,on,at,by,with,from,as,is,are,was,were,be,been,being,it,its,this,that,these,those,he,she,they,them,we,you,our,their,his,her,my,your,i,me,not,no,so,do,does,did,have,has,had,will,would,can,could,should,may,might,must,about,into,over,under,than,too,very,just,also,more,most,such,only,own,same,other,each,all,any,both,some,what,which,who,whom,whose,when,where,why,how,up,down,out,off,again,once,here,there".split(","),
);

export interface InternalDocument {
  content?: string;
  structure?: string;
}

function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
}

function significant(text: string): string[] {
  return words(text).filter((w) => !STOPWORDS.has(w));
}

function frequencies(text: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const w of significant(text)) m.set(w, (m.get(w) ?? 0) + 1);
  return m;
}

function splitSentences(text: string): string[] {
  const flat = text.replace(/\s+/g, " ").trim();
  return (
    flat.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g)?.map((s) => s.trim()).filter((s) => s.length > 0) ?? []
  );
}

/** Extractive summary: score sentences by word frequency, keep top 5 in order. */
export function summarize(content: string): string {
  const text = (content ?? "").trim();
  if (!text) return "No document content to summarize.";
  const sentences = splitSentences(text);
  if (sentences.length === 0) return text;
  const freq = frequencies(text);
  const scored = sentences.map((sentence, index) => {
    const score = significant(sentence).reduce((acc, w) => acc + (freq.get(w) ?? 0), 0);
    return { sentence, index, score };
  });
  const best = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, 5);
  const chosen = (best.length > 0 ? best : scored.slice(0, 5))
    .sort((a, b) => a.index - b.index)
    .map((s) => s.sentence);
  return `Summary (extractive, local):\n${chosen.join(" ")}`;
}

/** Render a section tree (from the document outline text) with indentation. */
export function outline(text: string): string {
  const lines = (text ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return "No outline available.";
  const out: string[] = [];
  for (const line of lines) {
    const atx = line.match(/^(#{1,6})\s+(.*)$/);
    if (atx) {
      out.push("  ".repeat(Math.min(atx[1].length - 1, 6)) + atx[2]);
      continue;
    }
    const numbered = line.match(/^(\d+)\.\s+(.*)$/);
    if (numbered) {
      out.push("  ".repeat(Math.min(Math.max(Number(numbered[1]) - 1, 0), 6)) + numbered[2]);
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

export function statsText(content: string): string {
  const text = content ?? "";
  const wordCount = (text.match(/\S+/g) ?? []).length;
  const charCount = text.length;
  const lineCount = text.split("\n").length;
  const minutes = Math.max(1, Math.round(wordCount / 200));
  return `Words: ${wordCount}\nCharacters: ${charCount}\nLines: ${lineCount}\nReading time: ~${minutes} min`;
}

export function keywords(content: string, topN = 8): string {
  const freq = frequencies(content);
  const top = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, topN);
  if (top.length === 0) return "No keywords found.";
  return top.map(([w]) => w).join(", ");
}

function splitChunks(text: string): string[] {
  const lines = text.split("\n");
  const chunks: string[] = [];
  let current: string[] = [];
  const isHeading = (l: string) =>
    /^#{1,6}\s/.test(l) ||
    /^\\(part|chapter|section|subsection|subsubsection|paragraph)\*?\{/.test(l.trim()) ||
    /^<h[1-6][ >]/i.test(l);
  for (const line of lines) {
    if (isHeading(line)) {
      if (current.length > 0) chunks.push(current.join("\n"));
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) chunks.push(current.join("\n"));
  const paragraphs = chunks.flatMap((c) => c.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean));
  return paragraphs.length > 0 ? paragraphs : [text];
}

/** Best-effort QA: pick the section with the highest keyword overlap. */
export function answer(content: string, question: string): string {
  const text = content ?? "";
  if (!question.trim()) return "Ask a question about the document.\n\n---\nLocal heuristic answer, not LLM.";
  if (!text.trim()) return "No document content to answer from.\n\n---\nLocal heuristic answer, not LLM.";
  const questionTerms = new Set(significant(question));
  if (questionTerms.size === 0) {
    return "I couldn't find a clear answer in the document.\n\n---\nLocal heuristic answer, not LLM.";
  }
  const chunks = splitChunks(text);
  let best = chunks[0];
  let bestScore = -1;
  for (const chunk of chunks) {
    const terms = new Set(significant(chunk));
    let score = 0;
    for (const t of questionTerms) if (terms.has(t)) score++;
    if (score > bestScore) {
      bestScore = score;
      best = chunk;
    }
  }
  const excerpt = best.replace(/\s+/g, " ").trim().slice(0, 600);
  const caveat = bestScore > 0 ? "" : "\nNo strong match found; showing the document opening below.";
  return `${excerpt}${caveat}\n\n---\nLocal heuristic answer, not LLM.`;
}

/** Route a chat message to a capability by keyword; falls back to answering. */
export function route(message: string, document?: InternalDocument): string {
  try {
    const m = (message ?? "").toLowerCase();
    const content = document?.content ?? "";
    const structure = document?.structure ?? content;
    if (/\b(summarize|summary|tl;?dr|overview)\b/.test(m)) return summarize(content);
    if (/\b(outline|structure|sections|headings|toc|table of contents)\b/.test(m)) return outline(structure);
    if (/\b(keyword|keywords|topic|topics|tag|tags)\b/.test(m)) return keywords(content);
    if (/\b(stat|stats|statistics|word count|words|characters|chars|reading time|reading)\b/.test(m)) {
      return statsText(content);
    }
    return answer(content, message);
  } catch (err) {
    return `Local analysis error: ${(err as Error)?.message ?? String(err)}`;
  }
}
