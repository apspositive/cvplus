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
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import inch
    from reportlab.platypus import (
        HRFlowable,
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
) -> Tuple[bytes, List[str]]:
    """Return (pdf_bytes, warnings). `theme` mirrors the app theme so the PDF
    keeps the app's colors (dark teal page / light pistachio page). `print_`
    selects the paper size/orientation and auto-scales fonts to fit the
    requested page count."""
    warnings: List[str] = []
    info = tools()

    def _fallback_image_warning() -> None:
        # The reportlab fallback cannot embed images; say so instead of
        # silently producing a PDF without them. Markdown images are converted
        # to `<img>` by to_html, so inspect the rendered HTML for either format.
        try:
            probe_html = content if source_format == "html" else fallback.to_html(content, source_format)
            has_img = bool(re.search(r"<img\b", probe_html, re.IGNORECASE))
        except Exception:
            has_img = False
        if has_img:
            warnings.append(
                "Images were not embedded in this PDF (reportlab fallback) — use the desktop app's Chromium print or install weasyprint/pandoc for full image fidelity"
            )

    # HTML sources (especially pre-installed HTML/CSS templates) must keep
    # their own styling. Render the complete document with weasyprint when it
    # is available; otherwise keep the reportlab fallback (the desktop app
    # prints the HTML through Chromium for exact styling).
    if source_format == "html":
        html_doc = content if fallback.is_full_html_document(content) else fallback.wrap_document_html(
            fallback.to_html(content, "html"), theme=theme, print_=print_
        )
        html_doc = fallback.inject_html_print_css(html_doc, print_)
        if info.weasyprint:
            try:
                import weasyprint

                pdf = weasyprint.HTML(string=html_doc).write_pdf()
                return pdf, warnings
            except Exception as exc:
                warnings.append(
                    "weasyprint PDF generation failed (%s); using fallback" % exc
                )
        pdf = _reportlab_pdf(content, source_format, theme, print_)
        warnings.append(
            "PDF generated with the reportlab fallback (no weasyprint) — install weasyprint for exact HTML/CSS styling"
        )
        _fallback_image_warning()
        return pdf, warnings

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
                fallback.to_html(content, source_format), theme=theme, print_=print_
            )
            pdf = weasyprint.HTML(string=html).write_pdf()
            return pdf, warnings
        except Exception as exc:
            warnings.append(
                "weasyprint PDF generation failed (%s); using fallback" % exc
            )

    pdf = _reportlab_pdf(content, source_format, theme, print_)
    warnings.append(
        "PDF generated with the reportlab fallback (no pandoc/weasyprint)"
    )
    _fallback_image_warning()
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

