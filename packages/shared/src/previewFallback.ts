/**
 * Offline preview rendering for Markdown and LaTeX documents.
 *
 * The converter service is the primary renderer, but the app must still show
 * a real formatted preview (not raw source text) when the converter is
 * unavailable — e.g. browser dev without the Python service or an older API.
 * This module is deliberately dependency-free and runs in both Node (API)
 * and the browser (client-side fallback).
 */

export type PreviewSourceFormat = "markdown" | "latex" | "html" | "pdf" | string;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeUrl(raw: string): string {
  const url = raw.trim();
  if (!url) return "#";
  if (/^(https?:|mailto:|tel:)/i.test(url)) return url;
  if (/^#/.test(url) || /^\.{0,2}\//.test(url)) return url;
  if (/^[^\s:@]+@[^\s:@]+\.[^\s:@]+$/.test(url)) return `mailto:${url}`;
  if (/^www\./i.test(url)) return `https://${url}`;
  return "#";
}

function makeStash() {
  const tokens: string[] = [];
  return {
    put(html: string): string {
      tokens.push(html);
      return `\uE000${tokens.length - 1}\uE001`;
    },
    restore(html: string): string {
      let out = html;
      let guard = 0;
      while (/\uE000\d+\uE001/.test(out) && guard++ < 20) {
        out = out.replace(/\uE000(\d+)\uE001/g, (_m, idx) => tokens[Number(idx)] ?? "");
      }
      return out;
    },
  };
}

/* ------------------------------------------------------------------ */
/* Markdown                                                             */
/* ------------------------------------------------------------------ */

function inlineMarkdown(raw: string): string {
  const stash = makeStash();
  let s = raw;

  s = s.replace(/`([^`\n]+)`/g, (_m, code) => stash.put(`<code>${escapeHtml(code)}</code>`));
  s = s.replace(
    /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (_m, alt, url, title) =>
      stash.put(
        `<img src="${escapeHtml(safeUrl(url))}" alt="${escapeHtml(alt)}"${
          title ? ` title="${escapeHtml(title)}"` : ""
        }>`,
      ),
  );
  s = s.replace(
    /\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (_m, label, url, title) =>
      stash.put(
        `<a href="${escapeHtml(safeUrl(url))}"${title ? ` title="${escapeHtml(title)}"` : ""}>${inlineMarkdown(
          label,
        )}</a>`,
      ),
  );
  s = s.replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, (_m, url) =>
    stash.put(`<a href="${escapeHtml(safeUrl(url))}">${escapeHtml(url)}</a>`),
  );

  s = escapeHtml(s);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^\w*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
  s = s.replace(/(^|[^\w_])_([^_\n]+)_(?!\w)/g, "$1<em>$2</em>");
  s = s.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  return stash.restore(s);
}

function indentOf(line: string): number {
  return line.match(/^\s*/)?.[0].length ?? 0;
}

function splitTableRow(row: string): string[] {
  let s = row.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split("|").map((cell) => cell.trim());
}

function isMarkdownTableStart(lines: string[], idx: number): boolean {
  const header = lines[idx];
  const sep = lines[idx + 1];
  if (!header || !sep || !header.includes("|")) return false;
  return /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(sep);
}

function renderMarkdownList(lines: string[], start: number): { html: string; next: number } {
  const baseIndent = indentOf(lines[start]);
  const first = lines[start].match(/^\s*([-*+]|\d+[.)])\s+(.*)$/);
  const ordered = Boolean(first && /^\d/.test(first[1]));
  const items: string[][] = [];
  let i = start;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      if (
        j < lines.length &&
        (indentOf(lines[j]) > baseIndent ||
          (indentOf(lines[j]) === baseIndent && /^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[j])))
      ) {
        i = j;
        continue;
      }
      break;
    }
    const ind = indentOf(line);
    const m = line.match(/^\s*([-*+]|\d+[.)])\s+(.*)$/);
    if (m && ind === baseIndent) {
      items.push([m[2]]);
      i++;
      while (i < lines.length) {
        const next = lines[i];
        if (!next.trim()) break;
        if (indentOf(next) > baseIndent) {
          items[items.length - 1].push(next);
          i++;
        } else break;
      }
    } else if (m && ind > baseIndent && items.length > 0) {
      items[items.length - 1].push(line);
      i++;
    } else {
      break;
    }
  }

  const renderItem = (itemLines: string[]): string => {
    const firstLine = (itemLines[0] ?? "").trim();
    let html = inlineMarkdown(firstLine);
    const rest = itemLines.slice(1);
    if (rest.length > 0) {
      const joined = rest.join("\n");
      if (/^\s*(?:[-*+]|\d+[.)])\s+/m.test(joined)) {
        const nonEmpty = rest.filter((l) => l.trim());
        const minIndent = Math.min(...nonEmpty.map(indentOf));
        const nested = nonEmpty.map((l) => l.slice(minIndent)).join("\n");
        html += renderMarkdownFragment(nested);
      } else {
        html += " " + inlineMarkdown(rest.map((l) => l.trim()).join(" "));
      }
    }
    return `<li>${html}</li>`;
  };

  const tag = ordered ? "ol" : "ul";
  return { html: `<${tag}>${items.map(renderItem).join("")}</${tag}>`, next: i };
}

function renderMarkdownFragment(markdown: string): string {
  const lines = (markdown ?? "").replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;
  const n = lines.length;

  const startsFence = (line: string) => /^\s*(```+|~~~+)/.test(line);
  const startsHeading = (line: string) => /^#{1,6}\s+/.test(line);
  const startsList = (line: string) => /^\s*(?:[-*+]|\d+[.)])\s+/.test(line);
  const startsQuote = (line: string) => /^\s*>\s?/.test(line);
  const startsHr = (line: string) => /^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line);

  const startsBlock = (idx: number): boolean => {
    const line = lines[idx];
    if (!line || !line.trim()) return true;
    if (startsFence(line) || startsHeading(line) || startsList(line) || startsQuote(line) || startsHr(line)) return true;
    return isMarkdownTableStart(lines, idx);
  };

  while (i < n) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = line.match(/^\s*(```+|~~~+)(.*)$/);
    if (fence) {
      const marker = fence[1][0];
      const minLen = fence[1].length;
      const lang = (fence[2] ?? "").trim().split(/\s+/)[0] ?? "";
      i++;
      const body: string[] = [];
      const closeRe = new RegExp(`^\\s*${marker === "`" ? "`" : "~"}{${minLen},}\\s*$`);
      while (i < n && !closeRe.test(lines[i])) {
        body.push(lines[i]);
        i++;
      }
      if (i < n) i++;
      out.push(
        `<pre>${lang ? `<code class="language-${escapeHtml(lang)}">` : "<code>"}${escapeHtml(
          body.join("\n"),
        )}</code></pre>`,
      );
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
      i++;
      continue;
    }

    if (i + 1 < n && line.trim() && /^=+\s*$/.test(lines[i + 1])) {
      out.push(`<h1>${inlineMarkdown(line.trim())}</h1>`);
      i += 2;
      continue;
    }
    if (i + 1 < n && line.trim() && /^-+\s*$/.test(lines[i + 1]) && !startsList(line) && !startsHr(line)) {
      out.push(`<h2>${inlineMarkdown(line.trim())}</h2>`);
      i += 2;
      continue;
    }

    if (startsHr(line)) {
      out.push("<hr>");
      i++;
      continue;
    }

    if (startsQuote(line)) {
      const body: string[] = [];
      while (i < n && startsQuote(lines[i])) {
        body.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      out.push(`<blockquote>${renderMarkdownFragment(body.join("\n"))}</blockquote>`);
      continue;
    }

    if (startsList(line)) {
      const list = renderMarkdownList(lines, i);
      out.push(list.html);
      i = list.next;
      continue;
    }

    if (isMarkdownTableStart(lines, i)) {
      const header = splitTableRow(lines[i]);
      i += 2;
      const rows: string[][] = [];
      while (i < n && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      out.push(
        `<table><thead><tr>${header.map((c) => `<th>${inlineMarkdown(c)}</th>`).join("")}</tr></thead><tbody>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${inlineMarkdown(c)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table>`,
      );
      continue;
    }

    const para: string[] = [];
    while (i < n && lines[i].trim()) {
      if (para.length > 0 && startsBlock(i)) break;
      para.push(lines[i]);
      i++;
    }
    const paraHtml = para.map((l) => inlineMarkdown(l.trim())).join(" ");
    if (paraHtml.trim()) out.push(`<p>${paraHtml}</p>`);
  }

  return out.join("\n");
}

/* ------------------------------------------------------------------ */
/* LaTeX                                                                */
/* ------------------------------------------------------------------ */

function extractBraced(source: string, openIndex: number): { content: string; end: number } | null {
  if (source[openIndex] !== "{") return null;
  let depth = 0;
  for (let i = openIndex; i < source.length; i++) {
    if (source[i] === "\\" && i + 1 < source.length) {
      i++;
      continue;
    }
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return { content: source.slice(openIndex + 1, i), end: i + 1 };
    }
  }
  return { content: source.slice(openIndex + 1), end: source.length };
}

const LATEX_DROP_WITHOUT_ARGS = new Set([
  "noindent",
  "centering",
  "raggedright",
  "raggedleft",
  "small",
  "footnotesize",
  "scriptsize",
  "large",
  "Large",
  "LARGE",
  "huge",
  "Huge",
  "normalsize",
  "bfseries",
  "itshape",
  "rmfamily",
  "sffamily",
  "ttfamily",
  "newpage",
  "clearpage",
  "pagebreak",
  "par",
  "medskip",
  "bigskip",
  "smallskip",
  "hline",
  "toprule",
  "midrule",
  "bottomrule",
  "maketitle",
  "tableofcontents",
  "centering",
  "selectfont",
]);

function inlineLatex(raw: string): string {
  const stash = makeStash();

  const convert = (input: string): string => {
    let out = "";
    let i = 0;
    while (i < input.length) {
      const ch = input[i];
      if (ch === "\\") {
        const next = input[i + 1];
        if (next === undefined) {
          i++;
          continue;
        }
        // \\ (line break) must be checked before the typographic -- rule,
        // because `\\-` would otherwise be read as an en dash.
        if (next === "\\") {
          // `\` followed by an optional `[len]` is a line break; a `\` at
          // the end of a line inside text is also a break.
          let k = i + 2;
          if (input[k] === "[") {
            const close = input.indexOf("]", k);
            if (close !== -1) k = close + 1;
          }
          out += stash.put("<br>");
          i = k;
          continue;
        }
        // Typographic dashes: --- → em dash, -- → en dash.
        if (next === "-") {
          // Keep a dash pair from swallowing a following minus sign: `---` is
          // an em dash, `--` an en dash; a lone `-` is ordinary text.
          if (input[i + 2] === "-") {
            out += stash.put("\u2014");
            i += 3;
            continue;
          }
          out += stash.put("\u2013");
          i += 2;
          continue;
        }
        // LaTeX quotes: ``text'' → “text”, `text' → ‘text’.
        if (next === "`") {
          if (input[i + 2] === "`") {
            out += stash.put("\u201c");
            i += 3;
            continue;
          }
          out += stash.put("\u2018");
          i += 2;
          continue;
        }
        if (next === "'") {
          if (input[i + 2] === "'") {
            out += stash.put("\u201d");
            i += 3;
            continue;
          }
          out += stash.put("\u2019");
          i += 2;
          continue;
        }
        if ("&%$#_{}~^".includes(next)) {
          out += stash.put(escapeHtml(next === "~" ? "\u00a0" : next));
          i += 2;
          continue;
        }
        if (",; !:".includes(next)) {
          i += 2;
          continue;
        }
        const cmdMatch = input.slice(i + 1).match(/^[a-zA-Z@]+\*?/);
        if (!cmdMatch) {
          i += 2;
          continue;
        }
        const cmdRaw = cmdMatch[0];
        const cmd = cmdRaw.replace(/\*$/, "");
        i += 1 + cmdRaw.length;

        while (input[i] === "[") {
          let depth = 1;
          i++;
          while (i < input.length && depth > 0) {
            if (input[i] === "[") depth++;
            else if (input[i] === "]") depth--;
            i++;
          }
        }

        let j = i;
        while (j < input.length && /\s/.test(input[j])) j++;

        if (cmd === "href") {
          const urlArg = extractBraced(input, j);
          if (urlArg) {
            let k = urlArg.end;
            while (k < input.length && /\s/.test(input[k])) k++;
            const labelArg = extractBraced(input, k);
            if (labelArg) {
              out += stash.put(
                `<a href="${escapeHtml(safeUrl(urlArg.content))}">${convert(labelArg.content)}</a>`,
              );
              i = labelArg.end;
              continue;
            }
          }
        }
        if (cmd === "url") {
          const urlArg = extractBraced(input, j);
          if (urlArg) {
            out += stash.put(
              `<a href="${escapeHtml(safeUrl(urlArg.content))}">${escapeHtml(urlArg.content)}</a>`,
            );
            i = urlArg.end;
            continue;
          }
        }

        const tags: Record<string, string> = {
          textbf: "strong",
          bf: "strong",
          textit: "em",
          emph: "em",
          itshape: "em",
          underline: "u",
          texttt: "code",
          textsc: "span",
          textsuperscript: "sup",
          textsubscript: "sub",
          textcolor: "span",
          colorbox: "span",
        };
        const tag = tags[cmd];
        if (tag) {
          if (cmd === "textcolor" || cmd === "colorbox") {
            const colorArg = extractBraced(input, j);
            if (colorArg) {
              let k = colorArg.end;
              while (k < input.length && /\s/.test(input[k])) k++;
              const textArg = extractBraced(input, k);
              if (textArg) {
                out += stash.put(`<${tag}>${convert(textArg.content)}</${tag}>`);
                i = textArg.end;
                continue;
              }
            }
          } else {
            const arg = extractBraced(input, j);
            if (arg) {
              out += stash.put(`<${tag}>${convert(arg.content)}</${tag}>`);
              i = arg.end;
              continue;
            }
          }
        }

        const dropArgs: Record<string, number> = {
          vspace: 1,
          hspace: 1,
          color: 1,
          begin: 1,
          end: 1,
          item: 0,
          setlength: 2,
          fontsize: 2,
          definecolor: 3,
          setmainfont: 1,
          setsansfont: 1,
          setmonofont: 1,
          usepackage: 1,
          documentclass: 1,
          pagestyle: 1,
          thispagestyle: 1,
          label: 1,
          ref: 1,
          input: 1,
          include: 1,
          geometry: 1,
          graphicspath: 1,
          hypersetup: 1,
          bibliographystyle: 1,
          selectlanguage: 1,
          nocite: 1,
          newcommand: 2,
          renewcommand: 2,
          setcounter: 2,
          addtocounter: 2,
          title: 1,
          author: 1,
          date: 1,
          subtitle: 1,
          email: 1,
          phone: 1,
          address: 1,
          name: 1,
        };
        if (cmd in dropArgs) {
          const count = dropArgs[cmd];
          for (let pass = 0; pass < count; pass++) {
            let k = i;
            while (k < input.length && /\s/.test(input[k])) k++;
            if (input[k] === "[") {
              const close = input.indexOf("]", k);
              if (close !== -1) k = close + 1;
              while (k < input.length && /\s/.test(input[k])) k++;
            }
            const arg = extractBraced(input, k);
            if (arg) i = arg.end;
            else break;
          }
          continue;
        }

        if (LATEX_DROP_WITHOUT_ARGS.has(cmd)) continue;

        if (cmd === "includegraphics") {
          const arg = extractBraced(input, j);
          if (arg) {
            out += stash.put(`<img src="${escapeHtml(safeUrl(arg.content))}" alt="">`);
            i = arg.end;
            continue;
          }
        }

        // Unknown command: keep a braced argument's text, otherwise drop it.
        // (Unknown commands that take a mandatory argument, e.g. \cvsection,
        // \entry, keep that argument's text; bare switches vanish.)
        {
          let k = j;
          while (k < input.length && /\s/.test(input[k])) k++;
          const arg = extractBraced(input, k);
          if (arg) {
            out += convert(arg.content);
            i = arg.end;
            continue;
          }
        }
        continue;
      }

      if (ch === "{" || ch === "}") {
        i++;
        continue;
      }
      if (ch === "~") {
        out += " ";
        i++;
        continue;
      }
      // Typographic dashes without a leading backslash: --- → em dash,
      // -- → en dash. A single `-` (negative number, hyphen) stays as is.
      if (ch === "-") {
        if (input[i + 1] === "-") {
          if (input[i + 2] === "-") {
            out += stash.put("\u2014");
            i += 3;
            continue;
          }
          out += stash.put("\u2013");
          i += 2;
          continue;
        }
      }
      // TeX quote ligatures: `` → “, '' → ”.
      if (ch === "`" && input[i + 1] === "`") {
        out += stash.put("\u201c");
        i += 2;
        continue;
      }
      if (ch === "'" && input[i + 1] === "'") {
        out += stash.put("\u201d");
        i += 2;
        continue;
      }
      out += escapeHtml(ch);
      i++;
    }
    return out;
  };

  return stash.restore(convert(raw));
}

