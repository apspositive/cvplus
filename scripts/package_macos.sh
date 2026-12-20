#!/bin/sh
set -eu

# Builds macOS desktop artifacts for CV Plus (DMG + ZIP), mirroring Interview
# Assistant's distribution layout.
#
# Environment:
#   VERSION          marketing version (default: package.json version)
#   ARCHS            "universal" (default) or "x64", "arm64", "x64 arm64"
#   CODESIGN_IDENTITY  optional Developer ID Application identity
#   NOTARIZE=1       electron-builder notarization (APPLE_ID, APPLE_APP_PASSWORD, APPLE_TEAM_ID)
#   BUILD_CONVERTER=0  skip embedding the Python converter binary
#
# Outputs: dist/CVPlus-<version>-macos-<arch>.dmg / .zip
#          dist/SHA256SUMS.txt

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"

VERSION="${VERSION:-$(node -p "require('./package.json').version")}"
ARCHS="${ARCHS:-universal}"
OUT="$ROOT/dist"

echo "Building CV Plus $VERSION for macOS ($ARCHS)"

node scripts/build_desktop.mjs

if [ "${BUILD_CONVERTER:-1}" = "1" ]; then
    if ! node scripts/build_converter.mjs; then
        echo "warning: converter binary was not built — the app will use an external converter if available."
    fi
fi

mkdir -p "$OUT"

# electron-builder's DMG target runs dmgbuild through Python. Make sure a
# working Python 3 is selected even when the first `python3` on PATH is broken
# (e.g. a wrong-architecture Homebrew install).
if [ -z "${PYTHON_PATH:-}" ]; then
    if ! python3 -c "import sys" >/dev/null 2>&1; then
        if [ -x /usr/bin/python3 ] && /usr/bin/python3 -c "import sys" >/dev/null 2>&1; then
            export PYTHON_PATH=/usr/bin/python3
        fi
    fi
fi

cd "$ROOT/apps/desktop"

# A signing identity is optional; without one electron-builder skips signing.
if [ -z "${CSC_IDENTITY_AUTO_DISCOVERY:-}" ] && [ -z "${CODESIGN_IDENTITY:-}" ]; then
    export CSC_IDENTITY_AUTO_DISCOVERY=false
fi
if [ -n "${CODESIGN_IDENTITY:-}" ]; then
    export CSC_NAME="$CODESIGN_IDENTITY"
fi

ARCH_FLAGS=""
for ARCH in $ARCHS; do
    case "$ARCH" in
        universal) ARCH_FLAGS="$ARCH_FLAGS --universal" ;;
        x64|arm64) ARCH_FLAGS="$ARCH_FLAGS --$ARCH" ;;
        *) echo "error: unsupported ARCH '$ARCH' (use universal, x64 or arm64)" >&2; exit 1 ;;
    esac
done

# Build each requested architecture (electron-builder accepts one --<arch> per run).
if [ "$ARCHS" = "universal" ]; then
    npx --no-install electron-builder --mac --universal --config electron-builder.yml --publish never
else
    for ARCH in $ARCHS; do
        npx --no-install electron-builder --mac "--$ARCH" --config electron-builder.yml --publish never
    done
fi

cd "$ROOT"
( cd "$OUT" && shasum -a 256 CVPlus-* > SHA256SUMS.txt 2>/dev/null || sha256sum CVPlus-* > SHA256SUMS.txt )
echo
echo "macOS packages complete:"
ls -1 "$OUT"/CVPlus-*macos* "$OUT/SHA256SUMS.txt" 2>/dev/null || true
