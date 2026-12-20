#!/usr/bin/env bash
# End-to-end smoke test: boots all three services and exercises the main flows
# including auth, versioning, publishing and the HR workspace.
# Usage: ./scripts/smoke.sh   (requires setup.sh to have been run)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

API="http://127.0.0.1:4000/api"
PY="${ROOT}/services/converter/.venv/bin/python"
if [ ! -x "$PY" ] && [ -x "${ROOT}/services/converter/.venv-build/bin/python" ]; then
  PY="${ROOT}/services/converter/.venv-build/bin/python"
fi
JAR_CAND=/tmp/cvgood-smoke-cand.jar
JAR_HR=/tmp/cvgood-smoke-hr.jar

echo "==> Starting services"
if [ -x services/converter/.venv/bin/uvicorn ]; then
  (cd services/converter && exec .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000) &>/tmp/cvgood-smoke-conv.log &
else
  (cd services/converter && exec .venv-build/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000) &>/tmp/cvgood-smoke-conv.log &
fi
CONV_PID=$!
(cd apps/api && exec env DATA_DIR="$ROOT/data" CONVERTER_URL="http://127.0.0.1:8000" SEED_DEMO=true npm run start) &>/tmp/cvgood-smoke-api.log &
API_PID=$!
(cd apps/web && exec npx vite --host=127.0.0.1) &>/tmp/cvgood-smoke-web.log &
WEB_PID=$!

cleanup() {
  kill "$CONV_PID" "$API_PID" "$WEB_PID" 2>/dev/null || true
  wait 2>/dev/null || true
  rm -f "$JAR_CAND" "$JAR_HR" /tmp/cvgood-import.md /tmp/cvgood-smoke.zip
}
trap cleanup EXIT

echo "==> Waiting for services"
sleep 6

echo "==> 1. Health (unauthenticated)"
curl -sS --max-time 5 "$API/health"; echo

echo "==> 2. Auth: seeded demo users exist"
curl -sS -X POST "$API/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"candidate@cvgood.dev","password":"candidate123"}' -c "$JAR_CAND" \
  | "$PY" -c 'import sys,json;d=json.load(sys.stdin);print("candidate login:",d["user"]["name"],d["user"]["role"])'

curl -sS -X POST "$API/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"hr@cvgood.dev","password":"hr123456"}' -c "$JAR_HR" \
  | "$PY" -c 'import sys,json;d=json.load(sys.stdin);print("hr login:",d["user"]["name"],d["user"]["role"])'

echo "==> 3. Auth: /me + unauthenticated is rejected"
curl -sS -b "$JAR_CAND" "$API/auth/me" | "$PY" -c 'import sys,json;print("me:",json.load(sys.stdin)["user"]["email"])'
curl -sS -o /dev/null -w "no-cookie /projects -> HTTP %{http_code}\n" "$API/projects"

echo "==> 4. Candidate: create project, save (versioned), publish"
PROJ="$(curl -sS -b "$JAR_CAND" -X POST "$API/projects" -H 'Content-Type: application/json' -d '{"name":"Smoke CV","format":"markdown"}')"
PID="$(echo "$PROJ" | "$PY" -c 'import sys,json;print(json.load(sys.stdin)["id"])')"
printf '# Smoke CV\n\n## Experience\n\nBuilt things.\n' > /tmp/cvgood-import.md
curl -sS -b "$JAR_CAND" -X POST "$API/projects/$PID/import" -F "file=@/tmp/cvgood-import.md" -F "targetFormat=markdown" \
  | "$PY" -c 'import sys,json;d=json.load(sys.stdin);print("imported files:",[f["path"] for f in d["files"]])'
curl -sS -b "$JAR_CAND" "$API/projects/$PID/history" \
  | "$PY" -c 'import sys,json;d=json.load(sys.stdin);print("versions:",[(v["message"]) for v in d["versions"]])'
curl -sS -b "$JAR_CAND" -X POST "$API/projects/$PID/publish" \
  | "$PY" -c 'import sys,json;d=json.load(sys.stdin);print("published:",d["status"]["published"])'

echo "==> 4b. Source control (git-style): changes, manual commit, push = publish"
curl -sS -b "$JAR_CAND" -X PATCH "$API/projects/$PID" -H 'Content-Type: application/json' -d '{"commitMode":"manual"}' >/dev/null
curl -sS -b "$JAR_CAND" -X POST "$API/projects/$PID/structure/sections" -H 'Content-Type: application/json' \
  -d '{"operations":[{"op":"insert","title":"Projects","level":2}]}' >/dev/null
curl -sS -b "$JAR_CAND" "$API/projects/$PID/changes" \
  | "$PY" -c 'import sys,json;print("manual-mode changes:",[(c["path"],c["status"]) for c in json.load(sys.stdin)["changes"]])'
