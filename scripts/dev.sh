#!/usr/bin/env bash
# Start all three services with live reload (requires: npm install + venv done).
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd)"

if [ ! -f package.json ]; then
  echo "Run ./scripts/setup.sh first." >&2
  exit 1
fi

trap 'kill 0' EXIT INT TERM

# Pick the converter virtualenv: the dev one created by setup.sh (.venv),
# otherwise the build venv (.venv-build) used for the desktop payload.
# Resolve it to an ABSOLUTE path here, before any `cd services/converter`,
# so the subshell does not double the relative prefix.
CONVERTER_DIR="$ROOT/services/converter"
CONVERTER_BIN=""
for candidate in "$CONVERTER_DIR/.venv" "$CONVERTER_DIR/.venv-build"; do
  if [ -x "$candidate/bin/uvicorn" ]; then
    CONVERTER_BIN="$candidate/bin/uvicorn"
    break
  elif [ -x "$candidate/bin/python" ] && "$candidate/bin/python" -m uvicorn --version >/dev/null 2>&1; then
    CONVERTER_BIN="$candidate/bin/python"
    break
  fi
done

if [ -z "$CONVERTER_BIN" ]; then
  echo "Converter venv not found — run ./scripts/setup.sh to create services/converter/.venv." >&2
  echo "Continuing without the converter (API + web still start; PDF features degrade)." >&2
else
  echo "==> Starting converter (FastAPI) on :${CONVERTER_PORT:-8000} using $(basename "$(dirname "$(dirname "$CONVERTER_BIN")")")"
  if [[ "$CONVERTER_BIN" == */uvicorn ]]; then
    (cd "$CONVERTER_DIR" && exec "$CONVERTER_BIN" app.main:app --reload --host 127.0.0.1 --port "${CONVERTER_PORT:-8000}") &
  else
    (cd "$CONVERTER_DIR" && exec "$CONVERTER_BIN" -m uvicorn app.main:app --reload --host 127.0.0.1 --port "${CONVERTER_PORT:-8000}") &
  fi
fi

sleep 1

echo "==> Starting api (Express) on :4000"
npm run dev:api &

sleep 1

echo "==> Starting web (Vite) on :5173"
npm run dev:web
