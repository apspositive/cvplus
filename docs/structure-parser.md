# Structure parser & section operations

Every document is parsed into a **nested outline** — the "files/folders
structure" shown in the Explorer panel. Folders are sections; leaves are
subsections; the editor jumps to a section when you click it.

## Parse rules (`POST /parse`)

Input: `{ "format": "markdown" | "latex" | "html", "content": "..." }`

### Markdown
- ATX headings `#` … `######` → levels 1…6.
- Setext headings: text underlined with `===` → level 1, `---` → level 2.

### LaTeX
- `\part` → 1, `\chapter` → 2, `\section` → 3, `\subsection` → 4,
  `\subsubsection` → 5, `\paragraph` → 6.
- Starred forms (`\section*{}`) are included.
- The title is the first `{...}` group; inline commands are stripped
  (`\textbf{X}` → `X`).

### HTML
- `<h1>` … `<h6>` → levels 1…6. Content inside `<script>`/`<style>` is ignored.

### Common behaviour
- Non-empty content **before the first heading** becomes a synthetic
  **Preamble** node (kind `preamble`, level 1).
- The result is a single `root` node (level 0) whose `children` are the
  top-level headings.
- `startLine`/`endLine` are **1-based, inclusive**. A heading's `endLine` is
  the line before the next heading at the same-or-lower level (or the last
  line for the final heading).
- **Deterministic ids**: `{level}:{startLine}:{slug(title)[:40]}` — stable as
  long as the text position doesn't change, so the UI can reference sections
  across requests (rename keeps the id because it doesn't move lines).
- `stats`: `words`, `chars`, `lines`, `sections` (heading count).
- `warnings`: e.g. `"no headings found"`.

Example result:

```json
{
  "format": "markdown",
  "stats": { "words": 120, "chars": 640, "lines": 14, "sections": 3 },
  "warnings": [],
  "nodes": [
    {
      "id": "0:1:root",
      "kind": "root", "title": "Document", "level": 0,
      "filePath": "main.md", "startLine": 1, "endLine": 14,
      "children": [
        {
          "id": "1:3:introduction", "kind": "h1", "title": "Introduction",
          "level": 1, "filePath": "main.md", "startLine": 3, "endLine": 6,
          "children": []
        }
      ]
    }
  ]
}
```

## Section operations (`POST /sections/apply`)

The UI can **create, rename and delete sections** without touching the text
by hand. Operations are applied sequentially to the evolving content:

### insert
```json
{ "op": "insert", "title": "Experience", "parentId": null, "afterId": null }
```
- Produces the heading markup for the format: `\section{Experience}` /
  `# Experience` / `<h1>Experience</h1>`, prefixed with a blank line.
- Position: after the node referenced by `afterId`; otherwise after the last
  direct child of `parentId` (or at the parent's start when it has no
  children); otherwise appended at the end of the document.
- Level: defaults to `parent.level + 1` when `parentId` is given, else 1.
  Requested levels deeper than `parent+1` are clamped (with a warning).
- LaTeX level mapping: 1=`\part` … 6=`\paragraph`; HTML `h{n}`; Markdown `n`
  hashes.

### rename
```json
{ "op": "rename", "id": "3:9:old-title", "title": "New Title" }
```
- Replaces the title inside the heading markup (`\section{Old}` →
  `\section{New}`). For setext headings the underline is re-typed to match.

### delete
```json
{ "op": "delete", "id": "3:9:old-title" }
```
- Removes lines `startLine..endLine` (inclusive) plus one immediately
  preceding blank line to keep the document tidy. Deleting the Preamble
  removes only its content lines.

Unknown ids are skipped with a warning. The response is
`{ "content": "...", "warnings": [...] }`; the API then re-parses and returns
the fresh structure so the tree updates immediately.

## API endpoints

- `GET /api/projects/:id/structure` → `ParseResult`
- `POST /api/projects/:id/structure/sections` with
  `{ "operations": [...] }` → `{ "content", "structure" }`

Both live on the Node API and are proxied to the converter service.
