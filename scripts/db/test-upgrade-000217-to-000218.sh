#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
: "${ADMIN_URL:?Set ADMIN_URL for the isolated development/CI server}"
: "${MIGRATOR_URL:?Set MIGRATOR_URL for its eventor database}"
: "${RUNTIME_URL:=${DATABASE_URL_RUNTIME:?Set runtime database URL}}"
[[ "$MIGRATOR_URL" == */eventor && "$RUNTIME_URL" == */eventor ]]
[[ "$(psql "$MIGRATOR_URL" -X -qAt -v ON_ERROR_STOP=1 -c 'SET ROLE eventor_owner; SELECT max(version::integer) FROM eogp.schema_migrations')" == 217 ]]
upgrade_db="eventor_upgrade218_${BASHPID}_${RANDOM}"
migration_dir="$(mktemp -d)"
cp "$ROOT_DIR/database/migrations/000218_booking_date_commercial_source_binding.sql" "$migration_dir/"
psql "$ADMIN_URL" -X -v ON_ERROR_STOP=1 -v upgrade_db="$upgrade_db" <<'SQL'
SELECT format('CREATE DATABASE %I TEMPLATE eventor OWNER eventor_owner', :'upgrade_db')\gexec
SQL
cleanup() {
 rm -f "$migration_dir/000218_booking_date_commercial_source_binding.sql"
 rmdir "$migration_dir"
 psql "$ADMIN_URL" -X -v ON_ERROR_STOP=1 -v upgrade_db="$upgrade_db" <<'SQL'
SELECT format('DROP DATABASE %I', :'upgrade_db')\gexec
SQL
}
trap cleanup EXIT
export DATABASE_URL="${MIGRATOR_URL%/eventor}/$upgrade_db"
export MIGRATIONS_DIR="$migration_dir"
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f "$ROOT_DIR/tests/database/review_regressions.sql"
psql "${RUNTIME_URL%/eventor}/$upgrade_db" -X -v ON_ERROR_STOP=1 -f "$ROOT_DIR/tests/database/booking_confirmation_runtime_smoke.sql"
# Commit only the original canonical review/history prefix in this disposable
# pre-218 clone. Its following capacity mutations/revocation are not seed data.
sed '/^DO \$availability\$/,$d' "$ROOT_DIR/tests/database/booking_date_change_requests.sql" | {
 cat
 printf '\nCOMMIT;\n'
} | psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1
cd "$ROOT_DIR"
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f tests/database/booking_date_change_source_upgrade.sql
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f tests/database/booking_date_change_source_binding_coverage.sql
echo 'PASS populated217-to218: original request/block history and material fingerprints preserved; legacy provenance explicit and old reviews rejected'
