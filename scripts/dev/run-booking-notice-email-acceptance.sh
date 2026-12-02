#!/usr/bin/env bash
# Production-build browser acceptance against isolated synthetic CI data.
# Requires existing built API/staff packages and isolated PostgreSQL URLs.
set -Eeuo pipefail
: "${MIGRATOR_URL:?}" "${WORKER_URL:?}" "${EVENTOR_RUNTIME_DATABASE_URL:?}" "${EVENTOR_AUTH_DATABASE_URL:?}"
export DATABASE_URL_RUNTIME="$EVENTOR_RUNTIME_DATABASE_URL"
EVENTOR_NOTICE_EMAIL_BROWSER_FIXTURE=true node apps/api/scripts/booking-notice-email-browser-fixture.mjs
export HOST=127.0.0.1 PORT=8080 EVENTOR_API_PROXY_TARGET=http://127.0.0.1:8080
export EVENTOR_NOTICE_EMAIL_BROWSER_BASE_URL=http://localhost:4173
node apps/api/dist/src/main.js > /tmp/eventor-notice-email-api.log 2>&1 &
api_pid=$!
(cd apps/staff-web && exec node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4173 --strictPort) > /tmp/eventor-notice-email-web.log 2>&1 &
web_pid=$!
trap 'kill "$api_pid" "$web_pid" 2>/dev/null || true' EXIT
ready=false
for ((attempt=0;attempt<30;attempt++));do
 if curl -fsS -o /dev/null http://localhost:4173/ && [[ "$(curl -s -o /dev/null -w '%{http_code}' http://localhost:4173/api/auth/session)" == 401 ]];then ready=true;break;fi
 sleep 1
done
if [[ "$ready" != true ]];then cat /tmp/eventor-notice-email-api.log /tmp/eventor-notice-email-web.log;exit 1;fi
bash scripts/dev/run-browser-smoke.sh booking-notice-email
