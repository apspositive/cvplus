# Architecture

CVgood is a **monorepo** of three services plus a shared types package. All
services run locally during development; the UI talks only to the Node API,
which orchestrates storage, AI and the Python converter.

```mermaid
flowchart TD
    W["apps/web — React + Vite<br/>(port 5173)"] -->|"/api (dev proxy)"| A["apps/api — Node.js + Express<br/>(port 4000)"]
    A -->|"parse / convert / sections"| C["services/converter — Python + FastAPI<br/>(port 8000)"]
    A -->|"files + project.json"| D["Local FS storage<br/>./data/projects"]
    A -->|"zip push / pull"| E["Cloud<br/>local folder or S3-compatible"]
    A -->|"SSE chat"| F["AI providers<br/>internal / OpenAI-compatible / Gemini"]
    C -->|"subprocess"| G["pandoc (optional)"]
    C -->|"pure Python"| H["fallback converters + reportlab PDF"]
    P["packages/shared — TS types"] -.-> W
    P -.-> A
```

## Services

### 1. Web app — `apps/web` (React 18 + Vite + TypeScript)

- **Catalogue page** (`/`) — project cards, create/import/archive/export,
  cloud status.
- **Workspace page** (`/project/:id`) — three-pane layout:
  - *Explorer*: file list + parsed section tree (files/folders-style).
  - *Editor / Preview*: CodeMirror with per-format languages; live HTML preview
    in an iframe.
  - *AI Assistant*: streaming chat with provider selection.
- State lives in a single Zustand store (`src/store/useStore.ts`); all HTTP
  goes through `src/api/client.ts` (typed fetch wrapper + SSE reader).

### 2. Node API — `apps/api` (Express + TypeScript)

- **Auth**: scrypt password hashing, HMAC-JWT sessions in an httpOnly cookie,
  role middleware, login rate limiting, seed of demo users.
- **Projects & files**: owner-scoped CRUD on the local filesystem with path
  traversal protection; template main files per format.
- **Import/export**: multipart upload (PDF → text extraction), ZIP export via
  `archiver`, single-format export (pdf/md/latex/html).
- **Structure proxy**: forwards parse/section operations to the converter and
  persists the results.
- **Versioning & publishing**: append-only `history.jsonl` (each version
  chains to its same-file predecessor via `parentId` — git-style; restore
  appends). **Source control**: working-tree changes vs HEAD (`changes`),
  explicit commits (`commit`) and an auto/manual commit mode — see
  [source-control.md](source-control.md). Publish freezes a searchable
  snapshot and requires salary expectations (annualized into an internal
  cost rating). Audit log + a **global activity feed** (`data/activity.jsonl`)
  record every create/import/save/commit/archive/publish/delete across all
  projects and survive project deletion (the per-project audit log does not).
- **HR workspace**: published-CV search/filter, per-HR private notes,
  shortlists, and in-app messaging. The published index is scanned from disk
  once and **cached in memory** until publish/unpublish/delete invalidates it.
- **AI assistant**: settings storage (keys never returned), SSE chat endpoint,
  provider clients (internal, OpenAI-compatible, Gemini).
- **Cloud**: `CloudStorage` interface with a zero-config local implementation
  and an S3-compatible one (`@aws-sdk/client-s3`).

### Logging & error handling (Node API)

- `src/utils/logger.ts` — a minimal leveled logger (`[api] <ts> <LEVEL>`); in
  test mode only warn/error are printed. Used by the request-logging
  middleware (method, path, status, duration), the error middleware and the
  process-level `unhandledRejection` / `uncaughtException` handlers.
- `src/utils/errors.ts` — `HttpError` for expected failures, `asyncHandler`
  for async routes, and the error middleware: 4xx are logged as warnings and
  returned as-is, **anything else is a generic 500** (internal details are
  logged, never sent to the client).

### 3. Converter — `services/converter` (FastAPI + Python)

- `/parse` — parses Markdown/LaTeX/HTML into a nested section tree + stats.
- `/sections/apply` — insert/rename/delete sections by editing the source text.
- `/convert/to` — converts between markdown/latex/html/pdf using pandoc when
  available, otherwise pure-Python fallbacks.
- `/extract-text` — PDF text extraction (`pypdf`).

## Data flow — opening a project

