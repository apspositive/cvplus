# CVgood documentation

CVgood is a self-hosted, Overleaf-like document workspace. It lets you create,
import, edit, convert, export and analyze documents in **PDF, HTML, LaTeX and
Markdown** — with a structured section tree (files/folders-style navigation),
a document catalogue with archive + cloud storage, and a built-in **AI
assistant** that works offline or through external models (OpenAI-compatible
APIs, Google Gemini, or local models such as Ollama).

## Documentation map

| Document | What it covers |
| --- | --- |
| [getting-started.md](getting-started.md) | Prerequisites, one-time setup, running & testing locally, troubleshooting |
| [architecture.md](architecture.md) | System overview, services, data flow, on-disk storage layout |
| [api-reference.md](api-reference.md) | Full REST API reference (Node API + Python converter) and AI/SSE contract |
| [frontend.md](frontend.md) | Web app pages, components, state management, styling |
| [structure-parser.md](structure-parser.md) | How documents are parsed into a section tree and how sections are created/renamed/deleted |
| [conversion-and-pdf.md](conversion-and-pdf.md) | Format conversion matrix, PDF engines and pure-Python fallbacks |
| [ai-assistant.md](ai-assistant.md) | The AI assistant: internal (offline) mode, OpenAI-compatible and Gemini connections, prompt context, security |
| [cloud-storage.md](cloud-storage.md) | The document catalogue, archiving, ZIP export, and cloud push/pull (local cloud or S3-compatible) |
| [source-control.md](source-control.md) | **Git-style source control**: changes vs the last commit, auto/manual commit modes, commit = history add, push = publish |
| [security-and-collaboration.md](security-and-collaboration.md) | **Auth & privacy**: accounts/roles, sessions, the privacy model, versioning, publishing, the HR workspace (search/notes/shortlist/messaging) |
| [oauth.md](oauth.md) | **Social sign-in**: Google / Microsoft / Apple setup guides, local runbook, mobile integration, adding new providers |
| [testing.md](testing.md) | **Testing**: what each suite covers, how to run it, how to add tests, coverage gaps |
| [deployment.md](deployment.md) | **Web release & mobile apps**: HTTPS/reverse proxy, production checklist, EAS builds for iOS/Android |
| [desktop-packaging.md](desktop-packaging.md) | **Desktop app**: Electron shell, macOS `.dmg`/`.zip`, Windows NSIS `.exe`, Linux `.deb`/`.tar.gz`, CI matrix |
| [development.md](development.md) | Monorepo layout, scripts, testing, adding features, Docker |

## Quick start

```bash
./scripts/setup.sh    # installs Node deps + Python venv + data dirs
./scripts/dev.sh      # starts converter (:8000), api (:4000), web (:5173)
open http://localhost:5173
```

Full instructions: [getting-started.md](getting-started.md).

## Feature summary

- **Import** PDF / HTML / LaTeX / Markdown — PDFs are text-extracted, made
  editable **and auto-tagged** (top keywords become project tags); other
  formats are imported as-is or converted to your target format. Imports
  accept **multiple files at once** — images are stored as dependency files
  (`images/`), the **original uploaded file is always kept** as part of the
  project (`originals/`), and the empty creation template (`main.md`
  placeholder) is removed once the import becomes the main document.
- **Images in documents** — upload an image separately (Explorer 🖼) or with
  a document, then insert it at the cursor with the editor's **🖼 Insert
  image** button. Small images are embedded as data URIs, larger ones become
  relative links to the dependency file; the preview renders them, and
  **HTML/PDF exports inline them** so the exported document looks right
  anywhere.
- **Edit** in a CodeMirror editor with syntax highlighting, autosave
  (Ctrl/Cmd+S + debounced), and a live HTML preview.
- **Structure tree** — every document is parsed into a nested outline
  (sections/subsections) shown as a files/folders-style tree; you can create,
  rename and delete sections with a click, and jump straight to them.
- **Split documents** — divide a document into separate section files
  (`sections/`) with the **Split** button: selecting a section edits only its
  piece, selecting the `sections/` folder or the root **Document** row edits
  all sections together; pieces and the merged main file stay in sync.
- **Catalogue** — manage many documents, archive/unarchive, export as ZIP or a
  single format, push to the cloud and pull back. The projects page offers
  search (including **by auto-tags**), sorting and a table view, in the spirit
  of Overleaf's "Your projects" list.
- **Accounts & privacy** — email+password login, candidate/HR/admin roles,
  private-by-default projects, and **versioning with history + publish**
  (publishing a CV makes it searchable — that is the candidate's consent).
- **Git-style history** — a **Source control** panel combined with the document
  tree (VS Code / Visual Studio style): **changes** vs the last commit with ±
  line counts, **commit** (auto on significant changes or manual with a
  message), **push = publish** (the HR consent snapshot), recent commits
  inline and a full compare/restore panel. Every version is chained per file
  (`parentId`); a **global activity feed** (Activity tab on the catalogue)
  records every create/import/commit/edit/publish/delete across all documents
  and survives project deletion.
- **HR workspace** — search & filter published CVs, view them, add private
  notes, shortlist candidates, and message them in-app (emails are never
  exposed). See [security-and-collaboration.md](security-and-collaboration.md).
- **Web + mobile + desktop** — the API authenticates browsers with httpOnly
  cookies and native apps with bearer tokens; an Expo app in `apps/mobile`
  covers login, catalogue, editing/publish/history, HR search and messaging,
  and an Electron desktop shell (`apps/desktop`) packages native installers for
  macOS, Windows and Linux. Release instructions: [deployment.md](deployment.md)
  and [desktop-packaging.md](desktop-packaging.md).
- **AI assistant** — the Interview Assistant provider catalogue (internal
  offline, OpenAI, Gemini, DeepSeek, Anthropic Claude, OpenRouter, Groq,
  Mistral, xAI Grok, Ollama, LM Studio, custom OpenAI-compatible) with quick
  actions (summarize, outline, stats, **translate to any of 19 languages**,
  **adapt the CV to a pasted job advertisement without inventing anything**,
  **apply a CV template**, improve, cover letter, ATS check). **Every tool's
  main prompt and the system prompt are editable** from the UI, Settings has a
  **Test connection** button, and up to **4 open documents** are attached to
  every AI request. API keys are stored locally and never
  exposed back to the UI.
- **Local-first** — everything runs on your machine; data lives in `./data`.
- **UI library** — `packages/ui` provides the shared single-UI components
  (Button, Badge, Chip, Logo) and their stylesheet (palettes + component
  classes), with a WCAG-contrast test guarding both themes. The app imports
  it once; page styles stay in `apps/web`.
- **Themes** — dark (deep navy) and light (blue-tinted) CV Plus palettes with a header menu
to toggle / select / follow the OS, applied without a flash on first paint;
the web layout adapts to phones, tablets and desktops.