# Theme palettes mirror @cvgood/design-tokens (dark navy / light blue-tinted) so
# exported PDFs keep the app's colors, plus the preview skins (paper / sepia /
# color-paper) so PDF exports follow the preview like HTML and LaTeX do.
_PDF_THEMES = {
    "dark": {
        "bg": "#071426",
        "panel": "#0f2540",
        "raised": "#153354",
        "border": "#27496e",
        "text": "#e8f1fb",
        "muted": "#9db4cf",
        "accent": "#6cb6ff",
    },
    "light": {
        "bg": "#f2f7fd",
        "panel": "#ffffff",
        "raised": "#ffffff",
        "border": "#c9d9ee",
        "text": "#10243d",
        "muted": "#516a86",
        "accent": "#1b63b8",
    },
    "paper": {
        "bg": "#ffffff",
        "panel": "#f9fafb",
        "raised": "#f9fafb",
        "border": "#e5e7eb",
        "text": "#1f2937",
        "muted": "#6b7280",
        "accent": "#1b63b8",
    },
    # White paper that keeps the light theme's blue accent (colors preserved).
    "color-paper": {
        "bg": "#ffffff",
        "panel": "#f9fafb",
        "raised": "#f9fafb",
        "border": "#e5e7eb",
        "text": "#1f2937",
        "muted": "#6b7280",
        "accent": "#1b63b8",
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


def _plain_from_markup(markup: str) -> str:
    """Plain text of an inline markup fragment (for label comparisons)."""
    text = re.sub(r"<[^>]+>", "", markup)
    return (
        text.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"').replace("&amp;", "&")
    )


class _HtmlToPdf(HTMLParser):
    """Render the converter's HTML output into reportlab flowables.

    Handles headings, paragraphs, ordered/unordered lists (incl. nesting),
    code blocks, blockquotes, horizontal rules, tables, and inline
    bold/italic/code/links — with the app theme's colors. `scale` shrinks the
    base font sizes so the document fits the requested print page count.
    """

    def __init__(self, palette: dict, scale: float = 1.0):
        super().__init__(convert_charrefs=True)
        self.p = palette
        self.scale = scale
        self.story: list = []
        self.skip_depth = 0
        self.inline: List[str] = []
        self.current_item: List[object] | None = None  # flowables of the open <li>
        self.list_stack: List[dict] = []  # {"bullet": bool, "items": [...]}
        self.link_stack: List[dict] = []  # open <a> elements {"href": str, "label": str}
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
            href = (dict(attrs).get("href") or "").strip()
            # Remember the link so the href is preserved as visible text too
            # (PDF link annotations are not extractable text — a CV's URL must
            # survive export/extraction).
            self.link_stack.append({"href": href, "label_start": len("".join(self.inline))})
            if href:
                self.inline.append('<a href="%s">' % href.replace('"', "&quot;"))
        elif tag == "img":
            # The reportlab fallback does not embed images; keep the alt text so
            # the image's description is not silently lost.
            alt = (dict(attrs).get("alt") or "").strip()
            if alt:
                self.inline.append(_xml_escape(alt))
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
            if self.link_stack:
                link = self.link_stack.pop()
                href = link.get("href", "")
                visible = _plain_from_markup("".join(self.inline[link.get("label_start", 0):]))
                self.inline.append("</a>")
                # A PDF link is only an annotation, not extractable text. Keep
                # the target visible when the label doesn't already show it so
                # links survive export/extraction (important for CVs).
                if href:
                    plain_href = href[7:] if href.lower().startswith("mailto:") else href
                    if plain_href and plain_href.lower() not in visible.lower():
                        self.inline.append(" (%s)" % _xml_escape(plain_href))
            else:
                self.inline.append("</a>")

    def _inline_text(self) -> str:
        return "".join(self.inline).strip()

    def _flush_inline(self) -> object | None:
        text = self._inline_text()
        self.inline = []
        if not text:
            return None
        return Paragraph(text, self._body_style())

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
        return ParagraphStyle(
            "doc-body",
            parent=self._styles()["BodyText"],
            leftIndent=12 if self.blockquote_depth else 0,
            textColor=HexColor(self.p["muted"]) if self.blockquote_depth else HexColor(self.p["text"]),
            fontSize=10 * self.scale,
            leading=13 * self.scale,
            spaceBefore=4,
            spaceAfter=6,
        )

    def _styles(self):
        if not hasattr(self, "_ss"):
            self._ss = getSampleStyleSheet()
        return self._ss

    # -- parser -----------------------------------------------------------
    def _flush(self):
        """Flush pending inline text into the right container (item/list/story)."""
        self._append(self._flush_inline())

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "head", "title"):
            self.skip_depth += 1
            return
        if self.skip_depth:
            return
        if tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self._flush()
            self.pending_block = tag
            self.inline = []
        elif tag == "p":
            self._flush()
            self.pending_block = "p"
            self.inline = []
        elif tag == "blockquote":
            self._flush()
            self.blockquote_depth += 1
        elif tag == "pre":
            self._flush()
            self.pre_mode += 1
            self.pre_parts = []
        elif tag in ("ul", "ol"):
            # Flush any text that precedes the nested list (e.g. the parent
            # <li>'s text before its sub-list) instead of discarding it.
            self._flush()
            start = 1
            if tag == "ol":
                raw_start = (dict(attrs).get("start") or "").strip()
                if raw_start.lstrip("-+").isdigit():
                    start = max(1, int(raw_start))
            # An open <li> (parent item) owns `current_item`; remember it on the
            # stack so nested list items build their own ListItems, then restore.
            self.list_stack.append(
                {"bullet": tag == "ul", "items": [], "parent_item": self.current_item, "start": start}
            )
            self.current_item = None
        elif tag == "li":
            # Flush the text of the previous <li> into its current_item first, so
            # nested/adjacent items keep their paragraph text instead of being
            # dropped (the flushed Paragraph must go through _append).
            self._append(self._flush_inline())
            if self.current_item is not None and self.list_stack:
                self.list_stack[-1]["items"].append(
                    ListItem(self.current_item, bulletType="bullet" if self.list_stack[-1]["bullet"] else "1")
                )
            self.current_item = []
        elif tag == "hr":
            self._flush()
            self._append(HRFlowable(width="100%", thickness=0.7, color=HexColor(self.p["border"])))
        elif tag in ("dt", "dd"):
            # Definition lists: keep the term and definition on separate lines
            # (otherwise they run together as "SkillPython").
            self._flush()
            self.inline = []
        elif tag == "table":
            self._flush()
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
        if tag in ("script", "style", "head", "title"):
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
                style = ParagraphStyle(
                    "doc-h%d" % level,
                    parent=self._styles()["Heading%d" % min(level, 4)],
                    fontName="Helvetica-Bold",
                    fontSize=_HEADING_SIZES[level] * self.scale,
                    textColor=HexColor(self.p["accent"]),
                    spaceBefore=14 if level > 1 else 4,
                    spaceAfter=6,
                )
                self._append(Paragraph(text, style))
            self.pending_block = None
        elif tag == "p":
            flowable = self._flush_inline()
            if flowable:
                self._append(flowable)
            self.pending_block = None
        elif tag == "blockquote":
            self._flush()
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
            # Put the item's paragraph into current_item before wrapping it in a
            # ListItem (otherwise the list item is built from an empty flowable
            # list and its text vanishes from the PDF).
            self._append(self._flush_inline())
            if self.current_item is not None and self.list_stack:
                self.list_stack[-1]["items"].append(
                    ListItem(self.current_item, bulletType="bullet" if self.list_stack[-1]["bullet"] else "1")
                )
            self.current_item = None
        elif tag in ("ul", "ol"):
            if self.list_stack:
                frame = self.list_stack.pop()
                lf_kwargs = {
                    "bulletType": "bullet" if frame["bullet"] else "1",
                    "bulletFontSize": 8,
                    "leftIndent": 14,
                }
                if not frame["bullet"] and frame.get("start", 1) > 1:
                    # Ordered lists can start at an arbitrary number (e.g.
                    # <ol start="3">) — keep those facts instead of renumbering.
                    lf_kwargs["start"] = frame["start"]
                lf = ListFlowable(frame["items"], **lf_kwargs)
                # Restore the parent <li> (if any) so the sub-list is nested in it.
                self.current_item = frame.get("parent_item")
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
                    self._append(table)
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
        elif tag in ("dt", "dd"):
            self._flush()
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
) -> bytes:
    if not _REPORTLAB:
        raise PdfError("reportlab is not installed; cannot generate PDFs")

    palette = _pdf_palette(theme)
    scale = fallback._print_scale((print_ or {}).get("pages", 1)) if print_ else 1.0
    pagesize = _pdf_pagesize(print_)
    # Print-optimized docs get tighter margins to help the fit.
    margin = {1: 0.55, 2: 0.7, 3: 0.8}.get(int((print_ or {}).get("pages") or 1), 0.85) if print_ else 0.85

    html = fallback.to_html(content, source_format)
    parser = _HtmlToPdf(palette, scale=scale)
    parser.feed(html)
    parser.close()
    # Any trailing inline content becomes a paragraph.
    trailing = parser._flush_inline()
    if trailing:
        parser.story.append(trailing)
    story = parser.story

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


