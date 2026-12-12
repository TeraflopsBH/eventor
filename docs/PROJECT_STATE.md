# Eventor project state

> **Design authority update — 2026-11-27:** [Blueprint v1.3 and companions](blueprint/v1.3/README.md), [documentation authority](DOCUMENTATION_AUTHORITY.md) and [ADR index](decisions/README.md) govern the approved design. PR #239 merged at `3941f87200bcc28f74267d403ef06cf42c70551d` with [all five post-merge checks passed](https://github.com/TeraflopsBH/eventor/actions/runs/46067011709). This is the verified documentation integration baseline, not a replacement for the application development checkpoint below. Verify actual checkout, unpublished changes and live GitHub before resuming; no scope, priority, code or environment change.

Updated 2026-12-12. This page is the current development handoff. Detailed receipts remain in the [state archive](PROJECT_STATE_HISTORY_2026-11-23.md).

## Verified integration baseline

Application `main` is verified through [event staff access expiry #310](https://github.com/TeraflopsBH/eventor/pull/310), `4d4df7c9a544b9cc62c91a2c9cfb44d3d870b4b4` (schema249). All five exact-head [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/48958180258) / [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/48958180254) passed/CLEAN at `47eb175b748ea3e788053e49d330b50ce0ae34c7`; expected-head squash preserved the full tested tree. All five merged-main [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/48961408236) / [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/48961408173) passed. Published SQL1–249 is frozen. Earlier integration receipts remain in the [archive](PROJECT_STATE_HISTORY_2026-11-23.md).

Documentation #232–240 is integrated at `fbd8dfe7a40e701953ec9e36203473539e6d19b6`; all five post-merge checks passed ([contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46073827305), [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46073827382)). These commits change documentation, not application behavior. Blueprint v1.3 and the approved successors now govern design; illustrative engineering choices and future acceptance remain separate.

## Current checkpoint

[PR #305](https://github.com/TeraflopsBH/eventor/pull/305) completes the supported first date-only amendment workflow: staff prepare/review the proposal, explicitly authorize the exact customer recipient, record exact agreement and independent canonical approvals, then explicitly apply the replacement. [ADR0063](decisions/0063-booking-amendment-fulfillment.md) owns scope and verification. Original confirmation/history remain intact; current terms use typed version2. Fulfillment atomically secures/converts required holds, closes the exact proposal and records one effect, audit/outbox and recoverable receipt. Current cancellation follows replacement terms; retained history follows its recorded source.

Native HTTP and Chromium/Firefox demonstrate ordinary/self-overlapping moves with multiple pools/units, retained agreement after quote expiry/contact edits, uncertain-response recovery, current-source cancellation and bilingual mobile review. Observed source/authority/hold/date changes, immediate/deferred failures and interrupted synthetic writers roll back without partial effects. Populated245 preservation, historical upgrades, legacy workflows, coverage corruption probes and isolated logical restore passed. Exact-head and post-merge integration receipts are above; detailed evidence remains in the [archive](PROJECT_STATE_HISTORY_2026-11-23.md).

Supported scope remains an unchanged future initial physical source and its first date-only shift. Changed physical plans, subsequent amendments, automatic financial settlement and organizer event changes are separate. Accepted agreement survives later quote expiry/contact edits under the owner-approved [ADR0062](decisions/0062-booking-amendment-retained-agreement-source-review.md); fresh fulfillment still requires current authority, unchanged source/proposal, valid required holds and final availability. Recipient role/primary status/email alone grants no authority.

Verified [PR306](https://github.com/TeraflopsBH/eventor/pull/306) completes reviewed initial self-link/duplicate-relationship correction through the existing relationship-ending and merge commands under [ADR0019](decisions/0019-reviewed-registry-relationship-merges.md). Ending a selected link saves a separate correction and requests a fresh comparison; merging remains explicit. Chromium/Firefox demonstrate correction, merge/restoration, retained ended history/direction, denied/late cleanup and Bosnian mobile use. No schema, API or grant change. Broader duplicate-contact, unsupported identifier, open/overlapping event and changed-transfer restoration gaps remain open.

Verified [ADR0064](decisions/0064-private-partner-introductions.md) completes private identity handoff without UUID entry: authorized recipients issue/recover/revoke finite links, providers review captured names and exact booking/purpose/period, and recipients independently accept the canonical grant. Native/browser workflows cover both grant kinds through scoped booking-link/public-notice use, exact recovery after cache expiry, rotated-key refusal, current authority after waits, rollback, workspace switching, logout and late-response cleanup. The corrected login form stays disabled until logout cleanup finishes. Introduction itself grants no access; broader #104/#112 acceptance remains open.

Verified [PR309](https://github.com/TeraflopsBH/eventor/pull/309) completes explicit initial overlapping-label correction using existing revision-checked assignment editing, fresh comparison and separately confirmed merge/restoration. Chromium/Firefox cover source/destination choices, cancelled and stale edits, retired definitions, independent correction preservation after restoration, denied/late cleanup and Bosnian mobile use. No schema, label union, definition retirement, authority or restoration override is introduced. Contact/identifier/open-overlap and changed-transfer guards remain intact.

Verified [PR310](https://github.com/TeraflopsBH/eventor/pull/310) completes ordinary event-role assignment with explicit optional expiry under [ADR0065](decisions/0065-explicit-event-role-expiry.md). Staff select a future end time in a named timezone; current scope/expiry recovers one grant, while a changed lifetime requires explicit revoke/new assignment. Actual expiry preserves independent grants, membership and sessions. Fresh PostgreSQL/RLS, populated248 preservation, native lock/rollback cases and Chromium/Firefox passed, including denied/late cleanup and Bosnian mobile output. Existing routines and permission catalogue remain unchanged.

Continue #104/#112 in roadmap order. Branch `codex/staff-enrollment` is auditing the next complete tenant staff-onboarding workflow against OAC-08, current identity and membership commands. Host provisioning is not enrollment; ordinary login currently requires an existing usable membership. No enrollment, new credential policy, account recovery or PAC activation is implemented. The observed malformed declared-JSON boundary is corrected locally: invalid input returns a safe400 before business work, valid raw callback bytes remain exact, and genuine internal failures stay500. Focused parser/webhook tests and API regressions passed; this change is not yet integrated.

## Implemented behavior and open boundaries

- **Bookings:** configurable inquiries, canonical drafts/revisions, named published commercial choices, immutable offers, customer decisions, pinned approvals, explicit initial confirmation, reservations, SMTP delivery and scoped cancellation/request/status workflows. Settlement is manual. The supported first date-only amendment is effective through the explicit reviewed workflow above.
- **Collaboration/disruption:** scoped provider notices, reviewed sharing/grants/publication, copied event receipts/acknowledgement/plans, named-contact email review/queue/evidence/reconciliation, event-change review/decision/withdrawal/execution and receipt completion. Recording, planning, delivery, event changes and booking changes remain distinct; broader #112 acceptance is open.
- **Events/guests:** bilingual event/session lifecycle, versioned RSVP settings, persistent encrypted Registry, relationships/classifications, event guest lists, configurable fields/tags/groups, saved views, bulk edits and mapped CSV/XLSX imports/exports. RSVP is separate from attendance. Supervised merge/restore includes separate initial primary-contact and self/duplicate relationship corrections; broader linked-record and changed-transfer corrections remain open under ADR0013/0018/0019.
- **Administration:** email-first login, explicit membership switching, scoped access/roles/member suspension, organization settings and host bootstrap/onboarding commands. Current ADR0015 platform runtime remains unchanged. ADR0025/TDS/PAC design is approved; exact managed allowlist, access inventory, recovery, migration and activation still require owning review. OAC-17/ADR0023–24 do not authorize a global organization directory. Wider onboarding/console remains open.

Owner preview remains **off**. Its old disposable database was removed; future interactive previews require persistent named storage and a verified local backup. Acceptance uses isolated databases/ports. Feedback already implemented: persistent locale, permission-aware tabs, Bosnian `DD.MM.YYYY HH:mm`, optional generated event codes, preferred-name help, SMTP under Settings and Registry labels such as VIP. No real SMTP, PAC activation, production/VM or release acceptance is claimed; earlier budget percentages are historical.

## Next work, in roadmap order

1. Continue [#104](https://github.com/TeraflopsBH/eventor/issues/104): broader organization/user/member administration and event settings; initial-merge conflict resolution for contacts and unsupported identifiers, relationship conflict/correction and open/overlapping event history; remaining configurable roster/bulk controls. Audit existing commands before adding aggregates.
2. Complete collaboration/disruption work under [#112](https://github.com/TeraflopsBH/eventor/issues/112): provider-to-organizer delivery, acknowledgement, linked-event resolution and booking amendment/postponement acceptance. Provider notice recording alone does not complete this issue.
3. Implement venue geometry/editor [#105](https://github.com/TeraflopsBH/eventor/issues/105), advisory allocation [#106](https://github.com/TeraflopsBH/eventor/issues/106), then admission/check-in and operations cockpit [#107](https://github.com/TeraflopsBH/eventor/issues/107).
4. Complete both secure native Linux and production Docker Compose installers under [#108](https://github.com/TeraflopsBH/eventor/issues/108), including bootstrap, configuration, health, upgrade and recovery.
5. Run final integrated acceptance on the acceptance VM after the release candidate and both installers are complete. Production readiness and deployed-host acceptance remain unverified.

The [roadmap](ROADMAP.md) and [blueprint gap analysis](BLUEPRINT_TO_REPOSITORY_GAP_ANALYSIS_v1.0.md) retain the broader backlog. Public customer-cancellation browser acceptance covers submission, idempotent retry, cookie omission, fragment cleanup, reusable scoped status, unchanged booking confirmation and bilingual revoked-link errors. Both cancellation routes skip staff-session restoration, preserving the link locale even when staff cookies are present. Full organizer/venue collaboration acceptance remains a follow-up.

## Development and verification

Read [AGENTS.md](../AGENTS.md), current [authority](DOCUMENTATION_AUTHORITY.md), applicable [ADRs](decisions/README.md) and relevant detailed design before code changes. The [local guide](development/LOCAL_DEVELOPMENT.md) owns setup, isolated databases, read-only commercial inventory and verification logs. Inspect checkout and unpublished changes before switching or pulling.

```bash
./scripts/dev/doctor.sh
./scripts/dev/check.sh quick
./scripts/dev/check.sh api 'test name'
./scripts/dev/check.sh web
./scripts/dev/check.sh full
./scripts/dev/check.sh docs
# After selecting an idle synthetic donor:
./scripts/dev/check-amendment-evidence.sh --synthetic-only
python3 scripts/dev/docs-context.py topic booking
```

Local application checks are distinct from exact-head CI (dependency audits, PostgreSQL18.6 migration/upgrade/RLS/concurrency/browser checks, systemd and reachable-history secret scanning). Require all five current checks/CLEAN at the expected PR head, expected-head integration, tested/merged tree equality and all five post-merge checks before advancing the baseline. Optional HTTPS/SMTP probes skip without configured targets; skips are not passes. The acceptance VM is reserved for the final release candidate and both complete installers.

Preserve the modular monolith, tenant/field-level authority, immutable commercial/event meaning and optional guest capabilities. Solver proposals need human commit; organization facts/policies require evidence. Docker remains optional for development; existing Compose/bootstrap/systemd foundations do not constitute installer or recovery acceptance. The [approved Blueprint v1.3](blueprint/v1.3/README.md), accepted ADRs and current runtime contracts/tests own detailed requirements.
