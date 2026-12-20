"""Regression tests for link annotations in independently generated PDFs.

A PDF link is only an annotation; its target URI is not extractable text. A
PDF made by another tool (reportlab platypus here) may show a friendly label
("My Portfolio") while pointing elsewhere. Extraction must surface the URI so
it is not silently lost, while keeping the label and the rest of the text
intact and leaving the original bytes untouched.
"""

import base64
import hashlib
import io

from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate

from app.converters import fallback
from app.converters.text_to_markdown import text_to_markdown
from app.pdf import extract_pdf_text
from app.parsers import parse

PORTFOLIO = "https://jordan.example.com/work"
EMAIL = "jordan@example.com"
REPO = "https://github.com/jordan/micro-lib"
SKILLS = "https://jordan.example.com/skills?x=1"


def _independent_pdf() -> bytes:
    """A 2-page text PDF whose links have labels that differ from their URIs."""
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, title="Jordan Example", author="Other Tool")
    ss = getSampleStyleSheet()
    story = [
        Paragraph("Jordan Example", ss["Title"]),
        Paragraph(
            'Portfolio: <link href="%s">My Portfolio</link>' % PORTFOLIO, ss["Normal"]
        ),
        Paragraph(
            'Email: <link href="mailto:%s">Send me a message</link>' % EMAIL, ss["Normal"]
        ),
        Paragraph("SUMMARY", ss["Heading2"]),
        Paragraph("Builder of small useful tools.", ss["Normal"]),
        PageBreak(),
        Paragraph("EXPERIENCE", ss["Heading2"]),
        Paragraph(
            'Wrote a <link href="%s">popular library</link> used by many teams.' % REPO,
            ss["Normal"],
        ),
        Paragraph("SKILLS", ss["Heading2"]),
        Paragraph(
            'See <link href="%s">skills page</link> for details.' % SKILLS, ss["Normal"]
        ),
    ]
    doc.build(story)
    return buf.getvalue()


def _extract(pdf: bytes):
    original = hashlib.sha256(pdf).hexdigest()
    text, warnings = extract_pdf_text(base64.b64encode(pdf).decode("ascii"))
    assert hashlib.sha256(pdf).hexdigest() == original, "extraction mutated the input bytes"
    return text, warnings


def test_link_uris_differing_from_labels_are_surfaced():
    text, _ = _extract(_independent_pdf())
    assert PORTFOLIO in text
    assert EMAIL in text
    assert REPO in text
    assert SKILLS in text
    # Labels stay intact next to their target.
    assert "My Portfolio (%s)" % PORTFOLIO in text
    assert "Send me a message (%s)" % EMAIL in text
    assert "popular library (%s)" % REPO in text
    assert "skills page (%s)" % SKILLS in text
    # Non-link text is not altered.
    assert "Builder of small useful tools." in text
    assert "used by many teams." in text


def test_links_on_both_pages_are_kept_in_order():
    text, _ = _extract(_independent_pdf())
    # Page 1 links come before the page-2 content; page 2 links follow it.
    assert text.index(PORTFOLIO) < text.index(EMAIL) < text.index("EXPERIENCE")
    assert text.index("EXPERIENCE") < text.index(REPO) < text.index(SKILLS)
    assert PORTFOLIO not in text[text.index("EXPERIENCE"):]
    assert REPO not in text[:text.index("EXPERIENCE")]


def test_mailto_is_shown_as_plain_address_not_duplicated():
    text, _ = _extract(_independent_pdf())
    assert "mailto:" not in text
    assert text.count(EMAIL) == 1


def test_extraction_does_not_trigger_link_warning_when_links_recovered():
    _, warnings = _extract(_independent_pdf())
    assert not any("link" in w.lower() for w in warnings)


def test_imported_link_text_survives_text_to_markdown():
    text, _ = _extract(_independent_pdf())
    md, _ = text_to_markdown(text)
    for uri in (PORTFOLIO, EMAIL, REPO, SKILLS):
        assert uri in md
    assert "My Portfolio" in md and "popular library" in md
    # The produced markdown still parses into a section tree.
    result = parse(md, "markdown")
    assert result.stats.sections >= 2


def test_imported_link_text_survives_markdown_html_round_trip():
    text, _ = _extract(_independent_pdf())
    md, _ = text_to_markdown(text)
    html = fallback.markdown_to_html(md)
    back = fallback.html_to_markdown(html)
    for uri in (PORTFOLIO, EMAIL, REPO, SKILLS):
        assert uri in back


def test_pypdf_fallback_also_surfaces_link_uris(monkeypatch):
    """When pdfminer fails, the pypdf fallback must still not drop link targets."""
    import builtins

    real_import = builtins.__import__

    def fake_import(name, *args, **kwargs):
        if name.startswith("pdfminer"):
            raise ImportError("pdfminer hidden for test")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", fake_import)
    text, warnings = _extract(_independent_pdf())
    for uri in (PORTFOLIO, EMAIL, REPO, SKILLS):
        assert uri in text
    assert any("text only" in w for w in warnings)
    assert any("pdfminer" in w for w in warnings)


def test_non_web_link_actions_are_not_copied():
    """A GoTo/URI pair where URI is not http/mail is ignored (e.g. javascript:)."""
    from reportlab.pdfgen import canvas

    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.drawString(72, 720, "Plain text")
    c.linkURL("javascript:alert(1)", (72, 700, 200, 730), relative=0)
    c.save()
    text, _ = _extract(buf.getvalue())
    assert "javascript" not in text.lower()
    assert "Plain text" in text
