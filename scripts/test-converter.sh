#!/usr/bin/env bash
# Run the Python converter tests inside its venv.
set -euo pipefail
cd "$(dirname "$0")/../services/converter"
if [ -d .venv ]; then
  exec .venv/bin/python -m pytest -q
else
  exec python3 -m pytest -q
fi
