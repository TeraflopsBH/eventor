# Eventor account handover — 2026-12-14

**Resumed 2026-12-14:** the owner authorized normal development again. PR319 and PR320 now have all five actual post-merge checks passing; current PROJECT_STATE owns the live baseline and ADR0071 records the newly approved current-label policy. The original stopping-point/pause/pending statements and first prompt below remain historical transfer evidence, not instructions to replay or pause current work.

This is the account-independent transfer checkpoint. Read [PROJECT_STATE](../PROJECT_STATE.md), [documentation authority](../DOCUMENTATION_AUTHORITY.md), [ADR index](../decisions/README.md) and [resume](RESUME.md) first. This handover supersedes dated local resume notes as navigation, without replacing current source, exact CI evidence or approved design. Feature development is stopped at the owner's request for transfer. No automatic continuation or merge monitor is left running.

## Exact stopping point

- Repository: <https://github.com/TeraflopsBH/eventor>; workspace `/home/nedim/Development/eventor`; origin fetch/push `https://github.com/TeraflopsBH/eventor.git`.
- Fully verified application baseline: PR318, main `d5091dbae04529d5ae9637b65e31c62d1ac697d9`, schema253. Exact-head runs49214645913/49214645923 and actual merged-main runs49219191327/49219191345 passed all five required checks.
- PR319 **merged, post-merge verification pending at transfer**: main `177c55f64f2023a2dc94807ba30878a723bca57d`, schema254. Feature head `6f4c25b97dd88f5cd2b60fc493e25ef40f27faca`; full tested/merged tree `b0cd2378a8299d9972ec176b11934f43f18d946a`. Fresh head/base/main/CLEAN/all-five/local-clean guards preceded expected-head squash. Fetch and complete empty tree diff verified the actual squash.
- [PR319](https://github.com/TeraflopsBH/eventor/pull/319): exact-head [contracts49270517638](https://github.com/TeraflopsBH/eventor/actions/runs/49270517638) and [secrets49270517681](https://github.com/TeraflopsBH/eventor/actions/runs/49270517681) passed all five. Optional HTTPS/SMTP checks skipped: no acceptance credit.
- Actual merged-main [contracts49277326412](https://github.com/TeraflopsBH/eventor/actions/runs/49277326412) still running when inspected; staff build, OpenAPI and systemd passed. [Secrets49277326463](https://github.com/TeraflopsBH/eventor/actions/runs/49277326463) passed. PostgreSQL18.6 migration/RLS/concurrency/browser job remains the outstanding fifth check. Re-fetch current results and exact head; do not rerun, cancel or infer failure from old in-progress step markers.
- Transfer documentation branch: `codex/account-handover`, based on actual main177c55f6. The transfer commit/PR can be identified with `git log -1` and its branch; do not assume this document's base is its eventual documentation commit. Documentation integration is separately pending until all required checks/CLEAN and expected-head merge, full tree equality and all five post-merge checks succeed. Do not wait for or merge unverified documentation to access this file: it is available locally and on the published transfer branch.
- Before handover edits the working tree was clean, with no uncommitted next feature. One checkout/worktree, 167 local branches and seven retained historical stashes were found. Local `main` was stale (`3b85b1db`, behind origin); do not switch to it and assume it is current. No branch/stash was deleted or replayed.

## Completed current workflow and evidence

PR319 delivers the complete bounded #104 category import: map an optional existing event category code in CSV/XLSX → exact labels and duplicate/reference choices → reviewed atomic commit → categorized roster/export. Blank leaves new links unassigned; unknown, malformed or retired codes produce row diagnostics. Matching is exact and event scoped; options are never created or guessed. Existing-roster recategorization remains a separate explicit editor action. Current authenticated session/authority, catalogue binding, locks, all-or-nothing failure and retained retry recovery prevent partial effects and reclassification after later edits.

Owning files: [ADR0070](../decisions/0070-reviewed-guest-import-categories.md), migration `database/migrations/000254_reviewed_guest_import_categories.sql`, `apps/api/src/server.ts`, mapped CSV/XLSX parsers, `apps/staff-web/src/features/event-guests/EventGuestImportPreview.vue`, OpenAPI and schema reference. SQL tests and real HTTP/browser/concurrency scripts named `guest_import_categories*` / `guest-import-categories*` are committed under `tests/database` and `apps/api/scripts`; CI wires them before provider-disruption acceptance and revokes only the exact synthetic fixture grant.

Local evidence at PR319 head: API253 total,251 pass, two optional integration skips; staff94 tests/types/production build; OpenAPI and docs pass. Fresh254 core/legacy upgrade/RLS/auth, populated253 preservation, observed category/permission contention, natural session/grant expiry, exact concurrent retry and final-audit rollback pass. Real HTTP and Chromium/Firefox cover CSV/XLSX, reused Registry identity across separate events, independent reference read/manage permissions, cache-expired recovery after manual category edits, export, denial/late response cleanup and Bosnian390px keyboard scrolling. Logs: `.eventor-dev/category-import-{full,targeted-tests,native-db,native-core,preservation,concurrency,acceptance,http,browser,access-regression,staff-tests,docs}.log` and `.eventor-dev/logs/`. Earlier harness failures and corrections are retained, not counted as passes; see [state archive](../PROJECT_STATE_HISTORY_2026-11-23.md).

SQL1–254 is **published and frozen**, even while post-merge CI runs. SQL253 SHA256 `ddbafaab375401032ea53a2b4d8949beabe948e537d66b26bdd8a1c2f94f2a6f`; SQL254 `7d75ba4b1c1e21f28d2e35894470e4da95b84a6623e3a4cb1d6ab736fed98905`. Only a new forward migration may change published behavior.

## Environment and smallest useful commands

Same workstation, same Unix user; account change does not require service reinstall or credential revocation. Verified Node22.16.0, PostgreSQL18.6, Python3.12.3; Python validator0.9.0 in ignored venv. Dependencies, extracted PG binaries, node_modules and cached browser image remain local. [Local guide](LOCAL_DEVELOPMENT.md) and scripts own clean installation; native and production Compose installers remain unfinished release deliverables.

Read-only first inspection (no branch switch, stash application, migration or database reset):

```bash
cd /home/nedim/Development/eventor
git status --short --branch
git log -5 --oneline
git remote -v
git stash list
git worktree list
source .eventor-dev/activate-native.sh
source .eventor-dev/event-copy-native-connect.sh
node --version
psql --version
pg_isready
psql "$ADMIN_URL" -X -At -c 'SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY datname'
psql postgresql://postgres@/eventor -X -At -c 'SELECT count(*),max(version) FROM eogp.schema_migrations'
./scripts/dev/check.sh docs
```

The activation order matters: `activate-native.sh` sets tools/library paths and an old default socket; `event-copy-native-connect.sh` overrides it with the retained cluster socket. Confirm the marker `.eventor-dev/event-copy-cluster-path.txt`, server identity and selected database. At transfer the marker is `/tmp/eventor-postgres.uQ1Yoo`; its server owns `data/`, uses `socket/`, port5432, loopback TCP disabled, started as the current Unix user. `eventor` is the **retained synthetic schema251 donor**, not schema254 and not owner-preview data. Do not migrate or run write fixtures on it. The other database is `postgres`; no scratch clone remains from the transfer restore test.

Focused application verification, after checking the intended head and environment:

```bash
./scripts/dev/check.sh quick
./scripts/dev/check.sh full
./scripts/dev/check.sh web
# SQL core creates and cleans its own isolated cluster:
./scripts/dev/test-native-postgres.sh
# Existing ignored clone harness; donor remains untouched:
node .eventor-dev/probe-category-import-preservation.mjs
node .eventor-dev/probe-category-import-db.mjs
# Build first; ports18180/4173 must be idle. Harness starts/stops services:
node .eventor-dev/probe-category-import-acceptance.mjs
```

The clone probes load only known synthetic data and random disposable database names. They apply252–254 to clones, then drop their own clones. Browser runner uses the pinned Playwright1.56.1 Docker image with its system libraries; verify Docker daemon access from the new session. Native PostgreSQL needs no Docker. For Compose commands source `.eventor-dev/activate-compose.sh` first to unset native socket overrides. Do not rebuild web or overlap browser probes while a preview is running; run suites sequentially per database or use independent clones. Optional live SMTP/HTTPS stays unconfigured. No API, staff preview, worker or browser probe is intentionally left running. Retained PostgreSQL is the only project service deliberately left up; do not kill its PID based on this historical note.

Private configuration names include `ADMIN_URL`, `MIGRATOR_URL`, `AUTH_URL`, `DATABASE_URL_RUNTIME`, `RUNTIME_URL`, `WORKER_URL`, `PGHOST`, `PGPORT`, `EVENTOR_ALLOWED_ORIGINS`, and the `EVENTOR_*_KEY` variables documented by `.env` examples/API startup. Values belong in ignored local files/secure configuration, never chat/Git. Synthetic probe keys are generated per process; preserving donor ciphertext is not proof of key recovery or readable old test contacts. Future persistent owner preview needs stable keys, persistent named storage and a verified backup; preview remains **off**.

## Preserved private state and recovery

Private transfer directory: `/home/nedim/Development/eventor/.eventor-dev/account-transfer/` (0700; artifacts0600). Preserve it securely if moving machines, together with the workspace's ignored environment and dependency caches. Do not upload it to Git, issue comments or the public handover. It contains:

- `schema251.dump`, mandatory `owner-acl.sql`, `roles.private.sql`, `schema251-ledger.txt`, source/raw/restored inventories, restore logs/receipt and `SHA256SUMS`.
- `repository-all-refs.bundle`, bundle verification log, exact branch/stash inventory: all existing refs including historical local commits/stashes, for preservation, not replay.
- `local-tooling.private.tar.gz`: root ignored activation/clone/acceptance scripts, connection markers, resume/audit notes, logs and existing `synthetic-donors` backups/ACL sidecars/checkpoints. It excludes extracted PG libraries and node_modules; keep the existing workspace or reinstall pinned dependencies through the local guide. Private env/log files may contain secrets or synthetic private material: transfer securely.

The completed restore receipt records251 ledger entries,198 tables and exact inventory equality after the sidecar; raw restore alone differed. Ledger manifest SHA256: `ac6b5aee0f2f9b48edb53f6bb380d1d7fea9c2238cdb07fa41b77112ea22ac8f`. The transfer test restores to a newly named database on the retained PG18 cluster, applies the sequence-owner ACL sidecar, and compares every eogp table's row count/digest, migration ledger, function body/signature/owner/effective ACL, relation owner/effective ACL/RLS and policies. Historical ledger checksums are matched against all251 corresponding repository files. Default-vs-explicit owner ACLs are compared semantically; the initial raw-text comparison failure is retained as `first-restore-failure.log`. A raw dump alone is not the recovery package. No clean-host role bootstrap, missing encryption key recovery, production restore, host installer or VM acceptance is established.

Inspect the receipt and validate files before any restore:

```bash
cd /home/nedim/Development/eventor/.eventor-dev/account-transfer
sha256sum --check SHA256SUMS
cat restore-receipt.json
# Bundle contains branches/stashes, not a substitute for the private DB/tooling archive:
git bundle verify repository-all-refs.bundle
```

Restore only to a **new explicitly named disposable database**, using the activation above and existing compatible cluster roles. Example, first confirm this name is absent; never drop an existing database to make the command succeed:

```bash
cd /home/nedim/Development/eventor
createdb --username=postgres --owner=eventor_owner eventor_transfer_restore_review
pg_restore --username=postgres --exit-on-error --dbname=eventor_transfer_restore_review \
  .eventor-dev/account-transfer/schema251.dump
psql --username=postgres --dbname=eventor_transfer_restore_review -X -v ON_ERROR_STOP=1 \
  -f .eventor-dev/account-transfer/owner-acl.sql
psql --username=postgres --dbname=eventor_transfer_restore_review -X -At \
  -c 'SELECT count(*),max(version) FROM eogp.schema_migrations'
```

Run these restore commands from repository root after returning there from checksum inspection. Do not apply `roles.private.sql` blindly to an existing installation: it contains private role state; clean-host reconciliation needs review. Full comparison procedure is in private `preserve.py` and inventories. Do not rerun that preservation script casually: it replaces artifacts in its target directory; archive the previous package first. Existing old `synthetic-donors/schema245.dump` requires its own matching `schema245-restore-owner-acl.sql`, not the new sidecar.

Seven historical stashes remain: `e330cf48` (243 approval review), `a6e64336` / `f5a6d136` (241 publication), `6a7f8060` (240 context), `dc8cc8b2` / `a4b9f77d` (provider notices), `2617e682` (event role presets). Their full SHAs/messages are in the private inventory. They are **not active next work**; related journeys are already integrated. Whether each exact historical stash was previously applied is not established by current inspection. Never `stash pop/apply` merely because it exists; compare against current source and archived receipts first. No current254 changes remain only in a stash. Old local `RESUME_LATEST.md`, STOP_CHECKPOINT and historical branches contain superseded baselines; do not follow them over current state.

## Agreed direction and next milestone

Progress is completed demonstrable workflows, not PR/migration/test counts or guessed percentages. The first date-only amendment workflow is already delivered in PR305/ADR0063: staff prepare/review exact proposal, authorize that exact customer recipient, record customer agreement and independent approvals, explicitly fulfill with current authority/source, exact supported proposal, required holds and final availability, atomic effects and recovery. Accepted agreement survives later quote expiry/contact edits (owner-approved ADR0062). Role/primary-contact/email alone never authorizes agreement. Scope remains an unchanged future initial physical source and its first date-only move; changed physical plans, subsequent amendments and automatic financial settlement remain unsupported. Do not reopen its foundations.

Owner-approved operational-role policy is ADR0069/PR318: only `event.manage`, `guest.registry.read`, `guest.registry.manage`; explicit assignment to another member by independently authorized ordinary issuer; expiry cannot exceed issuer management/selected permissions; indefinite requires all relevant issuer permissions indefinite. No self-assignment or managed/PAC expansion. Existing ADR0015 runtime remains until separately reviewed ADR0025/R1–R9 activation.

UX preferences already implemented: persistent bs-BA/en choice, Bosnian DD.MM.YYYY HH:mm, optional generated event codes, preferred-name help, internal VIP-style Registry labels, permission-aware tabs, email-first/multiple-membership workspace selection, SMTP under Settings. Preserve historical labels/snapshots and these behaviors. Owning sources are PROJECT_STATE, ADR0014/0015/0066/0069 and current contracts/tests.

First resume task is **verification/documentation integration**, not another feature: establish PR319 actual post-merge results, integrate the transfer documentation only through normal gates, refresh concise state/archive, then await/observe the owner's instruction to resume feature development under the new account. This transfer request explicitly stops further features for now.

After development is resumed, continue #104/#112 → #105–107 → #110/#111/#108, final integrated acceptance Phase9 with both installers. No new track. The audited next candidate within104 is one complete current-label merge-correction workflow: authorized staff review transferred classifications that changed/were removed, explicitly choose ownership of supported current records, preserve removed state and original journals, restore the source atomically with current contacts/references and unchanged relationship semantics, recover exact retries and inspect history. **Audit option, no code or approved detailed policy yet**: validate against ADR0013/0018/0019 and current owning commands; record any new behavioral decision in an ADR and ask only where a material owner policy is genuinely unresolved. Do not simply weaken the strict restoration guard or add another partial review layer. Acceptance must cover real staff review → correction → usable source/destination profiles/history, exact authority/revisions, preserved metadata, no ghost reconstruction, conflict/stale/rollback/concurrency/retry cases, API/OpenAPI and both browsers/mobile/privacy, populated upgrade preservation and all exact/post-merge gates. The ignored `NEXT_104_WORKFLOW_AUDIT.md` carries navigation details, not a requirement to implement its proposed approach. Wider open-event/overlapping merges need alias-aware uniqueness and safe restoration; keep their guards until a complete supported design exists.

## Connections, publication and final checks

The new account must verify its actual filesystem/shell permissions, GitHub connector access to TeraflopsBH/eventor, local Git HTTPS authentication (`gh` is at `~/.local/opt/gh_2.104.0_linux_amd64/bin/gh`), Docker access and any Codex browser/desktop capability needed. Local working credentials are preserved; do not display tokens, revoke credentials, alter permissions or reinstall services due to account transfer. Connector tools/skills may differ. No dependency-bot PR is part of this handover: open315/304/303/302/300/245/242/241/191/95/94/91/87/86 were observed and left untouched.

Required integration checks: OpenAPI3.1 contract; staff types/build; systemd units; PostgreSQL18.6 migration/RLS/concurrency; reachable-history secret scan. All five must pass at exact current head with CLEAN; use expected-head squash, compare whole tested/merged tree, then verify all five actual merged-main checks before advancing baseline. Optional skips do not pass. Budget is not a waiver. Documentation can remain a published draft with its pending checks explicitly recorded. No local watcher, automatic continuation, scheduled task, production/VM action or owner preview is authorized by this handover.

## Ready-to-paste first prompt

```text
Continue Eventor on this account using /home/nedim/Development/eventor. First read AGENTS.md, docs/development/ACCOUNT_HANDOVER.md, docs/PROJECT_STATE.md, docs/DOCUMENTATION_AUTHORITY.md, docs/development/RESUME.md, docs/decisions/README.md and relevant Blueprint v1.3 requirements. This handover must work without old chat or memory. Verify this session's actual permissions, GitHub access and tools; do not assume old connector availability.

Start read-only: git status --short --branch; git log -5 --oneline; git remote -v; git stash list; git worktree list. Read the handover's activation and DB inspection commands before sourcing anything. Reconcile local source, origin/main, transfer branch/PR and live CI. PR319 merged at177c55f64f2023a2dc94807ba30878a723bca57d (schema254), treeb0cd2378a8299d9972ec176b11934f43f18d946a; all five exact-head checks passed. Actual post-merge contracts49277326412 were still running at transfer; secrets49277326463 passed. Last fully verified application baseline was PR318 d5091dbae04529d5ae9637b65e31c62d1ac697d9. Verify fresh heads/results before advancing it. Published migrations1–254 are frozen.

Prioritize finishing actual pending verification and transfer-documentation integration through all normal gates, with precise pending/failure receipts. The account-handover draft itself may have pending CI; do not assume it merged. Do not replay amendments, PR317 finder/copy, PR318 operational roles, PR319 category imports or historical stashes. Preserve the private .eventor-dev/account-transfer package, retained synthetic251 donor and original ACL sidecars; verify checksums/restore receipt. Never migrate the donor or reset private state. Keep owner preview off, no real SMTP/PAC/production/VM work or automatic continuation.

Feature development was explicitly stopped for transfer. Once I authorize its resumption, continue the existing104/112 roadmap, complete usable workflows and preserve approved owner decisions. The next104 candidate is current transferred-label restoration, an audit option awaiting owning design review, not an implemented or approved detailed policy. Never relax open-history or changed-label/relationship guards alone. Use the handover acceptance criteria, record material decisions and ask only if genuinely unresolved. Stop after making the transfer operational; do not start another feature just to fill CI time.
```
