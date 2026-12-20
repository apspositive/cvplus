# Catalogue, archive & cloud storage

## The catalogue

The home page (`/`) is the document catalogue: every project is a card showing
its name, format badge, stats (words, sections), and last-updated time.

Card actions:

- **Open** — go to the workspace.
- **Export ▾** — download the project as ZIP, or the main document converted
  to PDF / Markdown / LaTeX / HTML.
- **☁ Push** — upload a ZIP snapshot to cloud storage.
- **Archive / Restore** — move projects in and out of the archive (the
  "Archived" toggle shows archived projects; they keep all their data).
- **Delete** — permanently removes the project folder (with confirmation).

Toolbar actions:

- **New project** — name + format (Markdown / LaTeX / HTML); a template main
  file is created (`main.md` / `main.tex` / `index.html`).
- **Import** — pick a PDF / HTML / LaTeX / Markdown file: a project is created
  and the file is imported (PDFs are text-extracted first). Inside the
  workspace you can also import additional files into the current project.

## Export

- **ZIP** — the whole project: `files/` + `project.json` (created with
  `archiver`). This is the interchange format for cloud push/pull.
- **Single format** — the project's main file converted to the requested
  format (PDF is served as binary; text formats as plain text). Converting to
  the file's own format simply downloads the file.

## Cloud storage

`CloudStorage` is an interface in the API with two implementations:

### Local cloud (default, zero config)

A simulated cloud: ZIPs are written to `CLOUD_LOCAL_DIR`
(default `./data/cloud/<key>.zip`). Useful for backups and for testing
push/pull locally without any external service.

### S3-compatible cloud

Configure via env:

```bash
CLOUD_PROVIDER=s3
S3_ENDPOINT=https://...        # optional; omit for AWS
S3_REGION=us-east-1
S3_BUCKET=my-bucket
S3_ACCESS_KEY_ID=...
S3_SECRET_ACCESS_KEY=...
```

Works with AWS S3, MinIO, Cloudflare R2, Backblaze B2, etc. (anything
S3-compatible). The implementation uses `@aws-sdk/client-s3`.

### WebDAV cloud

Configure via env to use any WebDAV server (Nextcloud, ownCloud, Koofr, Box
WebDAV, ...):

```bash
CLOUD_PROVIDER=webdav
WEBDAV_URL=https://cloud.example.com/remote.php/dav/files/<user>
WEBDAV_USERNAME=<user>
WEBDAV_PASSWORD=<app-password>     # use an app password, not your login
WEBDAV_DIR=cvplus                  # sub-folder inside the WebDAV root (default "cvplus")
```

The implementation uses `fetch` with PROPFIND / MKCOL / PUT / GET / DELETE and
HTTP Basic auth. `WEBDAV_DIR` is created automatically if missing.

### Push / Pull

- **Push** (`POST /api/cloud/push`): builds a ZIP of the project and uploads
  it; returns a `key` (`<uuid>-<project-name>`).
- **Pull** (`POST /api/cloud/pull`): downloads the ZIP, extracts it with a
  built-in zlib-only ZIP reader (`apps/api/src/utils/unzip.ts`), and creates a
  **new project** from it (fresh id, name from the stored metadata, current
  time). This makes the cloud a one-way-sync backup/restore mechanism — pull
  never overwrites existing projects.
- **Status** (`GET /api/cloud/status`): provider, location, and the item list
  (name, size, updatedAt).

### Where you can use it

- **Settings → Cloud** tab: see status, list items, **Pull** any item into a
  new project, **Push** the currently open project.
- **Catalogue**: per-card **☁ Push**.

## Migration bundle (move CV Plus to another device)

A *migration bundle* is a single archive (`cvplus-bundle-<timestamp>.cvplus.zip`)
holding **all** of the signed-in user's non-trashed documents (active and
archived): files (including `images/` and `originals/`), `project.json`
metadata, `history.jsonl` version history and `audit.jsonl`, plus the user's
folders. Layout:

```
bundle.json                     manifest: {format:"cvplus-bundle", version:1, app:"CV Plus", exportedAt, projects:[…], folders:[…]}
folders.json                    { folders: ["Work", "Work/2026", …] }
projects/<oldId>/project.json   sanitized metadata (share/publish/trash flags stripped)
projects/<oldId>/files/...      document files
projects/<oldId>/history.jsonl  version history
projects/<oldId>/audit.jsonl    per-project audit log
```

Endpoints:

- `GET /api/bundle/export` → the archive as an attachment
  (`cvplus-bundle-<stamp>.cvplus.zip`), with `X-Bundle-Projects` /
  `X-Bundle-Folders` headers.
- `POST /api/bundle/import` → multipart `file` (the archive). Restores every
  project as a **new** project (fresh id, owned by the signed-in user), restores
  the folders via `ensureFolder`, and returns `BundleImportResult`
  (`imported`, `folders`, `errors`, `total`). Existing documents are never
  overwritten; per-project failures are reported in `errors` and a partially
  written project is rolled back. Invalid / non-bundle / newer-version archives
  are rejected with `400`.
- `POST /api/cloud/push-bundle` → uploads the whole workspace bundle to the
  configured cloud provider (local, S3 or WebDAV); returns `{ key, projects, folders, size }`.
- `POST /api/cloud/pull-bundle` → body `{ key }`; restores a bundle found in
  cloud storage (same semantics as `POST /api/bundle/import`; pulls a
  single-document archive with `400`).

Public artifacts (share tokens, published snapshots, HR state) are **not**
carried in a bundle — consent is device/account specific.

### Where you can use it (UI)

- **Catalogue toolbar → Backup & migrate** (`BundleDialog`): download a bundle,
  import a bundle file, back up the workspace bundle to cloud storage, restore
  a cloud bundle, or send the downloaded file to another device/person.
- **Settings → Cloud → Backup & migrate** opens the same dialog.
