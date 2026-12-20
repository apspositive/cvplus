# CVgood — API Contract & Architecture Spec

This document is the implementation contract for the three services.
All JSON payloads use the types from `packages/shared/src/index.ts`
(import as `@cvgood/shared` in TS; mirror the shapes in Python).

## Ports & URLs

| Service        | Path           | Port | Dev command                  |
| -------------- | -------------- | ---- | ---------------------------- |
| React web app  | `apps/web`     | 5173 | `npm run dev:web`            |
| Node.js API    | `apps/api`     | 4000 | `npm run dev:api`            |
| Python converter | `services/converter` | 8000 | `scripts/run-converter.sh` |
| Expo mobile app | `apps/mobile`  | —    | `cd apps/mobile && npm run ios` |

The web app talks **only** to `http://127.0.0.1:4000` (Vite proxies `/api`).
The Node API talks to the converter at `http://127.0.0.1:8000`
(`CONVERTER_URL` env var).

## Data directory layout (Node API, `DATA_DIR`, default `./data`)

```
data/
├── activity.jsonl           # system-wide activity feed (survives project deletion)
├── users/<id>.json          # accounts (scrypt hash, profile)
├── folders/<owner>.json     # per-user document folder paths (file-system catalogue)
├── saved/<hrId>.json        # per-HR shortlists
├── messages/<convId>.json   # conversation metadata
├── messages/<convId>.jsonl  # messages (append-only)
├── projects/
│   └── <projectId>/
│       ├── project.json     # ProjectMeta (ownerId, published, publishedAt)
│       ├── files/           # files under relative paths (may contain folders)
│       │   ├── main.md      # the merged document (whole doc, all sections)
│       │   ├── sections/    # section pieces when the document is split (00-, 01-, …)
│       │   ├── images/      # image dependency files
│       │   └── originals/   # original imported files
│       ├── history.jsonl    # immutable versions (git-style, parentId chain)
│       ├── audit.jsonl      # publish/unpublish/restore/view events
│       ├── published.json   # the public snapshot (when published)
│       └── notes/<hrId>.jsonl  # private HR notes
├── cloud/                   # simulated "local cloud" (CLOUD_LOCAL_DIR)
│   └── <key>.zip
└── uploads/                 # temp uploads for import
```

- `projectId` = `crypto.randomUUID()`.
- Files may live in nested folders (`chapters/intro.md`). Paths are validated
  (no `..`, no absolute paths, no NUL).
- `project.json` shape:
  `{ id, name, description, mainFile, format, archived, ownerId, published, publishedAt, createdAt, updatedAt, stats }`.

## Authentication

- `POST /api/auth/register` `{ email, password, name? }` → `201 { user }`.
  First account becomes admin; others become candidates. Sets the session cookie.
- `POST /api/auth/login` `{ email, password }` → `{ user }` (cookie).
- Adding `?token=true` to login/register returns `{ user, token }` instead of a
  cookie — **bearer-token mode for mobile apps and API clients** (send
  `Authorization: Bearer <token>` on subsequent requests).
- `POST /api/auth/logout` → `{ ok: true }`.
- `GET /api/auth/me` → `{ user }` (401 when logged out).
- `PATCH /api/me` — update name/profile `{ name?, headline?, skills?, location?, tags?, bio? }`.
- `GET /api/admin/users` and `PATCH /api/admin/users/:id { role }` (admin only).

Sessions are JWT (HMAC-SHA256) in an httpOnly cookie. Role is re-read from the
user store on every request. Auth endpoints are rate-limited.
See [security-and-collaboration.md](security-and-collaboration.md).

## Versioning, publishing & source control

- `GET /api/projects/:id/history` → `{ versions: DocVersionSummary[] }` (newest first).
  Optional `?file=<path>` filters the history to a single file (per-file history).
  Every version carries a git-style `parentId` — the id of the previous snapshot
  of the *same* file (null for the first one; absent in legacy history).
- `GET /api/projects/:id/history/:versionId` → `{ version: DocVersion }` (full content).
- `POST /api/projects/:id/history/:versionId/restore` → new version appended;
  returns `{ version, content }`.
