#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
: "${ADMIN_URL:?Set ADMIN_URL for the isolated development/CI server}"
: "${MIGRATOR_URL:?Set MIGRATOR_URL for its eventor database}"
[[ "$MIGRATOR_URL" == */eventor ]] || { echo 'Expected isolated eventor source database' >&2; exit 1; }
[[ "$(psql "$MIGRATOR_URL" -X -qAt -v ON_ERROR_STOP=1 -c 'SET ROLE eventor_owner; SELECT max(version::integer) FROM eogp.schema_migrations')" == 216 ]] || { echo 'This rehearsal requires the pre-217 schema' >&2; exit 1; }
upgrade_db="eventor_upgrade217_${BASHPID}_${RANDOM}"
migration_dir="$(mktemp -d)"
cp "$ROOT_DIR/database/migrations/000217_initial_booking_commercial_sources.sql" "$migration_dir/"
psql "$ADMIN_URL" -X -v ON_ERROR_STOP=1 -v upgrade_db="$upgrade_db" <<'SQL'
SELECT format('CREATE DATABASE %I TEMPLATE eventor OWNER eventor_owner', :'upgrade_db')\gexec
SQL
cleanup() {
 rm -f "$migration_dir/000217_initial_booking_commercial_sources.sql"
 rmdir "$migration_dir"
 psql "$ADMIN_URL" -X -v ON_ERROR_STOP=1 -v upgrade_db="$upgrade_db" <<'SQL'
SELECT format('DROP DATABASE %I', :'upgrade_db')\gexec
SQL
}
trap cleanup EXIT
export DATABASE_URL="${MIGRATOR_URL%/eventor}/$upgrade_db"
fixture="$ROOT_DIR/tests/database/booking_commercial_end_to_end_snapshot_smoke.sql"
[[ "$(tail -n 1 "$fixture")" == 'ROLLBACK;' ]]
# Preserve the canonical genuine confirmation/cancellation workflow, committing
# its entirely synthetic history only in this disposable pre-217 clone.
sed '$s/^ROLLBACK;$/COMMIT;/' "$fixture" | psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1
before="$(psql "$DATABASE_URL" -X -qAt -v ON_ERROR_STOP=1 <<'SQL'
SET ROLE eventor_owner;
SET app.organization_id='11111111-1111-4111-8111-111111111111';
SELECT count(*)||'|'||md5(jsonb_agg(to_jsonb(s) ORDER BY id)::text) FROM eogp.booking_confirmed_snapshots s;
SQL
)"
[[ "$before" =~ ^[1-9][0-9]*\|[a-f0-9]{32}$ ]] || { echo 'Populated original confirmation evidence is required' >&2; exit 1; }
MIGRATIONS_DIR="$migration_dir" bash "$ROOT_DIR/scripts/db/migrate.sh"
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f "$ROOT_DIR/tests/database/booking_commercial_source_backfill.sql"
after="$(psql "$DATABASE_URL" -X -qAt -v ON_ERROR_STOP=1 <<'SQL'
SET ROLE eventor_owner;
SET app.organization_id='11111111-1111-4111-8111-111111111111';
SELECT count(*)||'|'||md5(jsonb_agg(to_jsonb(s) ORDER BY id)::text) FROM eogp.booking_confirmed_snapshots s;
SQL
)"
[[ "$before" == "$after" ]] || { echo 'Backfill changed original confirmation evidence' >&2; exit 1; }
echo 'PASS populated216-to217: genuine original evidence preserved and every compatible source has its exact version/head'
