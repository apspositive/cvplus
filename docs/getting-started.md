# Getting started

## Prerequisites

| Tool | Minimum | Notes |
| --- | --- | --- |
| Node.js | 18 | 20/22 recommended. `node --version` |
| npm | 9 | ships with Node |
| Python | 3.9 | 3.9–3.12 supported. `python3 --version` |

Optional tools that improve conversion/PDF quality (the app works without them
using pure-Python fallbacks):

- **pandoc** — universal converter (`brew install pandoc`). Used automatically
  when present.
- **A LaTeX engine** (pdflatex / xelatex) — best PDF quality for LaTeX and
  Markdown (`brew install --cask basictex`, then `tlmgr install collection-latexrecommended`).
- **weasyprint** — HTML→PDF rendering (`pip install weasyprint` into the venv).

## One-time setup

```bash
git clone <repo> && cd cvgood
./scripts/setup.sh
```

`setup.sh`:

1. `npm install` — installs all workspaces (`apps/*`, `packages/*`).
2. Creates a Python virtual environment at `services/converter/.venv` and
   installs `requirements.txt` into it.
3. Creates the runtime data directories (`data/projects`, `data/cloud`,
   `data/uploads`).

## Running the stack

```bash
./scripts/dev.sh
```

This starts three processes (Ctrl+C stops all):

| Service | URL | What it does |
| --- | --- | --- |
| Converter (FastAPI) | http://127.0.0.1:8000 | parsing, conversion, PDF, section operations |
| API (Express) | http://127.0.0.1:4000 | auth, storage, catalogue, versioning, AI, HR workspace, messaging |
| Web (Vite) | http://127.0.0.1:5173 | the UI |

Open http://localhost:5173. The app now requires **login**: the first run
seeds demo accounts (when `SEED_DEMO=true`):

- `candidate@cvgood.dev` / `candidate123` — owns documents/CVs
- `hr@cvgood.dev` / `hr123456` — HR search, notes, messaging
- `admin@cvgood.dev` / `admin123` — role management

The seeded candidate has a published sample CV, so the HR search page has
something to show immediately. See
[security-and-collaboration.md](security-and-collaboration.md) for the full
privacy model.

You can also run services individually:

```bash
npm run dev:api           # Node API on :4000
npm run dev:web           # Vite dev server on :5173
npm run dev:converter     # FastAPI on :8000 (via scripts/run-converter.sh)
```

## Configuration

Copy `.env.example` to `.env` to override defaults (the API loads `.env`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | Node API port |
| `DATA_DIR` | `./data` | where projects/cloud/settings are stored |
| `CONVERTER_URL` | `http://127.0.0.1:8000` | converter service URL |
| `CLOUD_PROVIDER` | `local` | `local` (folder) or `s3` |
| `CLOUD_LOCAL_DIR` | `./data/cloud` | folder used by the local cloud |
| `S3_ENDPOINT` / `S3_REGION` / `S3_BUCKET` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | — | S3-compatible cloud config |
| `AI_OPENAI_BASE_URL` / `AI_OPENAI_API_KEY` / `AI_OPENAI_MODEL` | OpenAI defaults | preset for the OpenAI-compatible provider |
| `AI_GEMINI_API_KEY` / `AI_GEMINI_MODEL` | Gemini defaults | preset for the Gemini provider |
| `OAUTH_*` | — | social sign-in (Google/Microsoft/Apple) — see [docs/oauth.md](oauth.md) |
| `JWT_SECRET` | dev-only placeholder | **set a strong value in production**; signs session tokens |
| `SESSION_TTL_SECONDS` | `604800` (7 days) | session lifetime |
| `COOKIE_SECURE` | `false` | `true` behind HTTPS (httpOnly session cookie) |
| `SEED_DEMO` | `true` | seed demo accounts + sample CV when the user store is empty |

AI keys can also be configured from the UI (**Settings → AI Providers**); they
are stored in `DATA_DIR/settings.json` (git-ignored) and never returned to the
browser.

## Testing

```bash
npm run typecheck        # TS across all workspaces
npm run test             # vitest: apps/web + apps/api
npm run test:converter   # pytest for the converter
bash scripts/smoke.sh    # boots all services and runs an end-to-end scenario
./scripts/health.sh      # quick health check for all three services
```

## Mobile apps (iOS / Android)

The API authenticates native clients with **bearer tokens** instead of
cookies: log in with `POST /api/auth/login?token=true` and send the returned
`token` as `Authorization: Bearer <token>`. An Expo app lives in
`apps/mobile` (login, catalogue, workspace/publish/history, HR search,
messaging). See [deployment.md](deployment.md) and `apps/mobile/README.md`.

## Troubleshooting

- **`npm install` fails with registry errors** — the workspace packages are
  linked with `file:` protocol; make sure you run install from the repo root.
- **`python3 -m venv` unavailable** — install Python 3.x from python.org or
  via Homebrew, then re-run `./scripts/setup.sh`.
- **Converter unreachable in the UI** — start it (`npm run dev:converter`),
  then check `GET http://127.0.0.1:8000/health`.
- **PDF export is plain-text styled** — no LaTeX engine or pandoc found, so
  the reportlab fallback is used. Install pandoc and/or basictex for styled
  PDFs (see [conversion-and-pdf.md](conversion-and-pdf.md)).
- **Ports already in use** — change `PORT`/`CONVERTER_PORT` in `.env`; the web
  proxy in `apps/web/vite.config.ts` points at the API port (4000).
- **`curl http://127.0.0.1:5173` fails but `localhost:5173` works** — Vite is
  binding IPv6. Start with `npm run dev:web -- --host=127.0.0.1` or just use
  `localhost`.
