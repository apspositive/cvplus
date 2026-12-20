# Frontend

The web app is a React 18 + Vite + TypeScript SPA (`apps/web`). It talks only
to the Node API via `/api` (the Vite dev server proxies `/api` → :4000).

## Pages & routes

| Route | Component | Description |
| --- | --- | --- |
| `/login` | `LoginPage` | Sign in / register (session cookie set by the API) |
| `/` | `CatalogueView` | Project cards/table, create/import/archive/export/cloud actions, global activity feed, empty state |
| `/project/:id` | `WorkspaceView` | The editing workspace (Explorer + Editor/Preview + AI) |
| `/hr/candidates` | `HRSearchPage` | HR workspace: search/filter published CVs, view, notes, shortlist, message |
| `/messages` | `MessagesPage` | In-app conversations between HRs and candidates |
| `*` | redirect to `/` | fallback |

Global chrome: app header (role-aware nav, quick select, theme toggle,
settings button, account menu with profile/logout), `SettingsModal`,
`ConfirmDialog`, toasts. Unauthenticated visitors are redirected to `/login`;
expired sessions bounce there automatically via the client's 401 handler.

## Auth state

- The store keeps `user`, `authLoaded` and `authError`; `loadMe()` restores the
  session on boot. `login/register/logout/updateProfile` wrap the API calls, and
  the last auth error is shown inline on the login card (`clearAuthError()`
  resets it).
- The login card only renders the social sign-in block when at least one
  provider is configured; the demo-account cards perform one-click sign-in.
  The API's demo seeding repairs existing demo records whose password, role or
  name drifted, so the advertised credentials always work while `SEED_DEMO` is
  enabled.
- A 401 response from any API call triggers the global `setUnauthorizedHandler`
  so the app redirects to `/login`.
- The header shows role badges and, for HRs/admins, an "HR search" link; the
  Messages link shows a total unread badge.

## Workspace layout

Three panes:

```
┌─────────────────────────────────────────────────────────────┐
│ topbar: ← name [badge] [Saved]  Editor|Preview  Export ▾    │
│         Import  Split  History  AI  ⚙                       │
├───────────┬───────────────────────────────┬─────────────────┤
│ Explorer  │  Editor (CodeMirror) or       │ AI Assistant    │
│  • Files  │  Preview (iframe)             │  chat + quick   │
│  • Sects  │                               │  actions        │
│  • Source │                               │                 │
│    control│                               │                 │
└───────────┴───────────────────────────────┴─────────────────┘
```

### Resizable column widths

Every side-by-side layout ships draggable splitters — a `ResizeHandle` (from
`@cvgood/ui`, styled as `.resize-handle` in the ui stylesheet):

- **Workspace** — Explorer (left) and AI Assistant (right) panes;
- **Messages** — the conversation list.

Drag the grip, or focus it and use `←`/`→` (16px steps), to resize. Widths are
clamped to sane ranges (explorer 180–420px, assistant 240–480px, conversation
list 180–480px) and **persisted in `localStorage`** under `cvgood.columns`.

State lives in `src/columns.ts` (same pattern as `theme.ts`):
`getColumnWidth` reads storage (clamped), `resizeColumn` applies live deltas
while dragging *without* writing to disk on every frame, and `setColumnWidth`
clamps + persists on drag end. `useResizableColumn(region, side)` wires a pane
to its handle — `side` is the edge of the pane the handle sits on
(`"right"` → the pane is left of its handle, `"left"` the mirror image).

Below the 760px stacking breakpoint the hooks return `null` and the splitters
are hidden via CSS, so stored desktop widths never break the stacked mobile
layout.

### Explorer

- **Files** — the project's files, **grouped into folders**. The project's
  main file and the `sections/` folder (for a split document) open the whole
  document; asset folders (`images/`, `originals/`) show a hint instead.
  Click to open, rename (prompt), delete (confirm), create new. The main file
  carries a `main` badge. **Images** use the image icon and are shown as
  dependency files — clicking one shows a hint instead of opening it as text.
- **Upload an image** (image icon in the Files header) stores the image under
  `images/`; then use the editor's **Insert image** button to put it into
  your document.
