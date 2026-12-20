"""Pure-Python fallback converters — no pandoc / TeX / weasyprint needed.

Covers at least: headings (all levels), bold, italic, inline code, fenced
and indented code blocks, links, images, unordered/ordered lists,
paragraphs, horizontal rules. LaTeX specials are escaped for md->latex and
html->latex.
"""

from __future__ import annotations

import html
import re
from html.parser import HTMLParser
from typing import Dict, List, Tuple

import html2text
import markdown as markdown_lib

# ---------------------------------------------------------------------------
# Shared LaTeX helpers
# ---------------------------------------------------------------------------

_LATEX_ESCAPES = {
    "%": "%", "&": "&", "$": "$", "#": "#", "_": "_",
    "{": "{", "}": "}", "~": "~", "^": "^",
}
_LATEX_SPECIAL_RE = re.compile(r"([\\&%$#_{}~^])")


def escape_latex(text: str) -> str:
    """Escape the LaTeX special characters in plain text."""
    return _LATEX_SPECIAL_RE.sub(r"\\\1", text)


def extract_braced_at(text: str, idx: int) -> Tuple[str, int]:
    """Return (inner, closing_index) of the balanced {...} starting at idx."""
    depth = 0
    for i in range(idx, len(text)):
        if text[i] == "{":
            depth += 1
        elif text[i] == "}":
            depth -= 1
            if depth == 0:
                return text[idx + 1:i], i
    return text[idx + 1:], len(text) - 1


def strip_latex_commands(text: str) -> str:
    """Strip \\command{...} wrappers (keeping the inner text) and escapes.

    E.g. "\\textbf{X}" -> "X", "\\% &" -> "% &".
    """
    out = []
    i = 0
    n = len(text)
    while i < n:
        if text[i] != "\\":
            out.append(text[i])
            i += 1
            continue
        if i + 1 < n and text[i + 1] == "\\":
            out.append("\\")
            i += 2
            continue
        j = i + 1
        while j < n and text[j].isalpha():
            j += 1
        cmd = text[i + 1:j]
        if not cmd:
            # \\ followed by a single non-letter char: a LaTeX escape (\\% -> %)
            # or a control symbol. Unescape it rather than keeping the backslash.
            if j < n and text[j] in _LATEX_ESCAPES:
                out.append(_LATEX_ESCAPES[text[j]])
                i = j + 1
            else:
                out.append("\\")
                i += 1
            continue
        k = j
        while k < n and text[k] == "[":
            depth = 1
            k += 1
            while k < n and depth:
                if text[k] == "[":
                    depth += 1
                elif text[k] == "]":
                    depth -= 1
                k += 1
        if k < n and text[k] == "{":
            inner, end = extract_braced_at(text, k)
            out.append(strip_latex_commands(inner))
            i = end + 1
            continue
        if cmd in _LATEX_ESCAPES:
            out.append(_LATEX_ESCAPES[cmd])
            i = j
            continue
        i = j
    return "".join(out)


# ---------------------------------------------------------------------------
# Markdown -> LaTeX
# ---------------------------------------------------------------------------

_LATEX_LEVEL_CMDS = {
    1: "part",
    2: "chapter",
    3: "section",
    4: "subsection",
    5: "subsubsection",
    6: "paragraph",
}

# Markdown/HTML heading levels map to LaTeX sectioning commands the same way
# pandoc would for a standalone document (h1 -> \section ... h5/h6 -> \subparagraph).
_MD_TO_LATEX_CMDS = {
    1: "section",
    2: "subsection",
    3: "subsubsection",
    4: "paragraph",
    5: "subparagraph",
    6: "subparagraph",
}

_ATX_RE = re.compile(r"^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$")
_FENCE_RE = re.compile(r"^(```+|~~~+)(.*)$")
_HR_RE = re.compile(r"^\s*([-*_])\s*(\1\s*){2,}$")
_INDENT_RE = re.compile(r"^( {4}|\t)")
_LIST_RE = re.compile(r"^(\s*)([-*+]|\d+[.)])\s+(.*)$")


def _normalize_setext(lines: List[str]) -> List[str]:
    """Rewrite setext headings as ATX headings so the main loop stays simple."""
    out: List[str] = []
    for line in lines:
        if (
            out
            and re.match(r"^=+[ \t]*$", line)
            and out[-1].strip()
            and not _ATX_RE.match(out[-1])
        ):
            out[-1] = "# " + out[-1].strip()
        elif (
            out
            and re.match(r"^-{3,}[ \t]*$", line)
            and out[-1].strip()
            and not _ATX_RE.match(out[-1])
        ):
            out[-1] = "## " + out[-1].strip()
        else:
            out.append(line)
    return out


