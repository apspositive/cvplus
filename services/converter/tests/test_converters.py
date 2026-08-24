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
    assert "\\part{Heading}" in latex
    assert "\\textbf{bold}" in latex
    assert "\\textit{italic}" in latex
    assert "\\begin{itemize}" in latex
    assert "\\item one" in latex
    assert "\\item two" in latex
    assert "\\begin{verbatim}" in latex
    assert "print(1)" in latex
    assert "\\href{http://example.com}{link}" in latex


def test_autolink_phones_emails_urls():
    html = fallback.markdown_to_html(
        "Call +1 (234) 567-890, mail a@b.dev, see https://example.com/x and www.site.org.\n"
    )
    assert '<a href="tel:+1234567890" class="autolink autolink-phone">📞 +1 (234) 567-890</a>' in html
    assert '<a href="mailto:a@b.dev" class="autolink autolink-email">✉️ a@b.dev</a>' in html
    assert '<a href="https://example.com/x" class="autolink autolink-url">🌐 example.com/x</a>' in html
    assert '<a href="https://www.site.org" class="autolink autolink-url">🌐 site.org</a>' in html
    # Trailing sentence punctuation stays outside the link.
    assert '<a href="https://www.site.org" class="autolink autolink-url">🌐 site.org</a>.' in html


def test_autolink_social_and_git():
    html = fallback.markdown_to_html(
        "github.com/ada, gitlab.com/ada, linkedin.com/in/ada, t.me/ada, git clone git@github.com:ada/repo.git\n"
    )
    assert '<a href="https://github.com/ada" class="autolink autolink-git">🐙 github.com/ada</a>' in html
    assert '<a href="https://gitlab.com/ada" class="autolink autolink-git">🦊 gitlab.com/ada</a>' in html
    assert '<a href="https://linkedin.com/in/ada" class="autolink autolink-social">💼 linkedin.com/in/ada</a>' in html
    assert '<a href="https://t.me/ada" class="autolink autolink-social">✈️ t.me/ada</a>' in html
    # SSH git clones map to their https page.
    assert '<a href="https://github.com/ada/repo" class="autolink autolink-git">🌿 git@github.com:ada/repo.git</a>' in html


def test_autolink_addresses():
    html = fallback.markdown_to_html("221B Baker Street, London\n\n12 Main St, Springfield\n")
    assert 'class="autolink autolink-address"' in html
    assert "google.com/maps/search" in html
    assert "221B%20Baker%20Street" in html
    assert "12%20Main%20St" in html


def test_autolink_skips_code_and_existing_links():
    html = fallback.markdown_to_html(
        "Code: `https://example.com` and [explicit](https://example.com).\n"
    )
    assert '<code>https://example.com</code>' in html
    assert '<a href="https://example.com">explicit</a>' in html
    assert html.count('class="autolink') == 0


def test_autolink_ignores_dates():
    html = fallback.markdown_to_html("2024-01-02 and 12/25/2024 and 31.12.2024\n")
    assert "tel:" not in html
    assert 'class="autolink' not in html


def test_markdown_to_latex_escapes_specials():
    latex = fallback.markdown_to_latex("a & b % c _ d\n")
    assert "a \\& b \\% c \\_ d" in latex


def test_latex_to_html():
    latex = "\\section{Intro}\n\nSome \\textbf{bold} and \\textit{italic} text."
    html = fallback.latex_to_html(latex)
    assert "<h3>Intro</h3>" in html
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
    assert "\\part{Title}" in latex
    assert "\\textbf{world}" in latex
    assert "\\&" in latex


def test_markdown_to_html_via_library():
    html = fallback.markdown_to_html("# T\n\nsome text\n")
    assert "<h1>T</h1>" in html
    assert "<p>some text</p>" in html


def test_markdown_image_with_sizing_attributes():
    """Local images can be sized with pandoc-style `{width=…}` attributes."""
    html = fallback.markdown_to_html("![Photo](assets/photo.png){width=300}")
    assert '<img alt="Photo" src="assets/photo.png" width="300px" />' in html
    # Percent and shorthand keys work; plain images are left alone.
    html2 = fallback.markdown_to_html("![A](assets/a.png){width=30%,height=200}")
    assert 'width="30%"' in html2 and 'height="200px"' in html2
    assert fallback.markdown_to_html("![A](assets/a.png)") == '<p><img alt="A" src="assets/a.png" /></p>'


