# Eventor project state

> **Design authority update — 2026-11-27:** [Blueprint v1.3 and companions](blueprint/v1.3/README.md), [documentation authority](DOCUMENTATION_AUTHORITY.md) and [ADR index](decisions/README.md) govern the approved design. PR #239 merged at `3941f87200bcc28f74267d403ef06cf42c70551d` with [all five post-merge checks passed](https://github.com/TeraflopsBH/eventor/actions/runs/46067011709). This is the verified documentation integration baseline, not a replacement for the application development checkpoint below. Verify actual checkout, unpublished changes and live GitHub before resuming; no scope, priority, code or environment change.

Updated 2026-12-04. This page is the current development handoff. Detailed receipts remain in the [state archive](PROJECT_STATE_HISTORY_2026-11-23.md).

## Verified integration baseline

Application `main` is verified through [rollback/ordering probe #286](https://github.com/TeraflopsBH/eventor/pull/286), `07137cc463dffbef22d5537c6d072f266f209b93` (schema233). All five exact-head [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/47321603341) / [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/47321603378) passed/CLEAN; expected-head squash matched tested `3870b255a9f0dcaa24e5b6a303e2c8fcdce12eec`. All five post-merge [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/47325084509) / [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/47325084533) passed at that SHA. Earlier integration receipts remain in the archive.

Documentation #232–240 is integrated at `fbd8dfe7a40e701953ec9e36203473539e6d19b6`; all five post-merge checks passed ([contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46073827305), [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46073827382)). These commits change documentation, not application behavior. Blueprint v1.3 and the approved successors now govern design; illustrative engineering choices and future acceptance remain separate.

## Current checkpoint

Continue #104/#112 in the existing roadmap order. Integrated foundations cover reviewed date requests, immutable initial commercial source/version1, cancellation/source/capability adapters, separate encrypted amendment drafts, bilingual canonical editing, pricing and exact commercial context (ADR0033–0050). Original confirmed terms, customer/approval history, reservations and source heads remain intact. Supported intake is time-only against an unchanged initial source. Preparation, advisory review, customer agreement and effective replacement remain separate. Detailed upgrade/concurrency/browser/integration receipts remain in the [archive](PROJECT_STATE_HISTORY_2026-11-23.md).

Schema233 integrates [recorded space labels](decisions/0048-booking-offer-space-label-snapshots.md), [exact customer-visible preview](decisions/0049-booking-amendment-customer-preview.md) and [current date-only capacity review](decisions/0050-booking-amendment-capacity-review.md). Historical unknown labels stay explicit; changed physical plans have unknown availability. Reads preserve independent organization commercial audiences, exact actor/context proofs and stale/denied/late cleanup. All integration receipts are in the archive. Migrations1–233 are frozen.

A separate opt-in rollback-only engineering probe passed committed-protection visibility, an observed old-slot contender, immediate exclusion and deferred failure restoration using its own synthetic initial confirmation. It commits fixture setup only, accepts no target booking and rolls back every candidate. This is not effective-fulfillment, global lock-order or recovery acceptance; the [runtime audit](development/BOOKING_AMENDMENT_RUNTIME_AUDIT.md) records observed prospective pooled and named-unit row-first/pool-expiry deadlocks and passing pool-first controls; complete unit/line/space/multiple-pool ordering remains open.

An unpublished rollback-only extension passed on populated and fresh databases: the actual named-unit primitive retains its unit before an observed pool wait, so a pool-first candidate deadlocks; a unit-first control completes. Catalog and original booking facts remain exact after rollback. This narrows the remaining ordering review; it is not a global protocol or runtime fix.

The owner approved explicit per-amendment contact authorization on2026-12-04 ([ADR0051](decisions/0051-booking-amendment-recipient-authorization.md)). [Published recipient PR287](https://github.com/TeraflopsBH/eventor/pull/287), schema234, adds an immutable selection/withdrawal journal, exact proposal/encrypted-contact proofs, management-only contact access and bilingual explicit controls. Role/primary/email flags grant no authority; no public link is issued. Final populated preservation matched1,288 comparison lines. Fresh historical/full migrations/RLS/auth,21 observed authority/deadline cases plus original-domain/concurrency/real HTTP receipt checks,214 API tests without skips and68 staff tests passed. The final UI build and actual Chromium/Firefox selection/withdrawal/retry/context/denial/late-response/revision/Bosnian-mobile checks passed. Shared fixture extraction retains the three prior review modes; navigation reports34 owners/33 literal matches with the old transformed-save exception and unchanged default output on the same database. Exact head `4ad43055f7bdea1edf473f78bc6c4044ced564cf` is under CI (contracts47376214521/secrets47376214563). Migrations1–234 are frozen. Exact-head/post-merge integration remains pending; this is local verification, not public agreement or deployment acceptance.

Next: complete234 verification and integrate in order, then continue the recipient/public agreement and capacity/replacement gates independently. The [runtime audit](development/BOOKING_AMENDMENT_RUNTIME_AUDIT.md) distinguishes inquiry-only offer recipients, notice-contact routing and agreement authority; role/primary/usable-email flags grant none. Remaining gates include reviewed recipient/public capability context, exact customer and pinned approval evidence, current/retained source adapters, serialized capacity/reservation replacement, rollback/recovery and explicit human fulfillment. Do not infer GHB fees, approver rules, recipient authority or a no-hold policy. No new agreement kind/head transition, PAC activation, environment republication or final acceptance follows from these bounded reads.

## Implemented behavior and open boundaries

- **Bookings:** configurable inquiries, canonical drafts/revisions, named published commercial choices, immutable offers, customer decisions, pinned approvals, explicit initial confirmation, reservations, SMTP delivery and scoped cancellation/request/status workflows. Settlement is manual. Effective amendments remain gated above.
- **Collaboration/disruption:** scoped provider notices, reviewed sharing/grants/publication, copied event receipts/acknowledgement/plans, named-contact email review/queue/evidence/reconciliation, event-change review/decision/withdrawal/execution and receipt completion. Recording, planning, delivery, event changes and booking changes remain distinct; broader #112 acceptance is open.
- **Events/guests:** bilingual event/session lifecycle, versioned RSVP settings, persistent encrypted Registry, relationships/classifications, event guest lists, configurable fields/tags/groups, saved views, bulk edits and mapped CSV/XLSX imports/exports. RSVP is separate from attendance. Supervised merge/restore supports only reviewed non-conflicting cases; overlapping/contact/relationship corrections remain open under ADR0013/0018/0019.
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
python3 scripts/dev/docs-context.py topic booking
```

Local application checks are distinct from exact-head CI (dependency audits, PostgreSQL18.6 migration/upgrade/RLS/concurrency/browser checks, systemd and reachable-history secret scanning). Require all five current checks/CLEAN at the expected PR head, expected-head integration, tested/merged tree equality and all five post-merge checks before advancing the baseline. Optional HTTPS/SMTP probes skip without configured targets; skips are not passes. The acceptance VM is reserved for the final release candidate and both complete installers.

Preserve the modular monolith, tenant/field-level authority, immutable commercial/event meaning and optional guest capabilities. Solver proposals need human commit; organization facts/policies require evidence. Docker remains optional for development; existing Compose/bootstrap/systemd foundations do not constitute installer or recovery acceptance. The [approved Blueprint v1.3](blueprint/v1.3/README.md), accepted ADRs and current runtime contracts/tests own detailed requirements.