- `GET /api/projects/:id/changes` → `{ changes: FileChange[] }` — **working-tree
  changes vs the last commit (HEAD)**: added/modified files with ± line counts.
- `POST /api/projects/:id/commit` → body `{ message, files?: string[] }` →
  `{ committed: DocVersionSummary[], message }`. Appends one version per changed
  file with the message (git commit). 400 when there is nothing to commit or the
  message is blank.
- `PATCH /api/projects/:id` accepts `commitMode: "auto" | "manual"`:
  **auto** (default) commits saves/section edits/imports automatically (no-op
  saves are skipped); **manual** leaves everything uncommitted until a commit.
- `GET /api/projects/:id/audit` → `{ entries: AuditEntry[] }` (per-project audit log).
- `GET /api/activity` → `{ entries: ActivityEntry[] }` — the **global activity
  feed** (git-reflog view): every create/import/save/commit/rename/archive/publish/
  restore/delete across all projects, newest first. Regular users see their own
  events; admins see the whole system. Stored in `data/activity.jsonl`, so it
  survives project deletion (the per-project audit log does not).
- `GET /api/projects/:id/publish-status` → `PublishStatus`.
- `POST /api/projects/:id/publish` → **push**: snapshot current main file;
  `{ status, snapshot }`. Only published snapshots are visible to HRs.
- `POST /api/projects/:id/unpublish` → `{ status }`.

All of these are owner/admin only (activity is scoped per user). Restores and
publishes always append versions; saves/section edits/imports append versions
only in auto commit mode. Diffing any two versions is done client-side with the
shared `diffLines` util (`packages/shared/src/diff.ts`).

## HR workspace (role: hr or admin)

- `GET /api/hr/candidates` — search published CVs.
  Query params: `q`, `format`, `skills` (comma), `location`, `tags` (comma),
  `sort=recent|name|relevance`, `page`, `pageSize`. → `HrSearchResult`.
- `GET /api/hr/candidates/:projectId` → `HrCandidateDetail` (published snapshot + profile).
- `GET /api/hr/notes?projectId=` → the caller's own notes.
- `POST /api/hr/notes { projectId, text }`, `DELETE /api/hr/notes/:noteId?projectId=`.
- `GET /api/hr/saved`, `POST /api/hr/saved { projectId }`, `DELETE /api/hr/saved/:projectId`.
- `POST /api/messages { recipientId, text }` → `{ conversationId, message }`
  (HR→candidate requires a published CV).
- `GET /api/messages/conversations`, `GET /api/messages/:conversationId`,
  `POST /api/messages/:conversationId { text }`.

Search never returns emails or live file content — only the published snapshot
and curated profile fields. Notes are private per HR.

## Node.js API — endpoints

Base URL: `http://127.0.0.1:4000`. Prefix everything with `/api`.

### Health
| Method | Path | Response |
| --- | --- | --- |
| GET | `/api/health` | `HealthResponse`; pings converter `/health` and reports `services.converter.reachable` |

