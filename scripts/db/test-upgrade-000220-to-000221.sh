#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
: "${ADMIN_URL:?Set ADMIN_URL for the isolated development/CI server}"
: "${MIGRATOR_URL:?Set MIGRATOR_URL for its eventor database}"
[[ "$MIGRATOR_URL" == */eventor ]]
[[ "$(psql "$MIGRATOR_URL" -X -qAt -v ON_ERROR_STOP=1 -c 'SET ROLE eventor_owner; SELECT max(version::integer) FROM eogp.schema_migrations')" == 220 ]]
upgrade_db="eventor_upgrade221_${BASHPID}_${RANDOM}"
migration_dir="$(mktemp -d)"
cp "$ROOT_DIR/database/migrations/000221_booking_cancellation_source_records.sql" "$migration_dir/"
psql "$ADMIN_URL" -X -v ON_ERROR_STOP=1 -v upgrade_db="$upgrade_db" <<'SQL'
SELECT format('CREATE DATABASE %I TEMPLATE eventor OWNER eventor_owner', :'upgrade_db')\gexec
SQL
cleanup() {
 rm -f "$migration_dir/000221_booking_cancellation_source_records.sql"
 rmdir "$migration_dir"
 psql "$ADMIN_URL" -X -v ON_ERROR_STOP=1 -v upgrade_db="$upgrade_db" <<'SQL'
SELECT format('DROP DATABASE %I', :'upgrade_db')\gexec
SQL
}
trap cleanup EXIT
export DATABASE_URL="${MIGRATOR_URL%/eventor}/$upgrade_db"
export MIGRATIONS_DIR="$migration_dir"
cd "$ROOT_DIR"
# Preserve the canonical real workflow's checks; commit synthetic legacy
# evidence only in this disposable pre-221 clone.
sed 's/^ROLLBACK;$/COMMIT;/' tests/database/booking_commercial_end_to_end_snapshot_smoke.sql | psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f tests/database/booking_cancellation_source_upgrade.sql
echo 'PASS populated220-to221: original cancellation evidence preserved, exact legacy effects indexed, no invented request/credential facts, incomplete evidence unavailable'
