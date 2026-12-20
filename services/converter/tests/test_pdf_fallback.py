"""Regression tests for the reportlab PDF fallback.

The fallback used to silently drop list-item text, blockquote text, text
before nested lists and link targets. These tests render documents to PDF and
extract the text back, asserting every fact survives (no silent data loss).
"""

import base64
import pathlib

import pytest
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

from app.pdf import _reportlab_pdf, extract_pdf_text, pdf_info


def _render_and_extract(content: str, fmt: str = "html"):
    pdf = _reportlab_pdf(content, fmt)
    b64 = base64.b64encode(pdf).decode("ascii")
    text, _warnings = extract_pdf_text(b64)
    return text, pdf_info(b64)


def test_unordered_list_items_are_preserved():
    text, _ = _render_and_extract(
        "<h1>CV</h1><ul><li>Built payment systems</li><li>Owned design systems</li></ul>"
    )
    assert "Built payment systems" in text
    assert "Owned design systems" in text


def test_ordered_list_keeps_items_and_numbers():
    text, _ = _render_and_extract(
        "<ol><li>First achievement</li><li>Second achievement</li><li>Third achievement</li></ol>"
    )
    assert "1 First achievement" in text
    assert "2 Second achievement" in text
    assert "3 Third achievement" in text


def test_ordered_list_start_attribute_is_respected():
    text, _ = _render_and_extract('<ol start="3"><li>Third</li><li>Fourth</li></ol>')
    assert "3 Third" in text
    assert "4 Fourth" in text
    assert "1 Third" not in text


def test_two_ordered_lists_each_restart_numbering():
    text, _ = _render_and_extract(
        "<ol><li>Alpha</li><li>Beta</li></ol><p>mid</p><ol><li>Gamma</li><li>Delta</li></ol>"
    )
    assert "1 Alpha" in text and "2 Beta" in text
    assert "1 Gamma" in text and "2 Delta" in text
    assert "mid" in text


def test_nested_list_keeps_parent_and_child_text():
    html = (
        "<ul>"
        "<li><strong>Senior Engineer</strong> — Acme Corp"
        "<ul><li>Led migration</li><li>Reduced latency</li></ul>"
        "</li>"
        "<li>Second item</li>"
        "</ul><p>After list</p>"
    )
    text, _ = _render_and_extract(html)
    assert "Senior Engineer — Acme Corp" in text  # parent text before nested list
    assert "Led migration" in text
    assert "Reduced latency" in text
    assert "Second item" in text
    assert "After list" in text


def test_mixed_ordered_inside_unordered_keeps_parent_text():
    text, _ = _render_and_extract("<ul><li>Top<ul><li>Child</li></ul>tail text</li></ul>")
    assert "Top" in text
    assert "Child" in text
    assert "tail text" in text


def test_links_keep_their_target_as_text():
    text, _ = _render_and_extract('<p>See <a href="https://example.com/cv">my portfolio</a> now.</p>')
    assert "my portfolio" in text
    assert "https://example.com/cv" in text  # link annotation alone is not extractable
    assert "now." in text


def test_link_label_matching_url_is_not_duplicated():
    text, _ = _render_and_extract('<p><a href="https://jane.dev">https://jane.dev</a></p>')
    assert text.count("https://jane.dev") == 1


def test_mailto_link_keeps_email_address():
    text, _ = _render_and_extract('<p><a href="mailto:jane@example.com">Email me</a></p>')
    assert "Email me" in text
    assert "jane@example.com" in text
    assert "mailto:" not in text


def test_blockquote_text_is_not_dropped():
    text, _ = _render_and_extract("<blockquote>Quoted achievement</blockquote><p>After</p>")
    assert "Quoted achievement" in text
    assert "After" in text


def test_text_in_divs_before_blocks_is_not_dropped():
    text, _ = _render_and_extract("<div>Div fact</div><p>Paragraph fact</p><div>Second div</div><h2>Heading</h2>")
    assert "Div fact" in text
    assert "Paragraph fact" in text
    assert "Second div" in text
    assert "Heading" in text


def test_definition_lists_keep_term_and_definition_separate():
    text, _ = _render_and_extract("<dl><dt>Skill</dt><dd>Python</dd><dt>Language</dt><dd>English</dd></dl>")
    assert "Skill" in text and "Python" in text
    assert "SkillPython" not in text
    assert "Language" in text and "English" in text


def test_table_cells_are_preserved():
    text, _ = _render_and_extract(
        "<table><tr><th>Year</th><th>Role</th></tr><tr><td>2020</td><td>Engineer</td></tr></table>"
    )
    for cell in ("Year", "Role", "2020", "Engineer"):
        assert cell in text


def test_preformatted_code_is_preserved():
    text, _ = _render_and_extract("<pre>code line 1\ncode line 2</pre><p>After</p>")
    assert "code line 1" in text
    assert "code line 2" in text
    assert "After" in text


def test_long_word_and_special_characters_survive():
    html = "<p>" + "A" * 220 + " end</p><p>R&amp;D 100% C++ &lt;tag&gt;</p>"
    text, _ = _render_and_extract(html)
    assert text.count("A") >= 220  # wrapped across lines, not clipped
    assert "end" in text
    assert "R&D 100% C++" in text
    assert "<tag>" in text


def test_multipage_document_keeps_every_fact():
    md = "# Long CV\n\n" + "\n\n".join(
        f"## Section {i}\n"
        + "\n".join(f"- Achievement {i}.{j}: shipped feature {i}{j} with result {i * 10 + j}%" for j in range(1, 8))
        for i in range(1, 14)
    )
    text, info = _render_and_extract(md, "markdown")
    pages, text_len = info
    assert pages >= 2  # genuinely multipage
    assert text_len > 1000
    missing = [
        f"Achievement {i}.{j}:" for i in range(1, 14) for j in range(1, 8) if f"Achievement {i}.{j}:" not in text
    ]
    assert missing == []


