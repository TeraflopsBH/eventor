#!/usr/bin/env bash
# Clone the populated221 checkpoint, advance to226, then verify227 time provenance.
set -Eeuo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
: "${ADMIN_URL:?}" "${MIGRATOR_URL:?}"
[[ "$MIGRATOR_URL" == */eventor ]]
[[ "$(psql "$MIGRATOR_URL" -X -qAt -v ON_ERROR_STOP=1 -c 'SET ROLE eventor_owner; SELECT max(version::integer) FROM eogp.schema_migrations')" == 221 ]]
upgrade_db="eventor_upgrade227_${BASHPID}_${RANDOM}"
migration_root="$(mktemp -d)"
mkdir "$migration_root/before" "$migration_root/after"
cp "$ROOT_DIR"/database/migrations/00022[2-6]_*.sql "$migration_root/before/"
cp "$ROOT_DIR"/database/migrations/000227_*.sql "$migration_root/after/"
psql "$ADMIN_URL" -X -v ON_ERROR_STOP=1 -v upgrade_db="$upgrade_db" <<'SQL'
SELECT format('CREATE DATABASE %I TEMPLATE eventor OWNER eventor_owner', :'upgrade_db')\gexec
SQL
cleanup(){
 rm -f "$migration_root/before/"*.sql "$migration_root/after/"*.sql
 rmdir "$migration_root/before" "$migration_root/after" "$migration_root"
 psql "$ADMIN_URL" -X -v ON_ERROR_STOP=1 -v upgrade_db="$upgrade_db" <<'SQL'
SELECT format('DROP DATABASE %I', :'upgrade_db')\gexec
SQL
}
trap cleanup EXIT
export DATABASE_URL="${MIGRATOR_URL%/eventor}/$upgrade_db"
MIGRATIONS_DIR="$migration_root/before" bash "$ROOT_DIR/scripts/db/migrate.sh"
export MIGRATIONS_DIR="$migration_root/after"
cd "$ROOT_DIR"
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f tests/database/booking_price_creation_time_upgrade.sql
printf 'PASS populated226-to227: historical catalogue time remains unknown, old fields exact, new insertion time recorded\n'
