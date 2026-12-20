"""API tests: health, tools, parse, sections/apply, convert/to, extract-text."""

import base64
import io

from fastapi.testclient import TestClient
from reportlab.pdfgen import canvas

from app.main import app

client = TestClient(app)


def test_health():
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "version": "1.0.0"}


def test_tools():
    r = client.get("/tools")
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {
        "pandoc",
        "pdflatex",
        "xelatex",
        "weasyprint",
        "reportlab",
        "pypdf",
        "pdfminer",
    }
    assert body["pypdf"] is True
    assert body["pdfminer"] is True
    assert body["reportlab"] is True
    assert body["weasyprint"] is False


def test_text_to_markdown_endpoint():
    r = client.post(
        "/convert/text-to-markdown",
        json={"text": "Arseny Sigarev\n\nObjective\nTo obtain a position.\n"},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["content"].startswith("# Arseny Sigarev")
    assert "## Objective" in body["content"]
    assert isinstance(body["warnings"], list)


def test_tags_endpoint():
    r = client.post(
        "/convert/tags",
        json={"text": "Python developer. Python developer. React developer."},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["tags"][0] == "developer"
    assert "python" in body["tags"]
    assert isinstance(body["tags"], list)


def test_tags_endpoint_empty_and_top_n():
    assert client.post("/convert/tags", json={"text": ""}).json()["tags"] == []
    r = client.post(
        "/convert/tags",
        json={"text": "alpha beta alpha gamma gamma delta", "top_n": 2},
    )
    assert len(r.json()["tags"]) == 2


def test_parse_roundtrip():
    r = client.post("/parse", json={"format": "markdown", "content": "# A\n\n## B\n"})
    assert r.status_code == 200
    body = r.json()
    assert body["format"] == "markdown"
    root = body["nodes"][0]
    assert root["kind"] == "root"
    assert root["children"][0]["title"] == "A"
    assert root["children"][0]["children"][0]["title"] == "B"
    assert body["stats"]["sections"] == 2

    r2 = client.post("/parse", json={"format": "markdown", "content": "# A\n\n## B\n"})
    assert r2.status_code == 200
    assert (
        r2.json()["nodes"][0]["children"][0]["id"]
        == root["children"][0]["id"]
    )


def test_parse_unsupported_format_422():
    r = client.post("/parse", json={"format": "pdf", "content": "x"})
    assert r.status_code == 422


def test_sections_apply():
    r = client.post(
        "/sections/apply",
        json={
            "format": "markdown",
            "content": "# A\n",
            "operations": [{"op": "insert", "title": "B", "level": 2}],
        },
    )
    assert r.status_code == 200
    body = r.json()
    assert "## B" in body["content"]
    assert body["warnings"] == []


def test_sections_apply_rejects_pdf_format():
    r = client.post(
        "/sections/apply",
        json={"format": "pdf", "content": "x", "operations": []},
    )
    assert r.status_code == 422


def test_parse_empty_content_warns():
    r = client.post("/parse", json={"format": "markdown", "content": ""})
    assert r.status_code == 200
    body = r.json()
    assert "empty content" in body["warnings"]
    assert "no headings found" in body["warnings"]
    assert body["stats"]["words"] == 0


def test_convert_empty_content_warns():
    r = client.post(
        "/convert/to",
        json={"from": "markdown", "to": "latex", "content": "   "},
    )
    assert r.status_code == 200
    assert "empty content" in r.json()["warnings"]


def test_convert_markdown_to_latex():
    r = client.post(
        "/convert/to",
        json={"from": "markdown", "to": "latex", "content": "# Hi\n"},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["format"] == "latex"
    assert "\\section{Hi}" in body["content"]
    assert body["filename"] == "document.tex"


def test_convert_markdown_to_html():
    r = client.post(
        "/convert/to",
        json={"from": "markdown", "to": "html", "content": "# Hi\n"},
    )
    assert r.status_code == 200
    assert "<h1>Hi</h1>" in r.json()["content"]


def test_convert_html_standalone_wraps_with_styles():
    r = client.post(
        "/convert/to",
        json={"from": "markdown", "to": "html", "content": "# Hi\n\nBody.\n", "options": {"standalone": True}},
    )
    assert r.status_code == 200
    content = r.json()["content"]
    assert content.startswith("<!doctype html>")
    assert "<style>" in content
    assert "<h1>Hi</h1>" in content
    assert "Body." in content


def test_convert_html_standalone_keeps_full_document_styles():
    html = (
        "<!doctype html><html><head><style>.page{display:grid;color:#0f766e}</style></head>"
        "<body><div class=\"page\"><h1>CV</h1></div></body></html>"
    )
    r = client.post(
        "/convert/to",
        json={
            "from": "html",
            "to": "html",
            "content": html,
            "options": {
                "standalone": True,
                "print": {"paperSize": "letter", "orientation": "landscape", "pages": 1},
            },
        },
    )
    assert r.status_code == 200
    content = r.json()["content"]
    assert content.startswith("<!doctype html>")
    assert ".page{display:grid;color:#0f766e}" in content
    assert "data-cvplus-print" in content
    assert "@page { size: Letter landscape; }" in content
    # Not nested inside the app document chrome.
    assert 'class="doc-header"' not in content


def test_convert_html_print_optimized():
    r = client.post(
        "/convert/to",
        json={
            "from": "markdown",
            "to": "html",
            "content": "# Hi\n",
            "options": {"standalone": True, "print": {"paperSize": "a4", "orientation": "portrait", "pages": 1}},
        },
    )
    assert r.status_code == 200
    content = r.json()["content"]
    assert "@page{size:A4 portrait;margin:12mm}" in content
    assert "--doc-scale:0.78" in content


def test_convert_pdf_print_optimized():
    r = client.post(
        "/convert/to",
        json={
            "from": "markdown",
            "to": "pdf",
            "content": "# Hi\n\nBody.\n",
            "options": {"print": {"paperSize": "a5", "orientation": "landscape", "pages": 1}},
        },
    )
    assert r.status_code == 200
    body = r.json()
    assert body["format"] == "pdf"
    assert body["mime"] == "application/pdf"
    assert body["base64"][:20].startswith("JVBER")  # %PDF


def test_convert_latex_standalone_wraps_with_preamble():
    r = client.post(
        "/convert/to",
        json={"from": "markdown", "to": "latex", "content": "# Hi\n", "options": {"standalone": True}},
    )
    assert r.status_code == 200
    content = r.json()["content"]
    assert "\\documentclass" in content
    assert "\\begin{document}" in content
    assert "\\end{document}" in content
    assert "\\section{Hi}" in content


def test_convert_latex_standalone_does_not_double_wrap():
    r = client.post(
        "/convert/to",
        json={
            "from": "markdown",
            "to": "latex",
            "content": "# Hi\n",
            "options": {"standalone": True},
        },
    )
    assert r.status_code == 200
    assert r.json()["content"].count("\\documentclass") == 1
    assert r.json()["content"].count("\\begin{document}") == 1


def test_convert_to_pdf():
    r = client.post(
        "/convert/to",
        json={"from": "markdown", "to": "pdf", "content": "# Title\n\nbody\n"},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["format"] == "pdf"
    assert body["mime"] == "application/pdf"
    assert body["filename"] == "document.pdf"
    decoded = base64.b64decode(body["base64"])
    assert decoded.startswith(b"%PDF")


def test_identity_conversion():
    r = client.post(
        "/convert/to",
        json={"from": "markdown", "to": "markdown", "content": "# A\n"},
    )
    assert r.status_code == 200
    assert r.json()["content"] == "# A\n"


def test_convert_from_pdf_is_422():
    r = client.post(
        "/convert/to",
        json={"from": "pdf", "to": "markdown", "base64": "aGVsbG8="},
    )
    assert r.status_code == 422
    assert "not convertible" in r.json()["detail"]


def test_convert_unknown_format_422():
    r = client.post(
        "/convert/to",
        json={"from": "markdown", "to": "docx", "content": "# A\n"},
    )
    assert r.status_code == 422


def test_extract_text():
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.drawString(72, 720, "Hello PDF")
    c.save()
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")

    r = client.post("/extract-text", json={"base64": b64})
    assert r.status_code == 200
    body = r.json()
    assert "Hello PDF" in body["text"]
    assert isinstance(body["warnings"], list)


def test_extract_text_invalid_base64_422():
    r = client.post("/extract-text", json={"base64": "!!!not base64!!!"})
    assert r.status_code == 422
    assert "base64" in r.json()["detail"].lower()


def test_pdf_info_counts_pages_and_text():
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.drawString(72, 720, "Page one text")
    c.showPage()
    c.drawString(72, 720, "Page two text")
    c.save()
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")

    r = client.post("/pdf/info", json={"base64": b64})
    assert r.status_code == 200
    body = r.json()
    assert body["pages"] == 2
    assert body["has_text"] is True
    assert body["text_len"] > 0


def test_pdf_info_scanned_pdf_has_no_text():
    # A page with no text at all models a scanned/image-only PDF.
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.rect(50, 50, 100, 100)
    c.showPage()
    c.save()
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")

    r = client.post("/pdf/info", json={"base64": b64})
    assert r.status_code == 200
    body = r.json()
    assert body["pages"] == 1
    assert body["has_text"] is False
    assert body["text_len"] == 0


def test_pdf_info_invalid_422():
    r = client.post("/pdf/info", json={"base64": base64.b64encode(b"not a pdf").decode("ascii")})
    assert r.status_code == 422


def test_pdf_from_html_keeps_list_items():
    # Regression: the reportlab fallback used to build empty ListItems and drop
    # every bullet's text from the generated PDF.
    html = "<!doctype html><html><body><h1>Jordan Doe</h1><ul><li>Built payment systems</li><li>Owned design systems</li></ul></body></html>"
    r = client.post("/convert/to", json={"from": "html", "to": "pdf", "content": html})
    assert r.status_code == 200
    pdf_b64 = r.json()["base64"]
    ex = client.post("/extract-text", json={"base64": pdf_b64})
    assert ex.status_code == 200
    text = ex.json()["text"]
    assert "Built payment systems" in text
    assert "Owned design systems" in text
