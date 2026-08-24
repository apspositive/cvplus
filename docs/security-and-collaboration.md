# Authentication, privacy & the HR workspace

CVgood is multi-role: **candidates** store and edit their documents/CVs,
**HRs** search published CVs, take notes and contact candidates, and
**admins** manage users. Personal data safety is the guiding principle.

## Accounts & roles

| Role | Can |
| --- | --- |
| `candidate` | Create/edit their own projects, publish/unpublish CVs, chat |
| `hr` | Search published CVs, view CVs, write private notes, shortlist, message candidates |
| `admin` | Everything + manage user roles |

- **Registration** — the very first account ever created becomes an admin;
  every other registration is a candidate. Admins promote/demote users via
  `PATCH /api/admin/users/:id`.
- **Demo accounts** are seeded when the user store is empty and `SEED_DEMO`
  is on (default in dev):
  - `candidate@cvgood.dev` / `candidate123`
  - `hr@cvgood.dev` / `hr123456`
  - `admin@cvgood.dev` / `admin123`
  - plus a sample published CV so the HR workspace works out of the box.

## How authentication works

1. Passwords are hashed with **scrypt** (random salt, constant-time compare) —
   never stored or transmitted in plaintext.
2. On login/register the API issues a **JWT** (HMAC-SHA256, `JWT_SECRET`)
   and stores it in an **httpOnly, SameSite=Lax cookie** (`cvgood_session`).
   The cookie is invisible to JavaScript, which protects against XSS token
   theft.
3. Every API route (except `/health` and auth endpoints) requires a valid
   session. Expired/invalid sessions get `401`; the UI redirects to `/login`.
4. **Role is re-checked from the user store on every request** — a JWT that
   outlives a role change (e.g. a demoted admin) loses the old privileges
   immediately.
5. `POST /api/auth/login` and `/auth/register` are **rate-limited**
   (10 attempts / minute / IP+email) to slow down brute force.
6. **Social sign-in** (Google / Microsoft / Apple) is optional and configured
   via the `OAUTH_*` environment variables. It uses the OIDC authorization
   code + PKCE + state + nonce flow; accounts are linked only when the
   provider **verified** the email, and OAuth-created accounts are
   passwordless. Full setup guide: [docs/oauth.md](oauth.md).

### Configuration

```bash
JWT_SECRET=change-me-to-a-long-random-string   # REQUIRED for production
SESSION_TTL_SECONDS=604800                     # session length (7 days)
COOKIE_SECURE=true                             # set true behind HTTPS
SEED_DEMO=true                                 # demo accounts + sample CV
```

## Privacy model ("personal data safety first")

- **Private by default.** Every project belongs to its owner
  (`ProjectMeta.ownerId`). Other users get `403`; lists only show your own
  projects (admins see all).
- **Publishing is the consent action.** A CV only becomes visible to HRs when
  the owner explicitly publishes it. Publishing freezes the current main file
  into a **snapshot** — HRs see only that snapshot, never live files, other
  files, history, notes, or version diffs. Unpublishing removes the snapshot
  immediately (consent withdrawal). Publishing **requires salary
  expectations** (amount, currency, rate), which are stored in the snapshot
  and shown to HRs as the derived internal cost rating — see
  [salary-and-cost-rating.md](salary-and-cost-rating.md).
- **No PII in search results.** HR search returns curated profile fields
  (name, headline, skills, location, tags), the published content and the
  salary expectation the candidate chose to attach — never
  email addresses or account metadata.
- **Contact stays in-app.** HRs message candidates through the built-in
  messenger; emails are never exchanged or exposed. An HR can only start a
  conversation with a candidate who has **at least one published CV**.
- **HR notes are private per HR.** Notes attach to a project but are stored
  per author and only visible to that author; candidates never see them.
- **Audit trail.** Publish/unpublish/restore, HR CV views and note changes are
  appended to the project's `audit.jsonl` (who, what, when).
- **Rate limiting** on auth endpoints and **path traversal protection** at the
  storage layer and in ZIP extraction protect the data plane.

## Versioning & source control

- **Git-style source control** — the working tree is compared to the last
  commit (HEAD); uncommitted changes are listed in the History panel
  (added/modified files with ± line counts). **Commit = history add**: an
  explicit commit (or an auto-commit in `auto` mode) appends an **immutable
  version** to the project's `history.jsonl`.
- **Commit modes** — `auto` (default): saves, section edits and imports are
  committed automatically (no-op saves are skipped). `manual`: nothing is
  committed until the user commits from the panel. Restores and publishes
  always append a version — they are explicit checkpoints.
- **Publish (formerly "push")** — publishing freezes the current main file
  into a searchable **snapshot** for HRs (the consent action) and requires
  salary expectations; unpublishing removes it immediately. HRs only ever see
  the snapshot, never the working tree, uncommitted changes, other files,
  history, notes or diffs.
- The UI shows the full history; each version can be **viewed** or
  **restored**. Restoring never rewrites history — it appends a new version
  pointing at the old content.
- History, changes and audit are visible only to the owner (or an admin) —
  HRs never see them.
- Endpoints: `GET /changes`, `POST /commit`, `GET /history`,
  `GET /history/:versionId`, `POST /history/:versionId/restore`, `GET /audit`,
  `PATCH /projects/:id { commitMode }`. See [source-control.md](source-control.md).

## The HR workspace

- **Search & filter** — `GET /api/hr/candidates` supports full-text `q`,
  `format`, `skills`, `location`, `tags`, `sort` (recent/name/relevance) and
  pagination. Only published CVs are indexed. Each result carries the
  candidate's `salary`, the derived `costRating` (1 = low … 5 = high) and the
  **document tags frozen in the published snapshot** (the `tags` filter
  matches those).
- **View CV** — `GET /api/hr/candidates/:projectId` returns the published
  snapshot content + profile; the UI renders it as HTML.
- **Notes** — per-HR private notes on any published CV.
- **Shortlist** — HRs can save/un-save candidates (`/api/hr/saved`).
- **Messaging** — conversations between HR and candidate, unread counts,
  read receipts (`readAt`).

## Data locations

```
data/
├── users/<id>.json          # accounts (scrypt hash, profile)
├── saved/<hrId>.json        # per-HR shortlists
├── messages/<convId>.json   # conversation metadata
├── messages/<convId>.jsonl  # messages (append-only)
├── projects/<id>/
│   ├── project.json         # meta incl. ownerId, published, publishedAt
│   ├── files/…
│   ├── history.jsonl        # immutable versions
│   ├── audit.jsonl          # security-relevant events
│   ├── published.json       # the public snapshot
│   └── notes/<hrId>.jsonl   # private HR notes
└── settings.json            # AI provider settings (keys)
```

## GDPR-oriented notes

- Consent is explicit (publish) and revocable (unpublish removes the snapshot).
- Deleting a project deletes its files, history, audit, snapshot and notes.
  Delete the user record to remove accounts (admin).
- Message threads are stored per conversation; there is no cross-service
  sharing. If you deploy behind TLS, enable `COOKIE_SECURE` and a strong
  `JWT_SECRET`.