### Projects
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/projects?archived=false` | list of `ProjectMeta` (sort by `updatedAt` desc). `?archived=true` lists archived ones. `?trashed=true` lists the Trash (soft-deleted documents). |
| POST | `/api/projects` | body `{ name, format?: "markdown"\|"latex"\|"html", templateId?, folder? }`. Creates project (optionally from a `Templates/` template and/or inside a folder) and returns the full `ProjectMeta`. |
| GET | `/api/projects/:id` | `{ meta: ProjectMeta, files: FileInfo[], structure: ParseResult, split?: SplitInfo }`. `structure` is the parse of the `mainFile`; `split` is present when the document is divided into section pieces. |
| GET | `/api/projects/:id/preview` | `{ html, format, warning? }` — styled HTML preview of the main document for catalogue thumbnails: HTML/templates return self-contained HTML with local images inlined; Markdown/LaTeX convert to standalone HTML (`theme: "paper"`); when the converter is offline a plain escaped `<pre>` fallback is returned with `warning: "converter offline"`. |
| PATCH | `/api/projects/:id` | body `{ name?, description?, archived?, commitMode?, starred?, folder?, trashed? }` → returns updated `ProjectMeta`. `commitMode` is `"auto"`/`"manual"`; `starred` adds/removes the document from Quick select; `folder` moves it (`null` = root); `trashed: true/false` moves to / restores from Trash. |
| POST | `/api/projects/:id/copy` | body `{ name?, folder? }` → duplicates a document (files copied; publish/share state reset) as a new project. Returns the new `ProjectMeta` (201). |
| POST | `/api/projects/:id/share` | creates/refreshes a read-only share link (snapshot of `mainFile`) → `ShareLink { token, path, sharedAt }`. |
| DELETE | `/api/projects/:id/share` | revokes the share link and deletes the snapshot → `{ ok: true }`. |
| GET | `/api/shared/:token` | **public (no auth)** read-only snapshot `SharedDocument { name, format, content, sharedAt }`; 404 when revoked. |
| DELETE | `/api/projects/:id` | deletes the project directory permanently (purge from Trash). Returns `{ ok: true }`. |
| GET | `/api/projects/:id/export?format=zip` | downloads a ZIP of the whole project (`files/` + `project.json`). `Content-Disposition: attachment`. `?format=pdf\|md\|latex\|html` exports **only the main file** converted to that format (pdf → binary, others → text). **HTML/PDF exports inline local images as data URIs** so the exported document renders them without the project folder; md/latex keep relative references (dependencies travel with the ZIP). **HTML projects/templates keep their own inline `<style>` and are exported as self-contained styled documents** (no app chrome); `?print=true&paper=…&orientation=…&pages=…` injects `@page` size/orientation + page-fit zoom without touching the template CSS. |
| POST | `/api/projects/:id/import` | `multipart/form-data`: field `files` (or legacy `file`) with one or more files, optional field `targetFormat` (`markdown` default, `latex`, `html`, `pdf`). **Images are stored as dependency files under `images/`**; the first document (PDF is always text-extracted first) drives main-file adoption / conversion / auto-tags, further documents are stored alongside. **The original uploaded file is kept as part of the project under `originals/`** (always for PDFs, and for text sources when a conversion changed the content). When the import adopts the main file, the **untouched creation template (`main.md` placeholder) is removed**; an edited main file is kept. Returns updated project detail. **Scanned / image-only or unreadable PDFs get an honest 422**: no extractable text → the original PDF is kept under `originals/` and no empty editable document is created. |
| POST | `/api/projects/:id/apply-template` | body `{ templateId }`. **Non-destructively re-applies a template** to the existing document: the current content is re-rendered into the template's HTML layout (`main-<templateId>.html`, template CSS, content wrapped in the template's section markup; facts preserved), the previous main file is kept and both are saved as versions in History. Returns updated project detail. |
| POST | `/api/projects/:id/page-assist` | body `{ path, targetPages }` (1–4). Asks the configured AI provider for a compact/expand suggestion for the target page count; returns `{ available: false, suggestion: null, message }` when no provider is configured or the model fails (honest, never fake success). The document is **not** modified — the client previews the suggestion and applies it explicitly. |
| POST | `/api/projects/:id/measure-pages` | body `{ path }`. Renders the document to PDF via the converter and returns the real page count `{ available: true, pages, message: null }` (uses converter `POST /pdf/info`), or `{ available: false, pages: null, message }` when the converter is unreachable. |
| POST | `/api/projects/:id/export/cloud` | pushes a ZIP of the project to cloud storage. Returns `{ key }`. |

### Folders
First-class document folders — a small per-user file system for the catalogue.
Paths are `/`-separated (`Work/2026`); parent folders are created automatically.
`Templates` and `Trash` are reserved system folders (virtual in the UI, rejected
for user-created folders). Folders are scoped to the authenticated owner.

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/folders` | `{ folders: string[] }` — stored folders plus folders referenced by the owner's documents (all parent prefixes included). |
| POST | `/api/folders` | body `{ path }` → 201 `{ folders }`. 409 when the folder already exists; 400 for blank or reserved paths. |
| PATCH | `/api/folders` | body `{ from, to }` → `{ folders }`. Renames the folder and cascades to nested folders and documents. 404 when `from` is missing; 409 when `to` exists. |
| DELETE | `/api/folders?path=...` | Removes the folder and nested folders; documents inside are moved to Trash and detached (`folder: null`). Returns `{ folders, trashedCount }`. |