interface LatexListItem {
  text: string;
  children: LatexListItem[];
}

function renderLatexList(env: string, body: string): string {
  const tag = env === "enumerate" ? "ol" : "ul";
  const items: LatexListItem[] = [];
  let current: LatexListItem | null = null;
  // The body may contain already-rendered nested markup (<ul>…</ul>) from the
  // inner-to-outer pass; split items around `\item` while keeping that markup
  // attached to the item that precedes it.
  const chunks = body.split(/\\item\b/).slice(1);
  for (const chunk of chunks) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    const blockIdx = trimmed.search(/<(?:ul|ol)\b/i);
    const text = blockIdx === -1 ? trimmed : trimmed.slice(0, blockIdx).trim();
    const nested = blockIdx === -1 ? "" : trimmed.slice(blockIdx);
    current = { text, children: nested ? [{ text: nested, children: [] }] : [] };
    items.push(current);
  }
  if (items.length === 0) return "";
  const itemHtml = (item: LatexListItem): string => {
    const inline = item.text ? inlineLatex(item.text.replace(/\n+/g, " ")) : "";
    const nested = item.children.map((child) => child.text).join("");
    return `<li>${inline}${nested}</li>`;
  };
  return `<${tag}>${items.map(itemHtml).join("")}</${tag}>`;
}