def _normalize_link_uri(uri: str) -> str:
    """Return the link target as shown to the user (mailto: stripped) or ''.

    Only web/mail links are surfaced: a PDF can carry arbitrary `/A` actions
    (JavaScript, launch, GoTo) which are not content and must not be copied
    into the editable document.
    """
    uri = (uri or "").strip()
    if not uri:
        return ""
    low = uri.lower()
    if low.startswith("mailto:"):
        return uri[7:].strip()
    if low.startswith("http://") or low.startswith("https://"):
        return uri
    return ""


def _pdf_link_annotations(raw: bytes) -> List[List[dict]]:
    """Per-page link annotations: [{'uri', 'rect'}, ...].

    `rect` is the annotation rectangle in PDF user space (origin bottom-left),
    the same coordinate system pdfminer reports for text characters. Raises on
    an unreadable PDF; the caller decides how to report that.
    """
    reader = pypdf.PdfReader(io.BytesIO(raw))
    pages: List[List[dict]] = []
    for page in reader.pages:
        found: List[dict] = []
        try:
            annots = page.get("/Annots") or []
        except Exception:
            annots = []
        for ref in annots:
            try:
                obj = ref.get_object()
                if obj.get("/Subtype") != "/Link":
                    continue
                action = obj.get("/A")
                action = action.get_object() if action is not None else None
                uri = _normalize_link_uri(str((action or {}).get("/URI") or ""))
                if not uri:
                    continue
                rect = [float(v) for v in obj.get("/Rect")]
                if len(rect) != 4:
                    continue
                found.append(
                    {
                        "uri": uri,
                        "rect": (
                            min(rect[0], rect[2]),
                            min(rect[1], rect[3]),
                            max(rect[0], rect[2]),
                            max(rect[1], rect[3]),
                        ),
                    }
                )
            except Exception:
                continue
        pages.append(found)
    return pages