### Files
Paths are URL-encoded relative file paths, e.g. `/api/projects/:id/files/main.md`.
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/projects/:id/files/:path` | `{ path, name, content, size, updatedAt }` — **text files only**; binary assets (images, PDFs) return 415 (use `/raw`). |
| GET | `/api/projects/:id/files/:path/raw` | **binary serving** for `<img>` / preview / downloads: raw bytes with the right `Content-Type` (e.g. `image/png`, `application/pdf`). |
| PUT | `/api/projects/:id/files/:path` | body `{ content }` → saves (truncate+write). Returns file info. In **auto** commit mode (default) a real content change appends a "Saved" version; in **manual** mode the save only updates the working tree (see Source control). |
| POST | `/api/projects/:id/files` | body `{ name, parentDir? }` → creates empty file (with a sensible header comment per extension). |
| POST | `/api/projects/:id/files/upload` | `multipart/form-data`: field `file` (an image: png/jpg/jpeg/gif/webp/svg/bmp/avif), optional `dir` (default `images`). Stores the image as a dependency file and returns `{ file: FileInfo }` — the caller inserts the reference. |
| DELETE | `/api/projects/:id/files/:path` | deletes file (refuses to delete the `mainFile` unless it is the only file — instead clear it? simplest: refuse with 409 and a message). |
| POST | `/api/projects/:id/files/:path/rename` | body `{ name }` (new file name, keeps extension, may include folders). Updates `meta.mainFile` if the renamed file was it. |

### Structure (delegated to converter)
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/projects/:id/structure` | `ParseResult` of `mainFile` (or `?file=<path>` for any project file). |
| POST | `/api/projects/:id/structure/sections` | body `{ operations: SectionOperation[], file?: string }` → converter `POST /sections/apply` on the target file content (default `mainFile`); on success persist the new content, append a version, and return `{ content, structure: ParseResult }`. |
| POST | `/api/projects/:id/structure/split` | **divide the main document into separate section files** (`sections/`): the preamble becomes `00-preamble.<ext>`, each section `NN-<slug>.<ext>`, a trailer `99-trailer.<ext>`; the main file stays the merged view. Returns `{ split: SplitInfo, structure }`. Re-posting re-splits (regenerates pieces, removes stale `NN-` files). HTML → 400. |

### Source control (git-style)
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/projects/:id/changes` | `{ changes: FileChange[] }` — working-tree changes vs the last commit: added/modified text files with ± line counts. Owner/admin only. |
| POST | `/api/projects/:id/commit` | body `{ message, files?: string[] }` → `{ committed: DocVersionSummary[], message }`. Appends a version per changed file with the message; `files` limits the commit to a subset. 400 if nothing changed or the message is blank. |

**Split-document sync.** There is no manifest — the `sections/` folder *is* the document:
`SplitInfo.pieces` lists every editable file directly inside it, sorted by name, and the main file is their concatenation. Editing a piece re-merges the whole document into the main file; editing the main file re-splits it into fresh pieces; deleting/renaming a piece updates the merge accordingly. Selecting a section in the UI opens its piece (edit only that section); the folder/root view edits all sections.

### Conversion proxy (pass-through to converter)
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/convert/to` | body `ConversionRequest` → `ConversionResult`. |
| POST | `/api/convert/extract-text` | body `ExtractTextRequest` → `ExtractTextResult`. |
| GET | `/api/convert/tools` | `ToolsInfo` (pandoc/engines availability). |

