"""Converter tests: fallback converters, pdf generation, latex helpers."""

from app.converters import fallback
from app.pdf import generate_pdf


def test_markdown_to_latex():
    md = (
        "# Heading\n\n"
        "Some **bold** and *italic* text.\n\n"
        "- one\n- two\n\n"
        "```python\nprint(1)\n```\n\n"
        "[link](http://example.com)\n"
    )
    latex = fallback.markdown_to_latex(md)
    assert "\\section{Heading}" in latex
    assert "\\textbf{bold}" in latex
    assert "\\textit{italic}" in latex
    assert "\\begin{itemize}" in latex
    assert "\\item one" in latex
    assert "\\item two" in latex
    assert "\\begin{verbatim}" in latex
    assert "print(1)" in latex
    assert "\\href{http://example.com}{link}" in latex


def test_markdown_to_latex_escapes_specials():
    latex = fallback.markdown_to_latex("a & b % c _ d\n")
    assert "a \\& b \\% c \\_ d" in latex


def test_latex_to_html():
    latex = "\\section{Intro}\n\nSome \\textbf{bold} and \\textit{italic} text."
    html = fallback.latex_to_html(latex)
    assert "<h2>Intro</h2>" in html
    assert "<strong>bold</strong>" in html
    assert "<em>italic</em>" in html
    assert "<p>" in html


def test_latex_to_html_list():
    latex = "\\begin{itemize}\n\\item one\n\\item two\n\\end{itemize}"
    html = fallback.latex_to_html(latex)
    assert "<ul>" in html
    assert "<li>one</li>" in html
    assert "<li>two</li>" in html


def test_html_to_latex():
    html = "<h1>Title</h1><p>Hello <strong>world</strong> &amp; friends</p>"
    latex = fallback.html_to_latex(html)
    assert "\\section{Title}" in latex
    assert "\\textbf{world}" in latex
    assert "\\&" in latex


def test_markdown_to_html_via_library():
    html = fallback.markdown_to_html("# T\n\nsome text\n")
    assert "<h1>T</h1>" in html
    assert "<p>some text</p>" in html


def test_wrap_document_html_embeds_styles_and_title():
    doc = fallback.wrap_document_html("<h1>Hi</h1>", title="My CV")
    assert doc.startswith("<!doctype html>")
    assert "<title>My CV</title>" in doc
    assert "<style>" in doc and "body{" in doc
    assert "<h1>Hi</h1>" in doc
    # App header chrome: vector logo + wordmark + tagline.
    assert 'class="doc-header"' in doc
    assert "<svg" in doc and 'class="doc-brand"' in doc and "Document workspace" in doc


def test_document_css_mirrors_app_themes():
    dark_css = fallback.document_css("dark")
    light_css = fallback.document_css("light")
    # Exact app token colors (dark navy / light blue-tinted).
    assert "background:#071426" in dark_css
    assert "color:#e8f1fb" in dark_css
    assert "background:#f2f7fd" in light_css
    assert "color:#10243d" in light_css
    assert "#6cb6ff" in dark_css and "#1b63b8" in light_css
    # The app font stack, radii and paddings are reused.
    assert "system-ui,-apple-system" in dark_css
    assert "border-radius:8px" in dark_css
    assert ".doc-main{max-width:1080px;margin:0 auto;padding:24px 20px 48px}" in dark_css


def test_document_css_preview_skins_paper_and_sepia():
    """Exports follow the preview skins: white "paper" by default, plus sepia."""
    paper_css = fallback.document_css("paper")
    sepia_css = fallback.document_css("sepia")
    assert "background:#ffffff" in paper_css
    assert "color:#1f2937" in paper_css
    assert "#1b63b8" in paper_css  # paper accent
    assert "background:#f4ecd8" in sepia_css
    assert "color:#5b4636" in sepia_css
    assert "#9a6b1f" in sepia_css  # sepia accent
    # Both are light color schemes (print-like).
    assert "color-scheme:light" in paper_css
    assert "color-scheme:light" in sepia_css
    # Unknown themes fall back to dark.
    assert "background:#071426" in fallback.document_css("neon")


def test_document_css_print_options():
    css = fallback.document_css(
        "dark",
        {"paperSize": "a4", "orientation": "landscape", "pages": 1},
    )
    assert "@page{size:A4 landscape;margin:12mm}" in css
    # Fonts are auto-scaled to fit one page and images avoid page breaks.
    assert "--doc-scale:0.78" in css
    assert "pre,blockquote,table,img{page-break-inside:avoid}" in css
    assert "print-color-adjust:exact" in css
    # Two pages: a gentler scale.
    css2 = fallback.document_css("dark", {"paperSize": "letter", "orientation": "portrait", "pages": 2})
    assert "--doc-scale:0.9" in css2
    assert "@page{size:Letter portrait;margin:12mm}" in css2
    # No print options: scale stays 1 and there is no @page rule.
    plain = fallback.document_css("dark")
    assert "--doc-scale:1" in plain
    assert "@page" not in plain


