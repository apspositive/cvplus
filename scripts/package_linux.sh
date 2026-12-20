#!/bin/sh
set -eu

# Builds Linux desktop artifacts for CV Plus (.deb + portable .tar.gz),
# mirroring Interview Assistant's distribution layout.
#
# Environment:
#   VERSION            marketing version (default: package.json version)
#   BUILD_CONVERTER=0  skip embedding the Python converter binary
#
# Outputs: dist/CVPlus-<version>-linux-<arch>.deb / .tar.gz
#          dist/SHA256SUMS.txt

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"

VERSION="${VERSION:-$(node -p "require('./package.json').version")}"
OUT="$ROOT/dist"

echo "Building CV Plus $VERSION for Linux"

node scripts/build_desktop.mjs

if [ "${BUILD_CONVERTER:-1}" = "1" ]; then
    if ! node scripts/build_converter.mjs; then
        echo "warning: converter binary was not built — the app will use an external converter if available."
    fi
fi

mkdir -p "$OUT"
cd "$ROOT/apps/desktop"
npx --no-install electron-builder --linux --config electron-builder.yml --publish never

cd "$ROOT"
( cd "$OUT" && sha256sum CVPlus-* > SHA256SUMS.txt 2>/dev/null || shasum -a 256 CVPlus-* > SHA256SUMS.txt )
echo
echo "Linux packages complete:"
ls -1 "$OUT"/CVPlus-*linux* "$OUT/SHA256SUMS.txt" 2>/dev/null || true