def _md_inline(text: str) -> str:
    """Convert inline markdown (code, links, images, bold, italic) to LaTeX.

    Constructs are tokenized first, the remaining raw text is escaped, and
    the tokens are substituted back so generated commands are never escaped.
    """
    tokens = {}
    counter = [0]

    def _tok(repl):
        def _f(m):
            counter[0] += 1
            key = "\x00T%d\x00" % counter[0]
            tokens[key] = repl(m)
            return key

        return _f

    text = re.sub(
        r"`([^`]+)`",
        _tok(lambda m: "\\texttt{" + escape_latex(m.group(1)) + "}"),
        text,
    )
    text = re.sub(
        r"!\[([^\]]*)\]\(([^)\s]+)[^)]*\)",
        _tok(lambda m: "\\includegraphics{" + escape_latex(m.group(2)) + "}"),
        text,
    )
    text = re.sub(
        r"\[([^\]]+)\]\(([^)\s]+)[^)]*\)",
        _tok(
            lambda m: "\\href{"
            + escape_latex(m.group(2))
            + "}{"
            + escape_latex(m.group(1))
            + "}"
        ),
        text,
    )
    text = re.sub(
        r"(?<!\*)\*([^*]+?)\*(?!\*)",
        _tok(lambda m: "\\textit{" + escape_latex(m.group(1)) + "}"),
        text,
    )
    text = re.sub(
        r"(?<!_)_([^_]+?)_(?!_)",
        _tok(lambda m: "\\textit{" + escape_latex(m.group(1)) + "}"),
        text,
    )
    text = re.sub(
        r"\*\*(.+?)\*\*",
        _tok(lambda m: "\\textbf{" + escape_latex(m.group(1)) + "}"),
        text,
    )
    text = re.sub(
        r"__([^_]+?)__",
        _tok(lambda m: "\\textbf{" + escape_latex(m.group(1)) + "}"),
        text,
    )
    text = escape_latex(text)
    for key, val in tokens.items():
        text = text.replace(key, val)
    return text


def markdown_to_latex(text: str) -> str:
    """Convert markdown to LaTeX (headings, lists, code, links, emphasis)."""
    lines = _normalize_setext(text.split("\n"))
    out: List[str] = []
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        if not line.strip():
            i += 1
            continue

        fm = _FENCE_RE.match(line)
        if fm:
            marker = fm.group(1)
            close = re.compile(r"^\s*" + re.escape(marker) + r"\s*$")
            body: List[str] = []
            i += 1
            while i < n and not close.match(lines[i]):
                body.append(lines[i])
                i += 1
            i += 1  # skip the closing fence
            out.append(
                "\\begin{verbatim}\n" + "\n".join(body) + "\n\\end{verbatim}"
            )
            continue

        m = _ATX_RE.match(line)
        if m:
            level = len(m.group(1))
            out.append(
                "\\" + _MD_TO_LATEX_CMDS[level] + "{" + _md_inline(m.group(2)) + "}"
            )
            i += 1
            continue

        if _HR_RE.match(line):
            out.append("\\noindent\\rule{\\linewidth}{0.4pt}")
            i += 1
            continue

        if _INDENT_RE.match(line):
            body = []
            while i < n:
                ln = lines[i]
                if _INDENT_RE.match(ln):
                    body.append(_INDENT_RE.sub("", ln))
                    i += 1
                elif not ln.strip():
                    body.append("")
                    i += 1
                else:
                    break
            out.append(
                "\\begin{verbatim}\n"
                + "\n".join(body).rstrip("\n")
                + "\n\\end{verbatim}"
            )
            continue

        lm = _LIST_RE.match(line)
        if lm:
            ordered = bool(re.match(r"\d+[.)]", lm.group(2)))
            env = "enumerate" if ordered else "itemize"
            items: List[str] = []
            while i < n:
                m2 = _LIST_RE.match(lines[i])
                if m2 and bool(re.match(r"\d+[.)]", m2.group(2))) == ordered:
                    items.append(_md_inline(m2.group(3)))
                    i += 1
                elif not lines[i].strip():
                    i += 1
                else:
                    break
            out.append(
                "\\begin{%s}\n%s\\end{%s}"
                % (env, "".join("\\item " + it + "\n" for it in items), env)
            )
            continue

        para: List[str] = []
        while (
            i < n
            and lines[i].strip()
            and not _ATX_RE.match(lines[i])
            and not _FENCE_RE.match(lines[i])
            and not _HR_RE.match(lines[i])
            and not _INDENT_RE.match(lines[i])
            and not _LIST_RE.match(lines[i])
        ):
            para.append(_md_inline(lines[i].strip()))
            i += 1
        if para:
            out.append(" ".join(para))

    return "\n\n".join(out) + ("\n" if out else "")


# ---------------------------------------------------------------------------
# LaTeX -> HTML
# ---------------------------------------------------------------------------

_LATEX_TO_H = {
    "part": 1,
    "chapter": 1,
    "section": 2,
    "subsection": 3,
    "subsubsection": 4,
    "paragraph": 5,
    "subparagraph": 6,
}

_HEADING_CMDS_RE = re.compile(
    r"^\s*\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\{"
)
_LIST_ENV_RE = re.compile(r"^\s*\\begin\{(itemize|enumerate)\}")
_LIST_END_RE = re.compile(r"^\s*\\end\{(itemize|enumerate)\}")
_ITEM_RE = re.compile(r"^\s*\\item(?:\s+|$)(.*)$")
_BEGIN_ANY_RE = re.compile(r"\\(begin|end)\{([^}]+)\}")


def _skip_list(lines: List[str], start: int, env_name: str) -> int:
    """Return the index just past the matching \\end{env} for a list at `start`."""
    depth = 0
    i = start
    while i < len(lines):
        line = lines[i]
        for m in _BEGIN_ANY_RE.finditer(line):
            if m.group(2) != env_name:
                continue
            depth += 1 if m.group(1) == "begin" else -1
        i += 1
        if depth <= 0:
            break
    return i


