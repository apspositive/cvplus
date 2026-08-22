# CVgood

An Overleaf-like **document workspace** you run locally: create, import, edit,
convert, export and analyze documents in **PDF, HTML, LaTeX and Markdown**.

- 📂 **Structured editing** — documents are parsed into a section tree
  (files/folders-style) where you can create, rename and delete sections.
- 🔄 **Convert anything** — import/export between PDF, HTML, LaTeX and Markdown.
- ☁️ **Catalogue + archive + cloud** — manage many documents, archive them,
  export ZIPs, push to cloud storage (local folder or any S3-compatible store).
- 🤖 **AI assistant** — built-in offline assistant, plus optional connections
  to OpenAI-compatible APIs and Google Gemini (works with local models like
  Ollama too).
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
```

See [docs/testing.md](docs/testing.md) for the full testing guide and
[docs/README.md](docs/README.md) for all documentation.