function convertLatexListsNested(source: string): string {
  // Process innermost lists first (no nested \begin inside), then outer ones,
  // so the outer pass sees the rendered nested markup as item content.
  let out = source;
  for (let guard = 0; guard < 20; guard++) {
    let changed = false;
    const next = out.replace(/\\begin\{(itemize|enumerate)\}((?:(?!\\begin\{(?:itemize|enumerate)\})[\s\S])*?)\\end\{\1\}/g, (_full, env: string, body: string) => {
      changed = true;
      return renderLatexList(env, body);
    });
    out = next;
    if (!changed) break;
  }
  return out;
}

function convertLatexLists(source: string): string {
  return convertLatexListsNested(source);
}

function convertLatexTables(source: string): string {
  return source.replace(
    /\\begin\{tabular\}\{[^}]*\}([\s\S]*?)\\end\{tabular\}/g,
    (_m, body: string) => {
      const rows = body
        .split(/\\\\/)
        .map((row) => row.replace(/\\(?:hline|toprule|midrule|bottomrule|cline\{[^}]*\})/g, "").trim())
        .filter(Boolean);
      if (rows.length === 0) return "";
      const cellsRows = rows.map((row) => row.split("&").map((cell) => cell.trim()));
      const head = cellsRows[0];
      const bodyRows = cellsRows.slice(1);
      // A single-row table is just text, not a header-only table.
      if (bodyRows.length === 0) {
        return `<p>${cellsRows[0].map((c) => inlineLatex(c)).join(" ")}</p>`;
      }
      return (
        `<table><thead><tr>${head.map((c) => `<th>${inlineLatex(c)}</th>`).join("")}</tr></thead>` +
        `<tbody>${bodyRows
          .map((row) => `<tr>${row.map((c) => `<td>${inlineLatex(c)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table>`
      );
    },
  );
}