### AI assistant
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/ai/providers` | `AiSettingsPublic` — provider catalogue (12 providers), masked per-provider configs, `customSystemPrompt`, `defaultSystemPrompt`; never leaks API keys. |
| PUT | `/api/ai/settings` | body `AiSettings` / `SettingsPatch` (may contain empty `apiKey` → keep existing). Accepts `providers` map, legacy `openai`/`gemini`, `browser` (`chatUrl`, `automation`, `background`, `includeImage`, `autoOpen`, `executablePath`), `customSystemPrompt`. Persisted to `data/settings.json`. Returns `AiSettingsPublic`. |
| POST | `/api/ai/test` | body `{ provider?, model? }` → `{ ok, reply?, error?, provider, model }` (provider round-trip used by Test connection; for `browser` it probes Gemini web editor/sign-in state). |
| POST | `/api/ai/browser/open` | opens the dedicated Gemini-web browser profile visibly for one-time Google sign-in → `{ ok, message? , error? }`. |
| POST | `/api/ai/chat` | body `ChatRequest` (`messages`, optional `document` and/or `documents` array of up to 4). Response is **SSE** (`text/event-stream`): each event is a JSON `ChatChunk` string after `data: `. Emits `{delta}` repeatedly, then `{done:true}`. On error emits `{error}` then `{done:true}`. |
| GET | `/api/templates` | `{ templates: TemplateInfo[] }` — 25 pre-installed styled HTML/CSS templates loaded from the `Templates/` folder (+ `manifest.json`): AltaCV Sidebar, Hipster Color Band, Frigeri Editorial, Twenty Seconds Timeline, Pastel Split, Statement Bold, Portfolio Grid, Impact Metrics, Jake's Resume, Awesome-CV, ModernCV, Deedy Resume, Swiss two-column, Modern HTML, Executive, Harvard, Europass, Academic, Software Engineer, Classic, Modern, Minimal, Creative and Modern/Clean Cover Letters — with style, accent colour, tags and `promptHint`. |
| GET | `/api/templates/:id` | `TemplateDetail` including the complete self-contained HTML starter `content` (inline CSS, print-ready). |

`POST /api/projects` accepts an optional `templateId`; when present the project is created from that template (format + starter content override `format`) and `ProjectMeta.templateId` records it. Every pre-installed template is a complete self-contained **HTML/CSS** document (`format: "html"`, inline `<style>`, print-ready `@page` rules) with an `accent` colour for catalogue swatches.

### Cloud
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/cloud/status` | `CloudStatus`. |
| POST | `/api/cloud/pull` | body `{ key }` → downloads the zip and creates a **new project** from it (name from zip). Returns `ProjectMeta`. |
| POST | `/api/cloud/push-bundle` | uploads a migration bundle of **all** the caller's documents to cloud storage. Returns `{ key, projects, folders, size }`. |
| POST | `/api/cloud/pull-bundle` | body `{ key }` → restores a migration bundle from cloud storage into the caller's workspace (new project ids; never overwrites). Returns `BundleImportResult`. Single-document archives are rejected with `400`. |