def _render_list(lines: List[str], env_name: str) -> str:
    """Render an itemize/enumerate block with nested lists and wrapped items."""
    tag = "ol" if env_name == "enumerate" else "ul"
    # Strip the outer \begin / \end lines.
    inner = lines[1:]
    if inner and _LIST_END_RE.match(inner[-1].strip()):
        inner = inner[:-1]
    items: List[List[str]] = []
    nested: Dict[int, List[str]] = {}
    depth = 0
    nested_lines: List[str] = []
    for line in inner:
        lm = _LIST_ENV_RE.match(line)
        if lm:
            if depth == 0:
                nested_lines = [line]
            else:
                nested_lines.append(line)
            depth += 1
            continue
        if _LIST_END_RE.match(line):
            depth -= 1
            nested_lines.append(line)
            if depth == 0:
                nested[len(items) - 1] = nested_lines
                nested_lines = []
            continue
        if depth > 0:
            nested_lines.append(line)
            continue
        it = _ITEM_RE.match(line)
        if it:
            items.append([it.group(1)])
        elif items:
            items[-1].append(line.strip())
    parts: List[str] = []
    for idx, item in enumerate(items):
        text = " ".join(x for x in item if x).strip()
        html = latex_inline_to_html(_inline_dashes(text)) if text else ""
        sub = ""
        if idx in nested:
            env_nested = _LIST_ENV_RE.match(nested[idx][0]).group(1)
            sub = _render_list(nested[idx], env_nested)
        parts.append("<li>" + html + sub + "</li>")
    return "<%s>%s</%s>" % (tag, "".join(parts), tag)
_VERBATIM_BEGIN_RE = re.compile(r"^\s*\\begin\{verbatim\}\s*$")
_VERBATIM_END_RE = re.compile(r"^\s*\\end\{verbatim\}\s*$")

_INLINE_TAGS = {"textbf": "strong", "textit": "em", "emph": "em", "texttt": "code"}


def latex_inline_to_html(text: str) -> str:
    """Convert inline LaTeX commands (\\textbf, \\textit, \\texttt, \\href,
    \\includegraphics, escapes, line breaks) to HTML."""
    out = []
    i = 0
    n = len(text)
    while i < n:
        if text[i] != "\\":
            # Typographic dashes and TeX quotes in plain text.
            if text[i] == "-" and i + 1 < n and text[i + 1] == "-":
                if i + 2 < n and text[i + 2] == "-":
                    out.append("\u2014")
                    i += 3
                    continue
                out.append("\u2013")
                i += 2
                continue
            if text[i] == "`" and i + 1 < n and text[i + 1] == "`":
                out.append("\u201c")
                i += 2
                continue
            if text[i] == "'" and i + 1 < n and text[i + 1] == "'":
                out.append("\u201d")
                i += 2
                continue
            out.append(text[i])
            i += 1
            continue
        if i + 1 < n and text[i + 1] == "\\":
            # \\[len] is a line break with an optional vertical-space argument.
            k = i + 2
            if k < n and text[k] == "[":
                close = text.find("]", k)
                if close != -1:
                    k = close + 1
            out.append("<br>")
            i = k
            continue
        if i + 1 < n and text[i + 1] == "-":
            if i + 2 < n and text[i + 2] == "-":
                out.append("\u2014")
                i += 3
                continue
            out.append("\u2013")
            i += 2
            continue
        if i + 1 < n and text[i + 1] == " ":
            out.append(" ")
            i += 2
            continue
        j = i + 1
        while j < n and text[j].isalpha():
            j += 1
        cmd = text[i + 1:j]
        if not cmd:
            # Single-char LaTeX escape (\\& -> &). { } stay literal in HTML.
            if j < n and text[j] in _LATEX_ESCAPES:
                out.append(_LATEX_ESCAPES[text[j]])
                i = j + 1
            else:
                out.append("\\")
                i += 1
            continue
        k = j
        while k < n and text[k] == "[":
            depth = 1
            k += 1
            while k < n and depth:
                if text[k] == "[":
                    depth += 1
                elif text[k] == "]":
                    depth -= 1
                k += 1
        if k < n and text[k] == "{":
            if cmd == "href":
                url, end1 = extract_braced_at(text, k)
                k2 = end1 + 1
                if k2 < n and text[k2] == "{":
                    label, end2 = extract_braced_at(text, k2)
                    out.append(
                        '<a href="%s">%s</a>'
                        % (html.escape(url, quote=True), latex_inline_to_html(label))
                    )
                    i = end2 + 1
                    continue
            elif cmd == "includegraphics":
                path, end = extract_braced_at(text, k)
                out.append('<img src="%s">' % html.escape(path, quote=True))
                i = end + 1
                continue
            elif cmd in _INLINE_TAGS:
                inner, end = extract_braced_at(text, k)
                tag = _INLINE_TAGS[cmd]
                out.append(
                    "<%s>%s</%s>" % (tag, latex_inline_to_html(inner), tag)
                )
                i = end + 1
                continue
        if cmd in _LATEX_ESCAPES:
            out.append(_LATEX_ESCAPES[cmd])
            i = j
            continue
        i = j
    return "".join(out)


