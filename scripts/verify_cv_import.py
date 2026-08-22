#!/usr/bin/env python3
"""End-to-end verification of the CV import pipeline (the "sense extraction").

Runs the exact pipeline the product uses on a real CV PDF and reports on:

  1. sections      — extract -> text_to_markdown -> parse yields a nested tree
  2. retention     — every extracted word survives into the produced .md
  3. html          — md -> html keeps all words (visual-ish comparison)
  4. round-trip    — html -> markdown keeps text and heading structure
  5. latex         — md -> latex keeps all words (commands stripped)
  6. auto-tags     — extract_tags returns meaningful, deterministic keywords

Usage (from the repo root):

    services/converter/.venv/bin/python scripts/verify_cv_import.py [cv.pdf]

Exits 0 when every check passes, 1 otherwise — CI-friendly.
"""

from __future__ import annotations

import base64
import re
import sys
from pathlib import Path
from typing import List, Tuple

REPO_ROOT = Path(__file__).resolve().parents[1]
CONVERTER = REPO_ROOT / "services" / "converter"
sys.path.insert(0, str(CONVERTER))

from app.converters.fallback import (  # noqa: E402
    html_to_markdown,
    markdown_to_html,
    markdown_to_latex,
    strip_latex_commands,
)
from app.converters.tags import extract_tags  # noqa: E402
from app.converters.text_to_markdown import text_to_markdown  # noqa: E402
from app.parsers import parse  # noqa: E402
from app.pdf import extract_pdf_text  # noqa: E402

_checks_run = 0
_failures: List[str] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    global _checks_run
    _checks_run += 1
    status = "PASS" if ok else "FAIL"
    print(f"  [{status}] {name}" + (f" — {detail}" if detail else ""))
    if not ok:
        _failures.append(f"{name}: {detail}")


def joined_tokens(text: str) -> List[str]:
    """Split into tokens, joining hyphen-broken pairs (perfor- mance)."""
    out: List[str] = []
    for token in text.split():
        if out and out[-1].endswith("-") and token:
            out[-1] = out[-1][:-1] + token
        else:
            out.append(token)
    return out


def html_plain_text(html: str) -> str:
    import html as html_lib

    text = re.sub(r"<(script|style)\b[^>]*>.*?</\1>", " ", html, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    return html_lib.unescape(text)


def print_tree(result, max_depth: int = 4) -> None:
    def walk(node, depth: int) -> None:
        if depth > max_depth:
            return
        for child in node.children:
            print("    " + "  " * depth + f"- {child.title!r}  (L{child.startLine}-{child.endLine})")
            walk(child, depth + 1)

    for node in result.nodes:
        walk(node, 0)


def main(pdf_path: Path) -> int:
    print(f"Input: {pdf_path}")
    pdf_bytes = pdf_path.read_bytes()

    # 1. Extract -> structure
    raw, extract_warnings = extract_pdf_text(base64.b64encode(pdf_bytes).decode())
    md, md_warnings = text_to_markdown(raw)
    result = parse(md, "markdown")
    stats = result.stats

    print("\n== 1. Section tree (parsed outline) ==")
    print_tree(result)
    h1 = next((c for c in result.nodes[0].children if c.level == 1), None)
    top = [c.title for c in h1.children] if h1 else []
    major_sections = ["Objective", "Summary", "Work Experience", "Education"]
    check(
        "major sections detected",
        all(s in top for s in major_sections),
        "top-level: " + ", ".join(top[:10]),
    )
    work = next((c for c in top and (h1.children if h1 else []) if c.title == "Work Experience"), None)
    if work is not None:
        check(
            "job entries nested under Work Experience",
            len(work.children) >= 3 and all(c.level == 3 for c in work.children),
            f"{len(work.children)} job entries as ### children",
        )
    check(
        "sections stats",
        stats.sections >= 6,
        f"words={stats.words} chars={stats.chars} lines={stats.lines} sections={stats.sections}",
    )

    # 2. Text retention (.md contains all extracted text)
    print("\n== 2. Text retention (extracted -> .md) ==")
    raw_tokens = set(joined_tokens(raw))
    md_tokens = set(md.split())
    missing = raw_tokens - md_tokens
    tolerated = {w for w in missing if "·" in w or not any(ch.isalnum() for ch in w)}
    check("all extracted words retained", missing - tolerated == set(), f"lost: {sorted(missing - tolerated)[:10]}")
    check(
        "heading markup generated",
        any(l.startswith("## ") for l in md.splitlines()),
        f"{sum(1 for l in md.splitlines() if l.startswith('## '))} h2+ headings",
    )

    # 3. HTML conversion + word-level visual comparison
    print("\n== 3. HTML conversion (md -> html) ==")
    html = markdown_to_html(md)
    plain = html_plain_text(html)
    html_tokens = set(joined_tokens(plain))
    html_missing = raw_tokens - html_tokens
    check(
        "html keeps all extracted words",
        not html_missing,
        f"missing in html: {sorted(html_missing)[:10]}",
    )
    coverage = len(raw_tokens & html_tokens) / len(raw_tokens) * 100
    check("html word coverage >= 98%", coverage >= 98.0, f"{coverage:.1f}% of {len(raw_tokens)} unique words")
    check("html has real headings", "<h1>" in html and "<h2>" in html, f"{html.count('<h1>')} h1, {html.count('<h2>')} h2")

    # 4. Back conversion (html -> markdown)
    print("\n== 4. Back conversion (html -> markdown) ==")
    back = html_to_markdown(html)
    back_tokens = set(back.split())
    dropped = md_tokens - back_tokens
    check("round-trip drops no words", not dropped, f"dropped: {sorted(dropped)[:10]}")
    check(
        "round-trip keeps heading structure",
        "# Arseny Sigarev" in back and "## Work Experience" in back,
        "",
    )

    # 5. md -> latex (bonus back conversion)
    print("\n== 5. LaTeX conversion (md -> latex) ==")
    latex = markdown_to_latex(md)
    latex_plain = strip_latex_commands(latex)
    latex_tokens = set(latex_plain.split())
    # Markdown heading markers (## -> \section{...}) are markup, not content.
    content_tokens = md_tokens - {"#", "##", "###", "####", "#####", "######"}
    latex_missing = content_tokens - latex_tokens
    check("latex keeps all words", not latex_missing, f"lost: {sorted(latex_missing)[:10]}")
    check(
        "latex has sectioning commands",
        "\\section{Arseny Sigarev}" in latex and "\\subsection{Work Experience}" in latex,
        "",
    )

    # 6. Automatic tagging
    print("\n== 6. Automatic tagging ==")
    tags = extract_tags(raw, 8)
    check(
        "tags are meaningful and lowercase",
        len(tags) >= 4 and all(t.isalpha() and t.islower() for t in tags),
        "tags: " + ", ".join(tags),
    )
    print(f"\nDetected tags: {', '.join(tags)}")
    print(f"Warnings: extract={extract_warnings or 'none'} text-to-md={md_warnings or 'none'}")

    print(f"\n{_checks_run - len(_failures)}/{_checks_run} checks passed")
    if _failures:
        print("Failures:")
        for f in _failures:
            print("  - " + f)
        return 1
    return 0


if __name__ == "__main__":
    default = REPO_ROOT / "Examples" / "CV_Arseny_Sigarev_FullStack_2026.pdf"
    pdf_arg = Path(sys.argv[1]) if len(sys.argv) > 1 else default
    sys.exit(main(pdf_arg))