### Migration bundle
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/bundle/export` | Downloads `cvplus-bundle-<stamp>.cvplus.zip` containing every non-trashed document (files, history, audit log), their metadata (share/publish flags stripped) and the user's folders. Headers `X-Bundle-Projects`, `X-Bundle-Folders`. |
| POST | `/api/bundle/import` | multipart `file` (`.cvplus.zip`). Restores each project as a new project owned by the caller, restores folders, returns `BundleImportResult` (`imported`, `folders`, `errors`, `total`). `400` on invalid/non-bundle/newer-version archives. |

## Converter service — endpoints

Base URL: `http://127.0.0.1:8000`. Enable CORS for `http://127.0.0.1:5173`.

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/health` | `{ status: "ok", version: "1.0.0" }` |
| GET | `/tools` | `ToolsInfo` |
| POST | `/parse` | body `{ format, content }` → `ParseResult` |
| POST | `/sections/apply` | body `ApplySectionsRequest` → `ApplySectionsResult` |
| POST | `/convert/to` | body `ConversionRequest` → `ConversionResult`. `options.standalone` wraps html/latex output into a complete styled document (used by exports & preview) — an already-complete HTML document keeps its own CSS and only gets print page settings; `options.print` adds paper size/orientation/page-fit for HTML/LaTeX/PDF. |
| POST | `/convert/text-to-markdown` | body `{ text }` → `{ content, warnings }` — raw extracted text → markdown with heuristic headings (used by PDF import). |
| POST | `/convert/tags` | body `{ text, top_n? }` → `{ tags: string[] }` — top keywords of a document (auto-tagging; used by PDF import). |
| POST | `/convert/extract-text` | body `ExtractTextRequest` → `ExtractTextResult` (PDF only for now). |

## Conversion matrix (`/convert/to`)

`from`/`to` ∈ `latex | markdown | html | pdf`.

Preferred engine: **pandoc** via subprocess when installed. Every path must have a
pure-Python fallback so the app works without pandoc:

| Path | pandoc command (if available) | Fallback |
| --- | --- | --- |
| markdown→html | `pandoc -f markdown -t html` | `python-markdown` library |
| html→markdown | `pandoc -f html -t markdown` | `html2text` library |
| markdown→latex | `pandoc -f markdown -t latex` | custom `markdown_to_latex` |
| latex→html | `pandoc -f latex -t html` | custom `latex_to_html` |
| latex→markdown | `pandoc -f latex -t markdown` | `latex_to_html` → `html2text` |
| html→latex | `pandoc -f html -t latex` | custom `html_to_latex` (heading/basic-tags aware) |
| *→pdf | pandoc with best available engine: `--pdf-engine=xelatex` if xelatex, else `pdflatex`, else `weasyprint` (via `-t html5 --pdf-engine=weasyprint`) | `reportlab`-based plain-text PDF (always works), styled minimally (title + paragraphs), with a warning |

Fallback converters must handle at least: headings (all levels), bold/italic,
inline code, code blocks, links, images, unordered/ordered lists, and paragraphs.
Convert LaTeX `~`, `\%`, `\&` etc. where reasonable. Empty/missing content →
empty result with a warning. Failures return HTTP 422 with
`{ detail: "human readable" }` (FastAPI default).

PDF input (binary, base64): only `extract-text` is supported; `/convert/to` with
`from: "pdf"` returns 422 with a clear message.

## Structure parser (`/parse`)

Parse `content` into a nested outline. Rules:

- **markdown**: ATX headings `#`..`######` (level 1..6) + setext headings
  (`===` under text → level 1, `---` → level 2).
- **latex**: `\part`→1, `\chapter`→2, `\section`→3, `\subsection`→4,
  `\subsubsection`→5, `\paragraph`→6. Starred forms (`\section*{}`) included.
  Title is the first `{...}` group; strip inner commands (`\textbf{X}` → X).
- **html**: `<h1>`..`<h6>` (level 1..6). Ignore content in `<script>`/`<style>`.
- Content before the first heading becomes a synthetic node:
  `kind: "preamble"`, `level: 1`, `title: "Preamble"` (only if non-empty).
- `SectionNode.id` must be **deterministic** so ops can reference nodes across
  requests: `f"{level}:{startLine}:{slug(title)[:40]}"`.
- `startLine`/`endLine` are 1-based **inclusive**; a heading's `endLine` is the
  line before the next heading at the same-or-lower level (end of doc for the
  last one). Children nest by level.
- `stats`: `words` (whitespace-split, markup roughly stripped), `chars` (len of
  content), `lines` (content.count("\n")+1), `sections` (heading count).
- `warnings`: e.g. "no headings found".

## Section operations (`/sections/apply`)

`operations` are applied **sequentially** against the evolving content.

- `insert { title, level?, parentId?, afterId? }`:
  - build the heading markup for the format (`\section{Title}` / `# Title` /
    `<h1>Title</h1>`), then a blank line + the heading text.
  - if `afterId` → insert right after that node's `endLine`.
  - else if `parentId` → insert after the node's last direct child's `endLine`,
    or at the node's own `startLine` if it has no children.
  - else append at end of document.
  - default `level`: parent's level+1 if `parentId`, else 1. If the requested
    level is > parent's level+1 it is clamped (warn).
- `rename { id, title }` → replace the title inside the heading markup line(s),
  preserving the command (`\section{OLD}` → `\section{NEW}`), for setext
  headings replace the underline text line.
