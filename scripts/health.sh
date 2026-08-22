#!/usr/bin/env bash
# Quick health check for all services.
set -uo pipefail

API="${API_URL:-http://127.0.0.1:4000}"
CONV="${CONVERTER_URL:-http://127.0.0.1:8000}"

echo "==> Converter health"
curl -sS --max-time 3 "$CONV/health" || echo "converter: UNREACHABLE ($CONV)"

echo ""
echo "==> API health"
curl -sS --max-time 3 "$API/api/health" || echo "api: UNREACHABLE ($API)"

echo ""
echo "==> Frontend"
curl -sS --max-time 3 -o /dev/null -w "web: HTTP %{http_code}\n" http://127.0.0.1:5173/ || echo "web: UNREACHABLE (http://127.0.0.1:5173)"
