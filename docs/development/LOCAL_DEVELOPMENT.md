# Local development on Zorin OS

This workflow keeps the API and staff web native for fast editing and uses
Docker only for disposable PostgreSQL 18.6 development infrastructure. It does
not replace the native Linux or production Docker Compose installers required
for release.

## Resume an interrupted session

For the 2026-12-14 account transfer, follow [ACCOUNT_HANDOVER](ACCOUNT_HANDOVER.md) first: the retained local PostgreSQL donor is schema251 on an isolated native socket, while merged source is schema254. Do not select old Compose configuration or migrate the donor merely to match source. Its private transfer package includes a tested dump and mandatory ACL sidecar.

Start with the checkout and current handoff:

```bash
git status --short --branch
git log -5 --oneline
git fetch origin
git log -3 --oneline origin/main
```

Read [current project state](../PROJECT_STATE.md), then the active issue and
relevant design/ADR. Inspect local changes and named stashes before applying
saved work; preserve them when reconciling a squash-merged branch. Verify the
current PR SHA and its CI results. Historical receipts remain in the linked
state archive and need reading only when a particular decision or evidence
is missing. Keep new status updates in the short current handoff.

After documentation updates, use `./scripts/dev/check.sh docs` to verify the
approved archive and its 61 pinned sources/12 original annexes, plus Markdown
file destinations. It uses only Python's standard library, without network or
Git history. `python3 scripts/dev/docs-context.py topic booking` prints a compact
source map (also accepts `registry`, `governance`, `admission`, and other manifest
topics). Read the authority register and relevant current source clauses;
duplicate archival copies need no repeat reading. These checks do not validate
link fragments/external URLs, semantic equivalence, runtime or release acceptance.

Use focused checks for the changed behavior and full checks before submitting
application changes. Logs under `.eventor-dev/logs/` retain diagnostics between
runs. After a new login or Docker group change, the doctor verifies access from
the current process before attempting database/browser tests.

## Safe workstation inspection

Run the repository doctor on the development host; it makes no privileged or
system-wide changes:

```bash
mkdir -p ~/Development
cd ~/Development
git clone https://github.com/TeraflopsBH/eventor.git
cd eventor
./scripts/dev/doctor.sh --remote
```

If the checkout already exists, inspect `git status --short --branch` before
switching branches or pulling. Never reset local changes to make setup pass.

The verified parity versions are Node.js 22.16.0, PostgreSQL 18.6 and Python
3.12. The doctor enforces presence and warns about version drift; setup requires
the exact Node pin. `.nvmrc` and `.node-version` pin Node. Docker Compose v2 supplies
PostgreSQL, so no host PostgreSQL installation is required. Python is used by
the full OpenAPI checks. Obtain missing system packages through the supported
Zorin/Ubuntu or vendor installation method; review privileged installation
commands before running them.

## One-time setup

Activate Node 22.16.0 with the user-level version manager of your choice, then:

```bash
./scripts/dev/setup.sh
./scripts/dev/db.sh up
./scripts/dev/check.sh quick
```

`setup.sh` installs both committed npm lockfiles and a Python virtual
environment. `db.sh up` generates local credentials in the ignored
`.eventor-dev/dev.env`, starts PostgreSQL on `127.0.0.1:55432`, reconciles the
least-privilege roles, and applies checksum-verified migrations. It is safe to
run again after pulling new migrations.

The database is deliberately bound to loopback. Do not reuse its generated
credentials or Compose file for a shared or production system.