def _strip_latex_preamble(text: str) -> str:
    """Keep only the document body and drop preamble noise.

    Handles full documents (``\\begin{document} ... \\end{document}``) as
    well as snippets that carry a preamble without a ``\\begin{document}``.
    """
    begin = text.find("\\begin{document}")
    if begin != -1:
        end = text.find("\\end{document}", begin)
        body = text[begin + len("\\begin{document}"): end if end != -1 else None]
        return body
    preamble = re.search(
        r"\\(?:documentclass|usepackage|geometry|hypersetup|setlength|definecolor|newcommand|renewcommand|pagestyle|thispagestyle|setmainfont|setsansfont|setmonofont)\b"
        r"|^\s*\\(?:title|author|date)\s*\{",
        text,
        re.M,
    )
    if not preamble:
        return text
    text = re.sub(r"\\begin\{document\}|\\end\{document\}", "", text)
    text = re.sub(
        r"\\(?:documentclass|usepackage|geometry|hypersetup|setlength|definecolor|newcommand|renewcommand|pagestyle|thispagestyle|setmainfont|setsansfont|setmonofont)"
        r"(?:\[[^\]]*\])?(?:\{[^}]*\}){0,3}",
        "",
        text,
    )
    text = re.sub(r"^\s*\\(?:title|author|date)\s*\{[^}]*\}", "", text, flags=re.M)
    return text


def _inline_dashes(text: str) -> str:
    """Replace TeX dash/quote ligatures with their typographic characters."""
    text = text.replace("---", "\u2014").replace("--", "\u2013")
    text = text.replace("``", "\u201c").replace("''", "\u201d")
    return text


def latex_to_html(text: str) -> str:
    """Convert LaTeX to HTML (headings, lists, verbatim, paragraphs, inline)."""
    text = _strip_latex_preamble(text or "")
    # A stray \\begin{document} / flush groups carry no content of their own.
    text = re.sub(
        r"\\(?:begin|end)\s*\{(?:document|center|flushleft|flushright|minipage|quote|quotation)\}",
        "",
        text,
    )
    text = text.replace("\\maketitle", "")
    lines = text.split("\n")
    out: List[str] = []
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        if not line.strip():
            i += 1
            continue

        if _VERBATIM_BEGIN_RE.match(line):
            body: List[str] = []
            i += 1
            while i < n and not _VERBATIM_END_RE.match(lines[i]):
                body.append(lines[i])
                i += 1
            i += 1  # skip \end{verbatim}
            out.append("<pre><code>" + html.escape("\n".join(body)) + "</code></pre>")
            continue

        hm = _HEADING_CMDS_RE.match(line)
        if hm:
            cmd = hm.group(1)
            brace = line.find("{")
            title = ""
            if brace != -1:
                inner, _ = extract_braced_at(line, brace)
                title = latex_inline_to_html(inner)
            h = _LATEX_TO_H[cmd]
            out.append("<h%d>%s</h%d>" % (h, title, h))
            i += 1
            continue

        if _ITEM_RE.match(line):
            # Stray \\item outside a list (malformed source): render as a bullet.
            item_text = _ITEM_RE.match(line).group(1)
            out.append("<ul><li>" + latex_inline_to_html(_inline_dashes(item_text)) + "</li></ul>")
            i += 1
            continue

        lm = _LIST_ENV_RE.match(line)
        if lm:
            env_name = lm.group(1)
            i0 = i
            i = _skip_list(lines, i, env_name)
            out.append(_render_list(lines[i0:i], env_name))
            continue

        para: List[str] = []
        while (
            i < n
            and lines[i].strip()
            and not _HEADING_CMDS_RE.match(lines[i])
            and not _LIST_ENV_RE.match(lines[i])
            and not _LIST_END_RE.match(lines[i])
            and not _VERBATIM_BEGIN_RE.match(lines[i])
        ):
            para.append(lines[i].strip())
            i += 1
        if para:
            out.append("<p>" + latex_inline_to_html(" ".join(para)) + "</p>")

    return "\n".join(out) + ("\n" if out else "")


# ---------------------------------------------------------------------------
# HTML <-> Markdown via libraries
# ---------------------------------------------------------------------------



def markdown_to_html(text: str) -> str:
    """Markdown -> HTML using the python-markdown library."""
    return markdown_lib.markdown(
        text or "", extensions=["fenced_code", "tables", "sane_lists"]
    )


# ---------------------------------------------------------------------------
# Standalone (styled) documents: HTML export + PDF via weasyprint
# ---------------------------------------------------------------------------

# The exported document mirrors the app's own look: the palettes below use the
# exact values from @cvgood/design-tokens (dark = navy, light = blue-tinted) and
# the CSS reuses the app's fonts, radii, borders, paddings and header chrome,
# so exports match what the user sees in the editor. `options.theme` selects
# the palette: the app themes ("dark" default, "light") and the preview skins
# ("paper" = white, "sepia"). The web app sends the *preview skin* the user
# chose, so the exported document matches the preview (white by default).