def test_markdown_to_latex_image_sizing():
    latex = fallback.markdown_to_latex("![Photo](assets/photo.png){width=300}\n")
    assert "\\includegraphics[width=300px]{assets/photo.png}" in latex
    # Plain images keep the bare includegraphics.
    latex2 = fallback.markdown_to_latex("![A](assets/a.png)\n")
    assert "\\includegraphics{assets/a.png}" in latex2


def test_markdown_image_with_title_and_size():
    html = fallback.markdown_to_html('![A](assets/a.png "a title"){w=120}')
    assert '<img alt="A" src="assets/a.png" width="120px" />' in html
    assert "a title" not in html


def test_markdown_image_alignment():
    html = fallback.markdown_to_html("![A](assets/a.png){align=center}")
    assert 'style="display:block;margin-left:auto;margin-right:auto"' in html
    right = fallback.markdown_to_html("![A](assets/a.png){width=40%,align=right}")
    assert 'width="40%"' in right
    assert 'style="display:block;margin-left:auto;margin-right:0"' in right
    # Unknown align values are ignored (no style emitted).
    plain = fallback.markdown_to_html("![A](assets/a.png){align=sideways}")
    assert "style=" not in plain


def test_markdown_to_latex_image_alignment_centers():
    latex = fallback.markdown_to_latex("![A](assets/a.png){align=center}\n")
    assert "\\begin{center}\\includegraphics{assets/a.png}\\end{center}" in latex
    # Non-center alignment falls back to a plain includegraphics.
    right = fallback.markdown_to_latex("![A](assets/a.png){align=right}\n")
    assert "\\begin{center}" not in right
    assert "\\includegraphics{assets/a.png}" in right


def test_markdown_paragraph_formatting():
    html = fallback.markdown_to_html(
        "**Bold** and *italic* and `code` and [a link](http://example.com) and ~~nope~~.\n"
    )
    assert "<strong>Bold</strong>" in html
    assert "<em>italic</em>" in html
    assert "<code>code</code>" in html
    assert '<a href="http://example.com">a link</a>' in html
    # Raw HTML in paragraphs passes through (python-markdown keeps it).
    aligned = fallback.markdown_to_html('<p align="center">Centered paragraph</p>')
    assert '<p align="center">Centered paragraph</p>' in aligned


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
    # Exact app token colors (dark teal / light pistachio).
    assert "background:#0f1616" in dark_css
    assert "color:#e6efee" in dark_css
    assert "background:#f4f8ee" in light_css
    assert "color:#24301f" in light_css
    assert "#14b8a6" in dark_css and "#466e24" in light_css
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
    assert "#0f766e" in paper_css  # paper accent
    assert "background:#f4ecd8" in sepia_css
    assert "color:#5b4636" in sepia_css
    assert "#9a6b1f" in sepia_css  # sepia accent
    # Both are light color schemes (print-like).
    assert "color-scheme:light" in paper_css
    assert "color-scheme:light" in sepia_css
    # Unknown themes fall back to dark.
    assert "background:#0f1616" in fallback.document_css("neon")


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
    assert 'fill="#14b8a6"' in dark_doc
    assert 'fill="#466e24"' in light_doc


def test_wrap_document_latex_preamble():
    doc = fallback.wrap_document_latex("\\section{Hi}")
    assert "\\documentclass[11pt,a4paper]{article}" in doc
    assert "\\geometry{a4paper,margin=2.4cm}" in doc
    assert doc.count("\\begin{document}") == 1
    assert doc.count("\\end{document}") == 1


def test_wrap_document_latex_theme_palette():
    dark_doc = fallback.wrap_document_latex("x", theme="dark")
    light_doc = fallback.wrap_document_latex("x", theme="light")
    assert "\\pagecolor{cvbg}" in dark_doc and "HTML}{0F1616}" in dark_doc
    assert "\\color{cvtext}" in dark_doc
    assert "HTML}{F4F8EE}" in light_doc
    # The fragment color (headings/links) is the theme accent.
    assert "HTML}{14B8A6}" in dark_doc and "HTML}{466E24}" in light_doc
    assert "\\titleformat*{\\section}{\\Large\\bfseries\\color{cvaccent}}" in dark_doc


