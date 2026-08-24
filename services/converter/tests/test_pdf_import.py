"""Tests for PDF extraction quality and the text-to-markdown heuristic."""

import base64
import io
from typing import List

from app.converters.text_to_markdown import text_to_markdown
from app.pdf import extract_pdf_text
from app.parsers import parse
from reportlab.pdfgen import canvas


def _pdf_b64(text: str) -> str:
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.drawString(72, 720, text)
    c.save()
    return base64.b64encode(buf.getvalue()).decode("ascii")


def test_extract_uses_pdfminer_and_preserves_spaces():
    text, warnings = extract_pdf_text(_pdf_b64("Hello spaced words"))
    assert "Hello spaced words" in text
    assert warnings == []


def test_extract_rejects_non_pdf_bytes():
    try:
        extract_pdf_text(base64.b64encode(b"this is not a pdf").decode())
        assert False, "expected PdfError"
    except Exception as exc:  # PdfError
        assert "PDF" in str(exc)


def test_text_to_markdown_detects_heading_lines():
    content, _ = text_to_markdown(
        "Arseny Sigarev\n"
        "\n"
        "Objective\n"
        "To obtain a position in an IT company.\n"
        "\n"
        "Work Experience\n"
        "AonCEEa.s. Prague\n"
        "Senior developer in a local team\n"
        "\n"
        "Education\n"
        "Ural State Technical University\n"
    )
    assert content.startswith("# Arseny Sigarev")
    assert "## Objective" in content
    assert "## Work Experience" in content
    assert "## Education" in content
    # body lines stay plain
    assert "To obtain a position in an IT company." in content
    # heading order preserved
    assert content.index("## Objective") < content.index("## Work Experience") < content.index("## Education")


def test_text_to_markdown_joins_hyphenated_lines():
    content, _ = text_to_markdown("To achieve corporate perfor-\nmance objectives.\n")
    assert "performance objectives" in content
    assert "perfor-\nmance" not in content


def test_text_to_markdown_ignores_lists_and_contacts():
    content, warnings = text_to_markdown(
        "Contact\n"
        "+420 777 000 000 | mail@example.com\n"
        "\n"
        "• Team Building, Interview and hiring processes\n"
        "• Working by Agile, (scrum) methodology\n"
    )
    assert content.startswith("# Contact")  # first line becomes the title
    assert "mail@example.com" in content
    assert content.count("## ") == 0  # the bullet lines are not headings
    assert "• Team Building" in content
    # a title alone is not a section tree — the heuristic says so
    assert any("no section headings" in w for w in warnings)


def test_text_to_markdown_warns_when_no_headings_found():
    _, warnings = text_to_markdown(
        "This is the first line of a paragraph without any blank lines\n"
        "and the second line continues here\n"
        "and a third line as well\n"
    )
    assert any("no section headings" in w for w in warnings)


def test_extracted_cv_parses_into_sections():
    """End-to-end: extract -> text_to_markdown -> parse gives a real tree."""
    pdf = open("../../Examples/CV_Arseny_Sigarev_FullStack_2026.pdf", "rb").read()
    raw, _ = extract_pdf_text(base64.b64encode(pdf).decode())
    md, _ = text_to_markdown(raw)
    result = parse(md, "markdown")

    def collect(node, out):
        for child in node.children:
            out.append(child.title)
            collect(child, out)

    titles: List[str] = []
    collect(result.nodes[0], titles)
    # The CV's section headings are detected (nested under the # title).
    assert titles[0] == "Arseny Sigarev"
    for expected in ("Objective", "Summary", "Work Experience", "Education"):
        assert expected in titles
    assert result.stats.sections >= 6


def _imported_cv():
    """Run the full import pipeline once and cache raw + md for the checks below."""
    pdf = open("../../Examples/CV_Arseny_Sigarev_FullStack_2026.pdf", "rb").read()
    raw, _ = extract_pdf_text(base64.b64encode(pdf).decode())
    md, _ = text_to_markdown(raw)
    return raw, md, parse(md, "markdown")


def test_cv_job_entries_nest_under_their_section():
    """Job / company lines become ### children of the open major section."""
    _, _, result = _imported_cv()
    root = result.nodes[0]
    h1 = next(c for c in root.children if c.level == 1)
    top = [c.title for c in h1.children]
    assert "Objective" in top and "Summary" in top
    # Job entries must NOT be top-level siblings of the real sections.
    assert "Yekaterinburg, Russia" not in top
    assert "Stats Perform Group" not in top
    # They must be nested under Work Experience instead.
    work = next(c for c in h1.children if c.title == "Work Experience")
    job_titles = [c.title for c in work.children]
    assert "CLIENT SOLUTIONS DEVELOPER" in job_titles
    assert "Stats Perform Group" in job_titles
    assert all(c.level == 3 for c in work.children)


def test_cv_markdown_retains_all_extracted_text():
    """Every non-empty extracted line survives into the produced .md."""
    raw, md, _ = _imported_cv()

    def joined_tokens(text: str) -> List[str]:
        """Split into tokens, joining hyphen-broken pairs (perfor- mance)."""
        out: List[str] = []
        for token in text.split():
            if out and out[-1].endswith("-") and token:
                out[-1] = out[-1][:-1] + token
            else:
                out.append(token)
        return out

    raw_words = joined_tokens(raw)
    md_words = set(md.split())
    missing = set(raw_words) - md_words
    # Only tolerated misses: decorative separators / page footers stripped by
    # the heuristic (e.g. "·"). Everything else must be present.
    tolerated = {w for w in missing if "·" in w or not any(ch.isalnum() for ch in w)}
    assert missing - tolerated == set(), "raw words lost: %r" % (missing - tolerated)


def test_cv_html_round_trip_retains_text():
    """md -> html -> md keeps every word (back-conversion is lossless enough).
    Auto-links (emails/phones/URLs) round-trip as markdown links — the link
    label still carries the original words, so it joins the word bag."""
    import re

    from app.converters.fallback import html_to_markdown, markdown_to_html

    _, md, _ = _imported_cv()
    html = markdown_to_html(md)
    assert "<h1>Arseny Sigarev</h1>" in html
    assert "<h2>Work Experience</h2>" in html
    back = html_to_markdown(html)
    # Heading structure survived the round trip.
    assert "# Arseny Sigarev" in back
    assert "## Work Experience" in back
    # Normalize [label](url) → label so link text joins the word comparison.
    normalized = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", back)
    md_words = set(md.split())
    back_words = set(normalized.split())
    dropped = md_words - back_words
    # Tolerate icon/private-use characters glued to link brackets (no words
    # with real letters/digits may be lost).
    tolerated = {w for w in dropped if not any(ch.isalnum() for ch in w)}
    assert dropped - tolerated == set(), "words dropped in html round trip: %r" % (dropped - tolerated)
