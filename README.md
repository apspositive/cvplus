# CVgood

An Overleaf-like **document workspace** you run locally: create, import, edit,
convert, export and analyze documents in **PDF, HTML, LaTeX and Markdown**.

### CV workflow

1. **Import CV** in the catalogue to start a new document, or use the same action in an open workspace. Editable formats are Markdown, HTML and LaTeX; a text-based PDF is converted to editable Markdown and its original is kept separately. Scanned PDFs require OCR before import. DOCX is not supported.
2. **Find a template** by name or style. Preview your own content in it, then apply. The original source is preserved, and restoring a primary snapshot in **History** also restores the CV's active format.
3. **Translate CV** or **Fit to pages** with a configured AI provider. These two actions send the open file to your selected provider when you choose **Generate draft**. Compare the preview with the original, then choose **Save as new version**. Provide accurate source details rather than asking AI to invent material.
4. **Fit to pages** also offers **Use tighter PDF layout** without rewriting the text. The suggested length is verified with the server PDF renderer when possible. A missed target is shown explicitly; desktop Chromium export can paginate differently, so check the final PDF.
5. Use **Export** to preview or download the active CV as PDF, HTML, Markdown or LaTeX, or archive the whole project as ZIP.

- 📂 **Structured editing** — documents are parsed into a section tree
  (files/folders-style) where you can create, rename and delete sections.
- 🔄 **Convert anything** — import/export between PDF, HTML, LaTeX and Markdown.
- ☁️ **Catalogue + archive + cloud** — manage many documents, archive them,
  export ZIPs, push to cloud storage (local folder or any S3-compatible store).
- 🤖 **AI assistant** — the full Interview Assistant provider set and grouped
  Model & AI interface: DeepSeek, **Google Gemini API**, **Browser (Gemini web —
  Google online, no API key)**, OpenAI, Anthropic, OpenRouter, Groq, Mistral,
  xAI Grok, Ollama, LM Studio, custom OpenAI-compatible, plus offline internal —
  matching model lists, suggested-model menus, key links, evidence-preserving
  prompts, a custom system prompt, and a Test connection button.
- 🧩 **CV templates & multi-document workspace** — 25 pre-installed,
  print-ready **HTML/CSS** templates with genuinely different layouts and
  styling: AltaCV sidebar with skill dots, Hipster vertical color band, Frigeri
  editorial masthead, TwentySeconds timeline, Pastel split, Statement high
  contrast, Portfolio grid, Impact metrics, Jake's Resume, Awesome-CV, ModernCV,
  Deedy Resume, Swiss two-column, Europass, Harvard, Executive, Academic,
  Software Engineer, Classic/Modern/Minimal/Creative and modern/clean cover
  letters — stored in the `Templates/` folder with per-template colours and AI
  prompt hints. Styled
  HTML and PDF exports keep the template look (the desktop app prints the exact
  HTML export with Chromium so PDF matches HTML); new projects default to
  styled HTML; AI **Apply template** tool; open up to **4 documents at once**
  in tabs (all open documents are attached to AI requests).
- ⭐ **Folders, previews, quick select & file operations** — the catalogue
  works like a file system with **visual previews of every template and every
  document** (scaled page thumbnails, click for a full-size preview):
  **Templates** and **Trash** are folders, imports land in an **Imported**
  folder (import a folder tree to preserve its structure), and you can create,
  rename and delete nested folders. Star documents to add them to
  the **Quick select** menu; right-click any document (catalogue, tabs or quick
  select) for **Use for AI**, rename, copy/paste, move to folder, share link,
  export, archive and **delete → Trash** (with restore / delete forever).
- 🖥️ **Desktop app** — Electron packaging with the same distribution matrix
  as Interview Assistant: macOS `.dmg`/`.zip`, Windows NSIS `.exe`, Linux
  `.deb`/`.tar.gz` (see [docs/desktop-packaging.md](docs/desktop-packaging.md)).
- 🔐 **Accounts & privacy** — candidate/HR/admin roles, private-by-default
  projects, version history with restore, and explicit publishing as consent.
- 💼 **HR workspace** — search published CVs, private notes, shortlists and
  in-app messaging between HRs and candidates (emails stay private).
- 🧩 **Monorepo** — React + Vite frontend, Node.js/Express API, Python/FastAPI
  converter, shared TypeScript types.

## Quick start

Requires **Node 18+** and **Python 3.9+**.

```bash
./scripts/setup.sh      # one-time: npm install + Python venv + data dirs
./scripts/dev.sh        # starts converter (:8000), api (:4000), web (:5173)
open http://localhost:5173
```

Optional (improves PDF quality): `brew install pandoc` and
`brew install --cask basictex`.

## Repository layout

```
apps/web/           React + Vite + TypeScript frontend
apps/mobile/        Expo / React Native app (iOS + Android)
apps/api/           Node.js + Express API (storage, AI orchestration, cloud)
services/converter/ Python + FastAPI (parsing, conversion, PDF, section ops)
packages/shared/    Shared TypeScript types (single source of truth)
docs/               Full documentation
scripts/            setup / dev / test / health / smoke helpers
data/               Runtime data (created on first run, git-ignored)
```

## Documentation

See [docs/README.md](docs/README.md) for the full documentation:
getting started, architecture, API reference, AI assistant, conversion,
structure parser, cloud storage, and development guide.

## Development

```bash
npm run typecheck        # TypeScript across all workspaces (incl. mobile)
npm run test             # vitest (web + api) + jest (mobile)
npm run test:converter   # pytest
bash scripts/smoke.sh    # end-to-end smoke test against live services

# Desktop packaging (Electron)
node scripts/build_desktop.mjs      # build web + API bundle for the desktop shell
./scripts/package_macos.sh          # macOS .dmg/.zip (run on macOS)
./scripts/package_linux.sh          # Linux .deb/.tar.gz (run on Linux)
.\scripts\package_windows.ps1       # Windows NSIS .exe (run on Windows)
```

See [docs/testing.md](docs/testing.md) for the full testing guide and
[docs/README.md](docs/README.md) for all documentation.
