# Testing

CVgood has test suites in all four packages. This guide explains what is
covered, how to run everything, and how to add tests without breaking the
established patterns.

## Quick reference

| Package | Runner | Command | Count* |
| --- | --- | --- | --- |
| `apps/api` (Node API) | vitest + supertest | `npm run test:api` | 142 |
| `apps/web` (React SPA) | vitest + Testing Library | `npm run test:web` | 166 |
| `apps/mobile` (Expo app) | jest (jest-expo) | `npm run test:mobile` | 6 |
| `services/converter` (FastAPI) | pytest | `npm run test:converter` | 91 |
| `packages/ui` (design system) | vitest | `npm run test --workspace @cvgood/ui` | 6 |
| **All** | — | `npm run test` | 411 |

\* counts as of the current revision; run the commands for live numbers.

TypeScript is checked with `npm run typecheck` (all workspaces, including the
mobile app). The converter can additionally be linted/type-checked with any
Python tooling you prefer (no CI gate is enforced for it).

## What each suite covers

### apps/api — `tests/*.test.ts` (vitest + supertest)

Every test boots the real Express app against a **fresh temp `DATA_DIR`** and
points the converter at a never-listening port, so **no external service is
needed**. Helper: `setupApi()` in `tests/helpers.ts`.

| File | Coverage |
| --- | --- |
| `auth.test.ts` | register/login/logout/`me`, first-user-admin, password rules, duplicate email, rate limiting, invalid sessions, **bearer-token mode** (`?token=true`), role management |
| `oauth.test.ts` | **social sign-in**: providers list, start (302 + signed flow cookie), redirect-target validation, callback (user creation, session, state mismatch), `POST /token` for native apps, **account linking** (identity-first, verified-email linking, unverified rejection) |
| `oauth-module.test.ts` | Apple `client_secret` JWT minting, signed flow-cookie round-trip/tamper detection, open-redirect protection |
| `ownership.test.ts` | private-by-default projects, cross-user 403s, admin access, owner-scoped listing |
| `projects.test.ts` | CRUD, template main files, ZIP export, import (multipart) |
| `images.test.ts` | **images & originals in documents**: upload → `images/`, raw serving + JSON 415, non-image rejection, **multi-file import (doc + images)**, **export inlining (HTML/PDF data URIs)** vs relative refs kept (LaTeX/MD), **original PDF kept under `originals/` after extraction**, **original source kept on conversion** (no copy for same-format) |
| `import.test.ts` | **PDF import**: extract → structured markdown (headings), template adoption, target-format conversion, **automatic tagging persisted on the project meta**, **creation-template cleanup after adoption** (edited main file kept) |
| `files.test.ts` | read/write/rename/delete, traversal rejection, `%` in file names |
| `sections.test.ts` | section ops via a stubbed converter, validation, graceful offline structure, **structure/section-ops on a non-main file via the `file` param** |
| `split.test.ts` | **split documents**: divide into section pieces (preamble/sections/trailer, main untouched), **piece save → re-merge into main**, **main save → re-split (stale pieces removed)**, HTML/heading-less rejection |
| `versioning.test.ts` | every save → version, list/get/restore (append-only), section-op versions, **per-file `?file=` filter, `parentId` git-style chain**, 404s |
| `sourcecontrol.test.ts` | **git-style source control**: working-tree changes (added template, auto-commit clears changes, **no-op save skipped**), **manual mode (saves/section edits uncommitted → modified changes)**, **commit with message / file subset / blank-message & no-change 400s**, audit + activity entries, owner-only |
| `activity.test.ts` | **global activity feed**: create/save/rename/import/archive/publish/delete are recorded, deletion survives project removal, user scoping (own events) vs admin (whole system) |
| `publish.test.ts` | consent lifecycle, **mandatory salary expectations (400 without / invalid)** + `costRating` and **frozen document tags** in status & HR search items, HR visibility before/after publish, snapshot refresh, **tag PATCH normalization + auto-tag degradation**, audit trail, owner-only |
| `hr.test.ts` | search filters (q/skills/location/tags/format — **tags match the published snapshot tags**), pagination, notes privacy per HR, shortlist, role guard |
| `messages.test.ts` | contact guard (published CV required), threads, read marking, participant isolation |
| `convert.test.ts` | proxy routes return 502 with a readable `detail` when the converter is down |
| `profile-admin.test.ts` | `/me` validation, public profiles, admin user listing/role changes, single-format export |
| `ai.test.ts` | provider list with masked keys, settings persistence, internal-provider SSE |
| `cloud.test.ts` | local cloud push/pull round trip, invalid archive → 400 |
| `unzip.test.ts` | stored/deflate entries, nested paths, zip-bomb guard error type |

