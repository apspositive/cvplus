# CVgood Mobile (Expo / React Native)

iOS + Android apps for CVgood, built with **Expo SDK 52** and **expo-router**.
They talk to the same Node.js API as the web app, using **bearer tokens**
(`POST /auth/login?token=true`) instead of cookies. Tokens are stored in the
OS keychain (`expo-secure-store` → Keychain / Keystore).

## What's implemented

- **Auth** — login / register, session restore, auto-logout on 401.
- **Catalogue** — project list, create, archive/restore, delete.
- **Workspace** — files, **publish/unpublish** (the consent toggle; publishing
  requires **salary expectations** — amount, currency, rate hour/day/month/year),
  import from the device (`expo-document-picker`), simple text editor,
  **section tree** (create/rename/delete), **version history** (view list +
  restore) and audit.
- **HR workspace** — candidate search/filter (cards show the salary
  expectation + internal cost rating), CV viewer (WebView-rendered from the
  published snapshot), private notes, shortlist, messaging.
- **Messages** — conversation list, thread with read receipts.
- **Settings** — API base URL (required on physical devices), profile edit.

## Run it

```bash
# one-time (from the repo root): npm install
cd apps/mobile
npm run ios      # iOS simulator
npm run android  # Android emulator
npm start        # Expo dev server (scan QR with Expo Go)
```

### Pointing the app at your API

- **iOS simulator / Android emulator**: the API is reachable at
  `http://localhost:4000/api` (set it in **Settings → API URL**).
- **Physical device**: use your machine's LAN IP
  (`http://192.168.x.x:4000/api`). The API must listen on `0.0.0.0` —
  `scripts/dev.sh` binds `127.0.0.1`, so for device testing run
  `uvicorn app.main:app --host 0.0.0.0` (converter) and start the API with
  `HOST=0.0.0.0` (or use `docker compose`). iOS ATS and Android cleartext are
  already enabled in `app.json` for local HTTP dev; use HTTPS in production.

## Builds & stores

Use **EAS Build** for real device builds and store submissions:

```bash
npx eas-cli@latest login
npx eas-cli@latest build --platform ios --profile production
npx eas-cli@latest build --platform android --profile production
npx eas-cli@latest submit --platform ios
npx eas-cli@latest submit --platform android
```

`app.json` already contains `bundleIdentifier` (`dev.cvgood.app`) and Android
`package` — change them to your own reverse-domain before releasing.

## Monorepo notes

- The app imports types from `@cvgood/shared` (`import type` only, so Metro
  never needs to bundle the package).
- `metro.config.js` watches the workspace root and resolves node_modules from
  both the app and the hoisted root.
- Keep `expo`, `expo-router`, `react-native` and the `react-native-*` native
  deps aligned with the Expo SDK (`npx expo install --check`).
- Validation: `npm run typecheck` and `npm run export` (bundles for iOS and
  Android without a simulator).

## Testing

```bash
npm run test:mobile    # jest (jest-expo) — currently covers lib/api.ts
npx jest               # same, from inside apps/mobile
```

The tests mock `expo-secure-store` and stub `fetch` per test; see
`__tests__/api.test.ts`. The full testing map for all packages lives in
[`docs/testing.md`](../docs/testing.md).

## Security notes

- The bearer token is stored in the OS secure store, not AsyncStorage.
- Never log tokens; the API never returns tokens on GET endpoints.
- For production, serve the API over HTTPS and set `COOKIE_SECURE=true` (the
  web app) — the mobile app only uses bearer tokens.
