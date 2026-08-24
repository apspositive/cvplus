"""Parser tests: markdown / latex / html nesting, preamble, stats, ids."""

from app.parsers import parse


def _ids(node):
    out = [node.id]
    for child in node.children:
        out.extend(_ids(child))
    return out


def test_markdown_nesting_and_stats():
    content = "# Title\nSome intro text.\n\n## Sub\n\n### Subsub\n\n# Second\n"
    result = parse(content, "markdown")
    root = result.nodes[0]
    assert root.kind == "root"
    assert root.level == 0
    assert root.title == "Document"
    assert root.startLine == 1
    assert root.endLine == 9
    assert len(root.children) == 2

    title, second = root.children
    assert title.kind == "h1"
    assert title.title == "Title"
    assert title.startLine == 1
    assert title.endLine == 7
    assert len(title.children) == 1

    sub = title.children[0]
    assert sub.kind == "h2"
    assert sub.title == "Sub"
    assert sub.startLine == 4
    assert sub.endLine == 7
    assert len(sub.children) == 1

    subsub = sub.children[0]
    assert subsub.kind == "h3"
    assert subsub.title == "Subsub"
    assert subsub.startLine == 6
    assert subsub.endLine == 7

    assert second.kind == "h1"
    assert second.title == "Second"
    assert second.startLine == 8
    assert second.endLine == 9

    assert result.stats.lines == 9
    assert result.stats.sections == 4
    assert result.stats.words == 7
    assert result.stats.chars == len(content)
    assert result.warnings == []


def test_markdown_setext():
    content = "Big Title\n=========\n\nSub Title\n----------"
    result = parse(content, "markdown")
    root = result.nodes[0]
    assert len(root.children) == 1
    big = root.children[0]
    assert big.kind == "h1"
    assert big.title == "Big Title"
    assert big.startLine == 1
    assert big.endLine == 5
    assert len(big.children) == 1
    sub = big.children[0]  # level 2 nests under the level 1 heading
    assert sub.kind == "h2"
    assert sub.title == "Sub Title"
    assert sub.startLine == 4
    assert sub.endLine == 5


def test_latex_nesting_and_title_commands():
    content = (
        "\\documentclass{article}\n"
        "\\usepackage{graphicx}\n"
        "\\begin{document}\n"
        "\n"
        "\\part{First}\n"
        "\\chapter{Chapter One}\n"
        "\\section{\\textbf{Intro}}\n"
        "\\subsection*{Starred}\n"
        "\\subsubsection{Deep}\n"
        "\\paragraph{Para}\n"
    )
    result = parse(content, "latex")
    root = result.nodes[0]

    assert len(root.children) == 2
    preamble, part = root.children
    assert preamble.kind == "preamble"
    assert preamble.level == 1
    assert preamble.title == "Preamble"
    assert preamble.startLine == 1
    assert preamble.endLine == 4

    assert part.kind == "part"
    assert part.title == "First"
    assert part.startLine == 5
    assert len(part.children) == 1

    chapter = part.children[0]
    assert chapter.kind == "chapter"
    assert chapter.title == "Chapter One"
    assert chapter.startLine == 6

    section = chapter.children[0]
    assert section.kind == "section"
    assert section.title == "Intro"  # \textbf stripped from the title
    assert section.startLine == 7

    subsection = section.children[0]
    assert subsection.kind == "subsection"
    assert subsection.title == "Starred"  # starred form parsed
    assert subsection.startLine == 8

    subsubsection = subsection.children[0]
    assert subsubsection.kind == "subsubsection"
    assert subsubsection.title == "Deep"
    assert subsubsection.startLine == 9

    paragraph = subsubsection.children[0]
    assert paragraph.kind == "paragraph"
    assert paragraph.title == "Para"
    assert paragraph.startLine == 10
    assert paragraph.endLine == 11

    assert result.stats.sections == 6
    assert result.warnings == []


