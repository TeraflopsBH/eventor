#!/usr/bin/env bash
# Run after canonical confirmed-booking fixtures, before cancellation/release.
# API/web builds and isolated CI database URLs must already exist.
set -Eeuo pipefail
: "${MIGRATOR_URL:?}" "${AUTH_URL:?}" "${EVENTOR_RUNTIME_DATABASE_URL:?}" "${EVENTOR_AUTH_DATABASE_URL:?}"
psql "$MIGRATOR_URL" -X -v ON_ERROR_STOP=1 -f tests/database/booking_date_change_browser_fixture.sql
seed_hash="$(cd apps/api && node --input-type=module -e 'import argon2 from "argon2";process.stdout.write(await argon2.hash("CI-only-password-2026",{type:argon2.argon2id}));')"
psql "$AUTH_URL" -X -v ON_ERROR_STOP=1 -v seed_hash="$seed_hash" <<'SQL'
UPDATE eogp.users SET password_hash=:'seed_hash' WHERE email='ci-booking-date@example.invalid';
SQL
export HOST=127.0.0.1 PORT=8080 EVENTOR_API_PROXY_TARGET=http://127.0.0.1:8080
export EVENTOR_BOOKING_DATE_BROWSER_BASE_URL=http://localhost:4173
node apps/api/dist/src/main.js > /tmp/eventor-booking-date-api.log 2>&1 &
api_pid=$!
(cd apps/staff-web && exec node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4173 --strictPort) > /tmp/eventor-booking-date-web.log 2>&1 &
web_pid=$!
trap 'kill "$api_pid" "$web_pid" 2>/dev/null || true' EXIT
ready=false
for ((attempt=0;attempt<30;attempt++)); do
 if curl -fsS -o /dev/null http://localhost:4173/ && [[ "$(curl -s -o /dev/null -w '%{http_code}' http://localhost:4173/api/auth/session)" == 401 ]]; then ready=true;break;fi
 sleep 1
done
if [[ "$ready" != true ]];then cat /tmp/eventor-booking-date-api.log /tmp/eventor-booking-date-web.log;exit 1;fi
bash scripts/dev/run-browser-smoke.sh booking-date-change