def test_wrap_document_latex_preview_skin_palettes():
    """LaTeX exports mirror the preview skins too (white paper by default)."""
    paper_doc = fallback.wrap_document_latex("x", theme="paper")
    sepia_doc = fallback.wrap_document_latex("x", theme="sepia")
    assert "HTML}{FFFFFF}" in paper_doc and "HTML}{1F2937}" in paper_doc
    assert "HTML}{0F766E}" in paper_doc
    assert "HTML}{F4ECD8}" in sepia_doc and "HTML}{5B4636}" in sepia_doc
    assert "HTML}{9A6B1F}" in sepia_doc


def test_color_paper_theme_keeps_the_documents_colors():
    """"Color paper": white paper page + the light theme's green accent
    (links, headings, blockquote borders) instead of the neutral teal, so
    exported documents keep their colors while staying print-like."""
    css = fallback.document_css("color-paper")
    assert "background:#ffffff" in css
    assert "color:#1f2937" in css
    assert "#466e24" in css  # the light theme's green accent — colors kept
    assert "color-scheme:light" in css

    latex = fallback.wrap_document_latex("x", theme="color-paper")
    assert "HTML}{FFFFFF}" in latex
    assert "HTML}{466E24}" in latex

    from app.pdf import _pdf_palette

    palette = _pdf_palette("color-paper")
    assert palette["bg"] == "#ffffff" and palette["accent"] == "#466e24"
    # The reportlab fallback also resolves the other preview skins (it used to
    # silently fall back to dark).
    assert _pdf_palette("paper")["bg"] == "#ffffff"
    assert _pdf_palette("sepia")["bg"] == "#f4ecd8"
    assert _pdf_palette("neon") is _pdf_palette("dark")  # unknown → dark


def test_document_css_cv_templates_are_embedded():
    """Every popular CV template ships its own stylesheet, appended last so it
    wins ties against the base document CSS."""
    assert len(fallback.TEMPLATE_IDS) >= 10
    for tid in sorted(fallback.TEMPLATE_IDS):
        css = fallback.document_css("paper", template=tid)
        assert "/* CV template: %s */" % tid in css
        assert css.index("/* CV template: %s */" % tid) > css.index(".doc-main")

    # A template restyles the document: hides the app chrome, restyles the name.
    deedy = fallback.document_css("paper", template="deedy")
    assert ".doc-header{display:none}" in deedy
    assert "column-count:2" in deedy
    classic = fallback.document_css("paper", template="classic")
    assert ".doc-main{max-width:820px" in classic


def test_document_css_unknown_template_is_ignored():
    plain = fallback.document_css("dark")
    assert "CV template:" not in plain
    assert fallback.document_css("dark", template="nope") == plain


def test_wrap_document_html_cv_template():
    doc = fallback.wrap_document_html("<h1>Ada Lovelace</h1>", template="deedy")
    assert "/* CV template: deedy */" in doc
    assert "column-count:2" in doc
    assert ".doc-header{display:none}" in doc


def test_wrap_document_html_cv_template_with_print_options():
    doc = fallback.wrap_document_html(
        "<h1>Ada</h1>",
        template="minimal",
        print_={"paperSize": "a4", "orientation": "portrait", "pages": 1},
    )
    assert "@page{size:A4 portrait;margin:12mm}" in doc
    assert "/* CV template: minimal */" in doc
    assert "font-weight:300" in doc  # minimal's light name


def test_format_round_trip_preserves_heading_levels():
    """md -> latex -> md (and via html) must not shift heading levels."""
    md = "# One\n\n## Two\n\n### Three\n\n###### Six\n"
    latex = fallback.markdown_to_latex(md)
    assert "\\part{One}" in latex
    assert "\\chapter{Two}" in latex
    assert "\\section{Three}" in latex
    assert "\\paragraph{Six}" in latex
    back = fallback.latex_to_markdown(latex)
    assert "# One" in back
    assert "## Two" in back
    assert "### Three" in back
    assert "###### Six" in back
    # html route: md -> html -> latex -> md is level-stable too.
    html = fallback.markdown_to_html(md)
    latex2 = fallback.html_to_latex(html)
    assert "\\chapter{Two}" in latex2
    back2 = fallback.latex_to_markdown(latex2)
    assert "## Two" in back2
    assert "###### Six" in back2


