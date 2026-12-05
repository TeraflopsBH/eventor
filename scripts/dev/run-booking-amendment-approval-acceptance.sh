#!/usr/bin/env bash
# Production-build browser checks against the preceding synthetic proposal probe.
set -Eeuo pipefail
: "${MIGRATOR_URL:?}" "${AUTH_URL:?}" "${EVENTOR_RUNTIME_DATABASE_URL:?}" "${EVENTOR_AUTH_DATABASE_URL:?}"
fixture_file="$(mktemp)"
export EVENTOR_AMENDMENT_APPROVAL_FIXTURE_FILE="$fixture_file"
trap 'rm -f "$fixture_file"' EXIT
node apps/api/scripts/booking-amendment-approval-review-smoke.mjs --synthetic-only
export EVENTOR_AMENDMENT_APPROVAL_FIXTURE="$(cat "$fixture_file")"
# The isolated source fixture uses this synthetic authenticated-encryption key.
export EVENTOR_CONTACT_ENCRYPTION_KEY="$(node -e 'process.stdout.write(Buffer.alloc(32,88).toString("base64"))')"
# The publication fixture uses an isolated known synthetic signing key.
export EVENTOR_BOOKING_CAPABILITY_KEY="$EVENTOR_CONTACT_ENCRYPTION_KEY"
# Other isolated test services can generate ephemeral keys.
for eventor_key_name in EVENTOR_AUTH_FINGERPRINT_KEY EVENTOR_PUBLIC_INQUIRY_FINGERPRINT_KEY EVENTOR_FIELD_ENCRYPTION_KEY EVENTOR_DELIVERY_CREDENTIALS_KEY EVENTOR_BOOKING_CAPABILITY_KEY; do
 if [[ -z "${!eventor_key_name:-}" ]]; then
  printf -v "$eventor_key_name" '%s' "$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')"
  export "$eventor_key_name"
 fi
done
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
bash scripts/dev/run-browser-smoke.sh booking-amendment-approval
