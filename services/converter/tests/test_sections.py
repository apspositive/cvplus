"""Section operation tests: insert / rename / delete / warnings / sequential."""

from app import schemas
from app.parsers import parse
from app.section_ops import apply_operations


def _find_by_title(node, title):
    if node.title == title:
        return node
    for child in node.children:
        found = _find_by_title(child, title)
        if found is not None:
            return found
    return None


def _root(format, content):
    return parse(content, format).nodes[0]


def test_insert_after():
    content = "# A\n\n## B\n\n# C\n"
    b = _find_by_title(_root("markdown", content), "B")
    result = apply_operations(
        "markdown",
        content,
        [schemas.InsertOperation(title="New", afterId=b.id, level=2)],
    )
    lines = result.content.split("\n")
    assert lines[4] == ""  # blank line before the inserted heading
    assert lines[5] == "## New"
    assert result.warnings == []


def test_insert_parent_default_level():
    content = "# P\n\ntext\n"
    p = _find_by_title(_root("markdown", content), "P")
    result = apply_operations(
        "markdown", content, [schemas.InsertOperation(title="Child", parentId=p.id)]
    )
    lines = result.content.split("\n")
    assert lines[2] == "## Child"  # right after the parent heading line
    assert result.warnings == []


def test_insert_parent_level_clamped():
    content = "# P\n\ntext\n"
    p = _find_by_title(_root("markdown", content), "P")
    result = apply_operations(
        "markdown",
        content,
        [schemas.InsertOperation(title="Child", parentId=p.id, level=5)],
    )
    assert "## Child" in result.content
    assert any("clamped" in w for w in result.warnings)


def test_insert_append_at_end():
    content = "# A\n"
    result = apply_operations(
        "markdown", content, [schemas.InsertOperation(title="End")]
    )
    assert result.content.endswith("# End\n")
    assert result.warnings == []


def test_insert_latex_level_commands():
    content = "\\part{First}\n"
    r2 = apply_operations(
        "latex", content, [schemas.InsertOperation(title="Second", level=2)]
    )
    assert "\\chapter{Second}" in r2.content
    r3 = apply_operations(
        "latex", content, [schemas.InsertOperation(title="Sec", level=3)]
    )
    assert "\\section{Sec}" in r3.content


def test_insert_html():
    content = "<h1>A</h1>\n"
    result = apply_operations(
        "html", content, [schemas.InsertOperation(title="B", level=2)]
    )
    assert "<h2>B</h2>" in result.content


def test_rename_latex():
    content = "\\section{Old}\n"
    sec = _find_by_title(_root("latex", content), "Old")
    result = apply_operations(
        "latex", content, [schemas.RenameOperation(id=sec.id, title="New")]
    )
    assert "\\section{New}" in result.content
    assert "Old" not in result.content
    assert result.warnings == []


def test_rename_latex_preserves_trailing_comment():
    content = "\\section{Old} % keep this comment\n"
    sec = _find_by_title(_root("latex", content), "Old")
    result = apply_operations(
        "latex", content, [schemas.RenameOperation(id=sec.id, title="New")]
    )
    assert result.content == "\\section{New} % keep this comment\n"
    assert result.warnings == []


def test_apply_operations_accepts_plain_dicts():
    # Defensive: callers may pass raw JSON-shaped dicts (not pydantic models).
    result = apply_operations(
        "markdown",
        "# A\n",
        [{"op": "insert", "title": "X"}, {"op": "unknown-op", "id": "1"}],
    )
    assert "# X" in result.content
    assert any("unknown operation" in w for w in result.warnings)


def test_rename_markdown_setext():
    content = "Big\n===\n"
    big = _find_by_title(_root("markdown", content), "Big")
    result = apply_operations(
        "markdown", content, [schemas.RenameOperation(id=big.id, title="Huge")]
    )
    assert "Huge\n====" in result.content  # underline grows to match


def test_rename_markdown_atx():
    content = "## Old\n"
    h = _find_by_title(_root("markdown", content), "Old")
    result = apply_operations(
        "markdown", content, [schemas.RenameOperation(id=h.id, title="New")]
    )
    assert "## New" in result.content


def test_rename_html():
    content = '<h1 class="x">Old</h1>\n'
    h = _find_by_title(_root("html", content), "Old")
    result = apply_operations(
        "html", content, [schemas.RenameOperation(id=h.id, title="New")]
    )
    assert '<h1 class="x">New</h1>' in result.content


def test_delete_with_blank_line_tidy():
    content = "# A\n\n## B\n\n# C\n"
    b = _find_by_title(_root("markdown", content), "B")
    result = apply_operations(
        "markdown", content, [schemas.DeleteOperation(id=b.id)]
    )
    # B's endLine covers its trailing blank; the preceding blank is tidied too
    assert result.content == "# A\n# C\n"
    assert result.warnings == []


def test_delete_preamble_only_content_lines():
    content = "intro\n\n# A\n"
    pre = _find_by_title(_root("markdown", content), "Preamble")
    result = apply_operations(
        "markdown", content, [schemas.DeleteOperation(id=pre.id)]
    )
    assert result.content == "# A\n"


def test_unknown_id_warning():
    content = "# A\n"
    result = apply_operations(
        "markdown",
        content,
        [schemas.InsertOperation(title="X", afterId="9:9:nope")],
    )
    assert result.content == "# A\n"
    assert result.warnings == ["unknown id: 9:9:nope"]


def test_sequential_operations():
    content = "# A\n\n## B\n\n# C\n"
    root = _root("markdown", content)
    a = _find_by_title(root, "A")
    b = _find_by_title(root, "B")
    result = apply_operations(
        "markdown",
        content,
        [
            schemas.InsertOperation(title="X", afterId=b.id, level=2),
            schemas.RenameOperation(id=a.id, title="Alpha"),
        ],
    )
    assert "## X" in result.content
    assert "# Alpha" in result.content
    assert result.warnings == []