- `delete { id }` → remove lines `startLine..endLine` inclusive (also removes
  an immediately preceding blank line to keep the document tidy). Deleting the
  preamble deletes only its content lines.
- Return `{ content, warnings }`. Unknown `id` → warning, skip operation.

## AI providers

`GET /api/ai/providers` returns `AiSettingsPublic`:
- `providers`: the three entries with `configured` = (key present OR provider
  id === "internal").
- `internal` — built-in, no key, offline. Capabilities implemented in Node:
  - summary (extractive: score sentences by word frequency, take top N,
    ordered by position; prepend "Summary (extractive, local):"),
  - outline (list the document's section tree),
  - word/char/reading-time stats,
  - keyword extraction (top terms by frequency, stopwords removed),
  - question answering (best-effort: score sections by keyword overlap, return
    the top matching section excerpt + note that it is a local heuristic).
- `openai` — any OpenAI-compatible chat completions API. `baseUrl` default
  `https://api.openai.com/v1`, `model` default `gpt-4o-mini`. Works with
  OpenAI, Ollama (`http://localhost:11434/v1`), LM Studio, vLLM, ...
  Chat: `POST {baseUrl}/chat/completions` `{ model, messages, stream: true }`,
  parse `data:` SSE lines, extract `choices[0].delta.content`.
- `gemini` — `POST
  https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse&key={key}`
  body `{ contents: [{ role: "user"|"model", parts: [{ text }] }] }`; parse
  `data:` SSE lines, extract `candidates[0].content.parts[*].text`.
- Document context is appended to the system prompt automatically:
  `"Document name: X\nFormat: Y\n---\n{content}\n---\nOutline:\n{structure}"`
  (truncate content to ~30k chars).
- Errors (missing key, provider 4xx/5xx, timeouts) → emit `{error}` then
  `{done:true}`; never crash the server.

## Frontend (apps/web) — pages & responsibilities

Routes:
- `/` — **Catalogue**: project cards (name, updated, stats), actions
  (open / archive / export ZIP / export cloud / delete), "New project",
  "Import", toggle to show archived, restore archived.
- `/project/:id` — **Workspace**:
  - left **Explorer** panel: file list + the parsed **section tree**
    (folders = sections, leaves = subsections; icons per kind). Actions on
    sections: create child section, rename, delete. Clicking scrolls the editor
    to `startLine`. Files: open, rename, delete, new file.
  - center: tab **Editor** (CodeMirror) with per-format language support
    (markdown / latex via legacy `stex` / html), save (Ctrl/Cmd+S + debounced
    autosave), and tab **Preview** (iframe `srcdoc` from `markdown|latex→html`
    via `/api/convert/to`; refresh button; lightweight CSS).
  - right: **AI Assistant** panel — chat UI streaming via
    `fetch` + `ReadableStream` over `POST /api/ai/chat`, provider selector,
    gear → **Settings modal** (provider config: base URL, key, model; cloud
    status + push/pull controls).
  - top bar: project name (editable), format indicator, Export menu
    (pdf / md / latex / html / zip), Import button, Archive.
- Global: toast/notification area for errors and successes.

UI notes:
- Zustand store: `projects`, `currentProject`, `currentFile`, `structure`,
  `messages`, `aiSettings`, `previewHtml`, UI state (panels, modals, loading).
- All fetches through `src/api/client.ts` (thin fetch wrapper; JSON errors
  normalized to `{ error }`).
- Dark, clean editor aesthetic. Hand-written CSS (`src/styles.css`), CSS
  variables, no UI framework.
- `src/main.tsx` mounts `App` (Router). Provide `src/test/setup.ts`
  (`@testing-library/jest-dom` import).
- Tests: `CatalogueView` renders projects from a mocked store; `Explorer`
  renders the section tree and fires rename/delete handlers; `client` mocks.

## Definition of Done (each service)

1. `npm run typecheck` passes for TS packages.
2. `npm run test` passes (vitest) for `apps/web` and `apps/api`;
   `pytest` passes for `services/converter`.
3. The service runs standalone on its port (documented run command in the
   service's own README).
4. No secrets in code; keys only via env or `data/settings.json`.
