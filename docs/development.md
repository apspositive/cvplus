# Development guide

## Monorepo layout

```
cvgood/
├── package.json            # npm workspaces: apps/*, packages/*; root scripts
├── tsconfig.base.json      # shared strict TS config
├── docker-compose.yml      # optional containerised run
├── apps/
│   ├── web/                # @cvgood/web — React + Vite frontend
│   └── api/                # @cvgood/api — Express + TypeScript API
├── services/
│   └── converter/          # Python FastAPI converter + parsers + tests
├── packages/
│   └── shared/             # @cvgood/shared — shared TS types (source only)
├── docs/                   # this documentation
└── scripts/
    ├── setup.sh            # npm install + venv + data dirs
    ├── dev.sh              # run all three services
    ├── run-converter.sh    # uvicorn wrapper
    ├── test-converter.sh   # pytest wrapper
    ├── health.sh           # curl-based health checks
    └── smoke.sh            # end-to-end smoke test
```

## Root scripts

| Command | What it does |
| --- | --- |
| `npm run setup` | full one-time setup (see [getting-started](getting-started.md)) |
| `npm run dev` | web + api concurrently |
| `npm run dev:converter` | Python converter |
| `npm run typecheck` | `tsc --noEmit` for all TS workspaces |
| `npm run build` | typecheck + production build of the web app (`apps/web/dist`) |
| `npm run test` | vitest for web + api |
| `npm run test:converter` | pytest for the converter |
| `npm run health` | health checks for all services |
| `bash scripts/smoke.sh` | full end-to-end scenario against live services |

## How the pieces talk to each other

- `packages/shared` exports the TypeScript types that define every API
  contract. It ships as **source only** (no build step) and is consumed
  directly via `file:../../packages/shared`; `tsx`, Vite and vitest all handle
  TS source, so nothing needs compiling.
- The frontend never calls the converter directly — everything goes through
  the Node API (`/api/convert/*`, `/api/parse`-adjacent routes).
- The API proxies parse/convert requests to the converter and stays
  functional (with degraded features) when it is down.
- **Auth is mandatory.** Every route except `/health` and the auth endpoints
  requires a session (httpOnly cookie + JWT). In tests, `NODE_ENV=test` allows
  impersonation via `x-test-user-id` / `x-test-role` headers; a request with
  neither runs as an admin "test-user" so legacy tests stay simple. Auth
  flows themselves are covered by real-cookie tests in `tests/auth.test.ts`.

## Backend modules added for auth/HR

```
apps/api/src/
├── auth/              # passwords (scrypt), jwt (HMAC), rate-limit, middleware
├── storage/users.ts   # account store (public view never leaks the hash)
├── storage/history.ts # append-only version history (jsonl)
├── storage/audit.ts   # publish/unpublish/restore/view audit trail
├── storage/publishing.ts # public snapshot + consent lifecycle
├── storage/notes.ts   # per-HR private notes
├── storage/messages.ts# conversations + threads
├── storage/saved.ts   # per-HR shortlists
├── search.ts          # published-CV index + filters
├── seed.ts            # demo accounts + sample CV
└── routes/{auth,me,admin,versioning,publish,hr,messages}.ts
```

## Adding a feature (typical flow)

1. **Types first** — extend `packages/shared/src/index.ts`; that document is
   the contract for all three services.
2. **Converter** — implement parsing/conversion logic in
   `services/converter/app/` with a pytest test.
3. **API** — add the route in `apps/api/src/routes/` and wire it in
   `src/index.ts`; add a vitest/supertest test.
4. **Frontend** — add the client function in `apps/web/src/api/client.ts`,
   then the component/store logic; add a component test.
5. Run `npm run typecheck && npm run test && npm run test:converter` and,
   for good measure, `bash scripts/smoke.sh`.

## Testing

## Testing

### TypeScript (vitest)

```bash
npm run test --workspace @cvgood/web   # frontend (jsdom + Testing Library)
npm run test --workspace @cvgood/api   # API (supertest; temp DATA_DIR via mkdtemp)
npm run test --workspace @cvgood/mobile # mobile (jest + jest-expo)
```

See [testing.md](testing.md) for the full coverage map, the mocking patterns
(per-suite), and where the remaining gaps are.

### Python (pytest)

```bash
npm run test:converter                 # or: cd services/converter && .venv/bin/python -m pytest
```

Covers parsers (markdown/latex/html, nesting, deterministic ids, stats),
section operations (insert/rename/delete in all formats), fallback converters,
PDF generation/extraction, and the HTTP API (TestClient).

### End-to-end

`bash scripts/smoke.sh` boots all three services and exercises: health,
project creation, structure parsing, section ops, md→latex and md→pdf
conversion, import, AI internal chat (SSE), providers, cloud push/pull, ZIP
export and the web UI.

## Code style

- TypeScript: strict mode, no `any` leaks; imports of shared types use
  `import type`.
- Python: 3.9-compatible (no `match`, no `X | Y` annotations without
  `from __future__ import annotations`).
- No secrets in code — keys via env or `data/settings.json` only.
- Comments explain non-obvious intent (parsers, zip reader, SSE handling),
  not what the code obviously does.

## Docker

An optional containerised run is provided:

```bash
docker compose up --build
```

- `converter` — python:3.11-slim + pandoc.
- `api` — node:20-alpine, mounts a named volume at `/data`.
- `web` — nginx serving the built SPA, proxying `/api` to the api service.

The local scripts (`./scripts/setup.sh`, `./scripts/dev.sh`) remain the
recommended path for day-to-day development.

## Known limitations & next steps

- Single-user: no accounts/auth yet (the API is local-first). Adding auth
  would layer onto the existing per-project storage.
- PDFs are imported by text extraction; a PDF is never stored as a source
  file inside a project (export a project to PDF instead).
- Cross-file LaTeX `\input`/`\include` are stored as files but the structure
  tree currently parses only the main file.
- The internal AI provider is heuristic (extractive summary / keyword QA),
  not an LLM — connect OpenAI-compatible or Gemini for generative answers.
- Large single-file bundles (CodeMirror) — code-splitting is a possible
  follow-up (`manualChunks`).
