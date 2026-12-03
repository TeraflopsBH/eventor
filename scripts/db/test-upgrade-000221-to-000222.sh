#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
: "${ADMIN_URL:?Set ADMIN_URL for the isolated development/CI server}"
: "${MIGRATOR_URL:?Set MIGRATOR_URL for its eventor database}"
[[ "$MIGRATOR_URL" == */eventor ]]
[[ "$(psql "$MIGRATOR_URL" -X -qAt -v ON_ERROR_STOP=1 -c 'SET ROLE eventor_owner; SELECT max(version::integer) FROM eogp.schema_migrations')" == 221 ]]
upgrade_db="eventor_upgrade222_${BASHPID}_${RANDOM}"
migration_dir="$(mktemp -d)"
cp "$ROOT_DIR/database/migrations/000222_supported_current_cancellation_source.sql" "$migration_dir/"
psql "$ADMIN_URL" -X -v ON_ERROR_STOP=1 -v upgrade_db="$upgrade_db" <<'SQL'
SELECT format('CREATE DATABASE %I TEMPLATE eventor OWNER eventor_owner', :'upgrade_db')\gexec
SQL
cleanup() {
 rm -f "$migration_dir/000222_supported_current_cancellation_source.sql"
 rmdir "$migration_dir"
 psql "$ADMIN_URL" -X -v ON_ERROR_STOP=1 -v upgrade_db="$upgrade_db" <<'SQL'
SELECT format('DROP DATABASE %I', :'upgrade_db')\gexec
SQL
}
trap cleanup EXIT
export DATABASE_URL="${MIGRATOR_URL%/eventor}/$upgrade_db" MIGRATIONS_DIR="$migration_dir"
cd "$ROOT_DIR"
sed 's/^ROLLBACK;$/COMMIT;/' tests/database/booking_commercial_end_to_end_snapshot_smoke.sql | psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f tests/database/booking_current_cancellation_source_upgrade.sql
echo 'PASS populated221-to222: committed cancellation receipt and original commercial/domain/source evidence preserved'