_DOC_THEMES = {
    "dark": {
        "colorScheme": "dark",
        "bg": "#071426",
        "panel": "#0f2540",
        "raised": "#153354",
        "border": "#27496e",
        "text": "#e8f1fb",
        "muted": "#9db4cf",
        "accent": "#6cb6ff",
        "accentDim": "rgba(108,182,255,0.16)",
        "codeBg": "#0b1c33",
        "codeText": "#e8f1fb",
    },
    "light": {
        "colorScheme": "light",
        "bg": "#f2f7fd",
        "panel": "#ffffff",
        "raised": "#ffffff",
        "border": "#c9d9ee",
        "text": "#10243d",
        "muted": "#516a86",
        "accent": "#1b63b8",
        "accentDim": "rgba(27,99,184,0.12)",
        "codeBg": "#f8fbff",
        "codeText": "#10243d",
    },
    # Preview-skin palettes (mirror apps/web/src/previewSkin.ts) — white
    # "paper" is the default preview style, so exports are white by default.
    "paper": {
        "colorScheme": "light",
        "bg": "#ffffff",
        "panel": "#f9fafb",
        "raised": "#f9fafb",
        "border": "#e5e7eb",
        "text": "#1f2937",
        "muted": "#6b7280",
        "accent": "#1b63b8",
        "accentDim": "rgba(27,99,184,0.12)",
        "codeBg": "#f3f4f6",
        "codeText": "#111827",
    },
    # "Color paper" — white paper page that *keeps the document's colors*:
    # same light paper surface as "paper", but the accent (links, headings,
    # blockquote borders, table headers) stays the light theme's green
    # #1b63b8 instead of being flattened to a neutral blue.
    "color-paper": {
        "colorScheme": "light",
        "bg": "#ffffff",
        "panel": "#f9fafb",
        "raised": "#f9fafb",
        "border": "#e5e7eb",
        "text": "#1f2937",
        "muted": "#6b7280",
        "accent": "#1b63b8",
        "accentDim": "rgba(27,99,184,0.12)",
        "codeBg": "#f3f4f6",
        "codeText": "#111827",
    },
    "sepia": {
        "colorScheme": "light",
        "bg": "#f4ecd8",
        "panel": "#efe7d2",
        "raised": "#efe7d2",
        "border": "#ddd0b8",
        "text": "#5b4636",
        "muted": "#8a7360",
        "accent": "#9a6b1f",
        "accentDim": "rgba(154,107,31,0.13)",
        "codeBg": "#efe6d0",
        "codeText": "#4a3a28",
    },
}

# The brand mark (accent tile + document sheet + checkmark) as inline SVG —
# same design as the app's Logo component, tinted with the theme accent.
def _logo_svg(accent: str) -> str:
    return (
        '<svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true">'
        '<rect width="32" height="32" rx="7" fill="%s"/>'
        '<path d="M10.5 8.5h7.2l3.8 3.8v11.4a1.8 1.8 0 0 1-1.8 1.8h-9.2a1.8 1.8 0 0 1-1.8-1.8V10.3a1.8 1.8 0 0 1 1.8-1.8z" fill="#fff"/>'
        '<path d="M17.7 8.5v3.8h3.8" fill="none" stroke="%s" stroke-width="1.8"/>'
        '<path d="M12.6 17.6l2.4 2.4 4.4-4.8" fill="none" stroke="%s" stroke-width="2.2" '
        'stroke-linecap="round" stroke-linejoin="round"/></svg>' % (accent, accent, accent)
    )


def _print_scale(pages: int) -> float:
    """Font scale factor that helps a document fit the requested page count."""
    try:
        pages = int(pages)
    except (TypeError, ValueError):
        pages = 1
    return {1: 0.78, 2: 0.9, 3: 1.0}.get(pages, 1.05 if pages >= 4 else 0.78)


PAPER_SIZES = {"a4": "A4", "a5": "A5", "letter": "Letter", "legal": "Legal"}
_LATEX_PAPERS = {"a4": "a4paper", "a5": "a5paper", "letter": "letterpaper", "legal": "legalpaper"}
_LATEX_FONT_SIZES = {1: 9, 2: 10, 3: 11}