def test_latex_cv_section_commands_parse():
    """Custom CV sectioning commands (awesome-cv style) become real nodes."""
    content = (
        "\\documentclass{article}\n"
        "\\begin{document}\n"
        "\\cvsection{Objective}\n"
        "text\n"
        "\\cvsubsection{Company}\n"
        "\\cvsubsubsection{Role}\n"
        "\\cvsection{Education}\n"
    )
    result = parse(content, "latex")
    root = result.nodes[0]
    # boilerplate before the first heading is the preamble
    assert root.children[0].kind == "preamble"
    objective = root.children[1]
    assert objective.kind == "cvsection"
    assert objective.title == "Objective"
    assert objective.level == 3
    assert len(objective.children) == 1
    company = objective.children[0]
    assert company.kind == "cvsubsection"
    assert company.title == "Company"
    assert company.level == 4
    assert len(company.children) == 1
    role = company.children[0]
    assert role.kind == "cvsubsubsection"
    assert role.title == "Role"
    education = root.children[2]
    assert education.kind == "cvsection"
    assert education.title == "Education"
    # 4 heading commands: cvsection x2, cvsubsection x1, cvsubsubsection x1
    assert result.stats.sections == 4
    assert result.warnings == []
    content = (
        "<!DOCTYPE html>\n"
        "<html>\n"
        "<head><title>T</title></head>\n"
        "<body>\n"
        "<h1>Main</h1>\n"
        "<p>Intro <strong>bold</strong></p>\n"
        '<script>var x = "<h2>fake</h2>";</script>\n'
        "<style>h3 { color: red }</style>\n"
        "<h2>Sub</h2>\n"
        "<h6>Deep</h6>\n"
        "</body>\n"
        "</html>\n"
    )
    result = parse(content, "html")
    root = result.nodes[0]

    assert len(root.children) == 2
    preamble, main = root.children
    assert preamble.kind == "preamble"
    assert preamble.startLine == 1
    assert preamble.endLine == 4

    assert main.kind == "h1"
    assert main.title == "Main"
    assert main.startLine == 5
    assert len(main.children) == 1

    sub = main.children[0]
    assert sub.kind == "h2"
    assert sub.title == "Sub"
    assert sub.startLine == 9
    assert len(sub.children) == 1

    deep = sub.children[0]
    assert deep.kind == "h6"
    assert deep.title == "Deep"
    assert deep.startLine == 10

    assert result.stats.sections == 3
    assert result.warnings == []


def test_no_headings_warning_and_preamble():
    result = parse("Just some text.\nMore text.", "markdown")
    root = result.nodes[0]
    assert len(root.children) == 1
    preamble = root.children[0]
    assert preamble.kind == "preamble"
    assert preamble.title == "Preamble"
    assert preamble.startLine == 1
    assert preamble.endLine == 2
    assert "no headings found" in result.warnings
    assert result.stats.sections == 0
    assert result.stats.words == 5


def test_empty_content():
    result = parse("", "markdown")
    root = result.nodes[0]
    assert root.children == []
    assert "no headings found" in result.warnings
    assert result.stats.lines == 1
    assert result.stats.words == 0
    assert result.stats.chars == 0


def test_preamble_absent_when_content_starts_with_heading():
    result = parse("# A\n", "markdown")
    root = result.nodes[0]
    assert len(root.children) == 1
    assert root.children[0].kind == "h1"


def test_deterministic_ids():
    content = "# A\n\n## B\n\n# C\n"
    r1 = parse(content, "markdown")
    r2 = parse(content, "markdown")
    assert _ids(r1.nodes[0]) == _ids(r2.nodes[0])
    # documented scheme: f"{level}:{startLine}:{slug(title)[:40]}"
    assert r1.nodes[0].id == "0:1:document"
    assert r1.nodes[0].children[0].id == "1:1:a"
    assert r1.nodes[0].children[0].children[0].id == "2:3:b"
    assert r1.nodes[0].children[1].id == "1:5:c"
