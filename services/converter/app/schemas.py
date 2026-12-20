"""Pydantic v2 models mirroring the shared @cvgood/shared TypeScript types.

Keep the JSON keys identical to the TS interfaces in
`packages/shared/src/index.ts` (camelCase where the TS types use it:
filePath, startLine, endLine, parentId, afterId, base64, ...).
"""

from __future__ import annotations

from typing import Annotated, Any, Dict, List, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field

DocFormat = Literal["latex", "markdown", "html", "pdf"]

SectionKind = Literal[
    "root",
    "preamble",
    "part",
    "chapter",
    "section",
    "subsection",
    "subsubsection",
    "paragraph",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
]


class ProjectStats(BaseModel):
    words: int
    chars: int
    lines: int
    sections: int


class SectionNode(BaseModel):
    """One node of the parsed document outline (section / subsection / ...)."""

    id: str
    kind: SectionKind
    title: str
    level: int
    filePath: str
    startLine: int
    endLine: int
    children: List["SectionNode"] = Field(default_factory=list)


class ParseResult(BaseModel):
    format: DocFormat
    nodes: List[SectionNode]
    stats: ProjectStats
    warnings: List[str] = Field(default_factory=list)


class ParseRequest(BaseModel):
    format: DocFormat
    content: str


class InsertOperation(BaseModel):
    op: Literal["insert"] = "insert"
    title: str
    level: Optional[int] = None
    parentId: Optional[str] = None
    afterId: Optional[str] = None


class RenameOperation(BaseModel):
    op: Literal["rename"] = "rename"
    id: str
    title: str


class DeleteOperation(BaseModel):
    op: Literal["delete"] = "delete"
    id: str


SectionOperation = Annotated[
    Union[InsertOperation, RenameOperation, DeleteOperation],
    Field(discriminator="op"),
]


class ApplySectionsRequest(BaseModel):
    format: DocFormat
    content: str
    operations: List[SectionOperation] = Field(default_factory=list)


class ApplySectionsResult(BaseModel):
    content: str
    warnings: List[str] = Field(default_factory=list)


class ConversionRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    from_: DocFormat = Field(alias="from")
    to: DocFormat
    content: Optional[str] = None
    base64: Optional[str] = None
    filename: Optional[str] = None
    options: Optional[Dict[str, Any]] = None


class ConversionResult(BaseModel):
    format: DocFormat
    content: Optional[str] = None
    base64: Optional[str] = None
    mime: Optional[str] = None
    filename: Optional[str] = None
    warnings: List[str] = Field(default_factory=list)


class ExtractTextRequest(BaseModel):
    base64: str
    filename: Optional[str] = None


class ExtractTextResult(BaseModel):
    text: str
    warnings: List[str] = Field(default_factory=list)


class PdfInfoRequest(BaseModel):
    base64: str


class PdfInfoResult(BaseModel):
    """Rendered page count and extractable text length of a PDF."""

    pages: int = 0
    text_len: int = 0
    has_text: bool = False


class ToolsInfo(BaseModel):
    pandoc: Optional[str] = None
    pdflatex: Optional[str] = None
    xelatex: Optional[str] = None
    weasyprint: bool = False
    reportlab: bool = False
    pypdf: bool = False
    pdfminer: bool = False


class TextToMarkdownRequest(BaseModel):
    text: str


class TextToMarkdownResult(BaseModel):
    content: str
    warnings: List[str] = Field(default_factory=list)


class TagsRequest(BaseModel):
    text: str
    top_n: int = Field(default=8, ge=0, le=30)


class TagsResult(BaseModel):
    tags: List[str] = Field(default_factory=list)


# Resolve the self-referential SectionNode forward reference eagerly.
SectionNode.model_rebuild()
