# Desktop packaging (macOS / Windows / Linux)

CV Plus ships as a desktop app **on the same three-platform matrix as Interview
Assistant**:

| Platform | Script | Artifact(s) |
| --- | --- | --- |
| macOS 13+ (Intel + Apple Silicon) | `scripts/package_macos.sh` | `dist/CVPlus-<version>-macos-<arch>.dmg`, `.zip`, `dist/SHA256SUMS.txt` |
| Windows 10/11 (x64) | `scripts/package_windows.ps1` | `dist/CVPlus-<version>-windows-x64-setup.exe` (NSIS), `dist/SHA256SUMS.txt` |
| Ubuntu 22.04/24.04+ | `scripts/package_linux.sh` | `dist/CVPlus-<version>-linux-<arch>.deb`, `.tar.gz`, `dist/SHA256SUMS.txt` |

`scripts/package_all.sh` builds the packages for the host platform and prints
the commands for the other two (Electron installers are built on their target
OS — see the CI matrix below).

## How it works

`apps/desktop` is an Electron shell that:

1. starts the **CV Plus Node API** in-process from a bundled CommonJS build
   (`apps/desktop/build/api.cjs`, produced by esbuild from `apps/api`),
2. serves the built React UI from the same loopback origin (`WEB_DIST` →
   `apps/desktop/build/web`), so cookies and `/api` need no CORS/proxy,
   and bundles the `Templates/` folder (`extraResources` → `templates`, passed
   to the API as `TEMPLATES_DIR`),
3. optionally launches the **Python converter** binary
   (`apps/desktop/build/converter/cvplus-converter`, built with PyInstaller),
   or falls back to an external converter / graceful degradation,
4. opens a native window (1440×920, min 1024×680) against
   `http://127.0.0.1:<free-port>`,
5. exposes a narrow preload bridge (`preload.cjs`) so PDF export can print the
   exact styled HTML export with Chromium (`webContents.printToPDF`) — this
   keeps template CSS, colours, columns, inline images and `@page` print
   settings identical between the preview, HTML export and PDF export on macOS,
   Windows and Linux.

All pre-installed templates live in the repository `Templates/` folder (one
subfolder per template + `Templates/manifest.json`); the desktop package ships
the same folder. Every template is a self-contained HTML/CSS document
(`index.html`, inline `<style>`, print-ready `@page` rules) so it renders and
prints identically without any external assets. Everything is loopback-only. User data (projects, settings, AI
keys, cloud folder, JWT secret) lives under Electron's `userData` directory
(`~/Library/Application Support/CV Plus`, `%APPDATA%\CV Plus` on Windows,
`~/.config/CV Plus` on Linux).

## Build the desktop payload

```bash
npm ci
node scripts/build_desktop.mjs      # web build + api bundle + web copy
node scripts/build_converter.mjs    # optional: standalone Python converter
npm run desktop:build               # alias for build_desktop.mjs
```

`node scripts/build_converter.mjs` needs Python 3.9+ (set `PYTHON=/path` to
choose one). If PyInstaller cannot build on the machine, the desktop app still
works for editing and AI and will connect to `CONVERTER_URL` when a converter
is available.

## macOS

```bash
./scripts/package_macos.sh
# optional signed + notarized release:
CODESIGN_IDENTITY="Developer ID Application: Your Name (TEAMID)" \
NOTARIZE=1 APPLE_ID="you@example.com" APPLE_TEAM_ID="TEAMID" \
APPLE_APP_PASSWORD="app-specific-password" \
VERSION=0.2.0 ./scripts/package_macos.sh
```

* `ARCHS` defaults to `universal` (x86_64 + arm64); pass `ARCHS=arm64` for a
  local single-architecture build.
* Without a Developer ID, the app is unsigned/ad-hoc and Gatekeeper warns on
  other Macs (fine for local testing).
* `BUILD_CONVERTER=0` skips embedding the Python converter.

## Windows

```powershell
.\scripts\package_windows.ps1 -Version 0.2.0 -Arch x64
```

Produces an NSIS installer with Start Menu / Desktop shortcuts, per-user
install and an uninstaller. Requires Node 18+; the build runs on Windows.
Signing uses the standard electron-builder environment variables
(`CSC_LINK` / `CSC_KEY_PASSWORD` or a Windows certificate store identity).

## Linux

```bash
VERSION=0.2.0 ./scripts/package_linux.sh
```

Builds a `.deb` (installs under `/opt/CV Plus` with a desktop entry) and a
portable `.tar.gz`. `BUILD_CONVERTER=0` skips the Python converter binary.

## CI/CD matrix

`.github/workflows/desktop-release.yml` builds all three platforms in parallel
on `macos-14`, `windows-latest`, and `ubuntu-22.04`, uploading the artifacts and
`SHA256SUMS.txt` from each job.

## Linux packages

The `.deb` installs `cvplus` with a desktop entry (`Office;Utility;`) and a
CLI launcher. The portable `.tar.gz` extracts to a folder containing the
`cv-plus` executable.
