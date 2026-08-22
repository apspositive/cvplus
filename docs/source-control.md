# Source control (git-style)

CVgood treats every document like a small git repository. The **Source control
panel** lives in the left sidebar, combined with the file/section tree — the
same mental model as VS Code's Source control view or Visual Studio's Git
Changes window.

## The model

| Git | CVgood |
| --- | --- |
| Working tree | The project's files on disk |
| HEAD | The latest committed version of each file (`history.jsonl`) |
| **Changes** | Files whose content differs from HEAD (added / modified, with ± line counts) |
| **Commit** | `POST /api/projects/:id/commit` — appends one version per changed file with a message |
| **Push** | Publish — freezes the CV as a searchable snapshot for HRs (the candidate's consent) |
| **Pull / clone** | Cloud push/pull, ZIP export — see [cloud-storage.md](cloud-storage.md) |

Important privacy property: **an HR never sees the working tree, changes or
unpublished commits** — only the pushed snapshot (`published.json`), exactly
as before. Source control is owner/admin-only.

## Commit modes (`ProjectMeta.commitMode`)

Every project has a commit mode, toggled in the Source control panel (and
patchable via `PATCH /api/projects/:id`):

- **`auto` (default)** — significant changes are committed automatically:
  saves (`PUT /files/*`), section edits (`POST /structure/sections`) and
  imports append a version with a sensible message ("Saved", "Section
  change", "Imported <name>"). A save that did **not** change the content is
  skipped — no no-op commits. Manual commits are still possible (e.g. a
  "Release candidate" message).
- **`manual`** — nothing is committed automatically. Saves, section edits and
  imports update the working tree only; history grows exclusively when you
  type a message in the Source control panel and press **Commit** (all
  changes or a file subset via `files: [...]`).

Restores and publishes always create a version ("Restored from <id>",
"Published") regardless of the mode — they are explicit checkpoints, not
ambient writes.

## The panel

The Source control section in the Explorer shows, for the project owner:

- **Push (publish)** — the consent control: private state shows **Push**;
  published state shows the date and **Unpublish**. Pushing freezes the
  current main file as a searchable snapshot (see
  [security-and-collaboration.md](security-and-collaboration.md)).
- **Auto-commit toggle** — switches `commitMode` between `auto` and `manual`.
- **Changes** — every file that differs from HEAD: status letter (A added /
  M modified), path and `+N −M` line counts computed with the shared LCS
  `diffLines` util (so the numbers match the history diff). Clicking a row
  opens the file. "Working tree clean ✓" when there is nothing to commit.
- **Commit box** — message input + **Commit** button (disabled without
  changes or a message; Enter commits). Committing appends the versions,
  clears the changes and refreshes history/audit.
- **Recent commits** — the last five versions inline; the **History** button
  opens the full version-history modal (per-file filter, compare any two
  versions with a unified diff, restore — append-only).

## API

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/projects/:id/changes` | `{ changes: FileChange[] }` — added/modified files vs HEAD, owner/admin only. |
| POST | `/api/projects/:id/commit` | body `{ message, files?: string[] }` → `{ committed: DocVersionSummary[], message }`. 400 when there is nothing to commit or the message is blank. |
| PATCH | `/api/projects/:id` | `{ commitMode?: "auto" \| "manual" }` (among the other meta fields). |

Fail-safe behavior:

- `GET /changes` only ever reads — it never creates versions.
- The Source control panel degrades to "no changes" if the API is down; it
  never blocks editing.
- Commits are atomic per request: either all selected changes are versioned
  or (on error) none — each `appendVersion` writes one JSON line, so a
  partial failure leaves a consistent, readable history.
- Deleting a file does not create a "deleted" change: the file's versions
  remain in history as the record, and the global activity feed logs
  `file.deleted`.

## Why this design

- **Consent stays explicit** — pushing (publishing) always asks for
  confirmation and is instantly revocable.
- **History is append-only** — commits, restores and publishes never rewrite
  the past; the audit trail (`audit.jsonl`) and the global activity feed
  (`activity.jsonl`) log who did what.
- **Auto by default, manual when it matters** — candidates who want a quiet
  history switch to manual; everyone else gets a full audit trail without
  thinking about it.
