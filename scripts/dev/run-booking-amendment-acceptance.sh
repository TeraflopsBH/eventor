#!/usr/bin/env bash
# Production-build browser checks against the preceding synthetic proposal probe.
set -Eeuo pipefail
: "${MIGRATOR_URL:?}" "${AUTH_URL:?}" "${EVENTOR_RUNTIME_DATABASE_URL:?}" "${EVENTOR_AUTH_DATABASE_URL:?}"
fixture_file="$(mktemp)"
export EVENTOR_AMENDMENT_BROWSER_FIXTURE_FILE="$fixture_file"
trap 'rm -f "$fixture_file"' EXIT
node apps/api/scripts/booking-amendment-staff-fixture.mjs
export EVENTOR_AMENDMENT_BROWSER_FIXTURE="$(cat "$fixture_file")"
# The isolated source fixture uses this synthetic authenticated-encryption key.
export EVENTOR_CONTACT_ENCRYPTION_KEY="$(node -e 'process.stdout.write(Buffer.alloc(32,81).toString("base64"))')"
export HOST=127.0.0.1 PORT=8081 EVENTOR_API_PROXY_TARGET=http://127.0.0.1:8081
export EVENTOR_ALLOWED_ORIGINS=http://localhost:4174 EVENTOR_AMENDMENT_BROWSER_BASE_URL=http://localhost:4174
node apps/api/dist/src/main.js > /tmp/eventor-amendment-api.log 2>&1 &
api_pid=$!
(cd apps/staff-web && exec node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4174 --strictPort) > /tmp/eventor-amendment-web.log 2>&1 &
web_pid=$!
trap 'kill "$api_pid" "$web_pid" 2>/dev/null || true; rm -f "$fixture_file"' EXIT
ready=false
for ((attempt=0;attempt<30;attempt++));do
 if curl -fsS -o /dev/null http://localhost:4174/ 2>/dev/null && [[ "$(curl -s -o /dev/null -w '%{http_code}' http://localhost:4174/api/auth/session)" == 401 ]];then ready=true;break;fi
 sleep 1
done
if [[ "$ready" != true ]];then tail -n 30 /tmp/eventor-amendment-api.log /tmp/eventor-amendment-web.log;exit 1;fi
bash scripts/dev/run-browser-smoke.sh booking-amendment
