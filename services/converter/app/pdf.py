"""PDF generation and PDF text extraction.

Generation engine priority:
  1. pandoc (when installed) with --pdf-engine xelatex > pdflatex > weasyprint
  2. weasyprint (when importable): html -> pdf
  3. reportlab fallback: title (first heading) + paragraphs of plain text
     (markup stripped) — always works.
"""

from __future__ import annotations

import base64
import binascii
import io
import os
import re
import shutil
import subprocess
import tempfile
from html.parser import HTMLParser
from typing import List, Tuple

import pypdf

from .converters import fallback
from .converters.engines import tools
from .parsers import parse

try:
    from reportlab.lib import colors
    from reportlab.lib.colors import HexColor
    from reportlab.lib.enums import TA_CENTER, TA_LEFT
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import inch
    from reportlab.platypus import (
        BalancedColumns,
        HRFlowable,
        Image,
        ListFlowable,
        ListItem,
        Paragraph,
        Preformatted,
        SimpleDocTemplate,
        Table,
        TableStyle,
    )

    _REPORTLAB = True
except ImportError:  # pragma: no cover - reportlab is a hard dependency
    _REPORTLAB = False


class PdfError(Exception):
    """Raised for invalid base64 or unreadable PDF input."""


def generate_pdf(
    content: str,
    source_format: str,
    theme: str = "dark",
    print_: dict | None = None,
    template: str = "",
) -> Tuple[bytes, List[str]]:
    """Return (pdf_bytes, warnings). `theme` mirrors the app theme so the PDF
    keeps the app's colors (dark teal page / light pistachio page). `print_`
    selects the paper size/orientation and auto-scales fonts to fit the
    requested page count. `template` selects a popular CV layout (see
    `fallback.TEMPLATE_CSS`); "" = the app's own layout."""
    warnings: List[str] = []
    info = tools()

    if info.pandoc:
        try:
            return _pandoc_pdf(content, source_format), warnings
        except Exception as exc:
            warnings.append(
                "pandoc PDF generation failed (%s); using fallback" % exc
            )

    if info.weasyprint:
        try:
            import weasyprint

            html = fallback.wrap_document_html(
                fallback.to_html(content, source_format),
                theme=theme,
                print_=print_,
                template=template,
            )
            pdf = weasyprint.HTML(string=html).write_pdf()
            return pdf, warnings
        except Exception as exc:
            warnings.append(
                "weasyprint PDF generation failed (%s); using fallback" % exc
            )

    pdf = _reportlab_pdf(content, source_format, theme, print_, template)
    warnings.append(
        "PDF generated with the reportlab fallback (no pandoc/weasyprint)"
    )
    return pdf, warnings


def _pandoc_pdf(content: str, source_format: str) -> bytes:
    path = shutil.which("pandoc")
    if not path:
        raise PdfError("pandoc is not installed")
    info = tools()
    if info.xelatex:
        pdf_engine = "xelatex"
    elif info.pdflatex:
        pdf_engine = "pdflatex"
    else:
        pdf_engine = "weasyprint"
    cmd = [path, "-f", source_format, "--pdf-engine=" + pdf_engine]
    if pdf_engine == "weasyprint":
        cmd += ["-t", "html5"]
    fd, tmp_path = tempfile.mkstemp(suffix=".pdf")
    os.close(fd)
    try:
        cmd += ["-o", tmp_path]
        proc = subprocess.run(
            cmd, input=content.encode("utf-8"), capture_output=True, timeout=180
        )
        if proc.returncode != 0:
            stderr = proc.stderr.decode("utf-8", "replace").strip()
            raise PdfError("pandoc failed: %s" % stderr)
        with open(tmp_path, "rb") as fh:
            return fh.read()
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass


def _first_heading_title(content: str, source_format: str) -> str:
    try:
        result = parse(content, source_format)
        for child in result.nodes[0].children:
            if child.kind != "preamble":
                return child.title
    except Exception:
        pass
    return ""


