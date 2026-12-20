"""CVgood converter service — FastAPI application.

Endpoints: /health, /tools, /parse, /sections/apply, /convert/to,
/extract-text. All JSON keys mirror the shared @cvgood/shared types.
"""

from __future__ import annotations

import base64
import os
from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from . import schemas
from .converters import fallback
from .converters.engines import tools as tools_info
from .converters.pandoc import run_pandoc
from .converters.tags import extract_tags
from .converters.text_to_markdown import text_to_markdown
from .parsers import parse as parse_document
from .pdf import PdfError, extract_pdf_text, generate_pdf, pdf_info
from .section_ops import apply_operations

app = FastAPI(title="CVgood Converter Service", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

TEXT_FORMATS = ("latex", "markdown", "html")
ALL_FORMATS = ("latex", "markdown", "html", "pdf")
_EXTENSIONS = {"latex": ".tex", "markdown": ".md", "html": ".html", "pdf": ".pdf"}


@app.get("/health")
def health():
    return {"status": "ok", "version": "1.0.0"}


@app.get("/tools", response_model=schemas.ToolsInfo)
def get_tools():
    return tools_info()


@app.post("/parse", response_model=schemas.ParseResult)
def parse_endpoint(req: schemas.ParseRequest):
    if req.format not in TEXT_FORMATS:
        raise HTTPException(status_code=422, detail="unsupported format: %s" % req.format)
    return parse_document(req.content, req.format)


@app.post("/sections/apply", response_model=schemas.ApplySectionsResult)
def sections_apply_endpoint(req: schemas.ApplySectionsRequest):
    if req.format not in TEXT_FORMATS:
        raise HTTPException(status_code=422, detail="unsupported format: %s" % req.format)
    return apply_operations(req.format, req.content, req.operations)


@app.post("/convert/to", response_model=schemas.ConversionResult)
def convert_to(req: schemas.ConversionRequest):
    frm = req.from_
    to = req.to
    if frm not in ALL_FORMATS or to not in ALL_FORMATS:
        raise HTTPException(
            status_code=422,
            detail="unsupported format: from=%r to=%r" % (frm, to),
        )
    if frm == "pdf":
        raise HTTPException(
            status_code=422,
            detail="PDF input is not convertible; extract text first",
        )
    if req.content is not None and not isinstance(req.content, str):
        raise HTTPException(status_code=422, detail="content must be a string")

    content = req.content or ""
    warnings = []
    if not content.strip():
        warnings.append("empty content")

    # `options.theme` mirrors the app theme ("dark" teal default / "light"
    # pistachio) so styled exports keep the app's exact colors and layout.
    theme = str((req.options or {}).get("theme") or "dark") if isinstance(req.options, dict) else "dark"
    # `options.print` = {"paperSize", "orientation", "pages"} — print-optimized
    # export (paper size/orientation + auto-scaled fonts to fit N pages).
    print_ = None
    if isinstance(req.options, dict) and isinstance(req.options.get("print"), dict):
        print_ = req.options["print"]

    if to == "pdf":
        try:
            pdf_bytes, pdf_warnings = generate_pdf(content, frm, theme=theme, print_=print_)
        except Exception as exc:
            raise HTTPException(
                status_code=422, detail="PDF conversion failed: %s" % exc
            )
        warnings.extend(pdf_warnings)
        return schemas.ConversionResult(
            format="pdf",
            base64=base64.b64encode(pdf_bytes).decode("ascii"),
            mime="application/pdf",
            filename=_suggest_filename(frm, to, req.filename),
            warnings=warnings,
        )

    try:
        text, convert_warnings = _text_convert(frm, to, content)
    except Exception as exc:
        raise HTTPException(status_code=422, detail="conversion failed: %s" % exc)
    warnings.extend(convert_warnings)

    # `options.standalone` wraps the fragment into a complete, styled document
    # so exported files keep the look and layout of the app (HTML: embedded
    # stylesheet; LaTeX: compilable preamble with a clean page layout).
    if req.options and req.options.get("standalone"):
        if to == "html":
            if frm == "html" and fallback.is_full_html_document(text):
                # Already a complete styled document (HTML template) — keep its
                # own CSS and only add the print page settings.
                text = fallback.inject_html_print_css(text, print_)
            else:
                text = fallback.wrap_document_html(text, theme=theme, print_=print_)
        elif to == "latex":
            text = fallback.wrap_document_latex(text, theme=theme, print_=print_)

    return schemas.ConversionResult(
        format=to,
        content=text,
        filename=_suggest_filename(frm, to, req.filename),
        warnings=warnings,
    )


def _text_convert(frm: str, to: str, content: str):
    """Convert between text formats; identity (from == to) passes through."""
    if frm == to:
        return content, []
    if tools_info().pandoc:
        try:
            return run_pandoc(content, frm, to), []
        except Exception as exc:
            return _fallback_convert(frm, to, content), [
                "pandoc failed (%s); using built-in fallback" % exc
            ]
    return _fallback_convert(frm, to, content), []


def _fallback_convert(frm: str, to: str, content: str) -> str:
    if frm == "markdown" and to == "latex":
        return fallback.markdown_to_latex(content)
    if frm == "markdown" and to == "html":
        return fallback.markdown_to_html(content)
    if frm == "html" and to == "markdown":
        return fallback.html_to_markdown(content)
    if frm == "html" and to == "latex":
        return fallback.html_to_latex(content)
    if frm == "latex" and to == "html":
        return fallback.latex_to_html(content)
    if frm == "latex" and to == "markdown":
        return fallback.latex_to_markdown(content)
    raise ValueError("no converter available for %s -> %s" % (frm, to))


def _suggest_filename(frm: str, to: str, original: Optional[str]) -> str:
    if original:
        base = os.path.splitext(original)[0] or "document"
    else:
        base = "document"
    return base + _EXTENSIONS[to]


@app.post("/extract-text", response_model=schemas.ExtractTextResult)
def extract_text_endpoint(req: schemas.ExtractTextRequest):
    try:
        text, warnings = extract_pdf_text(req.base64)
    except PdfError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    return schemas.ExtractTextResult(text=text, warnings=warnings)


@app.post("/pdf/info", response_model=schemas.PdfInfoResult)
def pdf_info_endpoint(req: schemas.PdfInfoRequest):
    try:
        pages, text_len = pdf_info(req.base64)
    except PdfError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    return schemas.PdfInfoResult(pages=pages, text_len=text_len, has_text=text_len > 0)


@app.post("/convert/tags", response_model=schemas.TagsResult)
def tags_endpoint(req: schemas.TagsRequest):
    """Auto-tag extracted text with its top meaningful keywords."""
    return schemas.TagsResult(tags=extract_tags(req.text, req.top_n))


@app.post("/convert/text-to-markdown", response_model=schemas.TextToMarkdownResult)
def text_to_markdown_endpoint(req: schemas.TextToMarkdownRequest):
    """Turn raw extracted text (PDF CVs) into markdown with heuristic headings."""
    content, warnings = text_to_markdown(req.text)
    return schemas.TextToMarkdownResult(content=content, warnings=warnings)
