"""Automatic keyword tagging for imported documents.

Pure-Python, no external dependencies. ``extract_tags`` returns the top-N
most frequent *significant* tokens of a text — the lightweight "auto tags"
used to label imported CVs/documents so HR search can match on content.

Design decisions (keep them stable — tests depend on them):

- tokens must be >= 3 letters (A-Z / Cyrillic); digits and punctuation are
  never tokens, so years ("2021") and emails cannot leak into tags
- stopwords and generic CV scaffolding words (section headings, filler such
  as "years" / "current") are excluded — they describe the layout, not the
  person
- ties are broken alphabetically so output is deterministic
"""

from __future__ import annotations

import re
from collections import Counter
from typing import List

# Stopwords (lowercase). Kept deliberately small — the tagging endpoint also
# filters CV scaffolding words below.
_STOPWORDS = frozenset(
    """
    a an and are as at be by for from has have he her his i in is it its
    of on or she that the their they this to was we were will with you your
    my our me not no so do does did about into over under than too very just
    also more most such only own same other each all any both some what which
    who whom whose when where why how up down out off again once here there
    """.split()
)

# Words that describe the document structure rather than its content. A tag
# like "experience" or "summary" does not help HRs find a candidate.
_SCAFFOLD_WORDS = frozenset(
    """
    objective summary education experience employment history skills language
    languages contact profile reference references certification certifications
    projects achievements interests hobbies qualifications qualities about career
    publications awards volunteering strengths tools responsibilities duties
    position company companies employer employers current worked working years
    year month months including related resume curriculum vitae title
    """.split()
)

_WORD_RE = re.compile(r"[A-Za-zА-Яа-я]{3,}")
# URLs and e-mail addresses are contact details, not keywords: their host/path
# tokens ("https", "com", "example") would otherwise dominate the tags of an
# imported document whose links were surfaced as text.
_URL_RE = re.compile(r"(?:https?://|mailto:)\S+", re.IGNORECASE)
_EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")


def _strip_contacts(text: str) -> str:
    return _EMAIL_RE.sub(" ", _URL_RE.sub(" ", text))


def extract_tags(text: str, top_n: int = 8) -> List[str]:
    """Return the top ``top_n`` most frequent meaningful tokens in ``text``.

    Empty / whitespace-only input returns an empty list. The result is
    deterministic (frequency desc, then alphabetically) and never throws.
    """
    if not text or not text.strip():
        return []
    cleaned = _strip_contacts(text)
    words = [
        w.lower()
        for w in _WORD_RE.findall(cleaned)
        if w.lower() not in _STOPWORDS and w.lower() not in _SCAFFOLD_WORDS
    ]
    ranked = sorted(Counter(words).items(), key=lambda kv: (-kv[1], kv[0]))
    return [word for word, _ in ranked[: max(0, top_n)]]