def _paragraphs(text: str) -> List[str]:
    parts = [p.strip() for p in re.split(r"\n\s*\n", text)]
    return [p for p in parts if p]


def _xml_escape(text: str) -> str:
    return (
        text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    )


def _first_heading_title(content: str, source_format: str) -> str:
    try:
        result = parse(content, source_format)
        for child in result.nodes[0].children:
            if child.kind != "preamble":
                return child.title
    except Exception:
        pass
    return ""


def _paragraphs(text: str) -> List[str]:
    parts = [p.strip() for p in re.split(r"\n\s*\n", text)]
    return [p for p in parts if p]


def _xml_escape(text: str) -> str:
    return (
        text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    )


# ---------------------------------------------------------------------------
# reportlab: structure-aware HTML -> styled PDF flowables
# ---------------------------------------------------------------------------

_HEADING_SIZES = {1: 20, 2: 16, 3: 13.5, 4: 12, 5: 11, 6: 10.5}

# Theme palettes mirror @cvgood/design-tokens (dark teal / light pistachio) so
# exported PDFs keep the app's colors, plus the preview skins (paper / sepia /
# color-paper) so PDF exports follow the preview like HTML and LaTeX do.
_PDF_THEMES = {
    "dark": {
        "bg": "#0f1616",
        "panel": "#16201f",
        "raised": "#1d2b2a",
        "border": "#2f423f",
        "text": "#e6efee",
        "muted": "#9db0ad",
        "accent": "#14b8a6",
    },
    "light": {
        "bg": "#f4f8ee",
        "panel": "#ffffff",
        "raised": "#ffffff",
        "border": "#d3dec4",
        "text": "#24301f",
        "muted": "#5f6f52",
        "accent": "#466e24",
    },
    "paper": {
        "bg": "#ffffff",
        "panel": "#f9fafb",
        "raised": "#f9fafb",
        "border": "#e5e7eb",
        "text": "#1f2937",
        "muted": "#6b7280",
        "accent": "#0f766e",
    },
    # White paper that keeps the light theme's green accent (colors preserved).
    "color-paper": {
        "bg": "#ffffff",
        "panel": "#f9fafb",
        "raised": "#f9fafb",
        "border": "#e5e7eb",
        "text": "#1f2937",
        "muted": "#6b7280",
        "accent": "#466e24",
    },
    "sepia": {
        "bg": "#f4ecd8",
        "panel": "#efe7d2",
        "raised": "#efe7d2",
        "border": "#ddd0b8",
        "text": "#5b4636",
        "muted": "#8a7360",
        "accent": "#9a6b1f",
    },
}


def _pdf_palette(theme: str):
    return _PDF_THEMES.get(theme) or _PDF_THEMES["dark"]


def _pdf_pagesize(print_: dict | None):
    """Return (width, height) points for the requested paper + orientation."""
    from reportlab.lib.pagesizes import A4, A5, legal, letter, landscape as rl_landscape

    base = {"a4": A4, "a5": A5, "letter": letter, "legal": legal}.get(
        str((print_ or {}).get("paperSize") or "a4").lower(), A4
    )
    if str((print_ or {}).get("orientation") or "portrait") == "landscape":
        return rl_landscape(base)
    return base


# PDF (reportlab fallback) rendering per CV template. The CSS templates can't
# run inside reportlab, so each maps to a small typography/layout recipe: font
# family, centered title, uppercase section headings, tighter spacing, and
# two-column balancing where the CSS template is two-column.
_REPORTLAB_TEMPLATES = {
    "classic": {"font": "Helvetica", "title_center": True, "upper_h2": True},
    "deedy": {"font": "Helvetica", "title_center": True, "upper_h1": True, "upper_h2": True, "columns": 2, "compact": True},
    "altacv": {"font": "Helvetica", "title_center": True, "upper_h2": True},
    "fancy": {"font": "Helvetica", "title_center": True, "upper_h2": True},
    "academic": {"font": "Times-Roman", "title_center": True, "upper_h2": True},
    "twocolumn": {"font": "Helvetica", "title_center": True, "upper_h2": True, "columns": 2},
    "engineering": {"font": "Helvetica", "title_center": True, "upper_h1": True, "upper_h2": True, "columns": 2, "compact": True},
    "minimal": {"font": "Helvetica", "title_center": True, "upper_h2": True},
    "serif": {"font": "Times-Roman", "title_center": True, "upper_h2": True},
    "creative": {"font": "Helvetica", "title_center": True, "upper_h2": True},
}

