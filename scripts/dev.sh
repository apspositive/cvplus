#!/usr/bin/env bash
# Start all three services with live reload (requires: npm install + venv done).
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f package.json ]; then
  echo "Run ./scripts/setup.sh first." >&2
  exit 1
fi

trap 'kill 0' EXIT INT TERM

echo "==> Starting converter (FastAPI) on :8000"
(cd services/converter && exec .venv/bin/uvicorn app.main:app --reload --host 127.0.0.1 --port "${CONVERTER_PORT:-8000}") &

sleep 1

echo "==> Starting api (Express) on :4000"
npm run dev:api &

sleep 1

echo "==> Starting web (Vite) on :5173"
npm run dev:web
