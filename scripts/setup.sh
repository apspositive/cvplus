#!/usr/bin/env bash
# One-time setup: install Node deps, create the Python venv, prepare data dirs.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "==> [1/4] Installing Node dependencies (npm workspaces)"
npm install

echo "==> [2/4] Setting up Python converter environment"
CONV_DIR="services/converter"
if [ ! -d "$CONV_DIR/.venv" ]; then
  python3 -m venv "$CONV_DIR/.venv"
fi
"$CONV_DIR/.venv/bin/pip" install --quiet --upgrade pip
"$CONV_DIR/.venv/bin/pip" install --quiet -r "$CONV_DIR/requirements.txt"

echo "==> [3/4] Creating data directories"
mkdir -p data/projects data/cloud data/uploads

echo "==> [4/4] Done."
echo ""
echo "Optional but recommended for high-quality PDF output (not required):"
echo "  brew install pandoc           # universal format conversion"
echo "  brew install --cask basictex  # LaTeX engine for PDF generation"
echo ""
echo "Next steps:"
echo "  ./scripts/dev.sh                    # start converter + api + web"
echo "  open http://localhost:5173          # web UI"
