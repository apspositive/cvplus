# History, tags & publish (git-style)

CVgood treats every document like a small git repository. The **History tab**
(renamed from "Source control") lives in the left sidebar, combined with the
file/section tree — the same mental model as VS Code's Source control view or
Visual Studio's Git Changes window. **Tags** (document tags + git-style
version tags) live inside the History tab.

## The model

| Git | CVgood |
| --- | --- |
| Working tree | The project's files on disk |
| HEAD | The latest committed version of each file (`history.jsonl`) |
| **Changes** | Files whose content differs from HEAD (added / modified, with ± line counts) |
| **Commit** | `POST /api/projects/:id/commit` — appends one version per changed file with a message |
| **Publish** | Publish — freezes the CV as a searchable snapshot for HRs (the candidate's consent). Requires salary expectations |
| **Pull / clone** | Cloud push/pull, ZIP export — see [cloud-storage.md](cloud-storage.md) |

Important privacy property: **an HR never sees the working tree, changes or
unpublished commits** — only the pushed snapshot (`published.json`), exactly
as before. Source control is owner/admin-only.

## Commit modes (`ProjectMeta.commitMode`)

Every project has a commit mode, toggled in the History tab (and
patchable via `PATCH /api/projects/:id`):

- **`auto` (default)** — significant changes are committed automatically:
  saves (`PUT /files/*`), section edits (`POST /structure/sections`) and
  imports append a version with a sensible message ("Saved", "Section
  change", "Imported <name>"). A save that did **not** change the content is
  skipped — no no-op commits. Manual commits are still possible (e.g. a
  "Release candidate" message).
- **`manual`** — nothing is committed automatically. Saves, section edits and
  imports update the working tree only; history grows exclusively when you
  type a message in the History tab and press **Commit** (all
  changes or a file subset via `files: [...]`).

Restores and publishes always create a version ("Restored from <id>",
"Published") regardless of the mode — they are explicit checkpoints, not
ambient writes.

## The History tab

The History tab in the Explorer shows, for the project owner:

- **Publish** — the consent control: private state shows **Publish**;
  published state shows the salary expectation + internal cost rating, the
  date and **Unpublish**. Publishing **requires salary expectations**
  (amount, currency, rate: hour/day/month/year) — the API rejects a publish
  without them (400). The expectation is annualized and mapped to an
  internal **cost rating** (1 = low … 5 = high) that HRs see in search; see
  [salary-and-cost-rating.md](salary-and-cost-rating.md) and
  [security-and-collaboration.md](security-and-collaboration.md).
- **Auto-commit toggle** — switches `commitMode` between `auto` and `manual`.
- **Changes** — every file that differs from HEAD: status letter (A added /
  M modified), path and `+N −M` line counts computed with the shared LCS
  `diffLines` util (so the numbers match the history diff). Clicking a row
  opens the file. "Working tree clean ✓" when there is nothing to commit.
- **Commit box** — message input + **Commit** button (disabled without
  changes or a message; Enter commits). Committing appends the versions,
  clears the changes and refreshes history/audit.
- **Tags** — the document's **tags** (auto-generated from the main document
  via **Auto-tag**, or added/removed freely) travel with the publish
  snapshot, so HRs can find the CV by them. Below them, git-style **version
  tags** (e.g. the auto-created `published-…` tag) list every tag's target
  version with a **Checkout** button.
- **Branches** — git-style branch refs (checkout switches the working tree to
  a branch head).
- **Committed files / publish line** — recent versions inline; the **History**
  button opens the full version-history modal. Selecting the **publish line**
  (the `Published` version) opens the **published document + its metadata**
  (date, version, tags, salary, cost rating) in the editor window — not the
  raw source diff, because that snapshot is exactly what HRs see.

## API

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/projects/:id/changes` | `{ changes: FileChange[] }` — added/modified files vs HEAD, owner/admin only. |
| POST | `/api/projects/:id/commit` | body `{ message, files?: string[] }` → `{ committed: DocVersionSummary[], message }`. 400 when there is nothing to commit or the message is blank. |
| GET | `/api/projects/:id/refs` | `{ refs }` — head branch, branches and git-style version tags. |
| POST | `/api/projects/:id/refs/checkout` | body `{ branch? \| versionId? }` → restores the version (and optionally sets the head branch). |
| PATCH | `/api/projects/:id` | body may include `{ commitMode?: "auto" \| "manual", tags?: string[] }` (among the other meta fields) — tags replace the document tags (trimmed + deduped). |
| POST | `/api/projects/:id/auto-tags` | extracts the main document's top keywords and merges them into the tags. Best-effort (converter down → keeps current tags). |
| POST | `/api/projects/:id/publish` | body `{ salary: { amount, currency, rate: "hour"\|"day"\|"month"\|"year" } }` → `{ status, snapshot }`. **Salary is mandatory** (400 without it); the internal cost rating is derived from it; the snapshot **freezes the document tags** (see [salary-and-cost-rating.md](salary-and-cost-rating.md)). |
| POST | `/api/projects/:id/unpublish` | body `{}` → `{ status }`. |

Fail-safe behavior:

- `GET /changes` only ever reads — it never creates versions.
- The History tab degrades to "no changes" if the API is down; it
  never blocks editing.
- Commits are atomic per request: either all selected changes are versioned
  or (on error) none — each `appendVersion` writes one JSON line, so a
  partial failure leaves a consistent, readable history.
- Deleting a file does not create a "deleted" change: the file's versions
  remain in history as the record, and the global activity feed logs
  `file.deleted`.

## Why this design

- **Consent stays explicit** — publishing always asks for
  confirmation and is instantly revocable.
- **Salary expectations are mandatory** — a CV cannot be published without
  them; the derived internal cost rating gives HRs a comparable signal.
- **History is append-only** — commits, restores and publishes never rewrite
  the past; the audit trail (`audit.jsonl`) and the global activity feed
  (`activity.jsonl`) log who did what.
- **Auto by default, manual when it matters** — candidates who want a quiet
  history switch to manual; everyone else gets a full audit trail without
  thinking about it.