_BOLD_FONT = {"Helvetica": "Helvetica-Bold", "Times-Roman": "Times-Bold"}


class _HtmlToPdf(HTMLParser):
    """Render the converter's HTML output into reportlab flowables.

    Handles headings, paragraphs, ordered/unordered lists (incl. nesting),
    code blocks, blockquotes, horizontal rules, tables, images (data URIs),
    and inline bold/italic/code/links — with the app theme's colors. `scale`
    shrinks the base font sizes so the document fits the requested print page
    count; `template` applies a CV template recipe (fonts, headings, columns).
    """

    def __init__(self, palette: dict, scale: float = 1.0, template: str = "", max_width: float = 470.0):
        super().__init__(convert_charrefs=True)
        self.p = palette
        self.scale = scale
        self.tpl = _REPORTLAB_TEMPLATES.get(template or "") or {}
        self.font = self.tpl.get("font", "Helvetica")
        self.max_width = max_width
        self.story: list = []
        self.skip_depth = 0
        self.inline: List[str] = []
        self.current_item: List[object] | None = None  # flowables of the open <li>
        self.list_stack: List[dict] = []  # {"bullet": bool, "items": [...]}
        self.pre_parts: List[str] = []
        self.pre_mode = 0
        self.blockquote_depth = 0
        self.pending_block: str | None = None  # "p" | "h<level>" | "blockquote"
        self.table = None  # {"rows": [[cells]], "current_row": []}
        self.cell_mode = None  # "th" | "td" | None

    # -- inline markup helpers --------------------------------------------
    def _open(self, tag, attrs):
        if tag in ("strong", "b"):
            self.inline.append("<b>")
        elif tag in ("em", "i"):
            self.inline.append("<i>")
        elif tag == "code" and not self.pre_mode:
            self.inline.append('<font face="Courier">')
        elif tag == "a":
            href = dict(attrs).get("href", "")
            self.inline.append('<a href="%s">' % href.replace('"', "&quot;"))
        elif tag == "br":
            self.inline.append("<br/>")

    def _close(self, tag):
        if tag in ("strong", "b"):
            self.inline.append("</b>")
        elif tag in ("em", "i"):
            self.inline.append("</i>")
        elif tag == "code" and not self.pre_mode:
            self.inline.append("</font>")
        elif tag == "a":
            self.inline.append("</a>")

    def _inline_text(self) -> str:
        return "".join(self.inline).strip()

    def _flush_inline(self) -> object | None:
        text = self._inline_text()
        self.inline = []
        if not text:
            return None
        return Paragraph(text, self._body_style())

    def _append_image(self, attrs: dict):
        """Embed a data-URI image (the API inlines project images before PDF
        generation). Sized by the `width` attr when present (px/% of the frame),
        otherwise by the natural size, clamped to the column width; honors the
        align style emitted by `{align=…}`. Unreadable images are skipped."""
        src = attrs.get("src", "")
        if not src.startswith("data:"):
            return  # only embedded images are available to the converter
        try:
            import base64
            from io import BytesIO

            from reportlab.lib.utils import ImageReader
            from reportlab.platypus import Image

            _, _, b64 = src.partition(",")
            reader = ImageReader(BytesIO(base64.b64decode(b64)))
            iw, ih = reader.getSize()
            if not iw or not ih:
                return
            px = 72.0 / 96.0  # 96 dpi → pt
            width_attr = attrs.get("width", "")
            if width_attr:
                w = None
                try:
                    if "%" in width_attr:
                        w = self.max_width * float(width_attr.rstrip("%").strip()) / 100.0
                    else:
                        w = float(width_attr.rstrip("px").strip()) * px
                except ValueError:
                    w = None
                if w is None or w <= 0:
                    w = min(iw * px, self.max_width)
            else:
                w = min(iw * px, self.max_width)
            w = min(w, self.max_width)
            h = w * ih / iw
            style = attrs.get("style", "")
            hAlign = "CENTER" if "margin-left:auto;margin-right:auto" in style else (
                "RIGHT" if "margin-left:auto;margin-right:0" in style else "LEFT"
            )
            img = Image(BytesIO(base64.b64decode(b64)), width=w, height=h, hAlign=hAlign)
            img.spaceBefore = 6
            img.spaceAfter = 6
            self._append(img)
        except Exception:
            return  # unreadable image — skip it rather than fail the PDF

    def _append(self, flowable):
        if flowable is None:
            return
        if self.current_item is not None:
            self.current_item.append(flowable)
        elif self.list_stack:
            self.list_stack[-1]["items"].append(flowable)
        else:
            self.story.append(flowable)

    def _body_style(self):
        compact = self.tpl.get("compact")
        size = (9.2 if compact else 10) * self.scale
        leading = (11.5 if compact else 13) * self.scale
        return ParagraphStyle(
            "doc-body",
            parent=self._styles()["BodyText"],
            leftIndent=12 if self.blockquote_depth else 0,
            fontName=self.font,
            textColor=HexColor(self.p["muted"]) if self.blockquote_depth else HexColor(self.p["text"]),
            fontSize=size,
            leading=leading,
            spaceBefore=3 if compact else 4,
            spaceAfter=4 if compact else 6,
        )

    def _styles(self):
        if not hasattr(self, "_ss"):
            self._ss = getSampleStyleSheet()
        return self._ss

    # -- parser -----------------------------------------------------------
    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.skip_depth += 1
            return
        if self.skip_depth:
            return
        if tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self._flush_inline()
            self.pending_block = tag
            self.inline = []
        elif tag == "p":
            self._flush_inline()
            self.pending_block = "p"
            self.inline = []
        elif tag == "img":
            self._flush_inline()
            self._append_image(dict(attrs))
        elif tag == "blockquote":
            self._flush_inline()
            self.blockquote_depth += 1
        elif tag == "pre":
            self._flush_inline()
            self.pre_mode += 1
            self.pre_parts = []
        elif tag in ("ul", "ol"):
            self._flush_inline()
            if self.current_item is not None and not self.list_stack:
                pass  # top-level list can't start inside an item
            self.list_stack.append({"bullet": tag == "ul", "items": []})
        elif tag == "li":
            self._flush_inline()
            if self.current_item is not None:
                self.list_stack[-1]["items"].append(
                    ListItem(self.current_item, bulletType="bullet" if self.list_stack[-1]["bullet"] else "1")
                )
            self.current_item = []
        elif tag == "hr":
            self._flush_inline()
            self.story.append(HRFlowable(width="100%", thickness=0.7, color=HexColor(self.p["border"])))
        elif tag == "table":
            self._flush_inline()
            self.table = {"rows": [], "current_row": []}
        elif tag == "tr":
            if self.table is not None:
                self.table["current_row"] = []
        elif tag in ("td", "th"):
            if self.table is not None:
                self._flush_inline()
                self.cell_mode = tag
                self.inline = []
        else:
            self._open(tag, attrs)

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            if self.skip_depth:
                self.skip_depth -= 1
            return
        if self.skip_depth:
            return
        if tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            level = int(tag[1])
            text = self._inline_text()
            self.inline = []
            if text:
                tpl = self.tpl
                if (level == 1 and tpl.get("upper_h1")) or (level >= 2 and tpl.get("upper_h2")):
                    text = text.upper()
                bold = _BOLD_FONT.get(self.font, "Helvetica-Bold")
                compact = tpl.get("compact")
                style = ParagraphStyle(
                    "doc-h%d" % level,
                    parent=self._styles()["Heading%d" % min(level, 4)],
                    fontName=bold,
                    fontSize=_HEADING_SIZES[level] * self.scale * (0.85 if compact else 1.0),
                    textColor=HexColor(self.p["accent"]),
                    alignment=(TA_CENTER if (level == 1 and tpl.get("title_center")) else TA_LEFT),
                    spaceBefore=(10 if compact else 14) if level > 1 else 4,
                    spaceAfter=6 if level == 1 else 3,
                )
                self._append(Paragraph(text, style))
            self.pending_block = None
        elif tag == "p":
            flowable = self._flush_inline()
            if flowable:
                self._append(flowable)
            self.pending_block = None
        elif tag == "blockquote":
            self._flush_inline()
            self.blockquote_depth = max(0, self.blockquote_depth - 1)
        elif tag == "pre":
            self.pre_mode = max(0, self.pre_mode - 1)
            text = "".join(self.pre_parts).rstrip("\n")
            if text:
                style = ParagraphStyle(
                    "doc-code",
                    fontName="Courier",
                    fontSize=8.6 * self.scale,
                    leading=11 * self.scale,
                    leftIndent=10,
                    rightIndent=10,
                    textColor=HexColor(self.p["text"]),
                    backColor=HexColor(self.p["panel"]),
                    borderColor=HexColor(self.p["border"]),
                    borderWidth=0.7,
                    borderPadding=6,
                    spaceBefore=6,
                    spaceAfter=8,
                )
                self._append(Preformatted(text, style))
            self.pre_parts = []
        elif tag == "li":
            self._flush_inline()
            if self.current_item is not None:
                self.list_stack[-1]["items"].append(
                    ListItem(self.current_item, bulletType="bullet" if self.list_stack[-1]["bullet"] else "1")
                )
            self.current_item = None
        elif tag in ("ul", "ol"):
            if self.list_stack:
                frame = self.list_stack.pop()
                lf = ListFlowable(frame["items"], bulletType="bullet" if frame["bullet"] else "1", bulletFontSize=8, leftIndent=14)
                if self.current_item is not None:
                    self.current_item.append(lf)
                elif self.list_stack:
                    self.list_stack[-1]["items"].append(lf)
                else:
                    self.story.append(lf)
        elif tag == "table":
            if self.table is not None:
                if self.table["current_row"]:
                    self.table["rows"].append(self.table["current_row"])
                rows = self.table["rows"]
                if rows:
                    table = Table(rows, hAlign="LEFT")
                    table.setStyle(
                        TableStyle(
                            [
                                ("GRID", (0, 0), (-1, -1), 0.6, HexColor(self.p["border"])),
                                ("BACKGROUND", (0, 0), (-1, 0), HexColor(self.p["raised"])),
                                ("TEXTCOLOR", (0, 0), (-1, -1), HexColor(self.p["text"])),
                                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                                ("FONTSIZE", (0, 0), (-1, -1), 9),
                                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                                ("TOPPADDING", (0, 0), (-1, -1), 4),
                                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                            ]
                        )
                    )
                    self.story.append(table)
            self.table = None
            self.cell_mode = None
        elif tag in ("td", "th"):
            if self.table is not None:
                self.table["current_row"].append(Paragraph(self._inline_text() or " ", self._body_style()))
                self.inline = []
                self.cell_mode = None
        elif tag == "tr":
            if self.table is not None and self.table["current_row"]:
                self.table["rows"].append(self.table["current_row"])
                self.table["current_row"] = []
        else:
            self._close(tag)

    def handle_data(self, data):
        if self.skip_depth:
            return
        if self.pre_mode:
            self.pre_parts.append(data)
            return
        self.inline.append(_xml_escape(data))