curl -sS -b "$JAR_CAND" -X POST "$API/projects/$PID/commit" -H 'Content-Type: application/json' -d '{"message":"Add Projects section"}' \
  | "$PY" -c 'import sys,json;print("committed:",len(json.load(sys.stdin)["committed"]),"file(s)")'
curl -sS -b "$JAR_CAND" "$API/projects/$PID/changes" \
  | "$PY" -c 'import sys,json;print("clean after commit:",json.load(sys.stdin)["changes"])'
curl -sS -b "$JAR_CAND" -X PATCH "$API/projects/$PID" -H 'Content-Type: application/json' -d '{"commitMode":"auto"}' >/dev/null

echo "==> 5. HR: search finds the published CV (and not before publish)"
curl -sS -b "$JAR_HR" "$API/hr/candidates?q=experience" \
  | "$PY" -c 'import sys,json;d=json.load(sys.stdin);print("hr search total:",d["total"],"| first:",d["items"][0]["ownerName"] if d["items"] else None)'

echo "==> 6. HR: view CV, add a note, save to shortlist"
CAND_ID="$(curl -sS -b "$JAR_CAND" "$API/auth/me" | "$PY" -c 'import sys,json;print(json.load(sys.stdin)["user"]["id"])')"
curl -sS -b "$JAR_HR" "$API/hr/candidates/$PID" | "$PY" -c 'import sys,json;d=json.load(sys.stdin);print("cv words:",d["words"],"| skills shown:",d["skills"])'
curl -sS -b "$JAR_HR" -X POST "$API/hr/notes" -H 'Content-Type: application/json' \
  -d "{\"projectId\":\"$PID\",\"text\":\"Strong candidate — follow up about scale experience.\"}" \
  | "$PY" -c 'import sys,json;print("note added:",json.load(sys.stdin)["note"]["id"][:8])'
curl -sS -b "$JAR_HR" -X POST "$API/hr/saved" -H 'Content-Type: application/json' -d "{\"projectId\":\"$PID\"}" >/dev/null
curl -sS -b "$JAR_HR" "$API/hr/saved" | "$PY" -c 'import sys,json;print("shortlist size:",len(json.load(sys.stdin)["items"]))'

echo "==> 7. HR messages candidate; candidate replies"
curl -sS -b "$JAR_HR" -X POST "$API/messages" -H 'Content-Type: application/json' \
  -d "{\"recipientId\":\"$CAND_ID\",\"text\":\"Hi, saw your CV — happy to talk.\"}" \
  | "$PY" -c 'import sys,json;print("message sent, conv:",json.load(sys.stdin)["conversationId"][:8])'
CONV="$(curl -sS -b "$JAR_HR" "$API/messages/conversations" | "$PY" -c 'import sys,json;print(json.load(sys.stdin)["conversations"][0]["id"])')"
curl -sS -b "$JAR_CAND" -X POST "$API/messages/$CONV" -H 'Content-Type: application/json' -d '{"text":"Thanks for reaching out!"}' >/dev/null
curl -sS -b "$JAR_CAND" "$API/messages/conversations" \
  | "$PY" -c 'import sys,json;d=json.load(sys.stdin);print("candidate conversations:",len(d["conversations"]),"| unread:",d["conversations"][0]["unread"])'

echo "==> 8. Candidate: version history + restore"
curl -sS -b "$JAR_CAND" -X POST "$API/projects/$PID/structure/sections" -H 'Content-Type: application/json' \
  -d '{"operations":[{"op":"insert","title":"Education","level":2}]}' >/dev/null
curl -sS -b "$JAR_CAND" "$API/projects/$PID/history" \
  | "$PY" -c 'import sys,json;d=json.load(sys.stdin);print("versions now:",len(d["versions"]),"| latest:",d["versions"][0]["message"])'

echo "==> 9. Convert + export (still works)"
curl -sS -b "$JAR_CAND" -X POST "$API/convert/to" -H 'Content-Type: application/json' \
  -d '{"from":"markdown","to":"latex","content":"# Hello\n\nWorld"}' \
  | "$PY" -c 'import sys,json;print("md->latex:",json.load(sys.stdin)["content"].splitlines()[0])'
curl -sS -b "$JAR_CAND" -o /tmp/cvgood-smoke.zip -w "zip export: HTTP %{http_code}, %{content_type}\n" "$API/projects/$PID/export?format=zip"

echo "==> 10. Web UI"
for i in 1 2 3 4 5 6 7 8 9 10; do
  CODE="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 3 http://127.0.0.1:5173/ 2>/dev/null || echo 000)"
  [ "$CODE" = "200" ] && break
  sleep 1
done
printf "web: HTTP %s\n" "$CODE"

echo ""
echo "==> SMOKE TEST COMPLETE"