def document_css(theme: str = "dark", print_: dict | None = None) -> str:
    """Build the document stylesheet for a theme (mirrors the app's tokens).

    With `print_` (e.g. {"paperSize": "a4", "orientation": "portrait",
    "pages": 1}) the stylesheet also targets a physical page: the paper
    size/orientation via `@page`, and fonts/images are auto-scaled (through a
    `--doc-scale` root factor) to fit the requested page count.
    """
    t = _DOC_THEMES.get(theme) or _DOC_THEMES["dark"]
    scale = 1.0
    page_rule = ""
    print_extra = ""
    if print_:
        scale = _print_scale(print_.get("pages", 1))
        paper = PAPER_SIZES.get(str(print_.get("paperSize") or "a4").lower(), "A4")
        orientation = "landscape" if str(print_.get("orientation") or "portrait") == "landscape" else "portrait"
        page_rule = "@page{size:%s %s;margin:12mm}\n" % (paper, orientation)
        print_extra = (
            "@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}"
            ".doc-header{padding:6px 16px}.doc-tagline{display:none}"
            ".doc-main{max-width:none;padding:0 12mm 24px}"
            "h1,h2,h3,h4,h5,h6{page-break-after:avoid}"
            "pre,blockquote,table,img{page-break-inside:avoid}}\n"
        )
    return (
        ":root{--doc-scale:%s;color-scheme:%s}\n"
        "*{box-sizing:border-box}\n"
        "html{-webkit-text-size-adjust:100%%;font-size:calc(16px*var(--doc-scale))}\n"
        "body{margin:0;font-family:system-ui,-apple-system,\"Segoe UI\",Roboto,sans-serif;"
        "font-size:0.875rem;line-height:1.5;color:%s;background:%s}\n"
        # App header chrome: logo + wordmark + tagline on the panel surface.
        ".doc-header{display:flex;align-items:center;gap:8px;padding:10px 16px;"
        "border-bottom:1px solid %s;background:%s}\n"
        ".doc-brand{font-weight:700;font-size:17px;letter-spacing:.02em;color:%s}\n"
        ".doc-tagline{color:%s;font-size:12px}\n"
        ".doc-main{max-width:1080px;margin:0 auto;padding:24px 20px 48px}\n"
        "h1,h2,h3,h4,h5,h6{line-height:1.25;color:%s;font-weight:650;margin:1.5em 0 .5em}\n"
        "h1{font-size:1.6rem;font-weight:700;margin-top:0;padding-bottom:.3em;border-bottom:2px solid %s}\n"
        "h2{font-size:1.25rem;padding-bottom:.25em;border-bottom:1px solid %s}\n"
        "h3{font-size:1.1rem}\n"
        "p{margin:.6em 0}\n"
        "ul,ol{padding-left:1.5em;margin:.6em 0}\n"
        "li{margin:.25em 0}\n"
        "a{color:%s}\n"
        "code{font-family:ui-monospace,\"SF Mono\",\"Fira Code\",Menlo,Consolas,monospace;"
        "font-size:.9em;background:%s;color:%s;padding:.15em .35em;border-radius:6px}\n"
        "pre{background:%s;border:1px solid %s;border-radius:8px;padding:1rem;overflow-x:auto;margin:1em 0}\n"
        "pre code{background:none;padding:0;font-size:.88em}\n"
        "blockquote{border-left:3px solid %s;margin:1em 0;padding:.2em 0 .2em 1rem;color:%s}\n"
        "hr{border:none;border-top:1px solid %s;margin:2em 0}\n"
        "img{max-width:100%%;height:auto;border-radius:8px}\n"
        "table{border-collapse:collapse;width:100%%;margin:1em 0;border:1px solid %s;border-radius:8px;overflow:hidden;font-size:.9rem}\n"
        "th,td{border:1px solid %s;padding:.45rem .7rem;text-align:left}\n"
        "th{background:%s;font-weight:650}\n"
        + page_rule
        + "@media print{body{background:%s;color:%s}.doc-header{border-bottom-color:%s}}\n"
        + print_extra
    ) % (
        scale,
        t["colorScheme"],
        t["text"],
        t["bg"],
        t["border"],
        t["panel"],
        t["text"],
        t["muted"],
        t["accent"],
        t["border"],
        t["border"],
        t["accent"],
        t["codeBg"],
        t["codeText"],
        t["codeBg"],
        t["border"],
        t["accent"],
        t["muted"],
        t["border"],
        t["border"],
        t["border"],
        t["raised"],
        t["bg"],
        t["text"],
        t["border"],
    )


def _first_heading(body: str) -> str:
    """Extract the first h1/h2 text (for the <title>), stripped of markup."""
    m = re.search(r"<h[12][^>]*>(.*?)</h[12]>", body or "", flags=re.S | re.I)
    if not m:
        return ""
    return re.sub(r"<[^>]+>", "", m.group(1)).strip()


def is_full_html_document(text: str) -> bool:
    """True when the content is a complete HTML document (template export)."""
    return bool(re.search(r"<!doctype\s+html|<html[\s>]", text or "", re.IGNORECASE))


def inject_html_print_css(html_doc: str, print_: dict | None = None) -> str:
    """Add print page settings to a full HTML document without touching its CSS.

    Only the paper size/orientation and the page-fit zoom are added, so the
    template's own inline styles remain the source of truth for the look.
    """
    if not print_ or not isinstance(print_, dict):
        return html_doc
    paper = PAPER_SIZES.get(str(print_.get("paperSize") or "a4").lower(), "A4")
    orientation = "landscape" if str(print_.get("orientation") or "portrait") == "landscape" else "portrait"
    scale = _print_scale(print_.get("pages", 1))
    style = (
        '<style data-cvplus-print="true">\n'
        "@page { size: %s %s; }\n"
        "@media print { html { -webkit-print-color-adjust: exact; print-color-adjust: exact; zoom: %s; } }\n"
        "</style>" % (paper, orientation, scale)
    )
    if re.search(r"</head>", html_doc, re.IGNORECASE):
        return re.sub(r"</head>", style + "\n</head>", html_doc, count=1, flags=re.IGNORECASE)
    m = re.search(r"<html[^>]*>", html_doc, re.IGNORECASE)
    if m:
        return html_doc[:m.end()] + "\n<head>" + style + "</head>" + html_doc[m.end():]
    return style + "\n" + html_doc


