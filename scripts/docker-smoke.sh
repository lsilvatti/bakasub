#!/usr/bin/env bash
# Smoke test of a built image, run with the same hardening as docker-compose.yml (read-only root,
# no capabilities, no-new-privileges): /healthz, database ready, system sidecars, web login and
# the read-only /api/v1 key. Used by the release and the weekly rebuild workflows.
#   scripts/docker-smoke.sh <image> <expected-version>
set -euo pipefail

IMAGE="${1:?uso: scripts/docker-smoke.sh <imagem> <versão>}"
VERSION="${2:?uso: scripts/docker-smoke.sh <imagem> <versão>}"
NAME="bakasub-smoke-$$"
TMP="$(mktemp -d)"
PASSWORD="$(openssl rand -hex 16)"

if [ -n "${BAKASUB_SMOKE_PORT:-}" ]; then
  PORT="$BAKASUB_SMOKE_PORT"
else
  PORT="$(
    node -e '
      const { createServer } = require("node:net");
      const s = createServer();
      s.listen(0, "127.0.0.1", () => {
        process.stdout.write(String(s.address().port));
        s.close();
      });
    '
  )"
fi
BASE_URL="http://127.0.0.1:$PORT"

cleanup() {
  rc=$?
  if [ "$rc" -ne 0 ]; then docker logs "$NAME" || true; fi
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

docker run -d --name "$NAME" \
  -p "127.0.0.1:$PORT:6565" \
  --read-only --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges:true \
  "$IMAGE"

# /healthz answers 200 (up to 30 s)
READY=0
for _ in $(seq 1 30); do
  if curl -fsS "$BASE_URL/healthz" >"$TMP/healthz.json" 2>/dev/null; then
    READY=1
    break
  fi
  sleep 1
done
if [ "$READY" -ne 1 ]; then
  echo "::error::Container não respondeu em /healthz dentro de 30 s"
  exit 1
fi
cat "$TMP/healthz.json"
grep -q '"status":"ok"' "$TMP/healthz.json"

# SQLite + migrations came up (same check as the desktop smoke test).
docker logs "$NAME" >"$TMP/docker.log" 2>&1
grep -q "database ready" "$TMP/docker.log"

# Setup (first access, with the one-time code from the log) -> web login -> system sidecars -> new API key -> GET /api/v1/health.
test "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/invoke/sidecars:check")" = "401"
SETUP_CODE="$(grep -oE 'setup code [A-Z2-7]{4}-[A-Z2-7]{4}' "$TMP/docker.log" | head -n1 | cut -d' ' -f3)"
if [ -z "$SETUP_CODE" ]; then
  echo "::error::Código de configuração não encontrado no log do contêiner"
  exit 1
fi
SETUP_BODY="{\"method\":\"forms\",\"username\":\"smoke\",\"password\":\"$PASSWORD\""
test "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/auth/setup" \
  -H 'content-type: application/json' -d "$SETUP_BODY}")" = "401"
curl -fsS -X POST "$BASE_URL/api/auth/setup" \
  -H 'content-type: application/json' \
  -d "$SETUP_BODY,\"setupCode\":\"$SETUP_CODE\"}" >/dev/null
docker exec "$NAME" test -f /config/auth.json
curl -fsS -c "$TMP/cookies.txt" -X POST "$BASE_URL/api/auth/login" \
  -H 'content-type: application/json' \
  -d "{\"username\":\"smoke\",\"password\":\"$PASSWORD\"}" >/dev/null

curl -fsS -b "$TMP/cookies.txt" -X POST "$BASE_URL/api/invoke/sidecars:check" \
  >"$TMP/sidecars.json"
node -e '
  const r = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
  if (!r.ok || !r.data?.ready) { console.error(r); process.exit(1); }
  for (const name of ["mkvmerge", "mkvextract", "ffmpeg"]) {
    const t = r.data.tools.find((x) => x.name === name);
    if (!t || t.state !== "ok" || t.source !== "system") {
      console.error("sidecar inválido:", name, t);
      process.exit(1);
    }
  }
' "$TMP/sidecars.json"

API_KEY="$(
  curl -fsS -b "$TMP/cookies.txt" -X POST "$BASE_URL/api/invoke/settings:rotate-dashboard-key" \
    | node -e "const d = JSON.parse(require('fs').readFileSync(0, 'utf8')); if (!d.ok || !d.data?.key) process.exit(1); process.stdout.write(d.data.key);"
)"

test "$(curl -s -o /dev/null -w '%{http_code}' "$BASE_URL/api/v1/health")" = "401"
curl -fsS -H "x-api-key: $API_KEY" "$BASE_URL/api/v1/health" >"$TMP/api-health.json"
cat "$TMP/api-health.json"
node -e '
  const [file, expectedVersion] = process.argv.slice(1);
  const d = JSON.parse(require("node:fs").readFileSync(file, "utf8"));
  if (d.status !== "ok" || d.database !== "ok" || d.version !== expectedVersion) {
    console.error("health inesperado:", d, "esperado version=", expectedVersion);
    process.exit(1);
  }
' "$TMP/api-health.json" "$VERSION"
echo "smoke test ok: $IMAGE"