**Test identity model.** Routes require a session. In test mode (`NODE_ENV=test`)
requests can impersonate a user via `x-test-user-id` / `x-test-role` headers;
a request with neither runs as an admin "test-user". Auth suites use **real
cookies** (`registerUser` helper). This keeps legacy tests simple while the
real auth path is exercised end to end.

### apps/web — `src/test/*.{test,spec}.tsx` (vitest + Testing Library)

jsdom environment; the `client` module is **mocked** (`vi.mock("../api/client")`)
so tests never hit the network. The zustand store is a module singleton —
**always reset the slices you depend on in `beforeEach`**
(`useStore.setState({ user, projects: [], toasts: [], ... })`).

| File | Coverage |
| --- | --- |
| `client.test.ts` | fetch wrapper: JSON/error normalization, body encoding, **401 → unauthorized handler** (except `/auth/me`), **friendly network-error message**, **SSE parsing** in `streamChat`, **`rewriteImageSrcs` / `isImagePath` / `isBinaryPath` / `imageRawUrl`**, multipart `uploadImage` + multi-file `importFile`, **`getChanges` / `commitChanges` JSON payloads** |
| `aiPrompts.test.ts` | editable assistant prompts: defaults per tool, persistence + per-tool reset, corrupt/partial storage fallback, `{language}`/`{jobAd}` placeholder rendering, subscriber notification |
| `AssistantPanel.test.tsx` | assistant tools: chips (incl. Translate/Adapt), **language picker fills the draft**, **job-ad textarea fills the truthful-adaptation draft**, **prompt editor persists and is used by the chips**, **match-document-format toggle**, **Save as version / New document from the result** |
| `store.test.ts` | auth slice (login/logout/loadMe/updateProfile incl. failure paths), publish/unpublish (incl. **auto-tag merging into the meta**), messaging slice, **AI result actions: format instruction on send, save-as-version via the normal save path, new-document creation, no-op without a reply**, **source control slice: loadChanges (success + offline degradation), commitChanges (success refresh + error toast)** |
| `auth.test.tsx` | LoginPage tabs, password validation, login flow, **social sign-in buttons (configured vs unconfigured providers)** |
| `CatalogueView.test.tsx` | project cards, **search filter** (incl. **by auto-tags**), **sort**, **table view**, archive, export menu, delete confirmation (**delete → next-project navigation**, **empty state with create/import**), new-project dialog, **tag chips on cards**, **global activity panel** |
| `VersionHistoryPanel.test.tsx` | **git-style history**: per-file filter chips, **compare with unified diff**, row-level **diff vs parent** |
| `SourceControlPanel.test.tsx` | **git-style History panel**: changes list (status badges + ± counts, click opens file), clean tree, **commit with message**, disabled commit without changes/message, **auto-commit toggle → PATCH commitMode**, **publish flow (mandatory salary expectations → consent)**, **publish line opens the published document + metadata (incl. tags)**, **tags manager (auto-tag, add, remove)**, recent commits inline + full history modal, non-owner hint |
| `diff.test.ts` | shared `diffLines`/`splitLines`: identical, insert, delete, replace, CRLF, empty inputs, **large-input whole-file fallback** |
| `Explorer.test.tsx` | file list + nested section tree, rename/delete through the store, **image upload via the header button**, **image files shown with a badge and never opened as text**, **folder grouping + folder → whole document**, **Document root row**, **section click → piece file in a split document** |
| `splitDoc.test.ts` | split-doc client helpers: section-level heuristic, section-node collection, **section → piece mapping** (incl. deeper nodes, preamble, drift) |
| `hr.test.tsx` | HR search results + role guard, version-history list |
| `guards.test.tsx` | **App routing guards** (unauthenticated → login; HR nav visibility), PublishBar (publish confirm flow, non-owner hidden), MessagesPage list |
| `theme.test.tsx` | theme module (auto/system resolution, persistence, `data-theme` application, subscriber re-renders), ThemeMenu (single toggle light↔dark), **styles.css ↔ design-tokens drift guard** |
| `columns.test.tsx` | column-width module (defaults, clamping, corrupt/invalid storage, live-drag vs commit persistence, stacking-breakpoint gating) + `useResizableColumn`↔`ResizeHandle` wiring (drag grows/shrinks, clamps, keyboard steps, persist-on-release) |
| `ResizeHandle.test.tsx` | splitter component: drag deltas, `resizing` body class, non-primary button ignored, keyboard stepping (vertical ←/→, horizontal ↑/↓) |
| `previewSkin.test.tsx` | preview-style module: **paper (white) default** + persistence + invalid-value fallback, override-stylesheet generation, iframe-document injection (full doc / fragment / auto), frame background per skin |
| `PreviewPane.test.tsx` | style dropdown: **default white paper skin injected**, applying/persisting a skin (Dark/Sepia), switching back to Follow app theme removes the injection; **export view**: converts with the exact export options (theme + print), skips the skin, **live re-conversion when print settings change**, toggling back restores the skin; **print options popover** lives on the preview page; **section navigation**: heading-index helpers (skips root/preamble, inline-markup normalization, title matching in document order, unmatched → no jump), **selecting a section scrolls the preview frame**, unknown ids are ignored |
| `exportOptions.test.ts` | shared export/print options module: defaults, persistence, **stable-reference caching**, invalid-value clamping, subscriber notification |
| `ExportMenu.test.tsx` | export formats from the dropdown, **applies the saved print options (edited on the preview page) to the export**, template + print controls stay out of the menu |
| `i18n.test.ts` | **i18n layer**: English identity fallback, locale switching + `{placeholder}` interpolation, the 11 requested languages, **full key parity across every locale dictionary** (no missing/extra keys) |

