# Parallel CI and terminal notifications

Owner-authorized maintenance after verified PR354. This changes development verification, not Eventor runtime, permissions, migrations or release acceptance. Preview, PAC, deployment and real SMTP remain off.

## Coverage and isolation

The original252 PostgreSQL steps are captured in `scripts/dev/ci-postgres-inventory.json` from verified354. `python3 scripts/dev/ci_inventory.py` compares complete commands, environments, flags and order, including all legacy prerequisites. The legacy integration job retains the shared fixture/API/browser sequence. Four additional acceptance jobs own separate GitHub runners, PostgreSQL18.6 services, bootstrap roles, dependencies and built artifacts. Their existing runners create and remove their own fresh predecessor/current databases. They share no mutable service, database, lock, port or build directory. No data snapshot or credentials move between jobs. Preservation/current pairs remain together and ordered. No browser, migration, populated upgrade, RLS, race, natural expiry or later backup/restore test is removed or shortened.

The29 moved steps already explicitly use fresh owned databases. They previously occupied approximately46minutes of the86.5-minute successful exact PostgreSQL job163448923241. Greedy assignment of whole preservation/current blocks gives approximately681/669/727/664 seconds of recorded test execution per acceptance group, before repeated setup and runner scheduling. The unchanged legacy chain remains the likely critical path. These are historical measurements, not verified new performance or a promised deadline. Actual exact/post CI is required to validate isolation, fixture independence and speed.

The required check name `PostgreSQL 18.6 migrations, RLS and concurrency` remains an `always()` aggregate requiring exactly the legacy job and four acceptance jobs. Missing groups, failed/cancelled/skipped/neutral results and unexpected groups fail. Tests exercise the actual aggregate command. Existing five required top-level checks remain; verifiers and the watcher additionally require every concrete group in `scripts/dev/ci-required-checks.json`, with complete current workflow/run identity. A green notification is never an integration receipt.

Both contract and history workflows use workflow-specific PR-number concurrency. Only PR events cancel superseded runs. Other events use unique run IDs, preserving every push/main/post-merge or explicit dispatch verification. See [GitHub concurrency semantics](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency). No path-based selection is used.

## Supported watcher

The versioned helpers are optional workstation tooling; the application does not depend on them. Use existing authenticated `gh` and the installed official desktop app-tools bridge. `--gh` overrides discovery. Keep the desktop application running and preserve its supported pipe environment when launching a detached process. Do not put credentials in arguments or receipts.

```bash
python3 scripts/dev/ci_watch.py \
  --repo TeraflopsBH/eventor --sha FULL_HEAD_SHA --event pull_request \
  --pull-request PR_NUMBER \
  --output .eventor-dev/ci-notify/UNIQUE-result.json \
  --checkpoint .eventor-dev/OWNING/CHECKPOINT.md \
  --wake-thread EXISTING_CHAT_UUID --wake-host local --notify
```

SHA mode requires both configured workflows and every expected job, even if one workflow appears later. Explicit `--run ID` may be repeated to bind the complete expected runs; `--workflow FILENAME` explicitly restricts a run-only notification to a configured workflow and cannot provide whole-integration credit. `--attempt N` requires an explicit run/job and fails if the attempt changes. A partial rerun may retain earlier successful jobs from that same run; each effective job attempt is recorded and cannot exceed the current run attempt. `--job ID --job-name EXACT_NAME` requires the exact SHA/event and optionally run/attempt, validates its owning workflow and never claims other jobs passed.

Default polling is60seconds, minimum30, bounded to4hours; `--initial-delay` is optional. Read-only API requests have40-second limits and bounded pagination. Transient failures retry at most five consecutive checks; identity mismatch fails immediately. Timeout, monitor error and current failed/cancelled/skipped checks never become success. For `--pull-request`, only a positively verified different current owner-repository head records `superseded` without waking the model. Failure to read that identity remains a monitor problem.

Results and notification claims/receipts use atomic replacement and fsync. Existing result paths are rejected. The wake helper exclusively claims one delivery, records acceptance or uncertain delivery, and never automatically resends an uncertain message. Its short wake includes exact SHA, run/attempt/job, result and checkpoint. It instructs the receiving chat to reconcile live state and follow authoritative guards. No recurring heartbeat or model activity runs during waiting. Failure metadata includes bounded job/step names and links, without server responses, credentials or guest payloads.

After any success, independently require current exact checks/runs, expected head/base/live-main, CLEAN/tree/schema/frozen migration guards, expected-head integration, equal tested/merged full tree and empty full diff, every actual post-merge check and a fresh fsynced owning receipt before advancing the baseline. Historical failures and skipped results remain retained. The optional watcher cannot merge or edit Git.

```bash
python3 scripts/dev/ci_inventory.py
python3 -m unittest discover -s tests/development -p 'test_ci_*.py'
python3 scripts/dev/ci_wake.py --probe  # read-only official bridge handshake
```

## First exact run and forward dependency repair

PR355's exact contracts52849197065/secrets52849197053 completed all ten checks. The legacy job took40.7minutes; the four isolated jobs took12.8–17.7minutes including setup. The aggregate passed, all252 original steps remained, and tested/merged full trees matched. This is one observed improvement, not a guaranteed duration.

