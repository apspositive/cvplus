# CVgood Converter Service

Python FastAPI service for the CVgood monorepo: document structure parsing,
section operations, format conversion and PDF text extraction.

## Run

```sh
.venv/bin/uvicorn app.main:app --reload --port 8000
```

(or `scripts/run-converter.sh` from the repo root).

## Tests

```sh
.venv/bin/python -m pytest -q
```

## Endpoints

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/health` | `{ "status": "ok", "version": "1.0.0" }` |
| GET | `/tools` | installed conversion engines (`ToolsInfo`) |
| POST | `/parse` | `{ format, content }` → nested outline + stats |
| POST | `/sections/apply` | sequential insert / rename / delete operations |
| POST | `/convert/to` | `from`/`to` ∈ `latex \| markdown \| html \| pdf` |
| POST | `/extract-text` | base64 PDF → extracted text (`pypdf`) |

All request/response JSON mirrors the shared types in
`packages/shared/src/index.ts` (`@cvgood/shared`).

## Engines

- **pandoc** (if installed) is the preferred engine for text conversions and
  for PDF output (PDF engines chosen in order: `xelatex` > `pdflatex` >
  `weasyprint`).
- **weasyprint** (if installed) is used for HTML → PDF.
- **Built-in pure-Python fallbacks** cover every conversion path, so the
  service works without pandoc/TeX:
  - `markdown_to_latex`, `latex_to_html`, `html_to_latex` (custom)
  - `python-markdown` for markdown → html
  - `html2text` for html → markdown (and latex → markdown via html)
  - `reportlab`-based PDF fallback that always produces a valid PDF
- PDF text extraction uses `pypdf`.
