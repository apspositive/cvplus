# Conversion & PDF

The converter service translates between **Markdown, LaTeX, HTML and PDF** and
extracts text from PDFs.

## Conversion matrix (`POST /convert/to`)

`from`/`to` ∈ `latex | markdown | html | pdf`.

| From \ To | markdown | latex | html | pdf |
| --- | --- | --- | --- | --- |
| **markdown** | — | pandoc / built-in | pandoc / python-markdown | pandoc+engine / reportlab |
| **latex** | pandoc / latex→html→html2text | — | pandoc / built-in | pandoc+pdflatex / html→pdf |
| **html** | pandoc / html2text | pandoc / built-in | — | pandoc+engine / weasyprint / reportlab |
| **pdf** | not supported (extract text first) | same | same | — |

> PDF input is **not** directly convertible — you must call
> `POST /extract-text` first (the import flow does this automatically).

### Engine priority

1. **pandoc** — used when installed (`pandoc -f X -t Y`). Best fidelity.
2. **Pure-Python fallbacks** — always available:
   - markdown→html via the `markdown` library,
   - html→markdown via `html2text`,
   - markdown→latex and html→latex via built-in writers,
   - latex→html via a built-in reader (sections, bold/italic/emph, verbatim,
     itemize/enumerate, includegraphics, href, paragraphs, `\\`),
   - latex→markdown = latex→html then html2text.
   
   Fallbacks cover at least: headings (all levels), bold/italic, inline code,
   fenced and indented code blocks, links, images, ordered/unordered lists,
   paragraphs and horizontal rules. LaTeX specials (`& % $ # _ { } ~ ^ \`) are
   escaped on output.

### PDF generation

Priority for producing a PDF:

1. **pandoc** with the best available engine:
   `--pdf-engine=xelatex` → `--pdf-engine=pdflatex` → `--pdf-engine=weasyprint`.
2. **weasyprint** (HTML→PDF) if importable — the HTML is wrapped in the same
   styled document used for HTML exports (`wrap_document_html`), so the PDF
   keeps headings, colors, code blocks and tables.
3. **reportlab** — the always-works fallback. It now **renders the document
   structure** (headings, paragraphs, ordered/unordered lists incl. nesting,
   code blocks, blockquotes, horizontal rules, tables, bold/italic/links) with
   a real page layout (margins, accent-colored headings, page numbers) instead
   of flattened plain text.

To get good-looking PDFs locally:

```bash
brew install pandoc
brew install --cask basictex      # then: tlmgr install collection-latexrecommended
```

`GET /tools` reports what is available on the machine
(`pandoc`, `pdflatex`, `xelatex`, `weasyprint`, `reportlab`, `pypdf`).

## Styled exports (HTML / LaTeX / PDF)

Plain fragment conversions are fine for embedding, but **exported files keep
what the user sees**: the app's own colors, fonts, radii, paddings and header
chrome. Pass `options: { "standalone": true, "theme": ... }` to `/convert/to`
and the converter returns a complete document. The theme follows the
**preview skin** (see [Export styling follows the preview skin](#export-styling-follows-the-preview-skin)):

| `theme` | Palette |
| --- | --- |
| `dark` | navy dark (`#071426` page, `#e8f1fb` ink, `#6cb6ff` accent) |
| `light` | blue-tinted light (`#f2f7fd` page, `#10243d` ink, `#1b63b8` accent) |
| `paper` | **white page** (`#ffffff`), `#1f2937` ink, `#1b63b8` accent |
| `color-paper` | **white page** (`#ffffff`), `#1f2937` ink, **keeps the light theme's blue `#1b63b8` accent** (links/headings/blockquote) |
| `sepia` | `#f4ecd8` page, `#5b4636` ink, `#9a6b1f` accent |

- **markdown → html** — wrapped in `<!doctype html>` with an embedded
  stylesheet built from the palette (background, text, accent, borders,
  code colors, the app font stack and radii), plus the app's **header chrome**
  (vector logo SVG tinted with the accent + "CVgood / Document workspace"
  wordmark) and the app's content width/padding.
- **markdown → latex** — wrapped in `\documentclass{article}` with a
  theme-aware preamble: the page and text colors (`\pagecolor`, `\color`),
  accent-colored section titles (`titlesec`) and colored links follow the
  chosen theme.
- **markdown → pdf** — the reportlab renderer uses the palette for the
  page background, text, headings, code blocks and tables.

The project export endpoint (`GET/POST /api/projects/:id/export`) requests
`standalone` and forwards `?theme=` — the web client sends the **preview skin**
(white "paper" by default), and the editor's **Export view** uses the same
theme, so what you preview is what you export.

## Export styling follows the preview skin

The preview toolbar's style dropdown (Paper / Follow app theme / Sepia /
Dark) now drives **exports** as well as the preview:

| Preview skin | Export palette |
| --- | --- |
| **Paper** (default) | white `#ffffff` page, `#1f2937` ink — a printed document |
| Color paper | white page + **the document's colors kept** (blue `#1b63b8` accent; in the preview the heading/link/code colors are *not* overridden) |
| Sepia | `#f4ecd8` page, `#5b4636` ink |
| Dark | navy dark |
| Follow app theme | blue-tinted light / navy dark app theme |

The converter gained `paper`, `sepia` and `color-paper` palettes (`_DOC_THEMES`,
`_LATEX_PREAMBLE`, `_PDF_THEMES` in `app/pdf.py`) mirroring the preview skins
in `apps/web/src/previewSkin.ts`; `exportTheme()` maps the current skin to the
converter theme, and `buildExportOptions` forwards it.

