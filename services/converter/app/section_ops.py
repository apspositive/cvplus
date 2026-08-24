"""Section operations applied sequentially against the evolving content.

Operations reference nodes by their deterministic id. Because ids embed
line numbers, each operation re-parses the *current* content to locate the
node by id (a helper that re-parses and finds the matching id).
"""

from __future__ import annotations

import re
from typing import List, Optional, Union

from . import schemas
from .converters.fallback import extract_braced_at
from .parsers import parse


class _Ops:
    """Normalized access to operation fields (works for both pydantic models
    and plain dicts — e.g. direct calls from tests)."""

    def __init__(self, op: Union[schemas.SectionOperation, dict]):
        self._op = op

    def _get(self, name: str):
        if isinstance(self._op, dict):
            return self._op.get(name)
        return getattr(self._op, name, None)

    @property
    def op(self) -> str:
        return self._get("op") or ""

    @property
    def title(self) -> Optional[str]:
        return self._get("title")

    @property
    def level(self) -> Optional[int]:
        return self._get("level")

    @property
    def parentId(self) -> Optional[str]:
        return self._get("parentId")

    @property
    def afterId(self) -> Optional[str]:
        return self._get("afterId")

    @property
    def id(self) -> Optional[str]:
        return self._get("id")

_LATEX_LEVEL_CMDS = {
    1: "part",
    2: "chapter",
    3: "section",
    4: "subsection",
    5: "subsubsection",
    6: "paragraph",
}
_LATEX_HEADING_RE = re.compile(
    r"^(\s*\\(?:part|chapter|section|subsection|subsubsection|paragraph|cvsection|cvsubsection|cvsubsubsection)\*?)\s*(\{.*)$"
)
_MD_ATX_RE = re.compile(r"^(\s*#{1,6}[ \t]+)(.*?)[ \t]*#*[ \t]*$")


def apply_operations(
    format: str, content: str, operations: List[schemas.SectionOperation]
) -> schemas.ApplySectionsResult:
    """Apply `operations` sequentially and return the new content + warnings."""
    if format not in ("markdown", "latex", "html"):
        raise ValueError("unsupported format: %s" % format)
    warnings: List[str] = []
    current = content
    for raw_op in operations:
        op = _Ops(raw_op)
        if op.op == "insert":
            current = _insert(format, current, op, warnings)
        elif op.op == "rename":
            current = _rename(format, current, op, warnings)
        elif op.op == "delete":
            current = _delete(format, current, op, warnings)
        else:
            warnings.append("unknown operation: %r" % (op.op,))
    return schemas.ApplySectionsResult(content=current, warnings=warnings)


def _find_node(node: schemas.SectionNode, node_id: str) -> Optional[schemas.SectionNode]:
    """Locate a node by its deterministic id within the current parse tree."""
    if node.id == node_id:
        return node
    for child in node.children:
        found = _find_node(child, node_id)
        if found is not None:
            return found
    return None


def _build_heading(format: str, level: int, title: str) -> str:
    if format == "markdown":
        return "#" * level + " " + title
    if format == "latex":
        return "\\" + _LATEX_LEVEL_CMDS[level] + "{" + title + "}"
    return "<h%d>%s</h%d>" % (level, title, level)


def _insert(format: str, content: str, op, warnings: List[str]) -> str:
    root = parse(content, format).nodes[0]
    lines = content.split("\n") if content else []

    insert_pos = len(lines)
    parent_level = None

    if op.afterId:
        node = _find_node(root, op.afterId)
        if node is None:
            warnings.append("unknown id: %s" % op.afterId)
            return content
        insert_pos = node.endLine
    elif op.parentId:
        parent = _find_node(root, op.parentId)
        if parent is None:
            warnings.append("unknown id: %s" % op.parentId)
            return content
        parent_level = parent.level
        if parent.children:
            insert_pos = parent.children[-1].endLine
        else:
            insert_pos = parent.startLine

    level = op.level
    if parent_level is not None:
        cap = min(parent_level + 1, 6)
        if level is None:
            level = cap
        elif level > cap:
            warnings.append("level %d clamped to %d" % (level, cap))
            level = cap
    elif level is None:
        level = 1

    if level < 1:
        warnings.append("level %d clamped to 1" % level)
        level = 1
    if level > 6:
        warnings.append("level %d clamped to 6" % level)
        level = 6

    heading = _build_heading(format, level, op.title)
    ins = ("\n" + heading + "\n").split("\n")
    new_lines = lines[:insert_pos] + ins + lines[insert_pos:]
    return "\n".join(new_lines)


def _rename(format: str, content: str, op, warnings: List[str]) -> str:
    root = parse(content, format).nodes[0]
    node = _find_node(root, op.id)
    if node is None:
        warnings.append("unknown id: %s" % op.id)
        return content
    if node.kind == "root":
        warnings.append("cannot rename the root node")
        return content
    if node.kind == "preamble":
        warnings.append("cannot rename the preamble node")
        return content

    lines = content.split("\n")
    idx = node.startLine - 1
    line = lines[idx] if idx < len(lines) else ""

    if format == "latex":
        m = _LATEX_HEADING_RE.match(line)
        if m:
            brace = line.find("{", m.end(1) - 1)
            if brace != -1:
                _, end = extract_braced_at(line, brace)
                lines[idx] = line[:brace] + "{" + op.title + "}" + line[end + 1 :]
            else:
                lines[idx] = m.group(1) + "{" + op.title + "}"
            return "\n".join(lines)
    elif format == "markdown":
        m = _MD_ATX_RE.match(line)
        if m:
            lines[idx] = m.group(1) + op.title
            return "\n".join(lines)
        # setext heading: rewrite the text line and its underline
        underline = lines[idx + 1] if idx + 1 < len(lines) else ""
        indent = line[: len(line) - len(line.lstrip())]
        if re.match(r"^=+[ \t]*$", underline):
            lines[idx] = indent + op.title
            lines[idx + 1] = "=" * max(1, len(op.title))
            return "\n".join(lines)
        if re.match(r"^-{3,}[ \t]*$", underline):
            lines[idx] = indent + op.title
            lines[idx + 1] = "-" * max(1, len(op.title))
            return "\n".join(lines)
    elif format == "html":
        m = re.match(r"^(<h[1-6][^>]*>)(.*)(</h[1-6]>)$", line)
        if m:
            lines[idx] = m.group(1) + op.title + m.group(3)
            return "\n".join(lines)

    warnings.append("could not locate heading markup for id %s" % op.id)
    return content


def _delete(format: str, content: str, op, warnings: List[str]) -> str:
    root = parse(content, format).nodes[0]
    node = _find_node(root, op.id)
    if node is None:
        warnings.append("unknown id: %s" % op.id)
        return content
    if node.kind == "root":
        warnings.append("cannot delete the root node")
        return content

    lines = content.split("\n") if content else []
    start = node.startLine - 1
    end = node.endLine  # exclusive 0-based index
    if node.kind == "preamble":
        # deleting the preamble removes only its content lines
        del lines[start:end]
    else:
        # tidy: also remove one immediately preceding blank line if present
        if start > 0 and not lines[start - 1].strip():
            start -= 1
        del lines[start:end]
    return "\n".join(lines)
