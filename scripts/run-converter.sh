#!/usr/bin/env bash
# Start the Python converter service (FastAPI) on :8000 with live reload.
# Usage: ./scripts/run-converter.sh   (or `npm run dev:converter`)
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -x services/converter/.venv/bin/uvicorn ]; then
  echo "Converter venv not found — run ./scripts/setup.sh first." >&2
  exit 1
fi

cd services/converter
echo "==> Starting converter (FastAPI) on :${CONVERTER_PORT:-8000}"
exec .venv/bin/uvicorn app.main:app --reload --host 127.0.0.1 --port "${CONVERTER_PORT:-8000}"