> Note: `CatalogueView.test.tsx` is listed once above (its search/sort/table tests live in the same file).

### apps/mobile — `__tests__/*.test.ts` (jest + jest-expo)

The mobile suite focuses on the platform-specific logic (the UI screens are
thin wrappers over `lib/api.ts` + `lib/session.tsx`):

| File | Coverage |
| --- | --- |
| `api.test.ts` | token loading from SecureStore, `Authorization: Bearer` header, token-mode login URL, error normalization, **session-expired hook on 401** (not for login attempts) |

`expo-secure-store` is mocked; `fetch` is stubbed per test and restored after.

### services/converter — `tests/*.py` (pytest)

| File | Coverage |
| --- | --- |
| `test_parsers.py` | markdown/LaTeX/HTML nesting, preamble node, stats, deterministic ids |
| `test_sections.py` | insert/rename/delete in all formats, clamping, sequential ops, unknown ids, plain-dict ops |
| `test_converters.py` | fallback converters, LaTeX escapes, href escaping, PDF via reportlab |
| `test_pdf_import.py` | **pdfminer extraction quality**, text-to-markdown heuristics (headings, hyphen joins, list/contact exclusion, **job-entry nesting under major sections**), end-to-end CV parse, **text retention** (no extracted word is lost in the `.md`), **HTML round-trip** (md → html → md keeps every word and heading structure) — all using the example PDF |
| `test_tags.py` | keyword extraction: frequency ranking, stopword/scaffolding filtering, determinism, `top_n`, digit/punctuation exclusion, Cyrillic, empty input |
| `test_api.py` | all endpoints: health, tools, parse, sections/apply, convert matrix + 422s, extract-text (+ invalid base64), text-to-markdown, **tags** |

