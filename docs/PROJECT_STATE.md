# Eventor project state

> **Design authority update — 2026-11-27:** [Blueprint v1.3 and companions](blueprint/v1.3/README.md), [documentation authority](DOCUMENTATION_AUTHORITY.md) and [ADR index](decisions/README.md) govern the approved design. PR #239 merged at `3941f87200bcc28f74267d403ef06cf42c70551d` with [all five post-merge checks passed](https://github.com/TeraflopsBH/eventor/actions/runs/46067011709). This is the verified documentation integration baseline, not a replacement for the application development checkpoint below. Verify actual checkout, unpublished changes and live GitHub before resuming; no scope, priority, code or environment change.

Updated 2026-12-20. This page is the current development handoff. Detailed receipts remain in the [state archive](PROJECT_STATE_HISTORY_2026-11-23.md).

## Verified integration baseline

Application `main` is verified through [private resumable event setup #335](https://github.com/TeraflopsBH/eventor/pull/335), `2259ff2a1b736fc97c5831c3a7e4f7f6709ab7d1` (schema264). All five exact-head checks passed at `16ce1b3c447f59e83092241c93013814a55cd228` ([contracts50647710029](https://github.com/TeraflopsBH/eventor/actions/runs/50647710029), [secrets50647709918](https://github.com/TeraflopsBH/eventor/actions/runs/50647709918)). A fresh clean-checkout/head/tree/open-ready-CLEAN/base/live-main/all-five/run-head guard preceded expected-head squash. Whole tested/merged tree `a5bbce3dd6b7d4729fb23d65aad356c30b7511c0` matches with an empty complete diff. All five actual merged-main checks passed ([contracts50673470436](https://github.com/TeraflopsBH/eventor/actions/runs/50673470436), [secrets50673470449](https://github.com/TeraflopsBH/eventor/actions/runs/50673470449)); fresh live-main/PR/run/check/schema/tree verification saved the durable receipt before advancing this baseline or switching branches. SQL1–264 is published/frozen. PR330 remains verified; its detailed receipts and original failed timing evidence remain in the archive.

Documentation #232–240 is integrated at `fbd8dfe7a40e701953ec9e36203473539e6d19b6`; all five post-merge checks passed ([contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46073827305), [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46073827382)). These commits change documentation, not application behavior. Blueprint v1.3 and the approved successors now govern design; illustrative engineering choices and future acceptance remain separate.

## Current checkpoint

Active branch `codex/venue-layout-editor` starts from verified PR335. The next complete journey is #105 venue/room → native SVG layout editing with keyboard alternatives → saved revisions → review → explicit immutable publication. Implementation and acceptance are pending. Existing venue/spatial aggregates and event-snapshot protections remain authoritative; no new parallel model.

The bounded #104 personal setup journey is verified under [ADR0081](decisions/0081-private-resumable-event-setup.md): explicitly save incomplete basics → close → current-authorized cross-device resume → exact review → one canonical event draft with optional guest-module enablement → ordinary event/session/guest use and retained apply recovery. All five exact-head and actual post-merge checks, full-tree/live-head guards and durable receipt pass above. PR330/335 are finished; do not replay them.

Saved inputs are creator-private, with current organization-level event.manage on every operation and30-day inactivity expiry extended only by an explicit successful save. Reads, review and mode preference changes do not extend it. Quick Start, Guided and Advanced share one intent; they confer no authority. Compare-and-set prevents cross-device overwrites. Applying/discarding never undoes event data. Exact recovery returns the original historical receipt after cache expiry or later event edits without another create or capability change. Guest data actions retain independent authority.

Local synthetic acceptance passes actual HTTP and Chromium/Firefox, lost-save/apply replies, independent-context resume,20 competing applies yielding one event, current denial/late cleanup, Bosnian390px/24-hour/DST and keyboard controls. Twelve observed wait/expiry cases cover row, audit, cache and deferred effects with complete business-effect rollback. Both populated263 preservation variants retain all203 old tables and940 old routine definitions/identity/owners/ACL; fresh264 core/RLS/auth also passes. API304 pass/two explicitly skipped database tests; both database integrations separately pass on an owned clone. Staff108/types/build pass; skips grant no database credit. Detailed receipts and regression outcomes belong in the archive. Forward264 is published/frozen; SQL1–264 stays frozen.

**Owner-approved #105 publication rule —2026-12-20:** existing venue.manage authority may edit and explicitly publish a reviewed layout; venue.read stays read-only. Publishing geometry neither approves safe capacity nor changes an event's pinned plan. [ADR0082](decisions/0082-reviewed-native-venue-layouts.md) records this bounded rule. No new managed permission, role expansion or PAC activation follows.

This completes only the approved personal setup journey. Translated authored content, presets, readiness, venue/capacity, seating, admission and communication remain owning follow-ups, without invented values or activation. Continue #105 floor plans, then #106 manual allocation and #107 online admission. Remaining #104/#112 obligations and unsupported Registry cases remain explicit below; owner preview stays off.

## Implemented behavior and open boundaries

- **Bookings:** configurable inquiries, canonical drafts/revisions, named published commercial choices, immutable offers, customer decisions, pinned approvals, explicit initial confirmation, reservations, SMTP delivery and scoped cancellation/request/status workflows. Settlement is manual. The supported first date-only amendment is effective through the explicit reviewed workflow above.
- **Collaboration/disruption:** scoped provider notices, reviewed sharing/grants/publication, copied event receipts/acknowledgement/plans, named-contact email review/queue/evidence/reconciliation, event-change review/decision/withdrawal/execution and receipt completion. Recording, planning, delivery, event changes and booking changes remain distinct; broader #112 acceptance is open.
- **Events/guests:** bilingual event/session lifecycle, versioned RSVP settings, persistent encrypted Registry, relationships/classifications, event guest lists, configurable fields/tags/groups, saved views, bulk edits and mapped CSV/XLSX imports/exports. RSVP is separate from attendance. Supervised merge/restore includes separate initial primary-contact and self/duplicate relationship corrections; broader linked-record and changed-transfer corrections remain open under ADR0013/0018/0019.
- **Administration:** email-first login, explicit membership switching, scoped access/roles/member suspension, organization settings and host bootstrap/onboarding commands. Current ADR0015 platform runtime remains unchanged. ADR0025/TDS/PAC design is approved; exact managed allowlist, access inventory, recovery, migration and activation still require owning review. OAC-17/ADR0023–24 do not authorize a global organization directory. Wider onboarding/console remains open.

Local verification note, 2026-12-19: one synthetic booking-worker integration fixture was accidentally committed to the retained schema251 donor when a full API command inherited donor connections. The session integration failed URL parsing before connecting. The donor remains schema251 and is retained with that additional synthetic tenant; no cleanup or restore was performed. New audits and its only booking email delivery belong to that fixture; no blanket unchanged-data claim is made. Every checksum in the private recovery package passes, and historical stashes remain retained. Database integration now requires an explicitly named disposable target, with connection-name checks; the owned-clone runner is documented in the [local guide](development/LOCAL_DEVELOPMENT.md). The failed command is not verification credit.

Owner preview remains **off**. Its old disposable database was removed; future interactive previews require persistent named storage and a verified local backup. Acceptance uses isolated databases/ports. Feedback already implemented: persistent locale, permission-aware tabs, Bosnian `DD.MM.YYYY HH:mm`, optional generated event codes, preferred-name help, SMTP under Settings and Registry labels such as VIP. No real SMTP, PAC activation, production/VM or release acceptance is claimed; earlier budget percentages are historical.

Account transfer is historical; the owner explicitly resumed development. Preserve the retained schema251 donor including its separately bounded added synthetic worker fixture, original private recovery package and seven stashes. No cleanup/reset/restore is authorized by routine resumption.

Registry correction supports reviewed closed-event history preservation and1–50 ongoing overlaps after separate invitation revocation/duplicate withdrawal and explicit operational-record selection. Incoming chains, cancelled records, existing same-event resolutions and ongoing attendance/admission credentials remain blocked. Matching contacts retain independent IDs/consent/verification; differing-consent merges, identifier conflicts and unsupported changed-transfer cases retain their owning #104/ADR0013/0018/0019/0079/0080 follow-ups. Do not expand these workflows absent demonstrated data loss, authorization failure or a concrete next-milestone prerequisite. Prior complete receipts remain in the archive.

## Next work, in roadmap order

1. Personal resumable event setup under [#104](https://github.com/TeraflopsBH/eventor/issues/104) is verified in PR335. Preserve its private save/resume, expiry, current authority and no-duplicate recovery contracts.
2. Implement [#105](https://github.com/TeraflopsBH/eventor/issues/105): usable room/layout editing, explicit spatial objects, saved revisions and publication. Reconcile actual cross-module prerequisites; the full administration backlog is not a new spatial gate.
3. Continue [#106](https://github.com/TeraflopsBH/eventor/issues/106) manual guest assignment and capacity checks before advisory optimization, then [#107](https://github.com/TeraflopsBH/eventor/issues/107) online admission/check-in, distinct from RSVP.
4. Preserve remaining #104 organization/member/event settings, Registry correction, configurable roster, setup presets/readiness and other AES obligations. [#112](https://github.com/TeraflopsBH/eventor/issues/112) retains complete provider delivery/acknowledgement, linked-event resolution and amendment/postponement acceptance; the verified first date-only amendment excludes changed physical plans, later amendments and automatic settlement. These issues are not closed by the transition.
5. Follow the existing #110/#111/#108 roadmap, including both secure native Linux and production Docker Compose installers. Final integrated acceptance on the acceptance VM follows the release candidate and both complete installers; production readiness remains unverified.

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