def test_representative_cv_markdown_roundtrip():
    md = """# Jane Doe

jane@example.com · [LinkedIn](https://linkedin.com/in/jane) · [GitHub](https://github.com/jane)

## Summary
Senior engineer with 10 years of experience. Specialties: C++, R&D, 100% test coverage.

## Experience

- **Senior Engineer** — Acme Corp (Jan 2020 – Present)
- **Engineer** — Beta Inc (2015 – 2020)

### Acme Corp highlights
- Led migration of the billing platform
- Reduced latency by 40% on p99

## Education
- **BSc Computer Science** — MIT (2011 – 2015)
- **MSc** — Stanford (2015 – 2017)

## Skills
- Languages: Python, TypeScript, Go
- Tools: Figma, Docker, Kubernetes

## Volunteering
> Mentored 12 junior engineers through the internal program.

1. First achievement fact
2. Second achievement fact

```python
print("hello & welcome")
```
"""
    text, (pages, text_len) = _render_and_extract(md, "markdown")
    facts = [
        "Jane Doe",
        "jane@example.com",
        "https://linkedin.com/in/jane",
        "https://github.com/jane",
        "Senior engineer with 10 years",
        "C++",
        "R&D",
        "100% test coverage",
        "Senior Engineer",
        "Acme Corp",
        "Jan 2020",
        "Beta Inc",
        "2015",
        "Led migration of the billing platform",
        "Reduced latency by 40% on p99",
        "BSc Computer Science",
        "MIT (2011",
        "MSc",
        "Stanford",
        "Python, TypeScript, Go",
        "Figma, Docker, Kubernetes",
        "Mentored 12 junior engineers",
        "First achievement fact",
        "Second achievement fact",
        "hello & welcome",
    ]
    missing = [fact for fact in facts if fact not in text]
    assert missing == []
    assert pages >= 1 and text_len > 0


def test_representative_html_template_roundtrip():
    template = pathlib.Path(__file__).resolve().parents[3] / "Templates" / "alta-sidebar" / "index.html"
    if not template.exists():
        pytest.skip("Templates/ folder not present")
    html = template.read_text(encoding="utf-8")
    text, (pages, _) = _render_and_extract(html, "html")
    # Template content (not its CSS/title) is what gets rendered.
    for fact in ("Alex Morgan", "Contact", "Berlin, Germany", "Profile", "Experience", "Education"):
        assert fact in text, fact
    assert pages >= 1


def test_genuinely_image_only_pdf_has_no_text():
    """An image-only (scanned-style) PDF has no selectable text: pdf_info says
    so honestly (the import path then refuses it with a clear 422)."""
    from PIL import Image

    img_path = None
    try:
        import tempfile
        import os

        fd, img_path = tempfile.mkstemp(suffix=".png")
        os.close(fd)
        Image.new("RGB", (120, 120), color=(200, 40, 40)).save(img_path)

        import io

        buf = io.BytesIO()
        c = canvas.Canvas(buf)
        c.drawImage(ImageReader(img_path), 72, 500, width=200, height=200)
        c.showPage()
        c.save()

        from app.pdf import pdf_info, extract_pdf_text

        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        text, warnings = extract_pdf_text(b64)
        assert text.strip() == ""
        assert any("no text" in w.lower() for w in warnings)
        pages, text_len = pdf_info(b64)
        assert pages == 1
        assert text_len == 0
    finally:
        if img_path:
            try:
                os.unlink(img_path)
            except OSError:
                pass


def test_fallback_warns_when_images_are_present_and_keeps_alt_text():
    from app.pdf import generate_pdf

    html = '<p>Photo: <img src="data:image/png;base64,AAAA" alt="Headshot portrait"></p>'
    pdf, warnings = generate_pdf(html, "html")
    text, _ = extract_pdf_text(base64.b64encode(pdf).decode("ascii"))
    assert "Photo:" in text
    assert "Headshot portrait" in text  # alt text kept instead of silently lost
    # Honest warning: the reportlab fallback does not embed images.
    assert any("images were not embedded" in w.lower() for w in warnings), warnings


def test_multipage_page_count_matches_rendered_pdf():
    from app.pdf import generate_pdf

    md = "# Big\n\n" + "\n\n".join(f"## Part {i}\n" + "\n".join(f"- point {i}.{j}" for j in range(10)) for i in range(1, 8))
    pdf, _warnings = generate_pdf(md, "markdown")
    b64 = base64.b64encode(pdf).decode("ascii")
    pages, text_len = pdf_info(b64)
    text, _ = extract_pdf_text(b64)
    assert pages >= 2
    assert text_len > 0
    for i in range(1, 8):
        assert f"Part {i}" in text
        for j in range(10):
            assert f"point {i}.{j}" in text


def test_markdown_image_pdf_export_warns_and_keeps_alt():
    from app.pdf import generate_pdf

    md = "# CV\n\n![Headshot portrait](images/photo.png)\n\n## Experience\n- Engineer at Acme\n"
    pdf, warnings = generate_pdf(md, "markdown")
    text, _ = extract_pdf_text(base64.b64encode(pdf).decode("ascii"))
    assert "Headshot portrait" in text  # alt text kept
    assert "Engineer at Acme" in text
    assert any("images were not embedded" in w.lower() for w in warnings), warnings
