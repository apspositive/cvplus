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

Global chrome: app header (role-aware nav, user menu with profile/logout),
`SettingsModal`, `ConfirmDialog`, toasts. Unauthenticated visitors are
redirected to `/login`; expired sessions bounce there automatically via the
client's 401 handler.

## Auth state

- The store keeps `user` + `authLoaded`; `loadMe()` restores the session on
  boot. `login/register/logout/updateProfile` wrap the API calls.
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
  carries a `main` badge. **Images** (`🖼`) are shown as dependency files —
  clicking one shows a hint instead of opening it as text.
- **Upload an image** (`🖼` in the Files header) stores the image under
  `images/`; then use the editor's **🖼 Insert image** button to put it into
  your document.
- **Sections** — the parsed outline of the **currently open file**, rendered
  as a tree, headed by a **Document** row that opens the whole document:
  - kind icons: `#`/`##`/… for headings, `📄` for the preamble, `🗂` for root;
  - chevrons to expand/collapse;
  - hover actions: **+** (new child section), ✎ rename, 🗑 delete;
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

### Publish, history & tags (workspace)

- **Explorer tabs** — the left sidebar switches between **Project** (files +
  sections) and **History** (renamed from "Source control"; includes the tags
  manager).
- **SourceControlPanel** (Explorer's History tab) — git-style: **Publish**
  (consent: freezes the CV as a searchable snapshot; **salary expectations
  are mandatory** — amount, currency and rate hour/day/month/year, converted
  to an internal 1..5 **cost rating** HRs see — see
  [salary-and-cost-rating.md](salary-and-cost-rating.md); Unpublish withdraws
  it), an
  **auto-commit** toggle (`commitMode` in project meta: auto commits
  saves/section edits/imports on significant changes, manual leaves
  everything uncommitted), the uncommitted **changes** list (A/M status + ±
  line counts, click opens the file) and a **commit box** (message + Commit
  → `POST /commit`, refresh history/changes). Branches inline; **History**
  opens the full panel. Selecting the **publish line** opens the **published
  document + metadata** in the editor window instead of the source diff.
- **Tags (in the History panel)** — the document's tags: **Auto-tag**
  (extract top keywords from the main document), add/remove freely, and the
  git-style **version tags** (`published-…` etc.) with **Checkout**. The
  document tags are frozen into the publish snapshot so HRs can find the CV
  by them.
- **PublishBar** — the publish/unpublish control (with the salary form),
  rendered inside the History panel (`variant="panel"`) or standalone in the
  top bar.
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

### Preview page, print settings & export

- The **Preview** page (`PreviewPane`) hosts the **print-optimized options**
  (`PrintOptionsMenu`): the **Print** button in the preview toolbar opens the
  paper size / orientation / target-pages popover. Changing them re-renders
  the preview live (via the shared `src/exportOptions.ts`), and the
  **Export view** toggle shows exactly the document that will be downloaded.
- The **Export ▾** menu (workspace + catalogue) offers the formats (ZIP /
  PDF / Markdown / LaTeX / HTML) plus **🖨 Print**, which renders the document
  with the same export settings and opens the browser print dialog (hidden
  same-origin iframe in `src/print.ts`). It still applies the currently saved
  print settings (`getExportOptions()` at export/print time).
- The preview toolbar also carries the **CV template** menu and the
  **Preview style** (page style) menu — no icons, just labels.

### Internationalization (`src/i18n/`)

- Lightweight string-as-key i18n: `t("Save")` looks up the current locale's
  dictionary; English is the identity, so untranslated keys degrade to
  English. `{placeholders}` are interpolated via params (`t("Message {name}", { name })`).
- **11 locales**: en, cs, de, es, fr, it, ru, sr, tr, uk, zh — full key parity
  enforced by `src/test/i18n.test.ts`. The **Language** menu in the header
  switches the UI language (persisted in `cvgood.locale`, applied to
  `<html lang>`); components re-render via `useLocale()`.
- The store's toasts use `t()` too, so they follow the current locale.

### Error handling & logging (web)

- `src/api/client.ts` — network failures become a friendly
  "Network error — check your connection" message, non-JSON success bodies
  and malformed errors are surfaced clearly, and 401s still trigger the
  session-expired redirect.
- `src/components/ErrorBoundary.tsx` — catches render-time crashes and shows a
  recoverable fallback (reload / try again) instead of a blank screen.
- `src/logger.ts` — a small console logger (`[cvgood] <LEVEL>`) used by the
  store's best-effort background calls (structure refresh, changes, audit,
  activity) so silent degradation stays diagnosable without toasting the user.
- **Optimizations**: `updateMeta` patches the catalogue lists in place instead
  of refetching on every tag/name/meta change; the Explorer's full-text
  section search is memoized (`useMemo`) so it only recomputes when the query,
  document text or structure change.

### Catalogue (`/`)

Overleaf-style project list with search (including **auto-tags**), sort and a
card/table view toggle. Additional behaviours:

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
  reset. HTML files preview directly. A refresh button re-runs the conversion.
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
  WYSIWYG. The print settings live in a shared, persisted module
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

One Zustand store (`src/store/useStore.ts`) composed of per-domain slices in
`src/store/slices/` (one file per domain; `types.ts` owns the shared types and
the full `CVgoodStore` shape). Every slice's `set`/`get` are typed against the
full store, so slices cross-call each other freely (e.g. the editor slice
reloads the working tree after a save) — the merge completes before any action
can run:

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
- `exportProject(...)` — GET downloads via `window.open` for text/zip and
  blob→anchor for PDF.

## Styling & themes

### The @cvgood/ui library

Every **single UI component** is provided by the shared library package
`packages/ui` (`@cvgood/ui`) and consumed by the app:

- **Components** — `Button` (primary/secondary/danger, sizes, block,
  contrast-safe disabled states), `Badge` (default/muted/role/unread/
  published/saved/notes), `Chip` (tags), `Logo` (brand SVG),
  `ResizeHandle` (draggable pane splitter with keyboard support). More
  primitives get added there as the app grows — components, not ad-hoc markup.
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
  `--accent-strong` (deeper teal in dark mode) so the white label keeps AA,
  and their hover state overrides the generic button hover (which would
  otherwise paint them dark) by brightening the fill instead.

### Themes: dark (teal) & light (pistachio)

The app ships two named themes: **dark = teal** (default) and **light =
pistachio**. The light UI is tinted pistachio throughout (no pure-white
panels): page background `#e7eedb`, panels `#f2f6ea`, raised surfaces
`#f7faf2` — dimmer, softer contrast than plain white. The palette values are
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
- **Mobile** — `apps/mobile/lib/theme.ts` mirrors the teal dark palette;
OS-driven light/dark switching on the native app is a planned follow-up
(the screens style from a static palette at module scope today).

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