def test_wrap_document_latex_print_options():
    doc = fallback.wrap_document_latex(
        "\\section{Hi}",
        theme="dark",
        print_={"paperSize": "a5", "orientation": "landscape", "pages": 2},
    )
    assert "\\documentclass[10pt,a5paper]{article}" in doc
    assert "\\geometry{landscape,margin=1.8cm}" in doc
    # One page: smaller font + tighter margin.
    doc1 = fallback.wrap_document_latex("x", print_={"pages": 1})
    assert "\\documentclass[9pt,a4paper]{article}" in doc1
    assert "\\geometry{margin=1.4cm}" in doc1
    # Default (no print): original sizing.
    plain = fallback.wrap_document_latex("x")
    assert "\\documentclass[11pt,a4paper]{article}" in plain
    assert "\\geometry{a4paper,margin=2.4cm}" in plain


def test_wrap_document_html_theme_tints_the_logo():
    dark_doc = fallback.wrap_document_html("<p>x</p>")
    light_doc = fallback.wrap_document_html("<p>x</p>", theme="light")
    assert 'fill="#6cb6ff"' in dark_doc
    assert 'fill="#1b63b8"' in light_doc


def test_wrap_document_latex_preamble():
    doc = fallback.wrap_document_latex("\\section{Hi}")
    assert "\\documentclass[11pt,a4paper]{article}" in doc
    assert "\\geometry{a4paper,margin=2.4cm}" in doc
    assert doc.count("\\begin{document}") == 1
    assert doc.count("\\end{document}") == 1


def test_wrap_document_latex_theme_palette():
    dark_doc = fallback.wrap_document_latex("x", theme="dark")
    light_doc = fallback.wrap_document_latex("x", theme="light")
    assert "\\pagecolor{cvbg}" in dark_doc and "HTML}{071426}" in dark_doc
    assert "\\color{cvtext}" in dark_doc
    assert "HTML}{F2F7FD}" in light_doc
    # The fragment color (headings/links) is the theme accent.
    assert "HTML}{6CB6FF}" in dark_doc and "HTML}{1B63B8}" in light_doc
    assert "\\titleformat*{\\section}{\\Large\\bfseries\\color{cvaccent}}" in dark_doc


def test_wrap_document_latex_preview_skin_palettes():
    """LaTeX exports mirror the preview skins too (white paper by default)."""
    paper_doc = fallback.wrap_document_latex("x", theme="paper")
    sepia_doc = fallback.wrap_document_latex("x", theme="sepia")
    assert "HTML}{FFFFFF}" in paper_doc and "HTML}{1F2937}" in paper_doc
    assert "HTML}{1B63B8}" in paper_doc
    assert "HTML}{F4ECD8}" in sepia_doc and "HTML}{5B4636}" in sepia_doc
    assert "HTML}{9A6B1F}" in sepia_doc


def test_color_paper_theme_keeps_the_documents_colors():
    """"Color paper": white paper page + the light theme's green accent
    (links, headings, blockquote borders) instead of the neutral teal, so
    exported documents keep their colors while staying print-like."""
    css = fallback.document_css("color-paper")
    assert "background:#ffffff" in css
    assert "color:#1f2937" in css
    assert "#1b63b8" in css  # the light theme's blue accent — colors kept
    assert "color-scheme:light" in css

    latex = fallback.wrap_document_latex("x", theme="color-paper")
    assert "HTML}{FFFFFF}" in latex
    assert "HTML}{1B63B8}" in latex

    from app.pdf import _pdf_palette

    palette = _pdf_palette("color-paper")
    assert palette["bg"] == "#ffffff" and palette["accent"] == "#1b63b8"
    # The reportlab fallback also resolves the other preview skins (it used to
    # silently fall back to dark).
    assert _pdf_palette("paper")["bg"] == "#ffffff"
    assert _pdf_palette("sepia")["bg"] == "#f4ecd8"
    assert _pdf_palette("neon") is _pdf_palette("dark")  # unknown → dark


def test_wrap_document_latex_passthrough_for_full_documents():
    full = "\\documentclass{article}\n\\begin{document}\nx\n\\end{document}\n"
    assert fallback.wrap_document_latex(full) == full


def test_latex_to_markdown_via_fallback():
    md = fallback.latex_to_markdown("\\section{X}\n\ntext\n")
    assert "## X" in md
    assert "text" in md


