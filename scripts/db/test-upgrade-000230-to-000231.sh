#!/usr/bin/env bash
# Genuine published230 commercial terms: preserve old evidence, never invent labels.
set -Eeuo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
: "${ADMIN_URL:?}" "${MIGRATOR_URL:?}"
[[ "$MIGRATOR_URL" == */eventor ]]
[[ "$(psql "$MIGRATOR_URL" -X -qAt -v ON_ERROR_STOP=1 -c 'SET ROLE eventor_owner; SELECT max(version::integer) FROM eogp.schema_migrations')" == 221 ]]
upgrade_db="eventor_upgrade231_${BASHPID}_${RANDOM}"
migration_root="$(mktemp -d)"
mkdir "$migration_root/before" "$migration_root/after"
cp "$ROOT_DIR"/database/migrations/00022[2-9]_*.sql "$ROOT_DIR"/database/migrations/000230_*.sql "$migration_root/before/"
cp "$ROOT_DIR"/database/migrations/000231_*.sql "$migration_root/after/"
psql "$ADMIN_URL" -X -v ON_ERROR_STOP=1 -v upgrade_db="$upgrade_db" <<'SQL'
SELECT format('CREATE DATABASE %I TEMPLATE eventor OWNER eventor_owner', :'upgrade_db')\gexec
SQL
cleanup(){
 rm -rf "$migration_root"
 psql "$ADMIN_URL" -X -v ON_ERROR_STOP=1 -v upgrade_db="$upgrade_db" <<'SQL'
SELECT format('DROP DATABASE %I', :'upgrade_db')\gexec
SQL
}
trap cleanup EXIT
export DATABASE_URL="${MIGRATOR_URL%/eventor}/$upgrade_db"
MIGRATIONS_DIR="$migration_root/before" bash "$ROOT_DIR/scripts/db/migrate.sh"
fixture_source="$ROOT_DIR/tests/database/booking_commercial_end_to_end_snapshot_smoke.sql"
[[ "$(awk '/  v_public_offer:=eogp.get_public_booking_offer_with_capability/{n++}END{print n+0}' "$fixture_source")" == 2 ]]
# Stop after canonical issuance; retain the owning fixture instead of its final rollback.
awk '/  v_public_offer:=eogp.get_public_booking_offer_with_capability/{exit}{print}' "$fixture_source" > "$migration_root/fixture.sql"
# Avoid collisions with other genuine commercial fixtures in the populated donor.
mapfile -t fixture_ids < <(psql "$ADMIN_URL" -X -qAt -v ON_ERROR_STOP=1 -c 'SELECT gen_random_uuid() FROM generate_series(1,4)')
[[ "${#fixture_ids[@]}" == 4 ]]
sed -i -e "s/dddddddd-4444-4444-8444-dddddddddddd/${fixture_ids[0]}/g" -e "s/dddddddd-dddd-4ddd-8ddd-dddddddddddd/${fixture_ids[1]}/g" -e "s/cccccccc-3333-4333-8333-cccccccccccc/${fixture_ids[2]}/g" -e "s/cccccccc-cccc-4ccc-8ccc-cccccccccccc/${fixture_ids[3]}/g" -e "s/CI-/CI-UP231-${BASHPID}-${RANDOM}-/g" -e "s/ci-/ci-up231-${BASHPID}-${RANDOM}-/g" "$migration_root/fixture.sql"
cat >> "$migration_root/fixture.sql" <<'SQL'
  CREATE TABLE public.ci_offer_space_label_upgrade AS SELECT v_org org,v_offer_id offer,v_offer_revision_id revision,v_token_sha256 token_hash,
   (SELECT to_jsonb(r) FROM eogp.booking_offer_revisions r WHERE r.organization_id=v_org AND r.id=v_offer_revision_id) old_revision,
   (SELECT to_jsonb(o) FROM eogp.booking_offers o WHERE o.organization_id=v_org AND o.id=v_offer_id) old_offer,
   eogp.get_public_booking_offer_with_capability(v_offer_id,v_token_sha256) old_projection,
   (SELECT md5(jsonb_agg(to_jsonb(m) ORDER BY m.version)::text) FROM eogp.schema_migrations m) old_ledger;
END;
$test$;
COMMIT;
SET ROLE eventor_owner;
GRANT SELECT ON public.ci_offer_space_label_upgrade TO eventor_runtime;
SQL
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f "$migration_root/fixture.sql"
MIGRATIONS_DIR="$migration_root/after" bash "$ROOT_DIR/scripts/db/migrate.sh"
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -v owner_check=1 -f "$ROOT_DIR/tests/database/booking_offer_space_labels_upgrade.sql"
runtime_base_url="${DATABASE_URL_RUNTIME:-${RUNTIME_URL:?}}"
[[ "$runtime_base_url" == */eventor ]]
psql "${runtime_base_url%/eventor}/$upgrade_db" -X -v ON_ERROR_STOP=1 -v owner_check=0 -f "$ROOT_DIR/tests/database/booking_offer_space_labels_upgrade.sql"
printf 'PASS populated230-to231: genuine issued terms, old ledger and explicit unknown historical labels preserved\n'
