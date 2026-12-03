# Eventor project state

> **Design authority update — 2026-11-27:** [Blueprint v1.3 and companions](blueprint/v1.3/README.md), [documentation authority](DOCUMENTATION_AUTHORITY.md) and [ADR index](decisions/README.md) govern the approved design. PR #239 merged at `3941f87200bcc28f74267d403ef06cf42c70551d` with [all five post-merge checks passed](https://github.com/TeraflopsBH/eventor/actions/runs/46067011709). This is the verified documentation integration baseline, not a replacement for the application development checkpoint below. Verify actual checkout, unpublished changes and live GitHub before resuming; no scope, priority, code or environment change.

Updated 2026-12-03. This page is the current development handoff. Detailed receipts remain in the [state archive](PROJECT_STATE_HISTORY_2026-11-23.md).

## Verified integration baseline

Application `main` is verified through [commercial inventory #277](https://github.com/TeraflopsBH/eventor/pull/277), `36063a94d0544d3f154f4b35528a4012f011c2c2` (schema227). All five exact-head [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/47196502037) / [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/47196501984) passed/CLEAN; expected-head squash matched tested `73a278cbf1aa6f5d200adf98d167ba364cd34be6`. All five post-merge [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/47210043073) / [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/47210043135) passed at that SHA. Pricing276 is also fully verified. Later customer-deadline merge278 still awaits post-merge verification; earlier receipts remain in the archive.

Documentation #232–240 is integrated at `fbd8dfe7a40e701953ec9e36203473539e6d19b6`; all five post-merge checks passed ([contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46073827305), [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46073827382)). These commits change documentation, not application behavior. Blueprint v1.3 and the approved successors now govern design; illustrative engineering choices and future acceptance remain separate.

## Current checkpoint

Continue #104/#112 in the existing roadmap order. Reviewed booking date requests, immutable initial commercial-source/version1 evidence, current cancellation/source/capability adapters, separate amendment drafts and bilingual canonical draft editing are integrated through schema226 (ADR0033–0044). Original confirmed terms, customer/approval history, reservations and source heads remain intact. Internal proposal preparation is not customer agreement or effective replacement. Detailed reproduction, upgrade, concurrency and browser receipts are in the [archive](PROJECT_STATE_HISTORY_2026-11-23.md).

Integrated [pricing PR276](https://github.com/TeraflopsBH/eventor/pull/276), exact `2d937c8abd5b87ce674092bb48da9c3d2f2ac94b`, adds schema227 scoped draft→offer discovery and canonical internal pricing/reopening. Independent current rights govern references; draft-only readers retain their editor without commercial data. Ordinary issuance, customer/approval decisions and confirmation remain absent from this entry point, with225 database purpose guards unchanged. It also fixes the existing missing catalogue creation column (old time stays null; new inserts record actual time), post-wait collection authority and tax-input rendering. Published migrations1–228 are frozen.

Local227 passed full application checks (200 API passes, two optional skips;65 staff tests/build), populated preservation, public226→227 timestamp upgrade, fresh PostgreSQL18.6 historical/full migrations/RLS/auth/commercial checks, twelve observed proposal-related expiry waits and Chromium/Firefox production-build pricing/reopen/mobile/privacy checks with no page errors. Exact-head and post-merge integration passed as recorded above; optional external skips are not passes.

The merged [commercial-owner inventory follow-up277](https://github.com/TeraflopsBH/eventor/pull/277) adds read-only `--commercial` navigation and updates the [runtime audit](development/BOOKING_AMENDMENT_RUNTIME_AUDIT.md). It identifies canonical source owners, the inquiry-only email recipient path, independent approval authority and retained purpose guards. Actual catalog checks passed13 owners (12 literal body matches; tax-transformed pricing explicitly unmapped with063/064 candidates), unchanged default inventory and documentation checks. This adds no migration or runtime grant.

Merged [customer deadline228/PR278](https://github.com/TeraflopsBH/eventor/pull/278) / [ADR0045](decisions/0045-booking-offer-customer-deadline.md) refreshes the ordinary decision clock after capability/offer/revision waits. Committed receipts and expired410 history remain unchanged. Populated preservation, twelve actual expiry waits, real public APIs and fresh historical/full/RLS/auth/commercial/full application checks passed202 API/no skips and65 staff/build. All five exact-head checks passed/CLEAN at `488043bde7011c22d5d387b9b52f2e7cc64feb43`; expected-head squash `a27f7826bd8d0fee50ae7fba4dc5d8b3db4a23fe` matches the tested tree. Post-merge checks remain before baseline228 credit.

Local229/[ADR0046](decisions/0046-booking-offer-approval-authority.md) corrects reproduced ordinary approval/reader expiry after owning waits. Independent approval-only authority and pinned rule/state/separation behavior remain intact; cached approval now checks exact offer/revision and current action authority without relabeling retained receipts after a successor. Populated1,105-line preservation, mechanical old-body reconstruction,38 observed SQL/API waits with rollback/restoration and fresh historical/full/RLS/auth/commercial/customer/approval suites passed. Full application passed202 API/no skips and65 staff/build; integration remains. No amendment delivery, source/head transition or new managed permission is activated.

Next: finish278 post-merge verification and integrate229 correction, then bind reviewed commercial proposal/source/customer/approval context before delivery and effective replacement. Reuse existing canonical commands. Required remaining gates include public amendment context and reviewed current recipient, exact customer and pinned approval evidence, current/retained source adapters, serialized capacity/reservation replacement, rollback/recovery and explicit human fulfillment. Do not infer GHB fees, approver rules, recipient authority or a no-hold policy.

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