def wrap_document_html(body: str, title: str = "", theme: str = "dark", print_: dict | None = None) -> str:
    """Wrap an HTML fragment into a standalone document styled like the app.

    `print_` (paper size / orientation / target pages) adds print-optimized
    CSS: `@page` sizing and auto-scaled fonts/images to fit the page count.
    """
    t = _DOC_THEMES.get(theme) or _DOC_THEMES["dark"]
    doc_title = title or _first_heading(body) or "CVgood document"
    header = (
        "<header class=\"doc-header\">"
        + _logo_svg(t["accent"])
        + '<span class="doc-brand">CVgood</span>'
        + '<span class="doc-tagline">Document workspace</span>'
        + "</header>"
    )
    return (
        "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n"
        "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n"
        + ("<title>%s</title>\n" % html.escape(doc_title))
        + "<style>\n"
        + document_css(theme, print_)
        + "\n</style>\n</head>\n<body>\n"
        + header
        + "\n<main class=\"doc-main\">\n"
        + (body or "")
        + "\n</main>\n</body>\n</html>\n"
    )


# Theme-aware LaTeX preamble — compiles to a document whose page/text colors
# and accent match the app theme (dark: navy page + light text; light: white
# page + dark text + blue accent).
_LATEX_PREAMBLE = {
    "dark": r"""\usepackage{geometry}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{parskip}
\usepackage{enumitem}
\usepackage{titlesec}
\usepackage{xcolor}
\usepackage[hidelinks]{hyperref}
\definecolor{cvbg}{HTML}{071426}
\definecolor{cvtext}{HTML}{E8F1FB}
\definecolor{cvaccent}{HTML}{6CB6FF}
\definecolor{cvmut}{HTML}{9DB4CF}
\pagecolor{cvbg}
\color{cvtext}
\hypersetup{colorlinks=true,urlcolor=cvaccent,linkcolor=cvaccent}
\titleformat*{\section}{\Large\bfseries\color{cvaccent}}
\titleformat*{\subsection}{\large\bfseries\color{cvaccent}}
\titleformat*{\subsubsection}{\normalsize\bfseries\color{cvaccent}}
""",
    "light": r"""\usepackage{geometry}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{parskip}
\usepackage{enumitem}
\usepackage{titlesec}
\usepackage{xcolor}
\usepackage[hidelinks]{hyperref}
\definecolor{cvbg}{HTML}{F2F7FD}
\definecolor{cvtext}{HTML}{10243D}
\definecolor{cvaccent}{HTML}{1B63B8}
\definecolor{cvmut}{HTML}{516A86}
\pagecolor{cvbg}
\color{cvtext}
\hypersetup{colorlinks=true,urlcolor=cvaccent,linkcolor=cvaccent}
\titleformat*{\section}{\Large\bfseries\color{cvaccent}}
\titleformat*{\subsection}{\large\bfseries\color{cvaccent}}
\titleformat*{\subsubsection}{\normalsize\bfseries\color{cvaccent}}
""",
    # Preview-skin preambles: white "paper" (default) and sepia.
    "paper": r"""\usepackage{geometry}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{parskip}
\usepackage{enumitem}
\usepackage{titlesec}
\usepackage{xcolor}
\usepackage[hidelinks]{hyperref}
\definecolor{cvbg}{HTML}{FFFFFF}
\definecolor{cvtext}{HTML}{1F2937}
\definecolor{cvaccent}{HTML}{1B63B8}
\definecolor{cvmut}{HTML}{6B7280}
\pagecolor{cvbg}
\color{cvtext}
\hypersetup{colorlinks=true,urlcolor=cvaccent,linkcolor=cvaccent}
\titleformat*{\section}{\Large\bfseries\color{cvaccent}}
\titleformat*{\subsection}{\large\bfseries\color{cvaccent}}
\titleformat*{\subsubsection}{\normalsize\bfseries\color{cvaccent}}
""",
    # "Color paper" — same white paper as above, but the accent keeps the
    # light theme's blue (#1B63B8) so exported LaTeX stays colorful.
    "color-paper": r"""\usepackage{geometry}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{parskip}
\usepackage{enumitem}
\usepackage{titlesec}
\usepackage{xcolor}
\usepackage[hidelinks]{hyperref}
\definecolor{cvbg}{HTML}{FFFFFF}
\definecolor{cvtext}{HTML}{1F2937}
\definecolor{cvaccent}{HTML}{1B63B8}
\definecolor{cvmut}{HTML}{6B7280}
\pagecolor{cvbg}
\color{cvtext}
\hypersetup{colorlinks=true,urlcolor=cvaccent,linkcolor=cvaccent}
\titleformat*{\section}{\Large\bfseries\color{cvaccent}}
\titleformat*{\subsection}{\large\bfseries\color{cvaccent}}
\titleformat*{\subsubsection}{\normalsize\bfseries\color{cvaccent}}
""",
    "sepia": r"""\usepackage{geometry}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{parskip}
\usepackage{enumitem}
\usepackage{titlesec}
\usepackage{xcolor}
\usepackage[hidelinks]{hyperref}
\definecolor{cvbg}{HTML}{F4ECD8}
\definecolor{cvtext}{HTML}{5B4636}
\definecolor{cvaccent}{HTML}{9A6B1F}
\definecolor{cvmut}{HTML}{8A7360}
\pagecolor{cvbg}
\color{cvtext}
\hypersetup{colorlinks=true,urlcolor=cvaccent,linkcolor=cvaccent}
\titleformat*{\section}{\Large\bfseries\color{cvaccent}}
\titleformat*{\subsection}{\large\bfseries\color{cvaccent}}
\titleformat*{\subsubsection}{\normalsize\bfseries\color{cvaccent}}
""",
}


