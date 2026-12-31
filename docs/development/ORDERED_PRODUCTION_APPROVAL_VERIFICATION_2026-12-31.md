# Ordered production-publication review — verified bounded workflow

[PR359](https://github.com/TeraflopsBH/eventor/pull/359) completes the bounded ordered-stage journey for `production_plan.publish` under [ADR0099](../decisions/0099-ordered-production-publication-review.md). Merge `84b15e9c9ba4e49c02962587dd86f235deaa4a4f`, tested head `adb30275767d98b985f1d828f9408a1dcab52307`, equal full tree `e9eb6543c37735a9c6e7d7d788038c6907b1a2c2`, empty full diff. All ten exact checks passed in [contracts52956272828](https://github.com/TeraflopsBH/eventor/actions/runs/52956272828) and [secrets52956272856](https://github.com/TeraflopsBH/eventor/actions/runs/52956272856); all ten actual PUSH post checks passed in [contracts52962654462](https://github.com/TeraflopsBH/eventor/actions/runs/52962654462) and [secrets52962654425](https://github.com/TeraflopsBH/eventor/actions/runs/52962654425). Complete group inventory, fresh ready-CLEAN/expected-head/base/schema/frozen guards and expected-head squash in one execution passed. A fresh owning post verifier exited0 and fsynced its durable receipt before branch/baseline advancement. Published1–282 is frozen. Conditions, escalation, other targets and whole EPW-M4 remain open.

## Usable staff journey

An existing qualified policy administrator chooses one parallel group or ordered review stages. Ordered configuration uses explicit stage names, stable stage IDs, qualified named reviewer sets and positive quorum. Accessible add/remove/move controls retain stage identity and require a fresh preview after reordering. The existing20-reviewer-entry budget applies across stages. One member may explicitly review several stages separately; a surplus in one stage never replaces another stage's missing quorum.

The administrator reviews the exact current names, stage order, quotas and separation before publishing a versioned policy. Staff prepare/review the canonical graph-aware plan, submit its exact policy/version/source with an explicit finite deadline, then record independent stage decisions in order. The UI exposes only the current eligible stage and supported own-prior-vote withdrawal, using server-produced capability flags. Assignment/naming confers no authority. Proposer and actual publishing member are excluded from every stage's counted approvals.

An earlier approval can be explicitly withdrawn before execution. A changed preceding recorded-decision basis invalidates later approvals while preserving their original history. Staff explicitly re-review those stages; reapproving an earlier stage does not silently restore stale later decisions. Current qualification loss blocks current quorum without rewriting old facts. Publication remains a separate explicit canonical command after every stage meets current independent quorum. Original decisions and publication receipts remain recoverable under current appropriate authority and cannot execute again.

Legacy flat policy/decision JSON, policy-off behavior, mandatory owning review and existing receipts remain supported. New staged policies are explicit and opt-in; no existing tenant policy is converted. Ordinary record/deadline displays follow the selected locale and event timezone (Bosnian `DD.MM.YYYY HH:mm`); the canonical subject retains its reviewed timestamp precision.

## Local verification and reproduction

After production builds and explicitly configured disposable-capable database connections:

```sh
node apps/api/scripts/staged-production-approvals-isolated.mjs --synthetic-only --browser
npm --prefix apps/api test
npm --prefix apps/staff-web test
npm --prefix apps/staff-web run build
python3 scripts/validate_openapi.py
python3 scripts/dev/ci_inventory.py
python3 -m unittest discover -s tests/development -p 'test_ci_*.py'
```

The full runner rewrites every URL to a nonce-owned `eventor_manual_*` database, seeds actual published/independently approved legacy production and ordinary issue281 records, captures all old rows and database objects, then applies282. It verifies unchanged rows, tables, columns, indexes, constraints, RLS/policies, triggers, permission catalogue and provisioning, with only the exact eight reviewed function-body replacements. Original OIDs/signatures/owners/ACLs and both canonical cores/native publication wrappers stay unchanged; seven new helpers are private. Existing legacy approval domain/contention/envelope/actual HTTP/cache and both browsers run against282 as well as the ordered suites.

Ordered domain tests cover explicit current-stage/basis binding, scoped read/action capabilities, duplicate/early/cross-stage/forged input denial, earlier withdrawal and renewed review, same-member separate stages, publisher exclusion in each group, surplus votes after restored qualification, pinned policy/source/history, original receipts and no owning state changes before explicit publication. Role changes are controlled synthetic fixture facts, not grants made by naming a reviewer.

Observed PostgreSQL tests exercise waiting same-command recovery, competing versions and20 identical executions producing one canonical publication. A still-qualified earlier-stage grant naturally expires while a later reviewer target is actually locked; all-stage counts must use a fresh common clock after all waits. Initial/deferred effect tests use actual stored two-second session, planner and both reviewer grant deadlines; audit/outbox failures must roll back native publication, approval, cache and owning facts. Deferred fixtures explicitly rearm after canonical flush and require both journals and the approval outbox before waiting.

Actual-cookie HTTP tests verify exact JSON types and nested allowlists, identity normalization without stage reordering, independent administration/current stage scope, policy-order fingerprint, unknown/mixed-format rejection, original receipt after relogin and cached-reply mismatch denial. Completed and explicitly rearmed deferred200-cache tests hold actual selected-session requests while previous/current stage or publisher authority expires. A valid nested canonical save, both stage qualifications and a natural finite proposal deadline must leave no partial publication/vote/audit/outbox/cache effects. Exact stored PostgreSQL deadlines are observed without JavaScript timestamp truncation.

Chromium and Firefox use separate fixtures and actual login sessions for policy creation, keyboard reordering, invalidated preview acknowledgement, lost successful policy reply/original retry, scoped current-stage decisions, earlier withdrawal/re-review, separate publication/history and late real successful list/detail/preview responses after committed logout. Bosnian locale survives reload, dates use the event timezone and390px has no horizontal overflow. The complete current runner passes both legacy and ordered journeys in both browsers.

Current independent checks pass: API355 tests (353 passed, two explicitly unconfigured integration skips), staff110 tests and production build, repository/semantic/Redocly OpenAPI, actionlint and18 CI watcher/inventory/aggregate tests. Redocly retains the same41 inherited warnings as verified358; no rule is waived. The full current populated preservation, legacy/ordered domain/contention/envelope/actual-cookie HTTP/cache and both-browser runner completed with exit0 (`isolated-final-v1.log`, private local evidence). Its corrected deferred fixture controls and current locale formatting are included. Remote exact-head/actual-post integration passed as recorded above.

## CI and acceptance boundaries

One full ordered suite is appended to isolated acceptance group1, which was the shortest group in actual358 post verification (13m27s). Existing253 PostgreSQL commands (the frozen original252 plus the issue suite) and their group/order/flags remain; the same ten concrete jobs and fail-closed aggregate apply. Observed prior timing selects placement, not a guarantee of runtime. Every exact-head/ready-CLEAN/expected-head/base/live-main/full-tree/empty-diff/schema/frozen/actual-push/durable-receipt gate remains required.

Earlier local setup failures are retained, not pass credit: incorrect administrator/recovery probe assumptions; SQL CASE parentheses and a qualified alias; a test incorrectly expecting a no-store header on malformed-input errors; YAML anchor collisions; one strict-TypeScript test index; conditional-schema warnings corrected without relaxing validation; and explicitly rearmed deferred fixture controls. No failed remote CI is reclassified.

Typed conditions/thresholds, other allowlisted actions, escalation/reminders/delegation, external participants, templates/series/handover/output and final integrated EPW/dual-installer acceptance retain their owning follow-ups. Published1–282 remains frozen. No permission/provisioning expansion, automatic policy, booking/event/task/resource mutation, preview, PAC, deployment or real SMTP activation is introduced.
