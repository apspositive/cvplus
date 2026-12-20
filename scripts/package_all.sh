#!/bin/sh
set -eu

# Build desktop packages for the current host platform and report how to build
# the others (matching Interview Assistant's Scripts/package_all.sh).
#
# Electron installers are platform-specific: run this script (or the matching
# package_* script) on macOS, Linux, and Windows respectively — the included
# GitHub Actions workflow builds all three in a matrix.

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

case "$(uname -s)" in
    Darwin)
        "$ROOT/scripts/package_macos.sh"
        ;;
    Linux)
        "$ROOT/scripts/package_linux.sh"
        ;;
    *)
        echo "Run scripts/package_windows.ps1 in PowerShell on Windows." >&2
        exit 1
        ;;
esac

cat <<'EOF'

--------------------------------------------------------------------------
Desktop installers per platform:
  - macOS:   scripts/package_macos.sh   → dist/CVPlus-*-macos-*.dmg + .zip
  - Windows: scripts/package_windows.ps1 → dist/CVPlus-*-windows-*-setup.exe
  - Linux:   scripts/package_linux.sh   → dist/CVPlus-*-linux-*.deb + .tar.gz

Electron installers are built on their target OS (or via the included
.github/workflows/desktop-release.yml matrix). See docs/desktop-packaging.md.
--------------------------------------------------------------------------
EOF
