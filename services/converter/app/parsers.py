"""Structure parser — turns markdown / latex / html into a nested outline.

SectionNode ids are deterministic: f"{level}:{startLine}:{slug(title)[:40]}".
startLine/endLine are 1-based inclusive; endLine is the line before the next
heading at the same-or-lower level (or the last line for the final one).
"""

from __future__ import annotations

import html
import re
from html.parser import HTMLParser
from typing import Any, Dict, List

from . import schemas
from .converters.fallback import extract_braced_at, strip_latex_commands

_H_TAGS = {"h1", "h2", "h3", "h4", "h5", "h6"}
_LATEX_LEVELS = {
    "part": 1,
    "chapter": 2,
    "section": 3,
    "subsection": 4,
    "subsubsection": 5,
    "paragraph": 6,
    # Custom sectioning commands used by popular CV templates (e.g. awesome-cv)
    # map onto the same levels as their standard counterparts.
    "cvsection": 3,
    "cvsubsection": 4,
    "cvsubsubsection": 5,
}
_LATEX_HEADING_RE = re.compile(
    r"^\s*\\(part|chapter|section|subsection|subsubsection|paragraph|cvsection|cvsubsection|cvsubsubsection)\*?\s*\{"
)
_ATX_RE = re.compile(r"^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$")


def slug(title: str) -> str:
    """Lowercase title with every non-alphanumeric char replaced by '-'."""
    return "".join(ch if ch.isalnum() else "-" for ch in title.lower())


def strip_markup(content: str, format: str) -> str:
    """Roughly strip markup so whitespace-split word counts are sane."""
    if format == "markdown":
        text = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", content)
        text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
        text = re.sub(r"`[^`]*`", " ", text)
        text = re.sub(r"[#>*_~|]", " ", text)
        text = re.sub(r"^\s*[-+]\s+", " ", text, flags=re.M)
        text = re.sub(r"^=+\s*$", " ", text, flags=re.M)
        text = re.sub(r"^-{3,}\s*$", " ", text, flags=re.M)
        return text
    if format == "latex":
        return strip_latex_commands(content)
    if format == "html":
        text = re.sub(
            r"<(script|style)\b[^>]*>.*?</\1>", " ", content, flags=re.S | re.I
        )
        text = re.sub(r"<[^>]+>", " ", text)
        return html.unescape(text)
    return content


def _make_node(kind, title, level, start_line, end_line, children):
    return schemas.SectionNode(
        id="%d:%d:%s" % (level, start_line, slug(title)[:40]),
        kind=kind,
        title=title,
        level=level,
        filePath="",
        startLine=start_line,
        endLine=end_line,
        children=children,
    )


def _parse_markdown(content: str) -> List[Dict[str, Any]]:
    lines = content.split("\n")
    headings: List[Dict[str, Any]] = []
    heading_lines = set()
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        m = _ATX_RE.match(line)
        if m:
            level = len(m.group(1))
            headings.append(
                {
                    "level": level,
                    "start": i + 1,
                    "title": m.group(2).strip(),
                    "kind": "h%d" % level,
                }
            )
            heading_lines.add(i)
            i += 1
            continue
        if (
            i > 0
            and re.match(r"^=+[ \t]*$", line)
            and i - 1 not in heading_lines
            and lines[i - 1].strip()
        ):
            headings.append(
                {"level": 1, "start": i, "title": lines[i - 1].strip(), "kind": "h1"}
            )
            heading_lines.add(i)
            heading_lines.add(i - 1)
            i += 1
            continue
        if (
            i > 0
            and re.match(r"^-{3,}[ \t]*$", line)
            and i - 1 not in heading_lines
            and lines[i - 1].strip()
        ):
            headings.append(
                {"level": 2, "start": i, "title": lines[i - 1].strip(), "kind": "h2"}
            )
            heading_lines.add(i)
            heading_lines.add(i - 1)
            i += 1
            continue
        i += 1
    return headings


def _latex_title(line: str) -> str:
    """Title = the first {...} group with inner commands stripped."""
    brace = line.find("{")
    if brace == -1:
        return ""
    inner, _ = extract_braced_at(line, brace)
    return strip_latex_commands(inner).strip()


def _parse_latex(content: str) -> List[Dict[str, Any]]:
    headings: List[Dict[str, Any]] = []
    for idx, line in enumerate(content.split("\n")):
        m = _LATEX_HEADING_RE.match(line)
        if not m:
            continue
        cmd = m.group(1)
        headings.append(
            {
                "level": _LATEX_LEVELS[cmd],
                "start": idx + 1,
                "title": _latex_title(line),
                "kind": cmd,
            }
        )
    return headings


class _HeadingCollector(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.headings: List[Dict[str, Any]] = []
        self.skip_depth = 0
        self._in_h = None
        self._h_parts: List[str] = []
        self._h_line = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.skip_depth += 1
            return
        if self.skip_depth:
            return
        if tag in _H_TAGS and self._in_h is None:
            self._in_h = int(tag[1])
            self._h_parts = []
            self._h_line = self.getpos()[0]

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            if self.skip_depth > 0:
                self.skip_depth -= 1
            return
        if self.skip_depth:
            return
        if tag in _H_TAGS and self._in_h == int(tag[1]):
            title = "".join(self._h_parts).strip()
            self.headings.append(
                {
                    "level": self._in_h,
                    "start": self._h_line,
                    "title": title,
                    "kind": "h%d" % self._in_h,
                }
            )
            self._in_h = None

    def handle_data(self, data):
        if self.skip_depth:
            return
        if self._in_h is not None:
            self._h_parts.append(data)


def _parse_html(content: str) -> List[Dict[str, Any]]:
    parser = _HeadingCollector()
    parser.feed(content)
    parser.close()
    return parser.headings


def parse(content: str, format: str) -> schemas.ParseResult:
    """Parse `content` into a nested outline (single root node)."""
    if format not in ("markdown", "latex", "html"):
        raise ValueError("unsupported format: %s" % format)

    lines = content.split("\n")
    last_line = len(lines)

    if format == "markdown":
        headings = _parse_markdown(content)
    elif format == "latex":
        headings = _parse_latex(content)
    else:
        headings = _parse_html(content)

    # endLine: line before the next heading at the same-or-lower level.
    for idx, h in enumerate(headings):
        end = last_line
        for j in range(idx + 1, len(headings)):
            if headings[j]["level"] <= h["level"]:
                end = headings[j]["start"] - 1
                break
        h["end"] = end

    root = _make_node("root", "Document", 0, 1, last_line, [])
    stack = [root]

    # Non-empty content before the first heading becomes a synthetic preamble.
    first_heading_line = headings[0]["start"] if headings else None
    if first_heading_line is not None:
        preamble_end = first_heading_line - 1
    else:
        preamble_end = last_line
    preamble_text = "\n".join(lines[:preamble_end])
    if preamble_text.strip():
        stack[-1].children.append(
            _make_node("preamble", "Preamble", 1, 1, preamble_end, [])
        )

    for h in headings:
        node = _make_node(h["kind"], h["title"], h["level"], h["start"], h["end"], [])
        while stack[-1].level >= node.level:
            stack.pop()
        stack[-1].children.append(node)
        stack.append(node)

    warnings: List[str] = []
    if not headings:
        warnings.append("no headings found")
    if not content.strip():
        warnings.append("empty content")

    stats = schemas.ProjectStats(
        words=len(strip_markup(content, format).split()),
        chars=len(content),
        lines=last_line,
        sections=len(headings),
    )
    return schemas.ParseResult(format=format, nodes=[root], stats=stats, warnings=warnings)
