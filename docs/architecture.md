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
- State lives in a single Zustand store composed of per-domain slices
  (`src/store/useStore.ts` + `src/store/slices/*`); all HTTP goes through
  `src/api/client.ts` (typed fetch wrapper + SSE reader).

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

## Robustness & scaling

### Fail-safe storage (what a crash can't corrupt)

Every file the API persists is written **atomically** (temp file in the same
 directory + `rename(2)`) via `apps/api/src/utils/atomic.ts`:

- `atomicWriteFileSync` — project meta, document content, users, refs,
  published snapshots, saved lists, message threads, settings, cloud zips.
- `appendJsonlSync` — audit/history/activity/message/note logs are
  read-append-write through the same temp+rename path (with the history and
  activity caps folded into one write), so a crash mid-save can never leave a
  torn last line. All `fs` calls are synchronous, so appends within one
  process are already serialized; the atomic rename adds crash safety.

A crash at any point therefore leaves either the old file or the new file —
 never a truncated or half-written one. The append-only version log remains
 the durable audit trail it is documented to be.

### Bounded web requests

`apps/web/src/api/client.ts` gives every request a bounded wait:

- `request()` — 25s default timeout (`timeoutMs` overridable; conversions and
  imports use a 120s budget), implemented with an `AbortController` that
  combines the caller's signal with a timer. A timeout surfaces a clear
  "timed out" error; a user abort is still an abort.
- `streamChat()` — 60s **staleness** timeout: no SSE bytes for a minute
  aborts the stream with a readable message, while the manual stop button
  keeps working through the caller's signal.
- Uploads/overwrites/downloads are covered by the same helper (120s for
  import and export downloads, which move the most bytes).

### Frontend store decomposition

The former ~1100-line single store is split into per-domain slices under
`apps/web/src/store/slices/` (auth, projects, current, editor, preview,
sections, versioning, source control, publishing, messaging, ai, cloud, ui);
`types.ts` owns the shared types and the full `CVgoodStore` shape. Every
slice's `set`/`get` are typed against the full store, so slices cross-call
freely (editor → source control, publishing → history, …) — the merge in
`useStore.ts` completes before any action runs. The public `useStore` API is
unchanged, so the whole app and its test suite were untouched by the split.

### Scaling

The API is **stateless** apart from the on-disk `DATA_DIR` — sessions are
HMAC-JWTs in cookies and every request re-reads state from disk, so any number
of API nodes can sit behind a load balancer today, as long as they share
`DATA_DIR` (NFS, a mounted volume, or an object-storage-backed data layer).
Known bottlenecks and their levers, in order of effort:

1. **Synchronous converter calls.** Parse/convert/sections block the request
   (they already have generous client timeouts). The clean move is to run the
   converter as its own horizontally-scalable service (it already is a
   separate process — give it more replicas) and, for long conversions, add a
   job queue: `POST` returns a `202` + job id, a worker (same converter, or a
   dedicated one) performs the work, and a `GET /jobs/:id` poll or SSE
   delivers the result.
2. **Per-request file I/O.** Each save/parse round-trips several small reads
   and writes. For higher throughput, move the hot paths (project meta,
   history append) onto an embedded KV (e.g. SQLite) or an object store with
   conditional writes; the atomic temp+rename layer already isolates the
   crash-safety concern to one place to swap out.
3. **Published-CV search.** The HR index is scanned from disk into an
   in-memory cache. At scale, back it with a real search index that is
   updated on publish/unpublish/delete (the same invalidation seam).
4. **Background work.** Activity-feed caps and history caps are folded into
   their appends already; anything heavier (PDF extraction, image
   post-processing) should move off the request path onto the worker from
   point 1.

### Deployment notes

- `DATA_DIR` must be shared and consistent across API replicas (single
  mounted volume or replicated storage). Cloud push/pull already supports
  S3-compatible object storage (`CLOUD_PROVIDER=s3`), which is the natural
  shared backend for the archive layer.
- The converter is a separate process (`services/converter`, :8000); point
  `CONVERTER_URL` at the fleet's entrypoint. The API degrades gracefully
  when it is unreachable.
- See [deployment.md](deployment.md) for environment variables and service
  wiring.