def _label_in_rect(layout, rect) -> str:
    """Text whose characters lie inside `rect` (the link's visible label)."""
    from pdfminer.layout import LTChar

    x0, y0, x1, y1 = rect
    hits = []

    def walk(obj):
        if isinstance(obj, LTChar):
            cx = (obj.x0 + obj.x1) / 2
            cy = (obj.y0 + obj.y1) / 2
            if x0 - 1.5 <= cx <= x1 + 1.5 and y0 - 1.5 <= cy <= y1 + 1.5:
                hits.append(obj)
        elif hasattr(obj, "__iter__"):
            for child in obj:
                walk(child)

    walk(layout)
    if not hits:
        return ""
    hits.sort(key=lambda c: (-round((c.y0 + c.y1) / 2), c.x0))
    return re.sub(r"\s+", " ", "".join(c.get_text() for c in hits)).strip()


def _surface_links(text: str, links: List[dict]) -> Tuple[str, List[str]]:
    """Make link targets visible in extracted text.

    A PDF link is only an annotation: its URI is never extractable text. An
    independent PDF may label a link "My Portfolio" while its target is
    `https://…/work`. Each target not already visible in the text is appended
    in parentheses right after its label; when the label cannot be located
    (or was already altered), the target is added to a page-level list.
    Returns (text, URIs that fell back to the page-level list).
    """
    unattached: List[str] = []
    cursor = 0
    for link in links:
        uri = link["uri"]
        if not uri or uri.lower() in text.lower():
            continue  # already visible in the page text
        label = link.get("label") or ""
        inserted = False
        if label:
            idx = text.find(label, cursor)
            if idx >= 0:
                end = idx + len(label)
                text = text[:end] + " (" + uri + ")" + text[end:]
                cursor = end + len(uri) + 3
                inserted = True
        if not inserted:
            unattached.append(uri)
    if unattached:
        text = text.rstrip() + "\nLinks: " + " ".join(unattached)
    return text, unattached


def extract_pdf_text(base64_str: str) -> Tuple[str, List[str]]:
    """Decode base64 PDF bytes and extract text with pdfminer.six (fallback pypdf).

    pdfminer.six preserves word spacing and line structure far better than
    pypdf for compressed/layout-heavy PDFs (typical CVs), which keeps the
    extracted markdown readable and the section tree meaningful.

    Link annotations are surfaced as visible text: the link's label is kept
    and its target URI is appended when the label does not already show it
    (a PDF link target is never extractable text on its own). This recovers
    the URL as text, not as a clickable link.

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

    try:
        page_links = _pdf_link_annotations(raw)
    except Exception:
        page_links = []
        warnings.append("link annotations could not be inspected; link targets may not be shown")

    try:
        from pdfminer.high_level import extract_pages, extract_text as pdfminer_extract

        page_texts: List[str] = []
        for index, layout in enumerate(extract_pages(io.BytesIO(raw))):
            page_text = pdfminer_extract(io.BytesIO(raw), page_numbers=[index]) or ""
            links = [
                {"uri": link["uri"], "label": _label_in_rect(layout, link["rect"])}
                for link in (page_links[index] if index < len(page_links) else [])
            ]
            if links:
                page_text, _ = _surface_links(page_text, links)
            page_texts.append(page_text)
        text = "\n\n".join(p.strip() for p in page_texts if p.strip())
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

    parts: List[str] = []
    for index, page in enumerate(pages):
        page_text = page.strip()
        links = page_links[index] if index < len(page_links) else []
        if links:
            # pypdf has no layout to match labels against: list targets per page.
            page_text, _ = _surface_links(page_text, [{"uri": l["uri"]} for l in links])
        if page_text:
            parts.append(page_text)
    text = "\n\n".join(parts)
    if not text.strip():
        warnings.append("no text could be extracted from the PDF")
    elif any(page_links):
        warnings.append("link targets were recovered as text only (links are not kept as clickable links)")
    return text, warnings


def pdf_info(base64_str: str) -> Tuple[int, int]:
    """Return (page_count, extractable_text_length) for a PDF.

    The page count is the real rendered page count from the PDF itself (used by
    the target page-count workflow), and the text length tells whether the PDF
    has selectable text (a scanned/image-only PDF has none).
    """
    compact = re.sub(r"\s+", "", base64_str or "")
    try:
        raw = base64.b64decode(compact, validate=True)
    except (ValueError, binascii.Error):
        raise PdfError("invalid base64 data: could not decode")
    if not raw.startswith(b"%PDF"):
        raise PdfError("not a PDF: missing %PDF header")
    pages = 0
    text_len = 0
    try:
        reader = pypdf.PdfReader(io.BytesIO(raw))
        pages = len(reader.pages)
        for page in reader.pages:
            try:
                text_len += len((page.extract_text() or "").strip())
            except Exception:
                pass
    except Exception as exc:
        raise PdfError("could not read PDF: %s" % exc)
    return pages, text_len