The staff workspace applies a checksum-pinned local guard to Picomatch 4.0.7
during dependency installation. Until an upstream release fixes
[GHSA-fc5q-39xc-vjpf](https://github.com/advisories/GHSA-fc5q-39xc-vjpf),
the staff audit accepts that one finding only when it verifies the exact patched
parser. All other high and critical findings still fail CI. When updating
Picomatch, verify the upstream fix and remove the local guard and audit handling.

## Short development commands

```bash
./scripts/dev/check.sh quick
./scripts/dev/check.sh api
./scripts/dev/check.sh api 'organizer event administration'
./scripts/dev/check.sh web
./scripts/dev/check.sh db ROLE path/to/fixture.sql
./scripts/dev/check.sh full
```

Commands keep full output in `.eventor-dev/logs/` and print a short result plus
the relevant log tail on failure. This makes routine development and automated
agent sessions cheaper to inspect while preserving complete diagnostics.
Database fixtures often depend on earlier CI fixture steps; run a focused SQL
file only after preparing the prerequisites it documents.

The two PostgreSQL-backed API integration tests require an explicitly named
disposable database through `EVENTOR_DISPOSABLE_POSTGRES_DATABASE`, and verify
that their fixture, worker/auth and maintenance connections reach that exact
database before writing. Connection variables alone do not enable them. Normal
API test runs report these two skips; skips give no PostgreSQL acceptance credit.
CI declares its temporary service database in the two dedicated test steps.

For local verification, build the API, select an idle **synthetic** donor with
the standard migration-smoke staff fixture and set its existing admin, migrator,
auth and worker connections, then run:

```bash
node apps/api/scripts/postgres-integration-isolated.mjs --synthetic-only
```

This runner creates a uniquely named owned clone, migrates only that clone,
enables the tests for its exact name and drops it in a finalizer. Native socket
connections remain on the socket; no TCP listener or owner preview is started.
Do not declare a retained donor or application database disposable to run a test.

Start processes in separate terminals:

```bash
./scripts/dev/run.sh api
./scripts/dev/run.sh web
```

Use `./scripts/dev/run.sh api-debug` to expose the Node inspector only on
`127.0.0.1:9229`. The API builds before starting; restart it after TypeScript
changes. Use `./scripts/dev/run.sh worker` for the notification worker.

## Read-only booking amendment inventory

For the next existing #112 amendment work, use the compact catalog inventory after loading the existing development runtime database URL:

```bash
node apps/api/scripts/booking-amendment-impact-inventory.mjs
node apps/api/scripts/booking-amendment-impact-inventory.mjs --json
```

The helper prefers `DATABASE_URL_RUNTIME`, then `RUNTIME_URL`, then `DATABASE_URL`. It uses the existing API `pg` dependency and an enforced read-only transaction with a pinned catalog search path and statement timeout. It needs no owner privilege, tenant context, new dependency or application-record read. Output contains routine/constraint metadata, body-matched migration source candidates and fingerprints, never connection URLs or application values. `--help` needs no database connection.

Use the default compact output to locate the relevant source instead of repeatedly reading the migration history. JSON includes candidate callers, actual trigger/FK bindings and immediate/deferred exclusion metadata. Textual reference matching is deliberately a navigation aid: comments, unqualified/dynamic calls, overloads, drops, quoted declarations, `ALTER FUNCTION` metadata and application orchestration still require review. Repository migration filenames are not an applied-ledger claim. See the [amendment runtime audit](BOOKING_AMENDMENT_RUNTIME_AUDIT.md); this tool changes no runtime behavior and grants no implementation or acceptance waiver.

## Browser smoke tests on Linux

The CI smoke runner uses the pinned Playwright image for Chromium, Firefox and their system libraries. The API and staff preview run on the Linux host. Install the matching Playwright client in `apps/api` and start the relevant synthetic services before running a check.

```bash
npm --prefix apps/api install --no-save --package-lock=false playwright@1.56.1
EVENTOR_BROWSER_BASE_URL=http://localhost:8080 bash scripts/dev/run-browser-smoke.sh session
EVENTOR_GUEST_BROWSER_BASE_URL=http://localhost:4173 bash scripts/dev/run-browser-smoke.sh guest-invitation
EVENTOR_CANCELLATION_BROWSER_BASE_URL=http://localhost:4173 bash scripts/dev/run-browser-smoke.sh public-booking-cancellation
```

The public cancellation check uses the real API and independent synthetic confirmed bookings. Apply `provider_disruption_browser_fixture.sql` and then `public_booking_cancellation_browser_fixture.sql` from `tests/database/` after the base migration smoke data, as CI does; use a fresh disposable database for another complete run.

The session check expects the synthetic login fixture with the test password configured on the API database. The invitation check uses the built staff preview and browser-side test responses. The runner uses Linux host networking so the browser sees the same loopback URLs as the host. Update the client version and image pin together when upgrading Playwright.

## Database lifecycle

```bash
./scripts/dev/db.sh status
./scripts/dev/db.sh psql eventor_migrator
./scripts/dev/db.sh down
```

`down` preserves data. `reset --yes` removes only the `eventor-dev` PostgreSQL
Compose volume and is intended for an explicitly requested clean disposable
database. It retains the ignored local credential file. Never aim the reset or
test fixtures at a non-disposable database.

## Validation sequence

For the current booking-amendment work, reuse the read-only owning-routine inventory instead of reading every historical commercial migration:

```bash
node apps/api/scripts/booking-amendment-impact-inventory.mjs --commercial
node apps/api/scripts/booking-amendment-impact-inventory.mjs --commercial --json
```

Use an existing isolated database with `DATABASE_URL_RUNTIME` set privately. The script reads catalog metadata in an enforced read-only transaction, never application records or connection details. Its commercial mode includes the bound context/current-authority and existing booking-contact/notice preview/queue owners. It reports exact body-source candidates separately from textual function-transformation candidates; neither proves activation, the applied ledger or complete dependencies. The default mode retains the original snapshot/constraint inventory. See the [runtime audit](BOOKING_AMENDMENT_RUNTIME_AUDIT.md) for remaining adapters and limits.

For the independent reservation-mechanics probe, select a disposable synthetic database and run:

```bash
node apps/api/scripts/booking-amendment-reservation-atomicity-probe.mjs --rollback-only
```

The explicit opt-in and synthetic CI-tenant guard are required. It accepts no existing booking ID. Fixture setup commits its own synthetic confirmation; candidate replacements always roll back. The probe observes original committed protection from a separate forced-RLS read-only connection, an original-slot contender, immediate exclusion failure and a deferred failure. It also observes prospective pooled and named-unit row-first/pool-expiry deadlocks and pool-first controls, then the actual named-unit primitive’s unit/pool wait with a failing pool-first candidate and passing unit-first control, rolling back both participants and checking unchanged original facts. This is engineering evidence for transaction mechanics, separate from staff authority, source/customer/approval activation, global lock ordering, effective fulfillment and recovery acceptance.

Use focused local checks during development, then run `check.sh full` before a
pull request. This is the full application check, not complete CI parity.
GitHub Actions additionally runs dependency audits, PostgreSQL integration and
concurrency, browser acceptance, systemd validation and secret-history scans;
it remains the exact-head integration authority. The
`eventor-acceptance` VM remains reserved for the final integrated product and
both installation modes.

The CI browser suite checks authentication, the guest invitation view and organization access administration in Chromium and Firefox using the pinned Playwright image. The organization access workflow uses `tests/database/organization_access_browser_fixture.sql` and the synthetic staff accounts. Run it against an isolated test database and staff frontend with `EVENTOR_ACCESS_BROWSER_BASE_URL=http://localhost:4173 bash scripts/dev/run-browser-smoke.sh organization-access`. The test creates role presets, assigns and revokes event grants, retires presets and verifies command retries.

### Isolated native PostgreSQL checks

With PostgreSQL 18's postgres, initdb, pg_ctl, psql and createdb binaries on PATH, run the following command. This needs a regular user account and the PostgreSQL extensions used by the migrations.

    bash scripts/dev/test-native-postgres.sh

The command initializes a fresh temporary cluster, accepts connections through its private Unix socket, bootstraps the application roles, rehearses populated upgrades and runs the database constraint, RLS, concurrency and authentication privilege tests. It stops and removes its temporary cluster on exit. Logs remain under .eventor-dev/logs/native-postgres.*.

Use scripts/dev/check.sh full for the application checks. GitHub CI adds the broader database integration and browser suites.


## Staff workspaces and platform administration

The UI signs in with email/password. A single active membership opens directly; multiple memberships produce a named selector. The signed-in workspace menu rotates session credentials and clears prior workspace state. API clients may still supply the optional legacy organization slug.

Platform administration is explicit and defaults off. A host operator with the privileged migration connection can grant or revoke it for an existing staff account:

```bash
MIGRATOR_URL=... bash scripts/admin/platform-admin.sh grant admin@example.invalid 'approved host administration'
MIGRATOR_URL=... bash scripts/admin/platform-admin.sh revoke admin@example.invalid 'access withdrawn'
```

Use protected environment configuration for the actual connection, rather than committing credentials. The operation records the host database principal and reason. It reconciles managed access across active organizations; revocation removes those managed grants and affected sessions while preserving independent ordinary membership/grant facts. Ordinary organization management is separate from platform administration. Inactive-organization recovery and account creation remain host operations. See ADR 0015 for the private control-plane/RLS boundary.

When an interactive preview is running, reserve its database for the user and run acceptance on a separate database and ports. The workstation receipt under ignored `.eventor-dev/user-preview.json` identifies the running build and connection directory. Do not run disposable reset/reseed fixtures against it.

### Interactive preview persistence

The disposable database helper `.eventor-dev/start-compose-ci.sh` uses Docker `--rm`; stopping that container also removes its anonymous database volume. It is suitable for isolated acceptance runs, but must not be used as persistent storage for an interactive preview the owner may edit. The November 25 preview shutdown exposed this distinction; its exploratory edits were not retained.

For future interactive previews, use the tracked `scripts/dev/db.sh` named-volume database (or an explicitly isolated persistent project), with a container without `--rm`. Record the container, volume, connection and build snapshot in ignored preview state. Before shutdown, take a privileged `pg_dump` into an ignored, access-restricted local directory and verify the dump is readable; keep sensitive data out of Git. Check container mounts and removal mode before claiming data is preserved. Stop only the preview's identified API/web processes and database container. Do not remove its volume during routine shutdown.

The tracked development helper now protects normal shutdown:

```bash
./scripts/dev/db.sh backup   # create a local custom-format dump and read the full archive
./scripts/dev/db.sh down     # verify persistent storage, back up, then stop; retain the volume
```

Backups are stored under ignored `.eventor-dev/backups` with owner-only file/directory permissions. A failed dump, archive read or unexpected storage/removal mode prevents shutdown. No automatic pruning is applied. `reset --yes` remains an explicitly destructive volume removal; it is not a normal stop command. These development checks do not replace production backup/recovery acceptance under #108.

For isolated development/acceptance, set `EVENTOR_DEV_STATE_DIR` to a private ignored directory, `EVENTOR_DEV_PROJECT_NAME` to a distinct lowercase Compose project and `EVENTOR_DEV_POSTGRES_PORT` before first initialization. Generated role URLs use that port. Existing environment files are retained. `scripts/dev/test-database-lifecycle.sh` uses its own project/port, verifies stop/restart retention and an actual restore into a separate database, checks failed-backup refusal, then removes only its synthetic test volumes. The user preview is not started by this test.

### Bootstrap a new staff account on the host

After migrations through 187 and an API build (`npm --prefix apps/api run build`), set the privileged `MIGRATOR_URL` and run:

```bash
scripts/admin/bootstrap-staff-account.sh --email staff@example.invalid --name 'Synthetic staff' --reason 'Initial account provisioning' --organization ORGANIZATION_UUID
```

Replace the synthetic identity and selected organization deliberately. The wrapper prompts twice without echoing the password. For noninteractive provisioning, pipe the password from a secure source through stdin; do not put it in command arguments, exported password variables or Git. This host tool accepts nonblank passwords of 12–1024 UTF-8 bytes. It refuses existing email identities, grants no roles, does not verify the mailbox and records the database operator in the private host journal. An organization membership still needs explicitly assigned roles. Omit `--organization` only when a global account without workspace membership is intended; the separate platform-admin command may subsequently grant platform authority. See ADR 0017.

### Add an existing staff account to another workspace on the host

With migrations through 187, the built API and privileged `MIGRATOR_URL`, run:

```bash
scripts/admin/provision-staff-membership.sh --email staff@example.invalid --organization ORGANIZATION_UUID --reason 'Explicit workspace onboarding'
```

This is a deliberate host operation for an existing active account and active organization. It creates one active membership and an operator-attributed private audit receipt, with no role grants or credential changes. Existing memberships in every state are refused; review suspension/restoration or invited/revoked access through its own workflow. After explicit role assignment, the person uses the same email/password and named workspace selector. Existing sessions and other memberships are retained. This tool does not send an invitation, prove mailbox ownership or set up missing credentials. See ADR 0020.

### Isolated proposal review browser captures

After preparing an isolated synthetic proposal database and building the API/staff web, `scripts/dev/run-booking-amendment-acceptance.sh` starts test services on8081/4174 and stops them on exit. Supply the existing migrator/auth/runtime test connections; missing service keys are generated ephemerally (configured CI values are retained), while the fixture's contact-encryption key remains explicit. This is separate from the owner preview.

For synthetic Bosnian mobile captures, create an ignored directory and set `EVENTOR_REVIEW_CAPTURE_DIR` to its absolute path beneath `.eventor-dev/captures/`. The runner mounts only that directory writable for the browser and creates one image per engine. The option is absent by default; captures must never contain real guest/customer data. No database connection strings or keys are printed.


### Isolated initial-confirmation ordering check

On an isolated synthetic schema235 database, run `node apps/api/scripts/booking-confirmation-pool-ordering-probe.mjs --rollback-only --expect-ordered`. The schema234 diagnostic mode omits `--expect-ordered` and requires the legacy controlled deadlock. Both modes commit their own canonical fixture setup only and roll back every command attempt; neither accepts a target booking. The corrected mode checks held-row availability during the pool wait, natural hold-expiry conflict, valid-hold completion and organization-authority expiry behind unit/pool waits. Existing `booking-reservation-authority-concurrency-smoke.mjs` separately checks exact-booking authority using the canonical core fixtures. Migration235 is a forward-only correction; do not replay it by altering published migration ledgers. No universal lock/recovery or fulfillment acceptance follows from these bounded checks.


### Draft-parent reservation ordering

`node apps/api/scripts/booking-confirmation-parent-ordering-probe.mjs --rollback-only --expect-ordered` checks236 using synthetic fixtures and actual runtime connections. Omit `--expect-ordered` only for the235 diagnostic cycle/control. Every attempted command rolls back; fixture setup alone commits. The separate original atomicity probe uses independent draft roots for catalog/expiry tests. On a new isolated database run historical/full migration tests and canonical `review_regressions.sql`/core authority/conversion first, followed by initial/parent/atomicity probes. Do not reseed the tenant-wide canonical expiry-count fixture after a probe has deliberately left overdue held rows; create a new isolated database instead. No ledger rewriting or final acceptance follows from these engineering checks.


### Retained recipient history

Run `node apps/api/scripts/booking-amendment-recipient-history-smoke.mjs --synthetic-only` against an isolated237 database after building the API. It creates synthetic proposals, records, contact edits and repricing to prove retained snapshots and cursor isolation; it observes three natural authority-expiry waits and natural offer/original-source expiry. The separate234 current-recipient suite still covers current action proofs/deadlines; it delegates only the new reader's explicit ACL to237 coverage. The amendment browser wrapper exercises real history reads and authenticated pagination records, rejected/mismatched and late responses and Bosnian mobile dates. Build before serving; never rebuild a browser's active distribution. Keep owner preview off and avoid reseeding the old canonical expiry-count fixture after engineering probes.


### Private agreement context

`node apps/api/scripts/booking-amendment-agreement-context-smoke.mjs --synthetic-only` requires isolated238 migrator/runtime roles. It calls a private helper through controlled owner execution with explicit actor context, verifies actual runtime denial, and exercises12 independently observed added wait/expiry cases plus exact actor/contact/journal/revision binding. Every rejected constructor rolls back its nested read audits. Run canonical core fixtures before engineering expiry probes, as above. This is neither a public agreement nor staff API authorization test, and creates no hold or credential. No owner preview is started.

### Private amendment issue binding checks

`node apps/api/scripts/booking-amendment-issue-binding-smoke.mjs --synthetic-only` uses an isolated239 migrator/runtime database and only generated synthetic bookings. The private issuer and revoker remain unavailable to application roles. It verifies exact immutable companion evidence while retaining ordinary capability shape, deferred orphan/wrong-revision rejection, private ACLs, legacy public rejection, one-issue concurrency, eight issue expiry waits, four retained revocation authority waits, and successful retained revocation after contact edits/natural source expiry. Each rejection preserves the original booking and all canonical issue/capability/audit effects. Run core fixture/authority/conversion checks before expiry probes; do not reseed a database containing deliberately overdue probe holds.

### Private amendment customer context checks

`node apps/api/scripts/booking-amendment-customer-context-smoke.mjs --synthetic-only` uses an isolated240 database, migrator and either `DATABASE_URL_RUNTIME` or CI's `RUNTIME_URL`. These are controlled owner-execution tests of deliberately private customer entrypoints. It proves exact public-safe original/proposed context, explicit acknowledgement/displayed locale, canonical consumption with first-revocation preservation, retained retries, one-decision races and nine actual post-decision expiry waits with whole-decision rollback. Six new signatures/table stay private. Run core migration/fixture/authority/conversion before expiry probes; a new fresh database is required after private SQL corrections. Full HTTP/client/publication and staff issue UI remain subsequent review gates; unused schema components do not register an endpoint.

### Explicit amendment customer publication checks

`node apps/api/scripts/booking-amendment-publication-smoke.mjs --synthetic-only` requires an isolated241 migrator/runtime database and actual API-role execution. It exercises old private closure, explicit customer publication, version-aware review, canonical agreement, current original-issuer link reconstruction, key-rotation failure, safe stored receipts/history and retained revocation. Only nine reviewed adapters are executable by the API role;239/240 private engines stay closed. A nonsecret derivation nonce enables explicit fresh active-link requests without storing raw credentials.

After API/staff production builds, `bash scripts/dev/run-booking-amendment-publication-acceptance.sh` creates only synthetic fixtures and trap-stops temporary services on8081/4174. Chromium/Firefox exercise customer original/proposed review, checkbox/locale/date/mobile controls and exact uncertain-decision retry; staff publication and lost-reply retry, refresh retrieval and revocation are separate checks. The ignored fixture file carries temporary synthetic credentials, is removed on exit and must never be committed. This isolated acceptance does not start the owner preview or establish effective replacement/release acceptance. Run native suites sequentially per database and use a new240 clone after editing unpublished241 SQL; never rewrite applied ledger checksums.


### Private pinned amendment approval evidence

`node apps/api/scripts/booking-amendment-approval-evidence-smoke.mjs --synthetic-only` uses a new isolated242 database, migrator and either runtime database alias. It reads the deliberately private adapter through controlled owner execution and writes approvals through the existing real runtime command. No new approval ledger or application execution grant is present. Run core checks before the synthetic expiry case; do not reseed after deliberately overdue reservations. Logs contain only synthetic data and belong in ignored local storage. Source/role wait receipts, populated/fresh checks and exact-head integration must be recorded separately from this command description.


### Authenticated amendment approval review

`node apps/api/scripts/booking-amendment-approval-review-smoke.mjs --synthetic-only` uses an isolated243 migrator/runtime database and either runtime URL alias. It exercises the narrow authenticated read wrapper, current server action hints and the unchanged canonical approval writer/receipt authorizer. It deliberately leaves the private242 engine unavailable to application roles.

After API/staff production builds, `bash scripts/dev/run-booking-amendment-approval-acceptance.sh` creates synthetic approval-only, manager and creator accounts, including a second existing CI-organization membership. The temporary8081/4174 services are trap-stopped. The internal `/staff/booking-offers/{offerId}/approval?issueId={issueId}` link carries IDs, never a customer credential; login and current membership govern access. Organization switching retains that canonical path through a full reload while ordinary workspace switches retain their default destination. Chromium/Firefox check protected review/action/cleanup and bilingual/mobile behavior. Keep fixtures/logs ignored, do not rebuild served distributions, and run native suites sequentially per database. These tests do not start the owner preview or establish physical replacement/release acceptance.

### Recorded commercial evidence smoke check

`node apps/api/scripts/booking-amendment-commercial-evidence-smoke.mjs --synthetic-only` uses an isolated244 migrator/runtime database and the shared canonical synthetic fixture. The controlled private reader verifies exact source and proposal lineage, customer acknowledgement versus accepted state, both decision orders, partial/blocked approvals, rejection/expiry and retained fingerprints under source/contact/policy/successor changes. Four observed book/head/version/audit waits require natural authority expiry and complete audit rollback. Original booking/snapshot/source-head/reservation records and private ACLs are checked. The fixture's optional short source lifetime is synthetic-only; it changes no application policy. Run native suites sequentially per database, and core fixtures before deliberate expiry probes. This check grants no runtime access, source activation, preview or release acceptance.

### Retained agreement and current source smoke check

`node apps/api/scripts/booking-amendment-source-review-smoke.mjs --synthetic-only` uses an isolated245 database and actual canonical customer/approval owners. Optional short quote/source/target lifetimes and a pre-issue canonical refinement callback belong only to the shared synthetic fixture. The suite verifies accepted/approved agreement after natural quote expiry/contact edits, source material changes, new audit authority/date waits, scope/private ACLs and unchanged originals. A changed physical plan remains rejected by the existing publication owner. Eligible-for-review is advisory: no hold, source transition, fulfillment permission or release credit is created.

### Ordered replacement probe and synthetic donor restore

The rollback-only atomicity probe now prelocks sorted unit/pool catalogs before reservation rows and observes genuine pooled/unit contenders plus canonical cancellation preview serialization. Run it after core fixtures on an isolated database; candidate effects always roll back. It remains an engineering probe, with no command/source/head activation or global ordering/recovery credit.

Validate reusable synthetic donors by restoring into a **new** database and comparing all data, frozen ledger, routine bodies/identity/owners/effective ACLs, table/sequence grants, forced RLS, policies and triggers. Normalize function OIDs and explicit versus implicit default ACL representation, then compare effective permissions; never discard a real grant difference as formatting. In the controlled schema245 rehearsal, raw restore omitted owner SELECT/UPDATE on one identity sequence while retaining USAGE. A hashed, required restore sidecar reproduced only the verified source owner's grants in the new database, after which the full comparison matched. The private dump, ledger, manifest, sidecar and restored donor remain ignored. Raw dump alone is not the verified artifact. Only same-cluster bootstrap-role preservation was rehearsed; cross-host/production recovery and release acceptance remain separate.

### One-command isolated amendment verification

Build the API first, select an **idle synthetic donor** using the normal connection environment, then run:

```bash
./scripts/dev/check-amendment-evidence.sh --synthetic-only
```

The donor must contain only CI tenants and its complete migration ledger must match the current repository. Migrator/runtime/auth/worker URLs must select the same donor/cluster; `ADMIN_URL` may select the cluster's `postgres` control database. The script clones three disposable databases, runs commercial evidence and source review concurrently in separate clones, then runs the always-rollback replacement probe in the third. Each suite remains sequential within its own database. This is the same three native checks used by CI; browsers and the remaining integration gates are unchanged. No source data or migration is written.

Owned clones are removed on success/failure, while private logs remain under `.eventor-dev/logs/amendment-isolated-*`. Failure output contains only the suite/location/SQLSTATE; inspect the private log for full diagnostics. A donor with an active connection is refused without terminating it. Mismatched URLs, stale ledgers and absent explicit opt-in are rejected before cloning. Help requires no connection. The runner does not build distributions, start services, publish a preview or grant acceptance.

Local receipt: all three checks pass using both a donor-selected and `postgres`-selected admin URL. All owned clones are removed after successful checks and controlled suite/setup failures; the selected donor's1,313 data/ledger/routine/effective-security comparison lines remain identical. Missing opt-in, mismatched URL and help paths pass; retained directories/files use0700/0600. An independently held donor connection remains alive when cloning is refused.

### Isolated email-proven staff enrollment acceptance

After building API and staff web, with the selected synthetic donor idle and `ADMIN_URL`, `MIGRATOR_URL`, `AUTH_URL`, `WORKER_URL` and `DATABASE_URL_RUNTIME` (or `RUNTIME_URL`) configured:

```bash
bash scripts/dev/check-email-enrollment.sh --synthetic-only --browser
```

The command creates its own random disposable clone and migrates that clone; it never migrates/writes the donor or disconnects donor sessions. It uses temporary loopback ports18180(API),4173(staff preview),18181(test-only synthetic capture control) and an ephemeral TLS SMTP listener with a generated trusted test certificate. Keep those ports idle and do not rebuild web or overlap previews while it runs. The pinned browser runner is optional without `--browser`; its absence grants no browser credit. Actual invitation proofs stay in synthetic process memory and test-only capture, never issuer product responses or Git. Temporary API/preview/capture services, certificate and clone are removed afterward. Owner preview stays off; do not point this command at private or production data.

After the 2026-12-15 interruption, the retained synthetic251 database was recovered from the unchanged verified private dump plus owner-ACL sidecar into persistent ignored storage. `.eventor-dev/retained-postgres251.json` records its actual data directory, short socket alias and full recovery receipt. Source `activate-native.sh` then `event-copy-native-connect.sh`; the latter can recreate its short alias after reboot and deliberately does not start PostgreSQL automatically. Check `pg_isready`/the recorded data directory before starting that exact cluster. Do not initialize over it, migrate the donor or overwrite the private recovery package. Historical `/tmp` cluster paths in the account handover describe the former instance; the descriptor and current connection script own the recovered environment. Owner preview remains off.


### Isolated personal event-setup acceptance

Build API and staff web first, then configure the normal synthetic connection URLs (ADMIN_URL, MIGRATOR_URL, AUTH_URL, WORKER_URL and RUNTIME_URL or DATABASE_URL_RUNTIME). Keep loopback18180/4173 idle. These runners create and finally remove only random owned databases; they do not migrate the source donor or disconnect its sessions:

```bash
node apps/api/scripts/event-setup-preservation.mjs --synthetic-only
node apps/api/scripts/event-setup-preservation.mjs --synthetic-only --fresh-predecessor
node apps/api/scripts/event-setup-isolated.mjs --synthetic-only --fresh-database --browser
```

Preservation exercises both a populated donor clone upgraded to263 and an independently fresh seeded263 predecessor before applying264, comparing original data and security/schema identities. The complete runner uses a new empty database with --fresh-database, migrates/seeds it, then exercises native SQL, actual HTTP, observed contention and both pinned browsers. Without --fresh-database it requires an idle synthetic donor and clones that donor. --browser uses the existing pinned Playwright Docker tooling, not a product runtime dependency. Run each suite sequentially, keep API/web builds unchanged during acceptance, and inspect ignored `.eventor-dev/event-setup` logs on failure. Optional browser omission grants no browser credit. Temporary services are trap/finalizer-stopped; this does not start an owner preview. Never use private or production source data.

## Native venue editing and reviewed publication (#105)

Build API and staff web before acceptance. Configure the same synthetic role URLs as the setup runner and keep18180/4173 idle. Run sequentially:

```bash
node apps/api/scripts/venue-layout-preservation.mjs --synthetic-only
node apps/api/scripts/venue-layout-preservation.mjs --synthetic-only --fresh-predecessor
node apps/api/scripts/venue-layout-isolated.mjs --synthetic-only --fresh-database --browser
```

Preservation compares both a donor clone upgraded to264 and a fresh seeded264 predecessor against265, including old data, routine identities, ownership, RLS and effective privileges. Only the declared seven venue/spatial runtime DML removals are allowed. The workflow runner owns a random database, seeds synthetic data and exercises native SQL, actual HTTP, observed session/grant expiry, competing saves/publications, final rollback and both pinned browsers. It stops its temporary services and removes only its owned database. Private logs remain under `.eventor-dev/venue-layout`; optional synthetic screenshots must stay under `.eventor-dev/captures`. No owner preview or source upload is started.

The older publication-trigger race uses controlled schema-owner mutations after265 removes direct runtime layout DML; its observer uses the same login to inspect the actual wait. Runtime read assertions remain unchanged. Separate native command contention exercises actual application authority. No monitoring grant or trigger assertion is weakened.

## Explicit capacity confirmation (#105 prerequisite for #106)

Use the same synthetic role URLs and stable API/staff builds as native venue acceptance. These commands own random isolated databases and stop their own temporary services; keep18180/4173 idle and run browser suites sequentially:

```bash
node apps/api/scripts/venue-capacity-preservation.mjs --synthetic-only
node apps/api/scripts/venue-capacity-preservation.mjs --synthetic-only --fresh-predecessor
node apps/api/scripts/venue-layout-isolated.mjs --synthetic-only --fresh-database --capacity --browser
```

Preservation pins265→266 explicitly, populating both legacy source data and a genuinely published native plan with retained journals before comparison. It checks old data, routines, ACL/RLS, constraints/triggers/indexes/ledger and absence of inferred capacity. The capacity runner reuses native HTTP fixture creation, then exercises actual capacity SQL/HTTP, observed expiry/concurrency/final failures and both pinned browsers. Its dynamic prefix is eventor_venue_capacity_ plus a random suffix; controlled fixtures refuse other database names. Private service logs are in `.eventor-dev/venue-capacity`. Captures remain in ignored `.eventor-dev/captures` only. No owner preview, donor migration or real SMTP is started.

Scoped business rollback snapshots include venue/native metadata, capacity reviews/confirmations, resources/reservations, event/snapshot/participation/attendance, audit/outbox and command cache. Auth activity/control fields are excluded; this is not a whole-database rollback claim. Retained command recovery after a later correction is tested separately from fresh-effect current-source checks. Source evidence and internal outcome metadata must not appear in guest projections.


## Targeted amendment publication regression

With API/staff dependencies installed, current production builds and role URLs set for an explicitly selected idle synthetic donor:

```bash
node apps/api/scripts/booking-amendment-publication-isolated.mjs --synthetic-only
```

The runner clones into a generated `eventor_capacity_amendment_` database, rewrites all child database URLs and migrates only that clone. It requires idle loopback ports8081/4174, runs the full publication SQL/HTTP and Chromium/Firefox journey, and finalizes its own services/database after success or failure. It never migrates or writes fixtures into the donor. Existing pinned browser tooling is reused; this is no owner preview or real SMTP activation.

The publication regression controls delivery of a real initial commercial-source response, verifies publication remains disabled while that response is held and preserves a staff-focused control after delivery. It then checks exact HTTP review recipient/offer and visible UI within the unchanged15-second budget, retaining unchecked publication, lost-reply recovery, refresh/history/revocation and Bosnian mobile checks. Failure diagnostics contain response status, match booleans and safe synthetic errors, never customer-link tokens. Original failed CI results must remain recorded; a blind rerun grants no verification credit.


## Complete internal event-plan adoption acceptance

After selecting the development PostgreSQL cluster and building API/staff assets, keep4173 idle and run:

```bash
node apps/api/scripts/event-plan-isolated.mjs --synthetic-only --browser
```

The runner creates only a random owned eventor_event_plan_ database. It explicitly pins populated266→267 preservation, including legacy cross-organization fixtures and genuine native/capacity history, checks the exact ledger/routine/permission deltas, then exercises the current schema with real authenticated runtime HTTP, observed competing commands and natural authority expiry. The built staff workspace covers exact source/layer review, human confirmation, independent resume, retained replacement history, source-only withdrawal/privacy, committed lost-reply recovery, Bosnian390px dates, cancelled navigation and actual delivered-late-read cleanup after logout. Existing booking/resource/event/capability/guest/allocation facts outside the planning workflow remain unchanged; scoped failure snapshots exclude authentication activity and test-controlled authorization deadlines. This is not whole-database rollback or Phase9 acceptance.

Omit --browser for focused SQL/HTTP regression. Published migration preservation stays pinned when later migrations are added; the workflow then upgrades the owned database to the current schema. The original donor is neither migrated nor cleaned. Temporary API/preview, connections, database and predecessor symlink directory are finalized. The shared pinned browser runner supports event-plan; optional synthetic captures use an existing ignored .eventor-dev/captures subdirectory through EVENTOR_REVIEW_CAPTURE_DIR. Owner preview, real SMTP and public guest maps remain off.


### Owned manual-allocation verification (published268; verified PR339)

After selecting the native development cluster or CI connections, build API/staff and run `node apps/api/scripts/manual-allocation-isolated.mjs --synthetic-only --browser`. The runner always creates its own random `eventor_manual_…` database, rewrites every admin/migrator/runtime/auth/worker/application URL to that name, populates267, verifies preservation through268 and finalizes only its owned database. It never migrates or seeds the retained donor. PostgreSQL connections must already be valid; this does not install services or activate owner preview.

The scenario covers actual area/position/counted-pool commands, scoped seating/allocation authority, current source/capacity/rules/locks, exact unassigned review/publication, history/recovery, observed contention/expiry and forced final-effect rollback. The5000-record room-only HTTP case exercises payloads above the normal64KiB limit. `--browser` additionally uses trap-stopped temporary API/built-web services and both pinned browsers for the full staff journey. Preserve original failures; a successful isolated workload is not a general loaded-host/UI/deep-group performance claim. The API retains its15-second statement limit. All five exact-head and actual post-merge gates remain separate.

The scale fixture collects ordinary PostgreSQL statistics for `event_participations` after bulk seeding and before the actual HTTP workload. It does not wait for the disposable database's first autovacuum pass. An owned cold-statistics reproduction showed the scoped foreign-key point check scanning thousands of rows through the reference-search index; `ANALYZE` selected the existing complete scoped unique key instead. No extra index, constraint change, runtime planner setting or timeout increase is needed for this fixture correction. Keep normal autovacuum/autoanalyze enabled on operational databases and collect statistics after substantial trusted bulk loads. This verification covers maintained statistics, not a cold-statistics or arbitrary loaded-host latency guarantee; original failed CI and profiling evidence remain in the state archive.

### Owned online-admission verification (published269; verified PR340)

After selecting valid native/CI connections and building API/staff, run `node apps/api/scripts/admission-isolated.mjs --synthetic-only --browser --final-probes`. The runner creates and finally drops only its random `eventor_admission_…` database, rewrites every application/admin/migrator/runtime/auth/worker URL, populates268 and checks exact preservation through269. Never point migration or fixture tools at the retained schema251 donor. It starts and trap-stops only temporary API/Vite/browser services, with owner preview remaining off.

The required suite covers separate duties, real authentication/CSRF and actual-session sign-in proof, reviewed station configuration with an explicit validation budget, device/lease, one-shot issue/replacement/revocation, non-attendance validation, explicit initial arrival, duplicates/concurrency, original receipt recovery, cancellation compatibility and final-effect rollback. `--final-probes` includes real review ageing before an observed final cache wait; do not shorten policy deadlines or alter runtime clocks/timeouts to accelerate it. `--browser` runs both built engines and the rendered QR vectors against both published and actual built encoders. Synthetic camera/HID/manual tests grant no physical hardware/offline/print acceptance. Third-party notices ship with the staff build.

Station validation budgets are explicitly reviewed values. The owner approved120/minute for new gates; existing configurations keep their recorded values. Synthetic2/minute cases exercise excess-request refusal. Counter state persists across lease renewals;429 never records attendance. See ADR0086 for current boundaries and PROJECT_STATE for exact receipts.


### Owned supervisory-monitor verification (published270; verified PR341)

After building API/staff with the selected native or CI connections, run `node apps/api/scripts/admission-monitor-isolated.mjs --synthetic-only --browser`. It creates/drops only a new random eventor_admission_… database, checks populated269 preservation before270, then verifies exact private/runtime boundaries, canonical count definitions, late/scheduled source delivery, real collector contention, final expiry/rollback and actual5000-record catch-up. It starts and closes only owned temporary API/Vite/browser services. Never use the retained schema251 donor as a fixture or migration target.

Both complete built engines exercise independently authenticated manager/issuer/operator contexts, real SSE and polling fallback, reconnect, real snapshot timeout, uncancellable delivered-late response cleanup, Bosnian/mobile dates, unsupported correction-history warnings and actual permission loss. Fixed synthetic control markers only tell the owned parent runner to append a test correction or expire that fixture's grant; no fixture HTTP route exists in the application. A real60-second renewal runs concurrently with browsers; no production clock or policy deadline override. The existing admission suite first verifies exact269 preservation, then applies later forwards before current-code regression. Full exact-head and actual post-merge gates remain required; use sparse CI observation and no preview/PAC/deployment activation.


### Owned ordinary-checklist verification (candidate271)

After selecting valid native/CI connections and building API/staff assets, run `node apps/api/scripts/event-checklist-isolated.mjs --synthetic-only --browser`. The runner creates its random `eventor_checklist_…` database, rewrites all admin/migrator/auth/worker/runtime/application URLs, migrates/populates270, compares the exact forward271 delta and finally drops only that owned database. The retained251 donor and recovery package are never migrated or seeded. Keep4173 free; both pinned browsers use trap-stopped temporary API/built-web services. Omit `--browser` and use `--http` for focused actual HTTP verification. During UI debugging, `--browser-only` keeps owned preservation and both real browsers but explicitly skips domain/full HTTP/expiry suites. Those skips grant no credit for the mandatory complete `--browser` run.

The scenario retains original internal/delegated/approver responsibilities and prerequisite references, then exercises ordinary events with all optional operational modules off. It covers independent coordinator/performer permissions, explicit acknowledgement/progress, reassignment/epoch privacy, immutable history, original receipt recovery, observed command/CAS races and natural actor/session/assignee expiry. HTTP checks include real login/CSRF, strict fields, source-aware cache replay and a genuine completed-response-cache UPDATE wait after business effects; waiting on the initial reservation INSERT is insufficient evidence of that phase. Browser scenarios cover the complete two-person journey, a truly committed lost response, independent resume, keyboard controls, Bosnian390/date/refresh, current-authority erasure and an actually delivered late200 after logout. Passing candidate tests never substitutes for all five exact-head and actual post-merge gates or whole EPW acceptance.


### Terminal-only local CI notification

The owner prefers a bounded background watcher tied to one exact commit/job, configurable one-minute polling and one terminal-event wake to the existing development chat. Versioned optional workstation helpers are `scripts/dev/ci_watch.py` and `ci_wake.py`, with [the complete parallel CI/watch contract](CI_PARALLELIZATION_AND_WATCHER.md); private checkpoint/receipt files remain in ignored `.eventor-dev/ci-notify/`; they are not an application dependency. The helper uses existing GitHub authentication and the installed official desktop app-tools MCP launcher, never writes tokens into Git and never invokes a model while waiting. Keep the desktop app running. A wake-claim receipt prevents duplicate sends; uncertain delivery stays visible for intervention rather than automatic retries. PR342 demonstrated an actual completion wake after the explicit connection test. No recurring model heartbeat or repeated assistant wait calls are needed.

A terminal success notification does not authorize or prove integration. Reconcile the actual checkout and live expected PR/main, all five exact/current/post checks, CLEAN/head/full-tree/schema and durable-receipt gates as before. Keep all failed results; optional skipped SMTP/HTTPS probes remain skips. Pinned GitHub action runtimes are independent of the separately pinned Eventor Node22.16.0 build version; the reviewed Node24-runtime action update does not change application dependencies or runtime.


### Owned task-access verification (candidate272)

After selecting valid native/CI connections and building API/staff assets, run node apps/api/scripts/task-access-isolated.mjs --synthetic-only --browser. It creates one random owned eventor_checklist database, rewrites all connection URLs, migrates/populates271, compares the exact forward272 delta, then exercises domain/actual-runtime contention, real login/CSRF HTTP, completed-cache rollback and both pinned built browsers before dropping only its own database. The retained251 donor/recovery package remains untouched. The explicit --browser-only mode is for focused UI debugging and skips full domain/HTTP/expiry checks; those skips do not replace the complete --browser gate. Keep4173 idle and preserve original failed results. No preview or real SMTP is started.


### Independent tasks during CI waits

The owner authorizes small independent tasks in separate worktrees during CI waits. Follow [the worktree isolation and integration procedure](CI_WAIT_WORKTREES.md): preserve the active tested checkout and all verification gates, isolate artifacts/databases/ports, checkpoint side work when the terminal watcher wakes the chat, and bring completed work onto the next fully verified baseline before its own integration. Keep roadmap order and concise outcome-only updates.


### Owned internal task-readiness verification (published278; verified PR350)

After loading the documented native development environment and building API/staff artifacts, run `node apps/api/scripts/readiness-isolated.mjs --synthetic-only --browser`. The runner creates a random owned disposable database, rewrites every connection while retaining socket parameters, migrates through277, seeds actual ordinary/delegated/independent-review/external originals, checks all original rows/objects/ACL/RLS, then applies additive278 and verifies its exact preservation before applying later numbered tails for current regression. Cleanup drops only that owned database and stops the temporary4173 preview. Never point the migration command at the retained donor.

The suite covers current canonical task completion, explicit named verification/rejection/correction, source/assignment epochs,200 active checks and paged history, actual contention and natural authority/validity expiry, deferred effects and completed-cache rollback, authenticated strict HTTP and both built browsers. `--http` includes domain/contention/cache tests without browsers; `--browser-only` is an explicitly focused mode that skips domain tests and grants no full-suite credit. Capture synthetic EN/BS review images by passing an existing ignored `.eventor-dev/captures/` subdirectory as `EVENTOR_REVIEW_CAPTURE_DIR`. The separate ordinary checklist, access, timetable, dependencies, cues, staffing and resource suites remain required regressions for this integration. No whole EPW-M3/M4, external clearance, automatic owning-action gate or preview activation follows from a passing bounded suite.

Browser response predicates must await actual responses within their bounded budget; see the [pinned-browser verification and correction](BROWSER_RESPONSE_WAIT_VERIFICATION_2026-12-29.md). The scoped asynchronous-false negative control and all existing private-control cleanup assertions remain required.


### Owned external prerequisite coordination (published279; verified PR352)

After loading native development connections and building API/staff artifacts, run `node apps/api/scripts/external-prerequisite-isolated.mjs --synthetic-only --browser`. It rewrites all URLs to a random owned database while retaining socket parameters, populates278 with ordinary/delegated/approver/external and nullable-attribution/cross-event legacy originals, verifies their exact preservation through279 and the intended two-table ACL closure/new-object inventory, then executes domain, real contention/authority expiry,200-record/paged-history, actual authenticated HTTP/completed-cache rollback and both built browser journeys. The actual requests use newly logged-in sessions, no real institutional contact or SMTP. Cleanup drops only that owned database and stops the temporary4173 preview. The retained donor, recovery package and historical stashes are never migrated or cleaned.

`--http` omits browser rendering but retains backend verification; `--browser-only` is a focused preservation/current-browser check and provides no domain/concurrency acceptance credit. Use the complete command for final acceptance. Browser captures may use an existing ignored `.eventor-dev/captures/` directory via `EVENTOR_REVIEW_CAPTURE_DIR`. Native dates preserve exact stored microseconds and explicit DST occurrences; Bosnian390px and late successful private replies after logout are verified. These local checks do not replace exact-head CI, guarded expected-head integration, equal full trees/empty full diff, actual post-merge checks or a fresh durable receipt. No whole EPW-M3/M4, preview, PAC or deployment acceptance.


### Owned production publication approvals (published280; verified PR353)

After loading native connections and building API/staff artifacts, run `node apps/api/scripts/production-approval-isolated.mjs --synthetic-only --browser`. The runner creates a random owned database, populates279 with canonical published graph/legacy and external-coordination originals, verifies exact preservation through280 and both public writer OIDs/ACLs/identical private cores, then runs the complete domain, observed contention, natural authority expiry, bounded reviewer/window/history envelope, actual-cookie HTTP/final-cache rollback and both built browsers. All connection URLs are rewritten to that owned nonce while retaining socket parameters; cleanup drops only that database and stops temporary4173. No donor clone, real staff/guest data, venue assumptions, preview/PAC/deployment or SMTP activation.

Focused `--http-only` and `--browser-only` modes retain populated279 preservation but explicitly skip other acceptance; they cannot replace the complete suite. Browser verification covers separate actual admin/reviewer/publisher sessions, the existing canonical save/review UI, exact windows/dependencies, DST gap/fold and six-digit stored precision, lost committed policy/submit/execute replies with identical retries, native leave protection, genuine held authenticated200 responses after real logout/new401, and Bosnian390px refresh/date behavior. Exact-head and actual post-merge verification with a fresh durable receipt remain separate gates.