```mermaid
sequenceDiagram
    participant U as Browser
    participant A as Node API
    participant C as Converter
    participant D as Disk
    U->>A: GET /api/projects/:id
    A->>D: read project.json + files
    A->>C: POST /parse {format, content}
    C-->>A: ParseResult (section tree + stats)
    A-->>U: {meta, files, structure}
```

## Data flow — section edit (e.g. rename)

```mermaid
sequenceDiagram
    participant U as Browser
    participant A as Node API
    participant C as Converter
    participant D as Disk
    U->>A: POST /structure/sections {operations:[{op:"rename",id,title}]}
    A->>D: read main file
    A->>C: POST /sections/apply
    C-->>A: new content
    A->>D: write main file
    A->>C: POST /parse
    C-->>A: fresh structure
    A-->>U: {content, structure}
```

## Data flow — AI chat (SSE)

```mermaid
sequenceDiagram
    participant U as Browser
    participant A as Node API
    participant P as Provider (internal / OpenAI / Gemini)
    U->>A: POST /api/ai/chat (messages + document context)
    A->>P: stream completion (SSE)
    loop chunks
        P-->>A: delta
        A-->>U: data: {delta}
    end
    A-->>U: data: {done:true}
```

## Data flow — authentication & authorization

```mermaid
sequenceDiagram
    participant U as Browser
    participant A as Node API
    participant D as Disk (users/)
    U->>A: POST /api/auth/login (email + password)
    A->>A: scrypt verify (constant-time)
    A-->>U: Set-Cookie cvgood_session (httpOnly JWT)
    U->>A: GET /api/projects (cookie)
    A->>A: verify JWT + re-read role from user store
    A->>D: list owner's projects
    A-->>U: ProjectMeta[] (own projects only)
```

## Data flow — publish → HR search

```mermaid
sequenceDiagram
    participant C as Candidate
    participant A as Node API
    participant H as HR
    C->>A: POST /api/projects/:id/publish
    A->>A: freeze main file into published.json (+ audit)
    H->>A: GET /api/hr/candidates?q=go
    A->>A: scan published snapshots only
    A-->>H: profile fields + snapshot (no PII, no live files)
    H->>A: POST /api/messages {recipientId, text}
    A-->>C: message appears in candidate's inbox
```

## On-disk layout

```
data/                       (DATA_DIR, default ./data — git-ignored)
├── activity.jsonl         # global activity feed (git-reflog, survives deletes)
├── users/<id>.json         # accounts (scrypt hash, profile)
├── saved/<hrId>.json       # per-HR shortlists
├── messages/…              # conversations + append-only message logs
├── projects/<uuid>/
│   ├── project.json        # ProjectMeta (ownerId, published, publishedAt)
│   ├── files/…             # project files (may include folders)
│   ├── history.jsonl       # immutable version history (parentId chain)
│   ├── audit.jsonl         # publish/unpublish/restore/view events
│   ├── published.json      # public snapshot when published
│   └── notes/<hrId>.jsonl  # private HR notes
├── cloud/<key>.zip         # "local cloud" storage
├── uploads/                # temp uploads (multer)
└── settings.json           # AI provider settings (keys stored locally)
```

See [cloud-storage.md](cloud-storage.md) and [api-reference.md](api-reference.md)
for details.

## Design notes

- **Single origin for the UI.** The frontend calls only `/api` on :4000; the
  API proxies parsing/conversion to :8000. This avoids CORS and keeps the
  frontend config trivial.
- **Graceful degradation.** When the converter is down, the API still serves
  project/file CRUD and the UI shows clear errors/toasts — structure and
  preview are simply unavailable.
- **Deterministic section ids.** Section ids are derived from
  `level:startLine:slug(title)` so the UI can reference sections across
  requests without a server-side registry (see [structure-parser.md](structure-parser.md)).
- **Keys stay on the server.** API keys are stored in `data/settings.json`
  (or env vars) and are never serialized to the client — only a
  `configured`/`apiKeySet` boolean is.
- **Git-style history without git.** Version snapshots are immutable,
  author-stamped and chained per file (`parentId`), and restores append new
  commits — the semantics of git commits, but backed by plain append-only
  files so there is no dependency on a `git` binary and no way for a bad repo
  state to break a save. Working-tree changes vs HEAD (`GET /changes`) are
  computed by comparing each text file with its latest version. An optional
  real-git mirror (commit each version in `data/projects/<id>` with
  `simple-git`) can be added behind the same `appendVersion` seam if users
  need `git log`/`clone`/remote-push workflows.