def test_html_to_markdown_via_library():
    md = fallback.html_to_markdown("<h2>Y</h2>\n\n<p>body</p>\n")
    assert "## Y" in md


def test_full_html_document_keeps_styles_and_gets_print_settings():
    html = (
        "<!doctype html><html><head><style>.page{display:grid;grid-template-columns:30% 70%}</style></head>"
        "<body><div class=\"page\"><h1>CV</h1><p>Hello</p></div></body></html>"
    )
    assert fallback.is_full_html_document(html) is True
    assert fallback.is_full_html_document("<h1>fragment</h1>") is False
    # No print settings: untouched.
    assert fallback.inject_html_print_css(html) == html
    out = fallback.inject_html_print_css(html, {"paperSize": "a5", "orientation": "landscape", "pages": 2})
    assert 'data-cvplus-print="true"' in out
    assert "@page { size: A5 landscape; }" in out
    assert "zoom: 0.9" in out
    assert ".page{display:grid;grid-template-columns:30% 70%}" in out
    assert out.index("data-cvplus-print") < out.index("</head>")


def test_pdf_generation_reportlab():
    pdf, warnings = generate_pdf("# Title\n\nSome body text.\n", "markdown")
    assert pdf.startswith(b"%PDF")
    assert warnings  # reportlab fallback warning is expected


def test_pdf_generation_keeps_structure():
    """The reportlab renderer keeps headings, lists, bold and code blocks."""
    import io

    import pypdf

    md = (
        "# CV\n\n"
        "## Experience\n\n"
        "**Senior dev** at Acme\n"
        "- Led the team\n- Shipped stuff\n\n"
        "```python\nprint(1)\n```\n"
    )
    pdf, _ = generate_pdf(md, "markdown")
    reader = pypdf.PdfReader(io.BytesIO(pdf))
    text = "\n".join((p.extract_text() or "") for p in reader.pages)
    assert "CV" in text
    assert "Experience" in text
    assert "Senior dev" in text
    assert "Led the team" in text
    assert "print(1)" in text


def test_pdf_generation_print_paper_and_orientation():
    """Print-optimized export picks the paper size and orientation."""
    import io

    import pypdf

    md = "# A\n\nSome body text for the page.\n"

    # A4 portrait by default.
    pdf, _ = generate_pdf(md, "markdown", print_={"paperSize": "a4", "orientation": "portrait", "pages": 2})
    box = pypdf.PdfReader(io.BytesIO(pdf)).pages[0].mediabox
    assert float(box.width) < float(box.height)  # portrait

    # A5 landscape.
    pdf, _ = generate_pdf(md, "markdown", print_={"paperSize": "a5", "orientation": "landscape", "pages": 1})
    box = pypdf.PdfReader(io.BytesIO(pdf)).pages[0].mediabox
    assert float(box.width) > float(box.height)  # landscape
    # A5 portrait is 420x595pt, so landscape swaps the dimensions.
    assert round(float(box.width)) == 595
    assert round(float(box.height)) == 420


def test_pdf_generation_from_html_template_keeps_content():
    import io

    import pypdf

    html = (
        "<!doctype html><html><head><style>.page{color:#0f766e}</style></head>"
        "<body><div class=\"page\"><h1>Template CV</h1><p>Styled body text.</p></div></body></html>"
    )
    pdf, warnings = generate_pdf(html, "html")
    assert pdf.startswith(b"%PDF")
    reader = pypdf.PdfReader(io.BytesIO(pdf))
    text = "\n".join((p.extract_text() or "") for p in reader.pages)
    assert "Template CV" in text
    assert "Styled body text." in text
    # CSS must never leak into the rendered text.
    assert "grid-template-columns" not in text
    assert "color:#0f766e" not in text
    assert warnings


def test_to_html_routing():
    assert "<h1>" in fallback.to_html("# T\n", "markdown")
    assert fallback.to_html("<b>x</b>", "html") == "<b>x</b>"
    assert "<h2>" in fallback.to_html("\\section{X}\n", "latex")


def test_latex_escape():
    assert fallback.escape_latex("a & b % c") == "a \\& b \\% c"


def test_strip_latex_commands_unescapes_specials():
    # A single-char escape (\%, \&, ...) must lose the backslash, not keep it.
    assert fallback.strip_latex_commands(r"50\% off \& more") == "50% off & more"


def test_latex_inline_to_html_unescapes_specials():
    assert fallback.latex_inline_to_html(r"50\% off \& more") == "50% off & more"
    assert fallback.latex_inline_to_html(r"50\% off") == "50% off"


def test_html_to_latex_escapes_href_url():
    latex = fallback.html_to_latex('<p><a href="https://x.test/a_b%20c">label</a></p>')
    assert "\\href{https://x.test/a\\_b\\%20c}{label}" in latex
