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
from typing import List, Tuple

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

# Markdown/HTML heading levels map to LaTeX sectioning commands with the
# same numbering the app's section tree uses (see parsers._LATEX_LEVELS):
# level 1 -> \part ... level 6 -> \paragraph. Keeping every converter on the
# same level mapping makes format switches (md <-> latex <-> html) round-trip
# without heading levels drifting towards the deepest level.
_MD_TO_LATEX_CMDS = {
    1: "part",
    2: "chapter",
    3: "section",
    4: "subsection",
    5: "subsubsection",
    6: "paragraph",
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
    Images may carry pandoc-style sizing: `![alt](src){width=300}` →
    `\includegraphics[width=300px]{src}`.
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

    def _image_latex(m):
        src = m.group(2)
        opts = ""
        center = False
        if m.group(3):
            parts = []
            for part in re.split(r"[,\s]+", m.group(3)):
                if "=" not in part:
                    continue
                key, _, value = part.partition("=")
                key = key.strip().lower()
                value = value.strip().strip('"').strip("'")
                if key == "w":
                    key = "width"
                elif key == "h":
                    key = "height"
                if key == "align":
                    center = value == "center"
                    continue
                if key not in ("width", "height"):
                    continue
                if value.isdigit():
                    value += "px"
                parts.append("%s=%s" % (key, value))
            if parts:
                opts = "[%s]" % ",".join(parts)
        cmd = "\\includegraphics%s{%s}" % (opts, escape_latex(src))
        if center:
            return "\\begin{center}%s\\end{center}" % cmd
        return cmd

    text = re.sub(
        r"`([^`]+)`",
        _tok(lambda m: "\\texttt{" + escape_latex(m.group(1)) + "}"),
        text,
    )
    text = re.sub(
        r"!\[([^\]]*)\]\(([^)\s]+)(?:\s+[^)]*)?\)(?:\s*\{([^}]+)\})?",
        _tok(_image_latex),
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
    "chapter": 2,
    "section": 3,
    "subsection": 4,
    "subsubsection": 5,
    "paragraph": 6,
    "subparagraph": 6,
    "cvsection": 3,
    "cvsubsection": 4,
    "cvsubsubsection": 5,
}

_HEADING_CMDS_RE = re.compile(
    r"^\s*\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph|cvsection|cvsubsection|cvsubsubsection)\*?\{"
)

# Structural LaTeX boilerplate that carries no document content: skipped when
# converting to HTML/markdown so imports don't end up with stray "{article}"
# or "{document}" fragments.
_BOILERPLATE_RE = re.compile(
    r"^\s*\\(?:documentclass|usepackage|maketitle|begin\{document\}|end\{document\})(?:$|[ \t]*[\[{])"
)
_LIST_ENV_RE = re.compile(r"^\s*\\begin\{(itemize|enumerate)\}")
_LIST_END_RE = re.compile(r"^\s*\\end\{(itemize|enumerate)\}")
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
            out.append(text[i])
            i += 1
            continue
        if i + 1 < n and text[i + 1] == "\\":
            out.append("<br>")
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


def latex_to_html(text: str) -> str:
    """Convert LaTeX to HTML (headings, lists, verbatim, paragraphs, inline)."""
    lines = text.split("\n")
    out: List[str] = []
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        if not line.strip():
            i += 1
            continue

        if _BOILERPLATE_RE.match(line):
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

        lm = _LIST_ENV_RE.match(line)
        if lm:
            env = "ul" if lm.group(1) == "itemize" else "ol"
            items: List[str] = []
            i += 1
            while i < n and not _LIST_END_RE.match(lines[i]):
                it = re.match(r"^\s*\\item(?:\s+|$)(.*)$", lines[i])
                if it:
                    items.append(latex_inline_to_html(it.group(1)))
                i += 1
            i += 1  # skip \end{...}
            out.append(
                "<%s>%s</%s>"
                % (env, "".join("<li>" + x + "</li>" for x in items), env)
            )
            continue

        para: List[str] = []
        while (
            i < n
            and lines[i].strip()
            and not _BOILERPLATE_RE.match(lines[i])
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


# Pandoc-style image formatting: `![alt](src){width=300}` / `{width=30%}` /
# `{width=300,align=center}` — expanded into an <img> tag so documents can
# size and align local images with plain markdown (a common AskUbuntu/SO
# recipe). width/height (and their w/h shorthands) plus align are recognized;
# anything else is ignored.
_IMAGE_ATTRS_RE = re.compile(r"!\[([^\]]*)\]\(([^)\s]+)(?:\s+[^)]*)?\)\s*\{([^}]+)\}")
_IMAGE_SIZING_KEYS = {"width", "height", "w", "h"}

# align=center / right / left → inline style on the <img> (block + auto margins).
_IMG_ALIGN_STYLES = {
    "center": "display:block;margin-left:auto;margin-right:auto",
    "right": "display:block;margin-left:auto;margin-right:0",
    "left": "display:block;margin-right:auto",
}


def _img_attr_pairs(raw: str):
    for part in re.split(r"[,\s]+", raw):
        if "=" not in part:
            continue
        key, _, value = part.partition("=")
        key = key.strip().lower()
        value = value.strip().strip('"').strip("'")
        if key == "align":
            if value in _IMG_ALIGN_STYLES:
                yield "style", _IMG_ALIGN_STYLES[value]
            continue
        if key not in _IMAGE_SIZING_KEYS:
            continue
        if key == "w":
            key = "width"
        elif key == "h":
            key = "height"
        # Bare numbers get a px unit (width=300 → width="300px"); % passes through.
        if value.isdigit():
            value += "px"
        yield key, value


def _expand_image_attrs(text: str) -> str:
    """Turn `![alt](src){attrs}` into an <img> tag carrying the sizing attrs."""

    def _f(m):
        pairs = list(_img_attr_pairs(m.group(3)))
        if not pairs:
            return m.group(0)
        attrs = " ".join('%s="%s"' % (k, v.replace('"', "&quot;")) for k, v in pairs)
        alt = html.escape(m.group(1), quote=True)
        src = html.escape(m.group(2), quote=True)
        return '<img alt="%s" src="%s" %s />' % (alt, src, attrs)

    return _IMAGE_ATTRS_RE.sub(_f, text)


# ---------------------------------------------------------------------------
# Auto-linking: phones, emails, web links, git/social profiles and postal
# addresses become active links (with a small icon) in the rendered document.
# Applied to markdown text only — existing <a> links and code blocks are left
# untouched.
# ---------------------------------------------------------------------------

# Social / git hosts get brand-ish icons; everything else falls back to a
# generic globe. Order matters: specific hosts before the generic web URL,
# and URLs before phones so numbers inside links are never phonified.
_SOCIAL_HOSTS = {
    "github.com": "\U0001F419",  # octopus
    "gitlab.com": "\U0001F98A",  # fox
    "linkedin.com": "\U0001F4BC",  # briefcase
    "twitter.com": "\U0001F426",  # bird
    "x.com": "\U0001F426",
    "facebook.com": "\U0001F464",  # bust
    "instagram.com": "\U0001F4F7",  # camera
    "t.me": "\U00002708\uFE0F",  # paper plane
    "telegram.me": "\U00002708\uFE0F",
    "youtube.com": "\u25B6\uFE0F",  # play
    "medium.com": "\u270D\uFE0F",  # writing hand
    "reddit.com": "\U0001F47D",  # alien
    "stackoverflow.com": "\U0001F4AC",  # speech balloon
    "whatsapp.com": "\U0001F4AC",
}

# The master pattern: each alternative is a named group; the first one that
# matches at a position wins (so `github.com/…` gets the git icon, not the
# generic web icon, and a URL is consumed whole before phone/domain checks).
_AUTOLINK_RE = re.compile(
    r"(?P<githost>(?:https?://)?(?:www\.)?(?:github|gitlab)\.com/[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.\-/]*)?)"
    r"|(?P<social>(?:https?://)?(?:www\.)?(?:linkedin|twitter|x|facebook|instagram|t|youtube|medium|reddit|stackoverflow|telegram|whatsapp)\.(?:com|me|org|io|net)/[^\s<>\"']+)"
    r"|(?P<gitssh>git@[a-z0-9.-]+:[^\s<>\"']+\.git\b)"
    r"|(?P<url>(?:https?://|www\.)[^\s<>\"']+)"
    r"|(?P<email>[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})"
    r"|(?P<phone>(?<!\d)\+?[\d\s().+-]{6,21}\d(?!\d))"
    r"|(?P<domain>(?<![\w@])(?:[a-z0-9-]+\.)+(?:com|org|net|dev|io|me|ru|co|uk|de|fr|it|es|app|ai|edu|gov|ly|xyz|info)\b(?:/[^\s<>\"']*)?)"
    r"|(?P<address>(?<![\w@])\d{1,6}(?:(?:st|nd|rd|th)|[A-Za-z])?\s+(?:[A-Za-z][A-Za-z0-9 .'-]*\s+)?"
    r"(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|court|ct|place|pl|square|sq|way|highway|hwy|parkway|pkwy)\b[^.;|\n\u00b7]{0,60})",
    re.IGNORECASE,
)

_TRAILING_PUNCT_RE = re.compile(r"[.,;:!?()\[\]'\"\u2019\u201D]+$")
# Looks like a date (not a phone): MM/DD/YYYY, YYYY-MM-DD, …
_DATE_RE = re.compile(r"^\d{1,4}[-/.\s]\d{1,2}[-/.\s]\d{2,4}$")


def _clean_match(match: str):
    """Split off trailing punctuation so links don't swallow sentence ends."""
    m = _TRAILING_PUNCT_RE.search(match)
    if not m:
        return match, ""
    return match[: m.start()], m.group(0)


def _autolink_replacement(m: re.Match) -> str:
    text, trail = _clean_match(m.group(0))
    if not text:
        return m.group(0)

    def _link(href: str, kind: str, icon: str, label: str) -> str:
        return (
            '<a href="%s" class="autolink autolink-%s">%s %s</a>%s'
            % (html.escape(href, quote=True), kind, icon, html.escape(label), trail)
        )

    def _display(url: str) -> str:
        return re.sub(r"^(https?://|www\.)", "", url).rstrip("/") or url

    if m.group("githost"):
        host = "github.com" if "github" in text else "gitlab.com"
        icon = _SOCIAL_HOSTS[host]
        href = text if "://" in text else "https://" + text
        return _link(href, "git", icon, _display(text))
    if m.group("social"):
        lowered = text.lower()
        host = next((h for h in _SOCIAL_HOSTS if lowered.startswith(("https://" + h, "http://" + h, "www." + h, h)) and "/" in lowered[len(h) :]), None) or ""
        icon = _SOCIAL_HOSTS.get(host, "\U0001F310")
        href = text if "://" in text else "https://" + text
        return _link(href, "social", icon, _display(text))
    if m.group("gitssh"):
        # git@host:user/repo.git → https://host/user/repo
        host, _, path = text[len("git@") :].partition(":")
        href = "https://%s/%s" % (host, path.rstrip(".git"))
        return _link(href, "git", "\U0001F33F", text)  # herb = generic git
    if m.group("url"):
        href = text if text.startswith(("http://", "https://")) else "https://" + text
        return _link(href, "url", "\U0001F310", _display(text))
    if m.group("email"):
        return _link("mailto:" + text, "email", "\u2709\uFE0F", text)
    if m.group("phone"):
        digits = re.sub(r"[^\d+]", "", text)
        if 7 <= len(digits) <= 15 and not _DATE_RE.match(text.strip()):
            return _link("tel:" + digits, "phone", "\U0001F4DE", text.strip())
        return m.group(0)  # looks like a date/id — leave as plain text
    if m.group("domain"):
        return _link("https://" + text, "url", "\U0001F310", _display(text))
    if m.group("address"):
        from urllib.parse import quote

        href = "https://www.google.com/maps/search/?api=1&query=" + quote(text.strip())
        return _link(href, "address", "\U0001F4CD", text.strip())
    return m.group(0)


def _autolink_text(text: str) -> str:
    """Replace entities in `text` (decoded) with links; the plain segments
    between links are HTML-escaped so the output stays well-formed (a raw `&`
    from the decoded input must not read as an entity)."""
    parts: List[str] = []
    last = 0
    for m in _AUTOLINK_RE.finditer(text):
        parts.append(html.escape(text[last : m.start()]))
        parts.append(_autolink_replacement(m))
        last = m.end()
    parts.append(html.escape(text[last:]))
    return "".join(parts)


class _AutolinkHTML(HTMLParser):
    """Re-emit the HTML with auto-links applied to text nodes outside existing
    links and code blocks (so `[text](url)` links and fenced code stay as-is)."""

    _SKIP_TAGS = {"a", "pre", "code", "script", "style", "kbd", "samp", "textarea"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out: List[str] = []
        self.nolink = 0

    def handle_starttag(self, tag, attrs):
        if tag in self._SKIP_TAGS:
            self.nolink += 1
        self.out.append(self.get_starttag_text() or "")

    def handle_startendtag(self, tag, attrs):
        self.out.append(self.get_starttag_text() or "")

    def handle_endtag(self, tag):
        if tag in self._SKIP_TAGS and self.nolink:
            self.nolink -= 1
        self.out.append("</%s>" % tag)

    def handle_data(self, data):
        if self.nolink:
            self.out.append(html.escape(data))
        else:
            self.out.append(_autolink_text(data))


def autolink_html(html: str) -> str:
    """Turn bare phones / emails / URLs / social & git profiles / addresses in
    the rendered HTML into active links with icons."""
    parser = _AutolinkHTML()
    parser.feed(html or "")
    parser.close()
    return "".join(parser.out)


def markdown_to_html(text: str) -> str:
    """Markdown -> HTML using the python-markdown library, then auto-link
    phones, emails, URLs, social/git profiles and addresses."""
    html_out = markdown_lib.markdown(
        _expand_image_attrs(text or ""), extensions=["fenced_code", "tables", "sane_lists"]
    )
    return autolink_html(html_out)


# ---------------------------------------------------------------------------
# Standalone (styled) documents: HTML export + PDF via weasyprint
# ---------------------------------------------------------------------------

# The exported document mirrors the app's own look: the palettes below use the
# exact values from @cvgood/design-tokens (dark = teal, light = pistachio) and
# the CSS reuses the app's fonts, radii, borders, paddings and header chrome,
# so exports match what the user sees in the editor. `options.theme` selects
# the palette: the app themes ("dark" default, "light") and the preview skins
# ("paper" = white, "sepia"). The web app sends the *preview skin* the user
# chose, so the exported document matches the preview (white by default).

_DOC_THEMES = {
    "dark": {
        "colorScheme": "dark",
        "bg": "#0f1616",
        "panel": "#16201f",
        "raised": "#1d2b2a",
        "border": "#2f423f",
        "text": "#e6efee",
        "muted": "#9db0ad",
        "accent": "#14b8a6",
        "accentDim": "rgba(20,184,166,0.16)",
        "codeBg": "#16201f",
        "codeText": "#e6efee",
    },
    "light": {
        "colorScheme": "light",
        "bg": "#f4f8ee",
        "panel": "#ffffff",
        "raised": "#ffffff",
        "border": "#d3dec4",
        "text": "#24301f",
        "muted": "#5f6f52",
        "accent": "#466e24",
        "accentDim": "rgba(70,110,36,0.13)",
        "codeBg": "#f2f5ea",
        "codeText": "#24301f",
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
        "accent": "#0f766e",
        "accentDim": "rgba(15,118,110,0.12)",
        "codeBg": "#f3f4f6",
        "codeText": "#111827",
    },
    # "Color paper" — white paper page that *keeps the document's colors*:
    # same light paper surface as "paper", but the accent (links, headings,
    # blockquote borders, table headers) stays the light theme's green
    # #466e24 instead of being flattened to a neutral teal.
    "color-paper": {
        "colorScheme": "light",
        "bg": "#ffffff",
        "panel": "#f9fafb",
        "raised": "#f9fafb",
        "border": "#e5e7eb",
        "text": "#1f2937",
        "muted": "#6b7280",
        "accent": "#466e24",
        "accentDim": "rgba(70,110,36,0.13)",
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


# Popular CV template styles (Overleaf-style gallery). Each entry is a small
# stylesheet appended *after* the base document CSS, so the template wins ties
# by source order. Templates restyle the converted document's layout and
# typography (name, section headings, columns, spacing); the preview skin still
# controls the color scheme, so templates stay readable in every skin. Colors
# intentionally use `currentColor` / no explicit color where possible.
TEMPLATE_CSS = {
    # Jake's Resume: clean single column, centered name, uppercase sections.
    "classic": (
        ".doc-header{display:none}"
        ".doc-main{max-width:820px;padding:32px 24px 64px}"
        "h1{font-size:2.1rem;text-align:center;border:none;margin:0 0 6px}"
        "h2{font-size:.9rem;text-transform:uppercase;letter-spacing:.09em;border:none;"
        "border-bottom:2px solid;padding-bottom:5px;margin:30px 0 14px}"
        "h3{font-size:1.05rem;margin:20px 0 4px}"
        "p,li{font-size:.94rem;line-height:1.55}"
        "a{text-decoration:none;font-weight:600}"
    ),
    # Deedy: compact two-column, all-caps centered name.
    "deedy": (
        ".doc-header{display:none}"
        ".doc-main{max-width:960px;padding:16px 24px 40px;column-count:2;column-gap:32px}"
        "h1{column-span:all;font-size:2.4rem;text-transform:uppercase;letter-spacing:.14em;"
        "text-align:center;border:none;margin:0 0 10px}"
        "h2{font-size:.78rem;text-transform:uppercase;letter-spacing:.16em;border:none;"
        "border-bottom:1px solid;padding-bottom:4px;margin:16px 0 8px;break-after:avoid}"
        "h3{font-size:.95rem;margin:12px 0 2px;break-after:avoid}"
        "h4{font-size:.88rem;margin:10px 0 2px;break-after:avoid}"
        "p,li{font-size:.88rem;line-height:1.4}"
        "li{margin:.12em 0}"
        "a{text-decoration:none}"
    ),
    # AltaCV: elegant, accent-filled section headings with a trailing rule.
    "altacv": (
        ".doc-header{display:none}"
        ".doc-main{max-width:840px;padding:28px 24px 56px}"
        "h1{font-size:2rem;text-align:center;border:none;margin:0 0 2px}"
        "h2{font-size:1rem;text-transform:uppercase;letter-spacing:.1em;border:none;"
        "margin:26px 0 10px;display:flex;align-items:center;gap:10px}"
        "h2::after{content:\"\";flex:1;height:1px;background:currentColor;opacity:.35}"
        "h3{font-size:1.05rem;margin:16px 0 2px}"
        "p,li{font-size:.94rem;line-height:1.6}"
    ),
    # Fancy CV: centered name with a fading rule, accent-bordered sections.
    "fancy": (
        ".doc-header{display:none}"
        ".doc-main{max-width:840px;padding:30px 24px 56px}"
        "h1{text-align:center;font-size:2.2rem;border:none;margin:0 0 8px;padding-bottom:12px;"
        "background:linear-gradient(90deg,transparent,currentColor 50%,transparent);"
        "background-size:100% 2px;background-repeat:no-repeat;background-position:bottom}"
        "h2{font-size:1.1rem;letter-spacing:.06em;text-transform:uppercase;border:none;"
        "margin:28px 0 12px;padding-left:10px;border-left:4px solid;font-weight:700}"
        "h3{font-size:1.05rem;margin:18px 0 4px}"
        "p,li{font-size:.95rem;line-height:1.6}"
    ),
    # Academic: serif, subdued — publications-friendly.
    "academic": (
        ".doc-header{display:none}"
        ".doc-main{max-width:800px;padding:36px 28px 64px}"
        "body{font-family:Georgia,\"Times New Roman\",serif}"
        "h1{font-size:2rem;text-align:center;border:none;margin:0 0 4px;font-weight:600}"
        "h2{font-size:1.05rem;border:none;margin:26px 0 8px;text-transform:uppercase;"
        "letter-spacing:.05em;font-weight:600}"
        "h3{font-size:1rem;margin:16px 0 2px}"
        "p,li{font-size:.96rem;line-height:1.6}"
        "a{text-decoration:none}"
    ),
    # Two-column: simple balanced column flow.
    "twocolumn": (
        ".doc-header{display:none}"
        ".doc-main{max-width:940px;padding:20px 24px 48px;column-count:2;column-gap:36px}"
        "h1{column-span:all;text-align:center;font-size:2rem;border:none;margin:0 0 8px}"
        "h2{font-size:1rem;text-transform:uppercase;letter-spacing:.08em;border:none;"
        "border-bottom:1px solid;padding-bottom:4px;margin:18px 0 8px;break-after:avoid}"
        "h3{font-size:1rem;margin:14px 0 2px;break-after:avoid}"
        "p,li{font-size:.9rem;line-height:1.45}"
    ),
    # Engineering: dense, compact, small-caps sections.
    "engineering": (
        ".doc-header{display:none}"
        ".doc-main{max-width:900px;padding:14px 22px 36px;column-count:2;column-gap:28px}"
        "h1{column-span:all;font-size:1.8rem;text-align:center;border:none;margin:0 0 2px}"
        "h2{font-size:.78rem;text-transform:uppercase;letter-spacing:.1em;border:none;"
        "border-bottom:2px solid;padding-bottom:3px;margin:12px 0 6px;break-after:avoid}"
        "h3{font-size:.95rem;margin:10px 0 1px;break-after:avoid}"
        "p,li{font-size:.85rem;line-height:1.38}"
        "li{margin:.1em 0}"
        "a{text-decoration:none}"
    ),
    # Minimal: airy, thin rules, huge light name.
    "minimal": (
        ".doc-header{display:none}"
        ".doc-main{max-width:760px;padding:48px 28px 80px}"
        "h1{font-size:2.6rem;font-weight:300;letter-spacing:.04em;text-align:center;"
        "border:none;margin:0 0 4px}"
        "h2{font-size:.95rem;font-weight:600;letter-spacing:.14em;text-transform:uppercase;"
        "border:none;margin:36px 0 12px;padding-top:14px;border-top:1px solid}"
        "h3{font-size:1.05rem;font-weight:500;margin:18px 0 2px}"
        "p,li{font-size:.96rem;line-height:1.65}"
        "a{text-decoration:none}"
    ),
    # Serif elegant: classic formal serif.
    "serif": (
        ".doc-header{display:none}"
        ".doc-main{max-width:820px;padding:40px 28px 72px}"
        "body{font-family:Georgia,\"Times New Roman\",serif}"
        "h1{font-size:2.1rem;text-align:center;border:none;margin:0 0 10px}"
        "h2{font-size:1.05rem;text-transform:uppercase;letter-spacing:.08em;border:none;"
        "border-bottom:1px solid;padding-bottom:6px;margin:28px 0 12px}"
        "h3{font-size:1rem;font-style:italic;margin:16px 0 2px}"
        "p,li{font-size:.97rem;line-height:1.6}"
    ),
    # Creative: bold accent bands, diamond bullets.
    "creative": (
        ".doc-header{display:none}"
        ".doc-main{max-width:840px;padding:0 0 56px}"
        "h1{text-align:center;font-size:2.2rem;letter-spacing:.06em;border:none;margin:0 0 6px;"
        "padding:20px 16px 24px;background:linear-gradient(90deg,transparent,currentColor 50%,transparent);"
        "background-size:100% 2px;background-repeat:no-repeat;background-position:bottom}"
        "h2{font-size:1.02rem;text-transform:uppercase;letter-spacing:.12em;border:none;"
        "margin:30px 0 10px;font-weight:700}"
        "h2::before{content:\"\";display:inline-block;width:8px;height:8px;margin-right:8px;"
        "background:currentColor;transform:rotate(45deg)}"
        "h3{font-size:1.05rem;margin:16px 0 2px}"
        "p,li{font-size:.94rem;line-height:1.55}"
    ),
}

TEMPLATE_IDS = set(TEMPLATE_CSS)


def document_css(theme: str = "dark", print_: dict | None = None, template: str = "") -> str:
    """Build the document stylesheet for a theme (mirrors the app's tokens).

    With `print_` (e.g. {"paperSize": "a4", "orientation": "portrait",
    "pages": 1}) the stylesheet also targets a physical page: the paper
    size/orientation via `@page`, and fonts/images are auto-scaled (through a
    `--doc-scale` root factor) to fit the requested page count. `template`
    appends one of the `TEMPLATE_CSS` stylesheets (a popular CV layout); the
    template wins ties against the base CSS by source order.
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
    css = (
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
    tpl = TEMPLATE_CSS.get(template or "")
    if tpl:
        css += "\n/* CV template: %s */\n%s" % (template, tpl)
    return css


def _first_heading(body: str) -> str:
    """Extract the first h1/h2 text (for the <title>), stripped of markup."""
    m = re.search(r"<h[12][^>]*>(.*?)</h[12]>", body or "", flags=re.S | re.I)
    if not m:
        return ""
    return re.sub(r"<[^>]+>", "", m.group(1)).strip()


def wrap_document_html(
    body: str,
    title: str = "",
    theme: str = "dark",
    print_: dict | None = None,
    template: str = "",
) -> str:
    """Wrap an HTML fragment into a standalone document styled like the app.

    `print_` (paper size / orientation / target pages) adds print-optimized
    CSS: `@page` sizing and auto-scaled fonts/images to fit the page count.
    `template` selects a popular CV layout from `TEMPLATE_CSS` ("" = the app's
    own layout).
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
        + document_css(theme, print_, template)
        + "\n</style>\n</head>\n<body>\n"
        + header
        + "\n<main class=\"doc-main\">\n"
        + (body or "")
        + "\n</main>\n</body>\n</html>\n"
    )


# Theme-aware LaTeX preamble — compiles to a document whose page/text colors
# and accent match the app theme (dark: teal page + light text; light: white
# page + dark text + green accent).
_LATEX_PREAMBLE = {
    "dark": r"""\usepackage{geometry}
\usepackage{graphicx}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{parskip}
\usepackage{enumitem}
\usepackage{titlesec}
\usepackage{xcolor}
\usepackage[hidelinks]{hyperref}
\definecolor{cvbg}{HTML}{0F1616}
\definecolor{cvtext}{HTML}{E6EFEE}
\definecolor{cvaccent}{HTML}{14B8A6}
\definecolor{cvmut}{HTML}{9DB0AD}
\pagecolor{cvbg}
\color{cvtext}
\hypersetup{colorlinks=true,urlcolor=cvaccent,linkcolor=cvaccent}
\titleformat*{\section}{\Large\bfseries\color{cvaccent}}
\titleformat*{\subsection}{\large\bfseries\color{cvaccent}}
\titleformat*{\subsubsection}{\normalsize\bfseries\color{cvaccent}}
""",
    "light": r"""\usepackage{geometry}
\usepackage{graphicx}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{parskip}
\usepackage{enumitem}
\usepackage{titlesec}
\usepackage{xcolor}
\usepackage[hidelinks]{hyperref}
\definecolor{cvbg}{HTML}{F4F8EE}
\definecolor{cvtext}{HTML}{24301F}
\definecolor{cvaccent}{HTML}{466E24}
\definecolor{cvmut}{HTML}{5F6F52}
\pagecolor{cvbg}
\color{cvtext}
\hypersetup{colorlinks=true,urlcolor=cvaccent,linkcolor=cvaccent}
\titleformat*{\section}{\Large\bfseries\color{cvaccent}}
\titleformat*{\subsection}{\large\bfseries\color{cvaccent}}
\titleformat*{\subsubsection}{\normalsize\bfseries\color{cvaccent}}
""",
    # Preview-skin preambles: white "paper" (default) and sepia.
    "paper": r"""\usepackage{geometry}
\usepackage{graphicx}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{parskip}
\usepackage{enumitem}
\usepackage{titlesec}
\usepackage{xcolor}
\usepackage[hidelinks]{hyperref}
\definecolor{cvbg}{HTML}{FFFFFF}
\definecolor{cvtext}{HTML}{1F2937}
\definecolor{cvaccent}{HTML}{0F766E}
\definecolor{cvmut}{HTML}{6B7280}
\pagecolor{cvbg}
\color{cvtext}
\hypersetup{colorlinks=true,urlcolor=cvaccent,linkcolor=cvaccent}
\titleformat*{\section}{\Large\bfseries\color{cvaccent}}
\titleformat*{\subsection}{\large\bfseries\color{cvaccent}}
\titleformat*{\subsubsection}{\normalsize\bfseries\color{cvaccent}}
""",
    # "Color paper" — same white paper as above, but the accent keeps the
    # light theme's green (#466E24) so exported LaTeX stays colorful.
    "color-paper": r"""\usepackage{geometry}
\usepackage{graphicx}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{parskip}
\usepackage{enumitem}
\usepackage{titlesec}
\usepackage{xcolor}
\usepackage[hidelinks]{hyperref}
\definecolor{cvbg}{HTML}{FFFFFF}
\definecolor{cvtext}{HTML}{1F2937}
\definecolor{cvaccent}{HTML}{466E24}
\definecolor{cvmut}{HTML}{6B7280}
\pagecolor{cvbg}
\color{cvtext}
\hypersetup{colorlinks=true,urlcolor=cvaccent,linkcolor=cvaccent}
\titleformat*{\section}{\Large\bfseries\color{cvaccent}}
\titleformat*{\subsection}{\large\bfseries\color{cvaccent}}
\titleformat*{\subsubsection}{\normalsize\bfseries\color{cvaccent}}
""",
    "sepia": r"""\usepackage{geometry}
\usepackage{graphicx}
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

    `\chapter` is only defined in the report/book classes, so documents that
    contain level-2 headings (from a markdown `##` source) are wrapped with
    `{report}` to keep them compilable.
    """
    if "\\documentclass" in body:
        return body  # already a full document
    documentclass = (
        "{report}" if re.search(r"\\chapter\*?\s*\{", body) else "{article}"
    )
    if print_:
        paper = _LATEX_PAPERS.get(str(print_.get("paperSize") or "a4").lower(), "a4paper")
        landscape = "landscape," if str(print_.get("orientation") or "portrait") == "landscape" else ""
        pages = int(print_.get("pages") or 1)
        font_size = _LATEX_FONT_SIZES.get(pages, 12)
        margin = {1: "1.4cm", 2: "1.8cm", 3: "2.2cm"}.get(pages, "2.4cm")
        geometry = "\\geometry{%smargin=%s}\n" % (landscape, margin)
        documentclass = "\\documentclass[%dpt,%s]%s\n" % (font_size, paper, documentclass)
    else:
        documentclass = "\\documentclass[11pt,a4paper]%s\n" % documentclass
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
    1: "part",
    2: "chapter",
    3: "section",
    4: "subsection",
    5: "subsubsection",
    6: "paragraph",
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