def test_latex_cv_section_commands_convert_and_skip_boilerplate():
    tex = (
        "\\documentclass[11pt,a4paper]{awesome-cv}\n"
        "\\usepackage{fontawesome}\n"
        "\\begin{document}\n"
        "\\cvsection{Objective}\n"
        "text\n"
        "\\cvsubsection{Company}\n"
        "\\end{document}\n"
    )
    html = fallback.latex_to_html(tex)
    assert "{awesome-cv}" not in html
    assert "{document}" not in html
    assert "<h3>Objective</h3>" in html
    assert "<h4>Company</h4>" in html
    md = fallback.latex_to_markdown(tex)
    assert "### Objective" in md
    assert "#### Company" in md
    # wrapper picks a class that supports \chapter so level-2 docs compile
    doc = fallback.wrap_document_latex("\\chapter{Two}\n")
    assert "{report}" in doc
    plain = fallback.wrap_document_latex("\\section{One}\n")
    assert "{article}" in plain


def test_wrap_document_latex_passthrough_for_full_documents():
    full = "\\documentclass{article}\n\\begin{document}\nx\n\\end{document}\n"
    assert fallback.wrap_document_latex(full) == full


def test_latex_to_markdown_via_fallback():
    md = fallback.latex_to_markdown("\\section{X}\n\ntext\n")
    assert "### X" in md
    assert "text" in md


def test_html_to_markdown_via_library():
    md = fallback.html_to_markdown("<h2>Y</h2>\n\n<p>body</p>\n")
    assert "## Y" in md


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


def test_to_html_routing():
    assert "<h1>" in fallback.to_html("# T\n", "markdown")
    assert fallback.to_html("<b>x</b>", "html") == "<b>x</b>"
    assert "<h3>" in fallback.to_html("\\section{X}\n", "latex")


def test_pdf_embeds_data_uri_images():
    """Images referenced in the document are embedded in the PDF (the API
    inlines project assets as data URIs before generation)."""
    import base64
    import io

    import pypdf

    png = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    )
    md = (
        "# CV\n\n![Headshot](data:image/png;base64,%s){width=120,align=center}\n\n"
        "## Experience\n\n- notes\n" % base64.b64encode(png).decode()
    )
    pdf, _ = generate_pdf(md, "markdown")
    reader = pypdf.PdfReader(io.BytesIO(pdf))
    assert len(list(reader.pages[0].images)) >= 1


def test_pdf_template_layout_applies():
    """CV templates shape the PDF (reportlab) layout too — e.g. Deedy's
    all-caps centered name — and still embed images."""
    import base64
    import io

    import pypdf

    png = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    )
    md = (
        "# Ada Lovelace\n\n![Headshot](data:image/png;base64,%s)\n\n## Experience\n\n- notes\n"
        % base64.b64encode(png).decode()
    )
    pdf, _ = generate_pdf(md, "markdown", template="deedy")
    reader = pypdf.PdfReader(io.BytesIO(pdf))
    text = "\n".join((p.extract_text() or "") for p in reader.pages)
    assert "ADA LOVELACE" in text  # Deedy uppercases the name
    assert len(list(reader.pages[0].images)) >= 1
    # Without a template the name keeps its case.
    plain, _ = generate_pdf(md, "markdown")
    plain_text = "\n".join((p.extract_text() or "") for p in pypdf.PdfReader(io.BytesIO(plain)).pages)
    assert "Ada Lovelace" in plain_text


def test_wrap_document_latex_includes_graphicx():
    """LaTeX exports include the graphics package so \includegraphics (images)
    compiles."""
    for theme in ("dark", "light", "paper", "sepia", "color-paper"):
        doc = fallback.wrap_document_latex("x", theme=theme)
        assert "\\usepackage{graphicx}" in doc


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
