"""Turn raw extracted text (e.g. from a PDF CV) into readable markdown.

Heuristics:
- join lines broken by PDF hyphenation ("perfor-" + "mance" -> "performance")
- promote standalone heading-like lines to ``## `` headings so imported CVs
  get a meaningful section tree (Objective, Summary, Work Experience, ...)
- normalize runs of blank lines

The first non-empty line becomes the document title (``# ``).
"""

from __future__ import annotations

import re
from typing import List, Tuple

_MAX_HEADING_LEN = 72
_ENDING_PUNCT = (".", ",", ":", ";", "|", "-", ")", "/", "»", "“", "”")
_LIST_START = re.compile(r"^[•\-\*\+\d\[\(#]")
_ALNUM = re.compile(r"[A-Za-zА-Яа-я0-9]")
_UPPER = re.compile(r"[A-ZА-Я]")


_MAX_HEADING_LEN = 72
_ENDING_PUNCT = (".", ",", ":", ";", "|", "-", ")", "/", "»", "“", "”")
_LIST_START = re.compile(r"^[•\-\*\+\d\[\(#]")
_ALNUM = re.compile(r"[A-Za-zА-Яа-я0-9]")
_UPPER = re.compile(r"[A-ZА-Я]")
_YEAR = re.compile(r"\b(19|20)\d{2}\b")

# Single-word lines that are meaningful CV section headings.
_SECTION_WORDS = {
    "objective", "summary", "education", "workexperience", "experience", "employment",
    "history", "skills", "languages", "language", "contact", "profile", "references",
    "certifications", "projects", "achievements", "interests", "hobbies", "qualifications",
    "about", "career", "publications", "awards", "volunteering", "strengths", "tools",
}

# Normalized fragments that mark a *major* CV section. Headings promoted after
# a major section (but before the next major section) become ``### `` children
# of it, so imported CVs get a nested tree: ## Work Experience -> ### Job 1.
_MAJOR_HEADING_FRAGMENTS = (
    "objective", "summary", "education", "experience", "employment", "history",
    "skill", "language", "contact", "profile", "reference", "certification",
    "project", "achievement", "interest", "hobby", "qualification", "qualit",
    "about", "career", "publication", "award", "volunteer", "strength", "tool",
    "personal",
)


def _is_heading(line: str, lines: List[str], index: int) -> bool:
    s = line.strip()
    if not (2 < len(s) <= _MAX_HEADING_LEN):
        return False
    if s.endswith(_ENDING_PUNCT):
        return False
    if "@" in s or "://" in s or re.match(r"^https?:\/\/", s):
        return False
    if not _ALNUM.search(s):
        return False
    if _LIST_START.match(s):
        return False
    if "·" in s:  # decorative separators (e.g. page footers)
        return False
    if _YEAR.search(s) and s[-1].isdigit():  # date ranges / page footers with years
        return False
    # visually standalone: preceded or followed by a blank line
    prev_blank = index == 0 or not lines[index - 1].strip()
    next_blank = index == len(lines) - 1 or not lines[index + 1].strip()
    if not (prev_blank or next_blank):
        return False
    # must look like a heading, not a sentence fragment:
    # most words should not be entirely lowercase
    words = s.split()
    if not words or not _UPPER.search(s):
        return False
    lowercase_words = sum(1 for w in words if w.islower())
    if lowercase_words / len(words) > 0.6:
        return False
    # single-word headings must be known section words (keeps "Prague" out)
    if len(words) == 1 and re.sub(r"[^A-Za-zА-Яа-я]", "", words[0]).lower() not in _SECTION_WORDS:
        return False
    return True


def text_to_markdown(text: str) -> Tuple[str, List[str]]:
    """Convert raw extracted text into markdown with heuristic headings."""
    warnings: List[str] = []
    lines = [line.rstrip() for line in (text or "").splitlines()]

    # 1. Join hyphenated line breaks.
    joined: List[str] = []
    for line in lines:
        if joined and joined[-1].endswith("-") and line.strip():
            joined[-1] = joined[-1][:-1] + line.strip()
        else:
            joined.append(line)
    lines = joined

    # 2. Promote heading-like lines. Headings promoted while a major CV
    #    section is open (Objective, Work Experience, ...) but before the next
    #    major section become ### children of it — job entries stay under the
    #    section they belong to instead of polluting the top level.
    out: List[str] = []
    major_open = False
    for i, line in enumerate(lines):
        s = line.strip()
        if not s:
            out.append("")
        elif _is_heading(s, lines, i):
            norm = re.sub(r"[^A-Za-zА-Яа-я]", "", s).lower()
            is_major = any(frag in norm for frag in _MAJOR_HEADING_FRAGMENTS)
            if is_major:
                out.append("## " + s)
                major_open = True
            elif major_open:
                out.append("### " + s)
            else:
                out.append("## " + s)
        else:
            out.append(s)

    # 3. Collapse 3+ blank lines into a single blank line.
    result: List[str] = []
    for line in out:
        if not line and result and not result[-1]:
            continue
        result.append(line)

    # 4. First non-empty line becomes the title.
    title_idx = next((i for i, l in enumerate(result) if l.strip()), None)
    if title_idx is not None:
        result[title_idx] = "# " + result[title_idx].lstrip("# ").strip()

    if not any(l.startswith("## ") for l in result):
        warnings.append("no section headings detected; imported as plain text")

    content = "\n".join(result).strip() + ("\n" if result else "")
    return content, warnings