### packages/ui — `src/__tests__/*.test.ts` (vitest)

The design-system package is tested headlessly (no DOM needed):

| File | Coverage |
| --- | --- |
| `contrast.test.ts` | **WCAG contrast contract** for both themes (text/bg, accent links, primary/danger button labels, badge tints) + the `contrastRatio`/`wcagAA`/`blend` helpers |

## Running everything

```bash
npm run setup          # one-time
npm run typecheck      # TypeScript across api/web/mobile/shared
npm run test           # all suites (api + web + mobile; converter via script)
npm run test:converter
bash scripts/smoke.sh  # full end-to-end against live services (auth → publish → HR → messaging)
./scripts/health.sh    # service health checks
```

## How to add a test

**API.** Use the existing pattern:

```ts
import { setupApi, registerUser, asUser } from "./helpers";
const { app } = await setupApi();
const { agent } = await registerUser(app, { email: "x@y.dev", password: "password123" });
await agent.get("/api/projects").expect(200);
```

Mock a route with real auth by impersonating:
`request(app).get("/api/admin/users").set("x-test-user-id", "a").set("x-test-role", "admin")`.

If a route depends on the converter (parse/sections/convert), stub the client
(see `tests/sections.test.ts`) or assert graceful 502/offline behavior.

**Web.** Mock the client, seed the store, render:

```tsx
vi.mocked(client.listProjects).mockResolvedValue([meta]);
useStore.setState({ user, projects: [], toasts: [], conversations: [], thread: null });
render(<MemoryRouter><Component /></MemoryRouter>);
expect(await screen.findByText("...")).toBeInTheDocument();
```

Remember: `App` calls `loadMe()` on mount and pages call loaders — default-mock
those (`getMe`, `listProjects`, `getConversations`, ...) or the test will race
with the real mock returns.

**Mobile.** Mock `expo-secure-store` and stub `fetch` (see
`__tests__/api.test.ts`). UI screens are not snapshot-tested.

**Converter.** Plain pytest; use `TestClient(app)` for endpoint tests and call
the pure functions (`parse`, `apply_operations`, `fallback.*`) for unit tests.

## Coverage gaps / where to add next

- **Mobile screens** — happy-path render tests (login, catalogue) with
  `@testing-library/react-native` are a natural next step.
- **Web** — `WorkspaceView` integration (editor autosave + section ops flush)
  and `SettingsModal` are not directly tested. `ActivityPanel` is exercised
  through the `CatalogueView` toolbar test; the git-style history panel
  (file filter / compare / diff) is covered directly in
  `VersionHistoryPanel.test.tsx`.
- **API** — cloud S3 provider and the OpenAI/Gemini network paths are covered
  only by unit-style stubs; test them against a mock SSE server for confidence.
- **Converter** — pandoc/TeX paths are exercised only when those binaries are
  installed (CI should add them).

## The import verification script

`scripts/verify_cv_import.py` is the reproducible end-to-end check for the CV
import pipeline (sections, text retention, HTML conversion, back-conversion,
LaTeX, auto-tags). Run it with the converter venv:

```bash
services/converter/.venv/bin/python scripts/verify_cv_import.py
```

It prints a per-check PASS/FAIL report and exits non-zero on failure, so it can
be wired into CI next to the smoke script. The same invariants are locked into
`services/converter/tests/test_pdf_import.py` and `tests/test_tags.py`, so a
passing `npm run test` already guarantees them.
