#!/usr/bin/env bash
# Mutating probes run only in a newly owned clone of an idle synthetic donor.
set -Eeuo pipefail
umask 077
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
[[ "$#" == 1 && "$1" == --synthetic-only ]] || { printf 'Usage: select an idle synthetic donor, then %s --synthetic-only\n' "$0" >&2; exit 2; }
: "${ADMIN_URL:?}" "${MIGRATOR_URL:?}" "${AUTH_URL:?}"
partner_runtime_base="${DATABASE_URL_RUNTIME:-${RUNTIME_URL:?}}"
export DATABASE_URL_RUNTIME="$partner_runtime_base"
python3 - <<'PY'
import os,urllib.parse
urls={key:urllib.parse.urlsplit(os.environ[key]) for key in ['ADMIN_URL','MIGRATOR_URL','DATABASE_URL_RUNTIME','AUTH_URL']}
base=urls['MIGRATOR_URL']
for key,url in urls.items():
 if url.scheme not in ['postgres','postgresql'] or url.query or url.fragment or (url.hostname,url.port)!=(base.hostname,base.port):
  raise SystemExit('Use plain donor URLs from the same PostgreSQL cluster')
 if key!='ADMIN_URL' and url.path!=base.path: raise SystemExit('Selected role URLs must identify the same donor database')
PY
partner_template="$(psql "$MIGRATOR_URL" -X -qAt -v ON_ERROR_STOP=1 -c 'SELECT current_database()')"
[[ "$partner_template" =~ ^eventor[a-z0-9_]*$ ]] || { printf 'Use a named Eventor synthetic donor\n' >&2; exit 2; }
partner_donor_admin="${ADMIN_URL%/*}/$partner_template"
[[ "$(psql "$partner_donor_admin" -X -qAt -v ON_ERROR_STOP=1 -c "SELECT count(*)>0 AND coalesce(bool_and(slug ~ '^ci[-_]'),false) FROM eogp.organizations")" == t ]] || { printf 'The donor must contain only synthetic organizations\n' >&2; exit 2; }
mkdir -p .eventor-dev/logs
partner_log_dir="$(mktemp -d .eventor-dev/logs/partner-introductions.XXXXXX)"
psql "$partner_donor_admin" -X -qAt -v ON_ERROR_STOP=1 -c 'SELECT filename,checksum_sha256 FROM eogp.schema_migrations ORDER BY version' > "$partner_log_dir/donor-ledger.txt"
python3 - "$partner_log_dir/donor-ledger.txt" <<'PY'
import hashlib,pathlib,re,sys
files=sorted(p for p in pathlib.Path('database/migrations').iterdir() if re.fullmatch(r'\d{6}_.+\.sql',p.name))
expected=[[p.name,hashlib.sha256(p.read_bytes()).hexdigest()] for p in files]
actual=[line.split('|') for line in pathlib.Path(sys.argv[1]).read_text().splitlines()]
if actual!=expected: raise SystemExit('Donor migration ledger must match the complete current repository')
PY
partner_database="eventor_partner247_$(openssl rand -hex 8)"
partner_cluster_url="${ADMIN_URL%/*}/postgres"
partner_created=false
cleanup(){
 local partner_status="$?"
 trap - EXIT
 if [[ "$partner_created" == true ]]; then
  if ! psql "$partner_cluster_url" -X -q -v ON_ERROR_STOP=1 -v partner_database="$partner_database" >> "$partner_log_dir/cleanup.log" 2>&1 <<'SQL'
SELECT format('DROP DATABASE %I WITH (FORCE)', :'partner_database')\gexec
SQL
  then printf 'Owned clone cleanup failed; see %s/cleanup.log\n' "$partner_log_dir" >&2; partner_status=1; fi
 fi
 printf 'Logs: %s\n' "$partner_log_dir"
 exit "$partner_status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
psql "$partner_cluster_url" -X -q -v ON_ERROR_STOP=1 -v partner_database="$partner_database" -v partner_template="$partner_template" > "$partner_log_dir/setup.log" 2>&1 <<'SQL'
SELECT format('CREATE DATABASE %I TEMPLATE %I OWNER eventor_owner', :'partner_database', :'partner_template')\gexec
SQL
partner_created=true
export MIGRATOR_URL="${MIGRATOR_URL%/*}/$partner_database" AUTH_URL="${AUTH_URL%/*}/$partner_database"
export ADMIN_URL="${ADMIN_URL%/*}/$partner_database" DATABASE_URL_RUNTIME="${partner_runtime_base%/*}/$partner_database"
export RUNTIME_URL="$DATABASE_URL_RUNTIME" DATABASE_URL="$DATABASE_URL_RUNTIME"
export EVENTOR_RUNTIME_DATABASE_URL="$DATABASE_URL_RUNTIME" EVENTOR_AUTH_DATABASE_URL="$AUTH_URL"
if ! psql "$MIGRATOR_URL" -X -q -v ON_ERROR_STOP=1 -f tests/database/partner_introduction_smoke.sql > "$partner_log_dir/sql.log" 2>&1; then printf 'FAIL private introduction SQL: %s/sql.log\n' "$partner_log_dir" >&2; exit 1; fi
printf 'PASS private introduction SQL identity, grant and history boundaries\n'
if ! node apps/api/scripts/partner-introduction-runtime-smoke.mjs --synthetic-only > "$partner_log_dir/runtime.log" 2>&1; then printf 'FAIL private introduction runtime: %s/runtime.log\n' "$partner_log_dir" >&2; exit 1; fi
printf 'PASS private introduction runtime, expiry, concurrency and rollback\n'