- **Sections** — the parsed outline of the **currently open file**, rendered
  as a tree, headed by a **Document** row that opens the whole document:
  - kind icons: inline SVG for root/preamble/chapter, `#`/`##`/… for headings;
  - chevrons to expand/collapse;
  - hover actions: **+** (new child section), edit (rename), delete;
  - clicking a row selects the section and scrolls the editor to its first
    line — or, in a **split document**, opens the section's piece file
    (see [Split documents](#split-documents-sections-as-separate-files)).

  Structure/section operations go through `GET/POST /api/projects/:id/structure`
  and target the open file (the API accepts an optional `file` path), so the
  outline is always the file you are editing — not just the main document.
- **Source control** — the third Explorer section (collapsible, git-style):
  push/publish status, the auto/manual commit toggle, the uncommitted
  **changes** list (A/M badge + ± line counts; click to open the file), a
  commit message box + **Commit** button, and recent commits with a button
  for the full history modal. See
  [source-control.md](source-control.md).

### Images in documents

- **Import together** — the catalogue/workspace import accepts multiple files:
  images are stored as dependency files under `images/` and the first document
  drives the main file, so a Markdown document and its pictures arrive in one
  step.
- **Original always kept** — the uploaded file itself is preserved under
  `originals/` as part of the project: PDFs are always kept (the extraction
  only creates the editable copy), and text sources are kept when a
  conversion changed the content. Originals show in the file tree (`orig`
  badge), are served via the `/raw` endpoint and travel with ZIP exports.
- **AI PDF structuring & tags** — PDF imports are cleaned up by the active AI
  provider (including Browser / Gemini web): raw extracted text becomes
  structured Markdown with headings/lists and preserved facts, and auto-tags
  are generated by the same model. Without a configured provider the
  converter's heuristic fallback is used.
- **Separate import** — upload an image from the Explorer (`🖼`), then insert
  it with the editor's **🖼 Insert image** button (at the cursor).
- **Inline vs linked (Markdown)** — small images (≤ 256 KB) are embedded
  directly as data URIs (`![alt](data:image/…)`) — "if it's possible for md,
  do it". Larger images become a relative link to the dependency file
  (`![alt](images/photo.png)`).
- **Exports include images** — the ZIP already contains every file; standalone
  **HTML/PDF exports inline local images as data URIs** so the exported
  document renders them without the project folder. Markdown/LaTeX exports
  keep the relative references.

### Split documents (sections as separate files)

The workspace toolbar's **Split** button divides the main document into
separate section files under `sections/` (the preamble becomes
`00-preamble.<ext>`, each section `NN-<slug>.<ext>`):

- **Select a section** → the editor opens **only that section's piece file**;
  deeper nodes open the piece that contains them.
- **Select the `sections/` folder** (file tree) → the editor shows and edits
  the **whole document with all sections** (the merged main file).
- **Select the root document** (the `Document` row at the top of the section
  tree, or the `main` file) → edit **all sections**.
- There is no manifest: every editable file directly inside `sections/` is a
  piece, merged in name order. Saving a piece **re-merges** the document into
  the main file; saving the main file (or section operations, or **Re-split**)
  **regenerates** the pieces. Deleting/renaming a piece updates the merge.
- The section level that becomes pieces is the most common heading level
  (ties → shallower): a CV with `# Name` + several `## Section` splits at the
  `##` level and keeps the name in the preamble piece.

Helper module `src/splitDoc.ts` mirrors the API's split logic on the client
(`sectionLevel`, `sectionNodesAtLevel`, `pieceForSection`).

### Publish, source control & history (workspace)

- **SourceControlPanel** (Explorer's third section) — git-style, combined with
  the document tree: **Push = publish** (consent: freezes the CV as a
  searchable snapshot; Unpublish withdraws it), an **auto-commit** toggle
  (`commitMode` in project meta: auto commits saves/section edits/imports on
  significant changes, manual leaves everything uncommitted), the uncommitted
  **changes** list (A/M status + ± line counts, click opens the file) and a
  **commit box** (message + Commit → `POST /commit`, refresh history/changes).
  Recent commits inline; **History** opens the full panel.
- **PublishBar** — the same push/unpublish control, rendered inside the
  Source control panel (`variant="panel"`) or standalone in the top bar.
- **VersionHistoryPanel** — the full **git-style history**: every version has
  a short id, message, file, author, date and size; versions of the same file
  are chained via `parentId`. Per-file history via file-filter chips,
  **Compare** (pick any two versions → unified `diffLines` view), per-row
  **Diff** (vs the previous snapshot of the same file), **View** (full
  content) and **Restore** (append-only — a restore is a new commit). An
  audit-log view shows publish/unpublish/restore/commit events. Diffing uses
  the shared `packages/shared/src/diff.ts` LCS implementation (no server
  round-trips; falls back to whole-file replace for very large docs).

  See [source-control.md](source-control.md) for the full model.

### Export menu & print-optimized download

- **HTML and PDF match styling** — the pre-installed templates (and any HTML
  document) are self-contained styled HTML; the **HTML** export returns that
  styled document with local images inlined, and the desktop **PDF** export
  prints the very same HTML through Chromium (`printToPDF`, `preload.cjs` →
  `cvplus:print-pdf`), so PDF, HTML and preview agree pixel-for-pixel. In the
  browser/server path, HTML→PDF uses WeasyPrint when available (otherwise the
  reportlab fallback).

- The **Export ▾** menu (workspace + catalogue) offers ZIP / PDF / Markdown /
  LaTeX / HTML plus the **"Print optimized"** checkbox with a paper size /
  orientation / target-pages popover (`PrintOptionsMenu`).
- The print options are **shared** (`src/exportOptions.ts`) between the
  export menu and the preview's **Export view**, so the preview always shows
  the exact document that will be downloaded.
- In the **workspace**, the menu also offers **Preview before exporting…**
  which switches to the preview tab in export view.

### Catalogue (`/`)

File-explorer-style project list with search (including **auto-tags**), sort and
list/grid view toggle (the compact **list** view is the default). The catalogue
is organised like a **file system**:

- **Explorer layout** — a left sidebar tree lists Documents (root) and a single
  collapsible **Folders** tree (with per-folder counts and a `+` to create a
  folder in the current path). The main pane shows the current folder as a table
  (`Name | Type | Words | Modified | Actions`) with folder rows first followed
  by documents; double-click opens a folder or document. The sidebar collapses
  below 900px.

- **Previews** — every template card and every document card (including
  documents inside folders, Trash and table rows) shows a scaled A4 thumbnail
  rendered from its styled HTML preview (`DocumentPreview.tsx`): templates
  fetch `/api/templates/:id`, documents fetch `/api/projects/:id/preview`
  (raw self-contained HTML for HTML/template documents, converted standalone
  HTML for Markdown/LaTeX, and a locally rendered styled Markdown/LaTeX →
  HTML fallback from `@cvgood/shared` when the converter is offline — never a
  raw-text dump). Clicking a thumbnail opens a full-size preview modal.
  Previews are cached per template and per document `updatedAt`.
- **Folders** — built-in folders are regular folders in the same list/tree as
  user folders: **Templates** (25 pre-installed styled HTML/CSS templates across
  distinct layouts — sidebar, vertical band, editorial masthead, timeline,
  pastel cards, high-contrast, portfolio grid, metrics and cover letters — each
  card with its accent colour swatch), **Imported** (default import target), and
  **Trash**, followed by user folders (`Work`, `Work/2026`, …). The same folder
  list feeds the explorer, the main-pane folder rows/cards and
  `MoveToFolderDialog`, so it never claims there are no folders while built-in
  or document folders exist. A breadcrumb (`📁 Documents / …`) shows the current
  path; user folder rows/cards offer rename and delete actions (delete confirms
  and moves contained documents to Trash). Documents are listed only when
  directly inside the current folder.
- **Creating and importing** — **+ New folder** creates a folder in the current
  path; **📁 Import folder** preserves the imported directory tree (one
  document per directory group); regular imports land in the current folder or
  the default **Imported** folder. `+ New project` also creates in the current
  folder.
- **Quick select & right-click operations** — starring a document adds it to
  the **Quick select** menu; right-clicking a document (catalogue, tabs or
  quick select) offers **Use for AI**, copy/paste, **Move to folder…**
  (`MoveToFolderDialog`), rename, share link, export, archive and
  **delete → Trash**. The card/table actions and star buttons remain available.
- **Delete → next document** — deleting a project confirms, then opens the
  project that takes its place in the current list (Overleaf's project
  switcher); when nothing is left, the catalogue shows the empty state. The
  just-deleted project is never re-selected, even if the list hasn't
  refreshed yet.
- **Empty state** — when there are no documents the page shows a logo,
  headline and two entry points: **+ Create document** (opens
  `NewProjectDialog`) and **Import document** (opens the file picker).
- **Activity** — the toolbar's **Activity** button opens `ActivityPanel`, the
  global git-reflog feed (own events for the user, everything for admins).

### HR search (`/hr/candidates`)

- Full-text + filter bar (format, skills, location, tags), sort and paging.
- Cards with profile chips; actions: View CV (rendered from the published
  snapshot), private Notes, Save/Unsave shortlist, Message.
- `CandidateViewModal` renders the published content as HTML (converted via
  `/api/convert/to`); `NotesPanel` manages the HR's own private notes.

### Messages (`/messages`)

- Left: conversation list with unread badges; right: thread with read
  receipts. HRs start conversations from candidate cards; candidates reply in
  the same thread.

### AI settings (Model & AI)

- **Settings → Model & AI** mirrors Interview Assistant's provider interface:
  a grouped provider picker (**Built-in**, **Hosted APIs**, **Local / custom**,
  **Browser**), provider summary/hint, API key, model field with a
  suggested-models menu, Base URL only for local/custom providers, “Get a …
  API key” / install links and **Test connection**.
- **Browser (Gemini web)** is the free Google-online option (no API key): Chat
  URL (default `https://gemini.google.com/app` + Reset), **Automate Gemini web
  in the background**, Chromium status + **Install Chromium** (Playwright
  managed build, same as Interview Assistant), **Test browser**, **Open to sign
  in**, and advanced browser options (offscreen, include images, auto-open
  fallback, custom Chromium executable).
- The assistant header provider dropdown uses the same grouped categories and
  names.

### Document tools (blocks, templates, target pages)

The workspace topbar **Tools** menu (visible for editable files) offers:

- **Content blocks** (`BlocksPanel`): splits the open document into blocks
  (Markdown `##` sections, LaTeX `\section`, HTML `<section>`; `#`/header is the
  preamble). Copy a block to the block clipboard (`clipboardBlock`, persisted
  in localStorage), paste it here or into **another open document** — the
  pasted block is re-rendered in the destination's format and style (HTML
  uses the destination's `<section>`/heading classes; Markdown/LaTeX get
  semantic markup), facts are kept verbatim and neither document is broken
  (pure helpers in `@cvgood/shared` `blocks.ts`). Also Duplicate, Move up/down
  and Delete. Block edits save immediately (they can run while the document is
  in Preview mode, where the editor's autosave isn't mounted).
- **Apply template…** (`TemplateApplyDialog`): re-applies a chosen template to
  the current CV non-destructively via `POST /api/projects/:id/apply-template`;
  the previous main file stays and both are stored as versions in History.
- **Target page count…** (`PageCountDialog`): shows the **rendered** page count
  (`POST /api/projects/:id/measure-pages`, render→PDF→count), lets you pick a
  target (1–4) and ask the AI for a suggestion (`POST /api/projects/:id/page-assist`).
  Suggestions are previewed first and written only on explicit **Apply
  suggestion** (as a new version). Unavailable/error states are shown honestly
  (no provider configured, model failure, converter unreachable).

### Editor / Preview

- CodeMirror via `@uiw/react-codemirror`, languages by extension:
  `.md` → `markdown()`, `.tex` → `StreamLanguage.define(stex)`,
  `.html` → `html()`.
- **Autosave**: 1.2 s debounce after typing + `Ctrl/Cmd+S`; status shown as
  "Unsaved changes / Saving… / Saved / Save error".
- **Section sync**: the status bar shows the section containing the cursor;
  clicking a section in the tree scrolls the editor to it.
- **Preview**: converts the current file (Markdown/LaTeX) to HTML via
  `/api/convert/to` and renders it in an iframe (`srcdoc`) with a small CSS
  reset. HTML files (including the pre-installed HTML/CSS CV templates) preview
  directly with their own inline styles — the default neutral "Paper" skin is
  not injected over an HTML document that already has its own `<style>`, so the
  template colours/columns render as designed. A refresh button re-runs the
  conversion.
- **Preview is the default tab for HTML and PDF documents** — `.html`/`.htm`
  documents (including every pre-installed template), projects imported from a
  PDF, and `.pdf` files open on the **Preview** tab; Markdown/LaTeX still open
  on the Editor. PDFs render in the app via the Chromium PDF viewer pointing at
  `/api/raw/…` (the Editor is disabled for them).
  **Images** referenced from the document are rewritten to the raw file
  endpoint (`/api/projects/:id/files/…/raw`) so the iframe renders them.
  The preview **defaults to the white "Paper" skin** — a print-like rendering
  that matches the exported document (white background, dark ink). The
  toolbar's **style dropdown** (`▢ Paper` / `🖍 Color paper` / `◐ Follow app
  theme` / `📜 Sepia` / `☾ Dark`) can turn the white theme off — skins override
  the document colors for *previewing only*: the override stylesheet is
  injected client-side (no re-conversion), the choice persists in
  `localStorage` (`cvgood.previewSkin`, module `src/previewSkin.ts`), and the
  iframe background follows the skin so there are no white edges around the
  document.
  **Color paper** is paper that keeps the document's colors: only the page
  (background + base ink + header chrome) is turned into white paper —
  headings, links, code and tables keep their own colors, and converted
  documents render with the light theme's green accent.
- **Section navigation in the preview**: selecting a section/subsection in
  the Explorer tree scrolls the preview to that heading (with a brief
  highlight flash) — the same jump the editor does. The section→heading index
  is built client-side from the preview HTML (`DOMParser`, matching headings
  to section-node titles order-sensitively, `src/components/PreviewPane.tsx`
  helpers `buildSectionHeadingIndex`/`scrollToSectionHeading`); the scroll
  targets the frame's same-origin document, so selections that arrive before
  the frame finishes loading are honored on `load`.
- **Export view (preview ↔ export link)**: the toolbar's **Export view**
  toggle renders the document *exactly as it will be exported* — converted
  with the same options (app theme + the print settings: paper size /
  orientation / target pages) and **no skin override**, so it is true
  WYSIWYG. For HTML/template documents export view fetches the actual styled
  HTML export (`fetchExportHtml` — inlined images + print CSS), so it displays
  the same self-contained document that is downloaded. The print settings live in a shared, persisted module
  (`src/exportOptions.ts`, `localStorage` key `cvgood.export`) edited from
  the export menu; changing them while export view is on **re-converts the
  preview live**. The export menu (workspace) offers **Preview before
  exporting…** which opens the preview tab in export view. When "Print
  optimized" is off, export view shows the plain app-themed standalone
  document (like the export without print options).

### AI Assistant

- Provider selector (internal / OpenAI-compatible / Gemini; unconfigured
  providers are disabled with a "not configured" badge).
- Quick actions: **Summarize**, **Outline**, **Stats**, **Translate** (with a
  19-language picker), **Adapt to job ad** (paste an HR advertisement — the
  CV is adapted to match it truthfully, with an honest "Gaps" note instead of
  invented facts), and **Ask about this doc**.
- **Editable prompts**: the ✎ button opens the "Assistant prompts" editor —
  the main prompt of every tool can be edited and reset to default; edits
  persist in `localStorage` (`cvgood.prompts`, module `src/aiPrompts.ts`).
  Translate/Adapt prompts use `{language}` / `{jobAd}` placeholders that are
  filled automatically.
- **Match document format** — a checkbox above Send asks the model to output
  a complete document in the open file's format (Markdown/LaTeX/HTML).
- **Use the result** — after a reply, **💾 Save as version** replaces the open
  document with the result (saved through the normal path → a new entry in
  version history) and **📄 New document** creates a new project from it and
  opens it.
- Chat bubbles with streaming text; Enter to send, Shift+Enter for newline;
  **Stop** aborts the in-flight stream.
- The document (content + outline) is attached automatically so answers are
  grounded in the open file.

## Editor parity with Overleaf

We compared the workspace against the Overleaf editor page snapshot shipped in
`Examples/edit/` (`Awesome CV - Online LaTeX Editor Overleaf.html`). The table
below maps Overleaf's editor surface to our components — everything Overleaf
has that matters for a CV editor is covered:

| Overleaf editor | CVgood workspace | Notes |
| --- | --- | --- |
| Project name (editable) | topbar name input | rename commits on blur/Enter |
| Version menu (Rename, History, Download PDF/ZIP, Export docx/md/html, Make a copy) | Export ▾ (ZIP/PDF/Markdown/LaTeX/HTML) + History + rename | `docx` and "copy" not offered (out of scope) |
| Submit | **Publish** (PublishBar) | consent-gated, snapshots the CV for HR search |
| Share | (social layer — planned) | share links are on the roadmap |
| File tree (New file / New folder / Upload, nested folders) | **Files** panel: + New file, rename, delete, `main` badge | folder creation + tree upload are a small follow-up (API already supports folders via `parentDir`) |
| File outline (sections of the open file) | **Sections** tree | follows the open file (see above); empty state text provided |
| Editor (Code/Visual) | CodeMirror editor + Preview tab | no rich-text "Visual" mode — the section tree is the structural editor |
| AI assistant | **AssistantPanel** | provider selection, quick actions, streaming, doc-grounded |
| Search file | (not present) | Ctrl/Cmd+F in the browser covers it |
| Settings / Help | Settings modal (AI + cloud + profile) | Help absent |

Notably, Overleaf's outline for this CV says *"We can't find any sections or
subsections in this file"* (the PDF import is not a thing in Overleaf — the
outline comes from LaTeX macros). Our differentiator: the **PDF import
pipeline invents the structure** (see `docs/conversion-and-pdf.md`), so an
imported CV always gets a real, editable outline.

## State management

One Zustand store (`src/store/useStore.ts`) with slices:

- `projects` / `archivedProjects` + `loadProjects`
- `current` (meta + files + structure) + `loadProject`
- editor: `currentFile`, `content`, `dirty`, `saveStatus`,
  `openFile` / `setContent` / `saveFile` / `refreshStructure`
- preview: `previewHtml`, `previewLoading`, `previewError`, `previewExport`
  (`setPreviewExport` — the export-view toggle), `refreshPreview`
- sections: `selectedSectionId`, `addChildSection`, `renameSection`,
  `deleteSection`
- AI: `aiSettings`, `messages`, `streaming`, `sendMessage`, `quickPrompt`
- versioning: `history`, `auditEntries`, `loadHistory`, `loadAudit`,
  `restoreVersion`
- activity: `activity`, `loadActivity` — global git-reflog feed
- cloud: `cloudStatus`, `loadCloudStatus`, `cloudPush`, `cloudPull`
- UI: `settingsOpen`, `confirm`, `toasts`, `addToast`/`removeToast`
- layout: `columns.ts` — draggable pane widths persisted in `localStorage`
  (`cvgood.columns`; see [Resizable column widths](#resizable-column-widths))
- preview: `previewSkin.ts` — preview-only style (**paper/white by default**,
  or auto/sepia/dark) persisted in `localStorage` (`cvgood.previewSkin`; see
  [Editor / Preview](#editor--preview))
- export: `exportOptions.ts` — the **shared print/export settings** (paper /
  orientation / pages) persisted in `localStorage` (`cvgood.export`); the
  export menu and the preview's Export view both read/write it, keeping the
  preview linked to the export

All HTTP goes through `src/api/client.ts` — a typed fetch wrapper plus:

- `streamChat(...)` — reads the SSE stream from `POST /api/ai/chat` with
  `ReadableStream`, buffers `data:` lines, invokes `onChunk`, resolves on
  `done:true`, rejects on an `error` chunk.
- `exportProject(...)` — GET downloads via `window.open` for text/zip. For
  PDF in the desktop app, `window.cvplus.printPdf` receives the exact styled
  HTML export and Chromium prints it (`printToPDF`), so the PDF matches the
  HTML export/template styling; without the bridge it falls back to the server
  PDF download (blob→anchor).

## Styling & themes

### The @cvgood/ui library

Every **single UI component** is provided by the shared library package
`packages/ui` (`@cvgood/ui`) and consumed by the app:

- **Components** — `Button` (primary/secondary/danger, sizes, block,
  contrast-safe disabled states), `Badge` (default/muted/role/unread/
  published/saved/notes), `Chip` (tags), `Logo` (brand SVG), `Icon` (shared
  24×24 inline-SVG icon set — stars, settings, folders, files, actions, theme
  and provider glyphs — so icons stay optically sized and centred on macOS,
  Windows and Linux), `ResizeHandle` (draggable pane splitter with keyboard
  support). More primitives get added there as the app grows — components, not
  ad-hoc markup.
- **Styles** — `@cvgood/ui/styles.css` (imported once in `main.tsx`) owns the
  shared component classes (`.btn*`, `.badge*`, `.chip*`, menus, modals,
  toasts, forms, theme switcher) **and the two theme palettes** (the `:root`
  CSS custom properties). `apps/web/src/styles.css` is app-level only
  (layout, pages, workspace).
- **Contrast guarantee** — `packages/ui/src/__tests__/contrast.test.ts`
  computes WCAG contrast ratios for every token pairing in both themes and
  fails when text falls below AA (≥ 4.5, ≥ 3 for the tiny decorative badge
  tints). Disabled buttons use explicit dim-but-readable colors per variant
  instead of a plain opacity fade. Primary buttons fill with a dedicated
  `--accent-strong` (deeper blue in dark mode) so the white label keeps AA,
  and their hover state overrides the generic button hover (which would
  otherwise paint them dark) by brightening the fill instead.

### Themes: dark (navy) & light (blue-tinted)

CV Plus uses its own **warm-blue identity** so it reads as a distinct product
next to Interview Assistant (which keeps the teal palette in the Second Life
store). The app ships two named themes: **dark = deep navy** (default) and
**light = blue-tinted** (page background `#f2f7fd`, panels `#ffffff`, raised
surfaces `#ffffff`, borders `#c9d9ee`, accent `#1b63b8`). Dark mode: page
`#071426`, panels `#0f2540`, raised `#153354`, accent `#6cb6ff`,
`--accent-strong` `#1f5fa8`. The palette values are
declared once in `packages/design-tokens/src/index.ts` and mirrored as static
CSS under `:root` / `:root[data-theme="light"]` in
`packages/ui/src/styles.css`; a drift-guard test
(`apps/web/src/test/theme.test.tsx`) fails if the two copies diverge, and a
WCAG contrast suite (`packages/ui/src/__tests__/contrast.test.ts`) holds every
text pairing to AA.

The brand is an inline-SVG logo (`packages/ui` → `Logo`, accent tile +
document sheet + checkmark) used in the app header and the login card; the
favicon (`public/favicon.svg`) mirrors it. Because the logo is inline SVG, its
tile follows `--accent`, so it re-themes automatically.

- **Selection** — a single `ThemeMenu` button (sun/moon icon) toggles
light↔dark directly; there is no Light/Dark/Auto picker anymore. The
preference still defaults to `auto` (follow the OS via
`prefers-color-scheme`) until the first toggle, and persists in
`localStorage` (`cvgood.theme`).
- **Application** — `src/theme.ts` owns the state and exposes `data-theme` +
`color-scheme` on `<html>`; the CSS picks the palette from that attribute. A
small inline script in `index.html` applies the same resolution *before first
paint*, so there is no flash of the wrong theme. `main.tsx` calls
`initTheme()` for the SPA path.
- **Editor** — the CodeMirror theme follows the resolved theme
(`EditorPane`), and its custom styles use the CSS variables (`--bg-hover`,
`--accent-dim`, …), so highlighting stays readable in both palettes.
- **Mobile** — `apps/mobile/lib/theme.ts` mirrors the navy dark palette;
OS-driven light/dark switching on the native app is a planned follow-up
(the screens style from a static palette at module scope today).

### Translations (i18n)

UI strings are translated with a small dependency-free layer in
`apps/web/src/i18n/`:

- **`en.ts`** is the reference dictionary (every key lives there first),
  **`ru.ts`** is the Russian translation. Keys are flat dotted strings grouped
  by screen (`login.*`, `catalogue.*`, `ws.*`, `explorer.*`, `tools.*`, …).
- **`index.tsx`** — `t(key, vars)` looks a key up in the active locale, falls
  back to English and then to the key itself (a partial dictionary never breaks
  the UI); `{name}` placeholders are interpolated by `interpolate`. The
  preference persists in `localStorage` (`cvgood.locale`), the resolved locale
  is exposed on `<html lang>`, and the first visit picks a supported language
  from `navigator.languages` (falling back to English).
- **Components** call the `useI18n()` hook (`{ locale, setLocale, t }`), which
  re-renders on change — the same pattern as `useTheme()`.
- **`LanguageMenu`** in the header is a compact globe button showing the
  current short code (`EN` / `RU`) that cycles to the next locale; its
  accessible label names the language.
- **Adding a language** — add a `Locale` id to `LOCALES`, create
  `<lang>.ts` with the same keys as `en.ts`, and add it to `DICTIONARIES`.
  The parity tests in `src/test/i18n.test.tsx` fail if a dictionary is missing
  or has extra keys relative to English.
- English stays the default so every existing test (which asserts English
  labels) keeps passing; Russian is covered across the shell, login, catalogue,
  workspace, explorer, dialogs, preview, assistant, settings, license gate and
  HR/messages pages.
- **AI tools follow the UI language** — the assistant chips and their tooltips
  (`ai.tool.<id>.label` / `.desc`), the Translate target-language picker
  (localized option labels, canonical English values passed to the prompt), the
  auto-filled draft prompts (placeholder strings, job-ad hint, ask prompt, the
  “match doc format” suffix) and the **default prompt of every tool**
  (`ai.prompt.<id>`, e.g. the Russian “Переведи этот документ на {language}…”)
  are localized. `getPrompts()` starts from the locale defaults and falls back
  to English; a prompt the user edited is always kept as-is, and
  “Reset to default” restores the active locale's default. Tool IDs
  (`Summarize`, `Translate`, …) remain the stable prompt keys in
  `localStorage`

### Responsive layout

`styles.css` ends with three breakpoints:

| Width | Behavior |
| --- | --- |
| `≤ 960px` | side panes slim down (explorer 220px, assistant 280px, conversation list 240px) |
| `≤ 760px` | header wraps (tagline hidden); workspace stacks — explorer becomes a top strip (≤32vh), assistant becomes a bottom sheet (55vh); messages stack list-over-thread; catalogue toolbar goes single-column with a full-width search; **splitters are hidden and stored column widths are ignored** |
| `≤ 480px` | modals become bottom sheets, inner `min-width`s are relaxed, login/cards padding shrinks, the catalogue table scrolls horizontally |

The catalogue card grid and HR results use `minmax(min(…, 100%), 1fr)` so a
card never overflows the viewport, and the project table sits in a
`.table-scroll` wrapper for horizontal scrolling on phones.

## Tests

Vitest + Testing Library (`apps/web/src/test/`):

- `client.test.ts` — fetch wrapper: JSON, error normalization, the 401
  handler, and SSE parsing in `streamChat`.
- `store.test.ts` — auth / publishing / messaging slices incl. failure paths.
- `auth.test.tsx` — LoginPage tabs, validation, login flow.
- `CatalogueView.test.tsx` — renders projects/actions (incl. **auto-tag chips**
  and **tag search**), archive, export menu, delete confirmation (incl.
  **delete → next-project navigation** and the **empty state with
  create/import**), new-project dialog, global activity panel (client mocked).
- `folders.test.tsx` — file-system catalogue: folder cards and direct-child
  documents, breadcrumb navigation into nested folders, create/rename/delete
  folder (prompt/confirm), folder-tree import preserving nested folders, and
  `MoveToFolderDialog`.
- `documentOps.test.tsx` — quick select, right-click operations (copy/paste,
  move dialog, share/trash), Templates folder and ShareDialog/SharePage.
- `VersionHistoryPanel.test.tsx` — git-style history: per-file filter chips,
  compare with unified diff, row-level diff vs parent.
- `diff.test.ts` — the shared `diffLines`/`splitLines` utility (insert,
  delete, replace, CRLF, empty, large-input fallback).
- `Explorer.test.tsx` — renders the file list and nested section tree, fires
  rename/delete through the store (client mocked).
- `hr.test.tsx` — HR search + role guard, version history list.
- `guards.test.tsx` — routing guards (unauth → login, HR nav visibility),
  PublishBar, MessagesPage.
- `theme.test.tsx` — theme module (auto/system resolution, persistence,
  `data-theme` application, subscriber re-renders), the ThemeMenu (single
  light↔dark toggle), and the **styles.css ↔ design-tokens drift guard**.

The client module is always mocked; the zustand store is a module singleton
so tests reset the slices they depend on in `beforeEach`. `matchMedia` is
stubbed in `src/test/setup.ts` (jsdom lacks it), and `PointerEvent` is
polyfilled there (jsdom also lacks it) so pointer-drag tests — e.g. the
`ResizeHandle` splitter — work. Full guide:
[docs/testing.md](../docs/testing.md).