## Print-optimized export

The export menu has a **"Print optimized"** checkbox with an options popover:
paper size (A4 default, A5, Letter, Legal), orientation (portrait/landscape)
and a target page count (1–4). When enabled the export carries
`?print=true&paper=…&orientation=…&pages=…` and the layout auto-adjusts to
fit that page count:

- **HTML** — `@page{size:A4 portrait;margin:12mm}` sizes the printed page;
  fonts scale through a `--doc-scale` root factor (e.g. 0.78 for 1 page,
  0.9 for 2), headings follow via `rem`, and `page-break` rules keep images,
  tables and code blocks intact. `print-color-adjust:exact` keeps the theme
  colors when printing.
- **LaTeX** — the base font size and geometry margin are picked from the page
  count (9pt/1.4cm for 1 page, 10pt/1.8cm for 2, …) and the paper/orientation
  are set in `\documentclass` / `\geometry`.
- **PDF** — reportlab selects the exact page size/orientation (verified in
  tests: A5 landscape = 595×420pt, A4 landscape = 842×595pt) and scales the
  base font sizes with tighter margins to fit.

Page fitting is approximate (a true "exactly N pages" guarantee needs a
measure-and-reflow loop); the presets are tuned so typical documents land on
the requested count.

## PDF text extraction (`POST /extract-text`)

Accepts `{ "base64": "<pdf bytes>", "filename": "doc.pdf" }`, decodes and
extracts the text. **`pdfminer.six`** is the primary engine (it preserves word
spacing and line structure far better than `pypdf` for compressed/layout-heavy
PDFs — typical CVs), with **pypdf** as an automatic fallback. Returns
`{ "text", "warnings" }`. Empty extraction produces a warning rather than an
error.

## From raw text to structured markdown (`POST /convert/text-to-markdown`)

Extracted PDF text is plain prose — not markdown. To make imported CVs
navigable, the converter can turn raw text into markdown with **heuristic
headings**: `{ "text": "..." }` → `{ "content", "warnings" }`.

Heuristics:

- the first non-empty line becomes the document title (`# `),
- standalone, heading-like lines (short, not ending in sentence punctuation,
  mostly title-case, surrounded by blank lines) become `## ` sections
  (Objective, Summary, Work Experience, Education, ...),
- headings promoted **while a major CV section is open** become `### ` children
  of it — job/company entries nest under Work Experience instead of polluting
  the top level (verified by `scripts/verify_cv_import.py` and
  `tests/test_pdf_import.py::test_cv_job_entries_nest_under_their_section`),
- single-word headings must be known section words (keeps stray city names
  out), date ranges / page footers are excluded,
- hyphenated line breaks from PDF layout are joined (`perfor-` + `mance` →
  `performance`),
- a warning is emitted when no section headings are found.

The import flow uses this automatically for PDFs: extract → structure → store
as markdown (or convert onwards to LaTeX/HTML). The result is a real section
tree in the Explorer — and every heading is editable/renameable/deletable in
the UI afterwards.

## Automatic tagging (`POST /convert/tags`)

`{ "text": "...", "top_n": 8 }` → `{ "tags": ["developer", "prague", ...] }`.

A lightweight, deterministic keyword extractor (`app/converters/tags.py`):

- tokens must be ≥ 3 letters (A–Z or Cyrillic) — digits/punctuation can never
  leak in (years, emails, phone numbers),
- stopwords and **CV scaffolding words** (section headings like "experience",
  filler like "years"/"current") are filtered — tags describe the person, not
  the layout,
- ties break alphabetically, so the output is stable across runs.

The import route calls this automatically and merges the keywords into
`project.meta.tags` (fail-safe: converter outage ⇒ `[]`, never a failed
import). Tags are shown on catalogue cards/rows and matched by the catalogue
search box; they feed the HR searchable index of published CVs.

## Verification script

`scripts/verify_cv_import.py` runs the whole pipeline against the sample CV
(`Examples/CV_Arseny_Sigarev_FullStack_2026.pdf`) and asserts:

1. the parsed section tree contains the real CV sections with job entries
   nested under Work Experience,
2. **every extracted word survives** into the `.md` (text retention),
3. `md → html` keeps 100% of the unique words (visual parity at the text
   level) and real `<h1>/<h2>` headings,
4. `html → markdown` round-trip drops no words and keeps heading structure,
5. `md → latex` keeps all words and emits `\section`/`\subsection` commands,
6. auto-tags are non-empty, lowercase and meaningful.

```bash
services/converter/.venv/bin/python scripts/verify_cv_import.py
```

Exits 0 when all checks pass — safe to run in CI.

## Where conversion happens in the product

- **Preview** — the editor's Preview tab converts Markdown/LaTeX → HTML and
  renders it in a sandboxed iframe.
- **Import** — uploading a PDF extracts text, then optionally converts it to
  your target format (Markdown by default).
- **Export** — the Export menu in the workspace and catalogue downloads the
  main file converted to PDF/Markdown/LaTeX/HTML, or the whole project as ZIP.

## Quality notes

- Round-tripping is lossy by nature (e.g. LaTeX ↔ Markdown). Prefer pandoc
  when fidelity matters.
- The fallback converters are intentionally pragmatic — they cover the common
  document constructs, not the full LaTeX/HTML feature set.
- Conversion failures return HTTP 422 with a readable `detail`; the UI shows
  the message in a toast.