def _reportlab_pdf(
    content: str,
    source_format: str,
    theme: str = "dark",
    print_: dict | None = None,
    template: str = "",
) -> bytes:
    if not _REPORTLAB:
        raise PdfError("reportlab is not installed; cannot generate PDFs")

    palette = _pdf_palette(theme)
    scale = fallback._print_scale((print_ or {}).get("pages", 1)) if print_ else 1.0
    pagesize = _pdf_pagesize(print_)
    # Print-optimized docs get tighter margins to help the fit.
    margin = {1: 0.55, 2: 0.7, 3: 0.8}.get(int((print_ or {}).get("pages") or 1), 0.85) if print_ else 0.85
    frame_w = pagesize[0] - 2 * margin * inch
    tpl = _REPORTLAB_TEMPLATES.get(template or "") or {}
    # Images inside two-column templates must fit a column, not the full frame.
    avail = frame_w / 2 if tpl.get("columns") == 2 else frame_w

    html = fallback.to_html(content, source_format)
    parser = _HtmlToPdf(palette, scale=scale, template=template, max_width=avail)
    parser.feed(html)
    parser.close()
    # Any trailing inline content becomes a paragraph.
    trailing = parser._flush_inline()
    if trailing:
        parser.story.append(trailing)
    story: list = parser.story

    if tpl.get("columns") == 2:
        # Keep a leading full-width title (the name) above the balanced columns.
        title_fb = None
        if story and isinstance(story[0], Paragraph) and getattr(story[0].style, "name", "") == "doc-h1":
            title_fb = story.pop(0)
        if story:
            story = [BalancedColumns(story, nCols=2, innerPadding=18)]
        if title_fb is not None:
            story = [title_fb] + story

    buffer = io.BytesIO()
    title = _first_heading_title(content, source_format) or "CVgood document"
    doc = SimpleDocTemplate(
        buffer,
        pagesize=pagesize,
        leftMargin=margin * inch,
        rightMargin=margin * inch,
        topMargin=0.8 * inch,
        bottomMargin=0.8 * inch,
        title=title,
        author="CVgood",
    )

    def page_background(canvas, _doc):
        # Fill the whole page with the app background, then the footer label.
        canvas.saveState()
        canvas.setFillColor(HexColor(palette["bg"]))
        canvas.rect(0, 0, pagesize[0], pagesize[1], stroke=0, fill=1)
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(HexColor(palette["muted"]))
        canvas.drawCentredString(pagesize[0] / 2, 0.5 * inch, "%d" % canvas.getPageNumber())
        canvas.restoreState()

    if not story:
        story = [Paragraph("<i>Empty document</i>", ParagraphStyle("empty", parent=getSampleStyleSheet()["BodyText"]))]
    doc.build(story, onFirstPage=page_background, onLaterPages=page_background)
    return buffer.getvalue()