function renderLatexFragment(latex: string): string {
  let text = (latex ?? "").replace(/\r\n?/g, "\n");
  text = text.replace(/(^|[^\\])%.*$/gm, "$1");

  const begin = text.indexOf("\\begin{document}");
  if (begin !== -1) {
    const end = text.indexOf("\\end{document}", begin);
    text = text.slice(begin + "\\begin{document}".length, end === -1 ? undefined : end);
  } else {
    // No \begin{document}: drop the preamble's document-wide setup lines
    // (documentclass, packages, page/style commands, custom macros) so only
    // the document body text remains. A plain fragment keeps everything.
    const preamble = /\\(?:documentclass|usepackage|geometry|hypersetup|setlength|setcounter|pagestyle|thispagestyle|definecolor|newcommand|renewcommand|fontfamily|selectfont|setmainfont|setsansfont|setmonofont|bibliographystyle)\b|^\s*\\(?:title|author|date|thanks)\s*\{/gm;
    if (preamble.test(text)) {
      text = text
        .replace(/\\begin\{document\}|\\end\{document\}/g, "")
        .replace(/\\(?:documentclass|usepackage|geometry|hypersetup|setlength|setcounter|pagestyle|thispagestyle|definecolor|newcommand|renewcommand|fontfamily|selectfont|setmainfont|setsansfont|setmonofont|bibliographystyle)(?:\[[^\]]*\])?(?:\{[^}]*\}){0,3}/g, "")
        .replace(/^\s*\\(?:title|author|date|thanks)\s*\{[^}]*\}/gm, "");
    }
  }
  // Stray document-level \begin/\end groups that carry no content of their
  // own (e.g. `\begin{center}` on the same line as text) render as nothing.
  text = text.replace(/\\(?:begin|end)\s*\{(?:document|center|flushleft|flushright|minipage|quote|quotation)\}/g, "");

  // Drop a few common preamble commands that survived inside the body.
  text = text.replace(/^\\maketitle\s*$/gm, "");
  text = text.replace(/\\maketitle/g, "");

  const verbatimStore: string[] = [];
  text = text.replace(/\\begin\{verbatim\}([\s\S]*?)\\end\{verbatim\}/g, (_m, body: string) => {
    verbatimStore.push(`<pre><code>${escapeHtml(body)}</code></pre>`);
    return `\n\n\uE100${verbatimStore.length - 1}\uE101\n\n`;
  });

  text = convertLatexTables(text);
  // Lists are converted line by line so nested itemize/enumerate blocks
  // render as nested <ul>/<ol> instead of losing their structure.
  text = convertLatexListsNested(text);

  const lines = text.split("\n");
  const out: string[] = [];
  let i = 0;
  const n = lines.length;

  const restoreBlocks = (html: string): string =>
    html.replace(/\uE100(\d+)\uE101/g, (_m, idx) => verbatimStore[Number(idx)] ?? "");

  const headingLine = (line: string): { level: number; title: string; rest: string } | null => {
    const m = line.match(/^\s*\\(part|chapter|section|subsection|subsubsection|paragraph)\*?\s*/);
    if (!m) return null;
    let idx = m[0].length;
    while (idx < line.length && /\s/.test(line[idx])) idx++;
    if (line[idx] !== "{") return null;
    const arg = extractBraced(line, idx);
    if (!arg) return null;
    const levels: Record<string, number> = {
      part: 1,
      chapter: 1,
      section: 2,
      subsection: 3,
      subsubsection: 4,
      paragraph: 5,
    };
    return { level: levels[m[1]] ?? 2, title: arg.content, rest: line.slice(arg.end) };
  };

  const skipLine = (line: string): boolean => {
    const trimmed = line.trim();
    if (!trimmed) return true;
    if (/^\\(?:maketitle|tableofcontents|newpage|clearpage|pagebreak|vspace|hspace|centering|noindent|bigskip|medskip|smallskip)\b/.test(trimmed)) {
      // A line that contains only spacing/page commands is a no-op; if it has
      // trailing text, let the paragraph path handle it.
      return /^\\(?:maketitle|tableofcontents|newpage|clearpage|pagebreak|vspace\{[^}]*\}|hspace\{[^}]*\}|centering|noindent|bigskip|medskip|smallskip)\s*$/.test(
        trimmed,
      );
    }
    if (/^\\begin\{(?:center|flushleft|flushright)\}\s*$/.test(trimmed)) return true;
    if (/^\\end\{(?:center|flushleft|flushright)\}\s*$/.test(trimmed)) return true;
    return false;
  };

  while (i < n) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const placeholder = line.trim().match(/^\uE100(\d+)\uE101$/);
    if (placeholder) {
      out.push(verbatimStore[Number(placeholder[1])] ?? "");
      i++;
      continue;
    }
    if (/^\s*<(?:ul|ol|table)\b/i.test(line)) {
      // Already-rendered list/table HTML from the pre-processing pass.
      let block = line;
      i++;
      while (i < n && !/^\s*<\/(?:ul|ol|table)>\s*$/i.test(block) && lines[i].trim()) {
        block += "\n" + lines[i];
        i++;
      }
      out.push(block);
      continue;
    }
    const heading = headingLine(line);
    if (heading) {
      out.push(`<h${heading.level}>${inlineLatex(heading.title)}</h${heading.level}>`);
      if (heading.rest.trim()) lines.splice(i + 1, 0, heading.rest);
      i++;
      continue;
    }
    if (skipLine(line)) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < n && lines[i].trim()) {
      const current = lines[i];
      if (para.length > 0 && (headingLine(current) || skipLine(current) || /^\s*<(?:ul|ol|table)\b/i.test(current) || /^\uE100\d+\uE101$/.test(current.trim()))) {
        break;
      }
      para.push(current.trim());
      i++;
    }
    const content = inlineLatex(para.join("\n"));
    if (content.trim()) out.push(`<p>${content}</p>`);
  }

  return restoreBlocks(out.join("\n"));
}


