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
# A second real tenant catches a migration that accidentally indexes only the
# current context. These actors and emails are synthetic and clone-local.
sed -e 's/^ROLLBACK;$/COMMIT;/' \
 -e 's/22222222-2222-4222-8222-222222222222/SECOND_TENANT_NEGATIVE_CONTEXT/g' \
 -e 's/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/g' \
 -e 's/SECOND_TENANT_NEGATIVE_CONTEXT/11111111-1111-4111-8111-111111111111/g' \
 -e 's/dddddddd-4444-4444-8444-dddddddddddd/22100000-0000-4000-8000-000000000001/g' \
 -e 's/dddddddd-dddd-4ddd-8ddd-dddddddddddd/22100000-0000-4000-8000-000000000002/g' \
 -e 's/cccccccc-3333-4333-8333-cccccccccccc/22100000-0000-4000-8000-000000000003/g' \
 -e 's/cccccccc-cccc-4ccc-8ccc-cccccccccccc/22100000-0000-4000-8000-000000000004/g' \
 -e 's/ci-commercial-/ci-commercial-second-/g' \
 tests/database/booking_commercial_end_to_end_snapshot_smoke.sql | psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f tests/database/booking_cancellation_source_upgrade.sql
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f tests/database/booking_cancellation_source_coverage.sql
echo 'PASS populated220-to221: original cancellation evidence preserved, exact legacy effects indexed, no invented request/credential facts, incomplete evidence unavailable'