def extract_pdf_text(base64_str: str) -> Tuple[str, List[str]]:
    """Decode base64 PDF bytes and extract text with pdfminer.six (fallback pypdf).

    pdfminer.six preserves word spacing and line structure far better than
    pypdf for compressed/layout-heavy PDFs (typical CVs), which keeps the
    extracted markdown readable and the section tree meaningful.

    Raises PdfError on invalid base64 or unreadable PDF (mapped to 422).
    """
    warnings: List[str] = []
    compact = re.sub(r"\s+", "", base64_str or "")
    try:
        raw = base64.b64decode(compact, validate=True)
    except (ValueError, binascii.Error):
        raise PdfError("invalid base64 data: could not decode")
    if not raw.startswith(b"%PDF"):
        raise PdfError("not a PDF: missing %PDF header")

    text = ""
    try:
        from pdfminer.high_level import extract_text as pdfminer_extract

        text = (pdfminer_extract(io.BytesIO(raw)) or "").strip()
        if text:
            return text, warnings
        warnings.append("pdfminer returned no text; trying pypdf")
    except Exception:
        warnings.append("pdfminer extraction failed; trying pypdf")

    try:
        reader = pypdf.PdfReader(io.BytesIO(raw))
        pages = [page.extract_text() or "" for page in reader.pages]
    except Exception as exc:
        raise PdfError("could not read PDF: %s" % exc)

    text = "\n\n".join(p.strip() for p in pages if p.strip())
    if not text.strip():
        warnings.append("no text could be extracted from the PDF")
    return text, warnings