/* ------------------------------------------------------------------ */
/* Standalone styled preview document                                   */
/* ------------------------------------------------------------------ */

const PREVIEW_CSS = `
@page { size: A4; margin: 15mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; font-size: 10.5pt; line-height: 1.55; color: #1f2937; background: #ffffff; }
.page { max-width: 210mm; min-height: 297mm; margin: 0 auto; padding: 15mm; background: #ffffff; }
h1, h2, h3, h4, h5, h6 { color: #111827; font-weight: 700; line-height: 1.25; margin: 1.25em 0 0.45em; }
h1 { margin-top: 0; padding-bottom: 0.22em; border-bottom: 2px solid #1b63b8; font-size: 20pt; letter-spacing: -0.02em; }
h2 { padding-bottom: 0.18em; border-bottom: 1px solid #e5e7eb; font-size: 14pt; }
h3 { font-size: 12pt; }
h4, h5, h6 { font-size: 10.5pt; }
p { margin: 0.55em 0; }
ul, ol { margin: 0.5em 0; padding-left: 1.4em; }
li { margin: 0.2em 0; }
a { color: #1b63b8; }
code { font-family: ui-monospace, "SF Mono", "Fira Code", Menlo, Consolas, monospace; font-size: 0.9em; background: #f3f4f6; color: #111827; padding: 0.12em 0.35em; border-radius: 4px; }
pre { margin: 0.9em 0; padding: 0.8rem 0.9rem; background: #f3f4f6; border: 1px solid #e5e7eb; border-radius: 6px; overflow-x: auto; }
pre code { background: none; padding: 0; font-size: 0.88em; }
blockquote { margin: 0.9em 0; padding: 0.15em 0 0.15em 1rem; border-left: 3px solid #1b63b8; color: #4b5563; }
hr { border: none; border-top: 1px solid #e5e7eb; margin: 1.5em 0; }
img { max-width: 100%; height: auto; border-radius: 6px; }
table { width: 100%; border-collapse: collapse; margin: 0.9em 0; font-size: 0.93em; }
th, td { border: 1px solid #e5e7eb; padding: 0.42rem 0.65rem; text-align: left; vertical-align: top; }
th { background: #f9fafb; font-weight: 650; }
.muted { color: #6b7280; }
@media print {
  body { background: #fff; }
  .page { margin: 0; padding: 0; max-width: none; min-height: 0; }
  h1, h2, h3, h4, h5, h6 { page-break-after: avoid; }
  pre, blockquote, table, img { page-break-inside: avoid; }
}
`.trim();

/** Render Markdown to a styled standalone HTML preview document. */
export function renderMarkdownPreview(markdown: string): string {
  return renderMarkdownFragment(markdown ?? "");
}

/** Render LaTeX to a styled standalone HTML preview document. */
export function renderLatexPreview(latex: string): string {
  return renderLatexFragment(latex ?? "");
}

/**
 * Build a complete, styled HTML preview document for a project file using
 * local rendering (used when the converter service is unavailable).
 */
export function renderDocumentPreviewHtml(title: string, format: PreviewSourceFormat, content: string): string {
  let body: string;
  if (format === "markdown") {
    body = renderMarkdownPreview(content);
  } else if (format === "latex") {
    body = renderLatexPreview(content);
  } else {
    body = renderMarkdownPreview(content);
  }
  if (!body.trim()) {
    body = `<p class="muted">Nothing to preview yet — start writing in the editor.</p>`;
  }
  const safeTitle = escapeHtml(title || "Document preview");
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>${safeTitle}</title><style>${PREVIEW_CSS}</style></head>` +
    `<body><div class="page">${body}</div></body></html>`
  );
}