def wrap_document_latex(body: str, theme: str = "dark", print_: dict | None = None) -> str:
    """Wrap a LaTeX fragment into a standalone compilable document.

    `print_` selects the paper size (default A4), orientation and a base font
    size / margin tuned to fit the requested page count.
    """
    if "\\documentclass" in body:
        return body  # already a full document
    if print_:
        paper = _LATEX_PAPERS.get(str(print_.get("paperSize") or "a4").lower(), "a4paper")
        landscape = "landscape," if str(print_.get("orientation") or "portrait") == "landscape" else ""
        pages = int(print_.get("pages") or 1)
        font_size = _LATEX_FONT_SIZES.get(pages, 12)
        margin = {1: "1.4cm", 2: "1.8cm", 3: "2.2cm"}.get(pages, "2.4cm")
        geometry = "\\geometry{%smargin=%s}\n" % (landscape, margin)
        documentclass = "\\documentclass[%dpt,%s]{article}\n" % (font_size, paper)
    else:
        documentclass = "\\documentclass[11pt,a4paper]{article}\n"
        geometry = "\\geometry{a4paper,margin=2.4cm}\n"
    return (
        documentclass
        + (_LATEX_PREAMBLE.get(theme) or _LATEX_PREAMBLE["dark"])
        + geometry
        + "\\begin{document}\n"
        + body
        + "\\end{document}\n"
    )




def html_to_markdown(text: str) -> str:
    """HTML -> Markdown using the html2text library."""
    h = html2text.HTML2Text()
    h.body_width = 0
    return h.handle(text)


def latex_to_markdown(text: str) -> str:
    """LaTeX -> Markdown via latex_to_html -> html2text."""
    return html_to_markdown(latex_to_html(text))


# ---------------------------------------------------------------------------
# HTML -> LaTeX
# ---------------------------------------------------------------------------

_HTML_TO_LATEX_CMDS = {
    1: "section",
    2: "subsection",
    3: "subsubsection",
    4: "paragraph",
    5: "subparagraph",
    6: "subparagraph",
}
_BLOCK_TAGS = {"p", "div", "section", "article"}


class _HtmlToLatex(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts: List[str] = []
        self.skip_depth = 0
        self.pre_mode = False

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.skip_depth += 1
            return
        if self.skip_depth or self.pre_mode:
            return
        attrs_dict = dict(attrs)
        if tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self.parts.append("\n\\" + _HTML_TO_LATEX_CMDS[int(tag[1])] + "{")
        elif tag in ("strong", "b"):
            self.parts.append("\\textbf{")
        elif tag in ("em", "i"):
            self.parts.append("\\textit{")
        elif tag == "code":
            self.parts.append("\\texttt{")
        elif tag == "a":
            self.parts.append("\\href{" + escape_latex(attrs_dict.get("href") or "") + "}{")
        elif tag == "img":
            self.parts.append(
                "\\includegraphics{" + (attrs_dict.get("src") or "") + "}"
            )
        elif tag == "pre":
            self.parts.append("\n\\begin{verbatim}\n")
            self.pre_mode = True
        elif tag == "ul":
            self.parts.append("\n\\begin{itemize}\n")
        elif tag == "ol":
            self.parts.append("\n\\begin{enumerate}\n")
        elif tag == "li":
            self.parts.append("\\item ")
        elif tag == "br":
            self.parts.append("\\\\\n")
        elif tag == "hr":
            self.parts.append("\n\\noindent\\rule{\\linewidth}{0.4pt}\n")
        elif tag in _BLOCK_TAGS:
            self.parts.append("\n\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            if self.skip_depth > 0:
                self.skip_depth -= 1
            return
        if self.skip_depth:
            return
        if tag == "pre":
            self.parts.append("\n\\end{verbatim}\n")
            self.pre_mode = False
            return
        if self.pre_mode:
            return
        if tag in (
            "h1", "h2", "h3", "h4", "h5", "h6",
            "strong", "b", "em", "i", "code", "a",
        ):
            self.parts.append("}")
        elif tag == "ul":
            self.parts.append("\\end{itemize}\n")
        elif tag == "ol":
            self.parts.append("\\end{enumerate}\n")
        elif tag == "li":
            self.parts.append("\n")
        elif tag in _BLOCK_TAGS:
            self.parts.append("\n\n")

    def handle_data(self, data):
        if self.skip_depth:
            return
        if self.pre_mode:
            self.parts.append(data)
            return
        self.parts.append(escape_latex(data))


def html_to_latex(text: str) -> str:
    """Convert HTML to LaTeX (headings, p, strong/em/code, lists, a, img,
    pre/code -> verbatim)."""
    parser = _HtmlToLatex()
    parser.feed(text)
    parser.close()
    result = "".join(parser.parts)
    result = re.sub(r"[ \t]+\n", "\n", result)
    result = re.sub(r"\n{3,}", "\n\n", result)
    result = result.strip()
    return result + "\n" if result else ""


# ---------------------------------------------------------------------------
# Shared routing helper
# ---------------------------------------------------------------------------


def to_html(content: str, source_format: str) -> str:
    """Route md / html / latex content to HTML (preview & pdf pipeline)."""
    if source_format == "markdown":
        return markdown_to_html(content)
    if source_format == "html":
        return content
    if source_format == "latex":
        return latex_to_html(content)
    raise ValueError("unsupported source format: %s" % source_format)
