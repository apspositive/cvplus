# Deployment

CVgood ships as three services. This guide covers releasing the **web app**
and building the **iOS / Android apps**.

## Topology

```mermaid
graph LR
    U["Browser (web SPA)"] --> P["Reverse proxy (Caddy/nginx) — HTTPS"]
    P -->|"/api"| A["API (Express) :4000"]
    P -->|"static"| W["Web build (nginx container)"]
    M["iOS / Android app"] -->|"HTTPS + Bearer token"| A
    A --> C["Converter (FastAPI) :8000"]
    A --> D[("data/ volume")]
    subgraph "same host / compose"
      W
      A
      C
    end
```

- The **web SPA** is served as static files; `/api` is reverse-proxied to the
  API so the browser never needs CORS.
- **Native apps** call the API directly over HTTPS with `Authorization:
  Bearer <token>` (no cookies, no CORS involved).
- The **converter** is only reachable from the API (do not expose it publicly).

## Production checklist

| Item | Setting | Where |
| --- | --- | --- |
| Secret | `JWT_SECRET` — long random string | `.env` / secrets |
| Cookies | `COOKIE_SECURE=true` (web over HTTPS) | `.env` |
| Seeding | `SEED_DEMO=false` | `.env` |
| CORS | `CORS_ORIGINS=https://your-domain` (only if the API is called cross-origin by a browser) | `.env` |
| Data | Persistent volume for `DATA_DIR` + backups | compose / volume |
| HTTPS | Reverse proxy with automatic TLS | Caddy / nginx |
| Rate limit | Auth endpoints already rate-limited in-app | built-in |
| Health | `GET /api/health`, converter `/health` | monitoring |

## Web release (Docker)

```bash
docker compose up --build -d
```

- `converter` — python:3.11-slim + pandoc.
- `api` — node:20-alpine, named volume at `/data`.
- `web` — nginx serving the built SPA, proxying `/api` to the api service.

Front it with a TLS reverse proxy. Example Caddyfile:

```
cvgood.example.com {
    reverse_proxy 127.0.0.1:5173   # or the web container's port
}
```

(nginx config lives in `apps/web/nginx.conf` if you prefer plain nginx.)

### Manual deployment (no Docker)

```bash
./scripts/setup.sh
npm run build                      # builds apps/web/dist
# serve apps/web/dist statically + proxy /api to the API:
#   api:  PORT=4000 JWT_SECRET=... COOKIE_SECURE=true SEED_DEMO=false npm run start --workspace @cvgood/api
#   conv: uvicorn app.main:app --host 127.0.0.1 --port 8000
```

## Mobile release

The mobile apps are Expo apps in `apps/mobile` (see its README). Releases use
**EAS Build**:

```bash
cd apps/mobile
npx eas-cli@latest build --platform all --profile production
npx eas-cli@latest submit --platform all
```

For production point the app at your HTTPS API URL (Settings → API URL, or
pre-set `DEFAULT_API_URL` in `lib/api.ts` before building).

## Desktop release (macOS / Windows / Linux)

CV Plus also ships as an Electron desktop app using the same distribution
matrix as Interview Assistant — macOS `.dmg`/`.zip`, Windows NSIS setup `.exe`,
Linux `.deb`/`.tar.gz` — built by `scripts/package_macos.sh`,
`scripts/package_windows.ps1` and `scripts/package_linux.sh` (CI matrix in
`.github/workflows/desktop-release.yml`). The desktop shell bundles the web UI
and Node API and serves them from loopback; see
[desktop-packaging.md](desktop-packaging.md) for details.

## Backups & data safety

The entire state lives under `DATA_DIR` (projects, users, messages, versions,
audit, published snapshots, AI settings). Back up the volume regularly
(`rsync`/snapshot); restoring a backup restores everything. The project
`history.jsonl` + `audit.jsonl` give you point-in-time recovery beyond the
filesystem snapshot.

## Scaling notes

- Everything is file-based (JSONL stores). This is fine up to thousands of
  projects on one host; beyond that, move `storage/` behind a database while
  keeping the API contract (`packages/shared`) unchanged.
- The converter is stateless and can be scaled horizontally behind the API.
- Search is an in-memory scan of published snapshots — swap `search.ts` for a
  real index (SQLite FTS / Meilisearch / OpenSearch) when the candidate count
  grows.