Its post contracts52855825287 OpenAPI job163624693849 failed `npm audit --audit-level=high`: [GHSA-2xrw-5p2q-h55j](https://github.com/advisories/GHSA-2xrw-5p2q-h55j) now includes locked `js-yaml`4.3.2; patched4.3.3 is available. No post-pass receipt for355 is claimed, and its other main jobs remain uncancelled. A separate recovery worktree from verified354 preserves355's complete tree and prepares the minimal parent patch `@redocly/openapi-core`1.34.25, which pins the corrected parser. Updating `js-yaml` alone made no change because the parent pins an exact version. No override, manifest change, audit exception or threshold reduction. Fresh full exact/post checks and a durable receipt for the repaired main, with prior verified354 and blocked355 distinguished, precede product advancement. This is a forward correction of merged main, not retrospective credit for355's failed audit.

## Native expiry precondition correction after356

PR356's exact ten checks passed and the dependency audit is clean on its post run. Its PostgreSQL isolated acceptance2 job163650811441 then failed native `save/cache_deferred/grant`: expected403 after expiry, received200. The preceding14 observed expiry/rollback cases passed. No356 post-pass receipt is claimed. The original stored deadline and database clock were not captured, so the exact CI cause remains unproven.

The harness returned PostgreSQL timestamps as JavaScript Dates, which discard microseconds. A deterministic read-only SQL boundary at observation `.000500` and stored deadline `.000999` proves the rounded wait can report expiry before the actual deadline. This establishes a test precondition defect, not that the CI success was unauthorized or harmless. The bounded correction waits on the actual controlled session/grant row against the database clock, preserves exact timestamp text for comparison/restoration and asserts the controlled deadline has not changed. It retains natural two-second expiry, observed contention, strict403/42501, complete rollback snapshots and both browsers. A SQL precision regression is included in that existing harness. Runtime, SQL, permissions, CI/test inventory and dependency bytes remain unchanged. Full local and exact/post verification of the corrected tree is required before advancing the baseline; any failure after observed stored expiry requires runtime investigation rather than relaxed expectations.

Fresh owned current280 native acceptance passed with the corrected precondition: the precision regression, all16 natural expiry/session/grant/wait cases including `save/cache_deferred/grant`, two observed competing-writer cases, three current-source drift cases, two forced final-effect rollback cases, and complete Chromium/Firefox journeys. API/staff production builds, complete252-step inventory,15 watcher/aggregate tests and docs/frozen checks passed. Temporary services/database were finalized. These results do not reconstruct the original CI clock or establish its cause; fresh exact/post verification remains required. No new runtime authorization defect was observed in these controlled exact-expiry cases.

## Verified corrected-main integration

Corrected main [PR357](https://github.com/TeraflopsBH/eventor/pull/357) is fully verified at `f48f8ada88f910aa48d029466e4fe82cd857a6fd`, tested `0d7f1d25105faa066c1eeddb9cdeb88560cfd301`, equal full tree `7d2e2c5da712bc5e7c945d592586b67af6247831` and empty full diff. All ten current exact checks passed in [contracts52865565546](https://github.com/TeraflopsBH/eventor/actions/runs/52865565546) and [secrets52865565547](https://github.com/TeraflopsBH/eventor/actions/runs/52865565547). All ten actual post checks passed in [contracts52871481205](https://github.com/TeraflopsBH/eventor/actions/runs/52871481205) and [secrets52871481197](https://github.com/TeraflopsBH/eventor/actions/runs/52871481197). Fresh ready-CLEAN/expected-head/base/schema guards immediately preceded expected-head squash in one execution. Fresh owning post verification and a fsynced durable receipt preceded primary branch/baseline advancement. SQL1–280 remains frozen.

This corrected tree verifies both owner-approved maintenance deliverables from355: all252 original steps across five independently owned PostgreSQL groups and a fail-closed required aggregate, superseded-PR-only cancellation, and complete configured ten-job/two-workflow notifications with exact SHA/event/run/attempt identities, bounded failure context, short official wake and durable single-delivery receipts. The first exact legacy critical path was40.7minutes versus the historical86.5-minute serial job; runner/load and the retained legacy chain still affect duration. No coverage, browser or natural expiry/race wait was removed.

[PR355](https://github.com/TeraflopsBH/eventor/pull/355), merge `b80c80249bc016ae53b55d7d3f023e837915a428`, passed exact52849197065/52849197053 but its post52855825287 OpenAPI job163624693849 failed the parser dependency audit. Every PostgreSQL group/aggregate and other post job completed successfully; none was cancelled. [PR356](https://github.com/TeraflopsBH/eventor/pull/356), merge `f4c8035798e411a89950c8a339548d154806db6b`, patched only `@redocly/openapi-core`1.34.25 and its exact `js-yaml`4.3.3 lock entries. Its exact52856674461/52856674448 passed, but post52863525117 acceptance2 job163650811441 failed the native expiry assertion; the aggregate correctly failed closed. All other post jobs passed. No independent all-post receipt for355/356 is claimed, no audit exception or runtime authorization relaxation was used, and their original tested worktrees/results remain retained.

The native harness precision defect is proven by the deterministic SQL boundary and corrected to observe actual stored authority expiry. The precise cause of the original CI200 remains unproven because its stored deadline/clock were not captured. Full current280 local native23-case/Chromium/Firefox acceptance and357 exact/post validate the stronger precondition; they do not retrospectively prove that old result harmless. Published SQL and runtime authorization are unchanged. Temporary local services/databases were finalized; donor251/private recovery, historical stashes and all retained worktrees remain preserved. Preview, PAC, deployment and real SMTP remain off.
