# Eventor project state

> **Design authority update — 2026-11-27:** [Blueprint v1.3 and companions](blueprint/v1.3/README.md), [documentation authority](DOCUMENTATION_AUTHORITY.md) and [ADR index](decisions/README.md) govern the approved design. PR #239 merged at `3941f87200bcc28f74267d403ef06cf42c70551d` with [all five post-merge checks passed](https://github.com/TeraflopsBH/eventor/actions/runs/46067011709). This is the verified documentation integration baseline, not a replacement for the application development checkpoint below. Verify actual checkout, unpublished changes and live GitHub before resuming; no scope, priority, code or environment change.

Updated 2026-12-26. This page is the current development handoff. Detailed receipts remain in the [state archive](PROJECT_STATE_HISTORY_2026-11-23.md).

## Verified integration baseline

Application `main` is verified through [reviewed internal event-plan adoption #338](https://github.com/TeraflopsBH/eventor/pull/338), `59469abd4b97f558c8968ba102472a35fb1de1b2` (schema267). All five exact-head checks passed at `82825c1fb903f759548f23571d98c71ee7d11a8a` ([contracts51933599889](https://github.com/TeraflopsBH/eventor/actions/runs/51933599889), [secrets51933599883](https://github.com/TeraflopsBH/eventor/actions/runs/51933599883)). A fresh clean/head/tree/ready-CLEAN/base/live-main/all-five/run-head guard preceded expected-head squash in the same execution. Complete tested/merged tree `94f272d0de4c4021ad9a80c56e6975a91606b7c5` matches with an empty full diff. All five actual merged-main checks passed ([contracts51963205579](https://github.com/TeraflopsBH/eventor/actions/runs/51963205579), [secrets51963205615](https://github.com/TeraflopsBH/eventor/actions/runs/51963205615)); fresh live-main/PR/run/check/schema/tree verification saved the durable receipt before baseline advancement or branch switching. SQL1–267 is published/frozen. Earlier verified work, both original failed runs and the unresolved runtime cause of the intermittent Registry browser failure remain in the archive.

Documentation #232–240 is integrated at `fbd8dfe7a40e701953ec9e36203473539e6d19b6`; all five post-merge checks passed ([contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46073827305), [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46073827382)). These commits change documentation, not application behavior. Blueprint v1.3 and the approved successors now govern design; illustrative engineering choices and future acceptance remain separate.

## Current checkpoint

Active branch `codex/manual-event-allocation` starts from verified PR338. Complete one bounded #106 journey: separate explicit seating enablement, scoped event/session/approved plan and roster, manual placements with server capacity/rule/lock diagnostics, saved drafts and exact review, explicit publication, independent resume/current/history, reasoned moves/unassignment/locks/withdrawal and original-command recovery. Reuse canonical allocation revisions/assignments/locks and event-owned snapshots; no parallel spatial engine, solver execution or administration track.

Native editing/revisions/publication (PR336), exact-plan capacity confirmation (PR337) and internal source adoption/resume/history/replacement/withdrawal (PR338) are verified under ADR0082–84. The adoption workflow retains dual source/target scopes, explicit layers, private provider evidence, sealed copied geometry, current operational-source checks and the active-allocation replacement block. Source withdrawal preserves event and history; it does not unassign guests or cancel bookings. The import browser now observes actual focused keyboard scrolling. The Registry browser keeps interception through exact rendered/fresh history; negative controls still fail, and no runtime root cause for its original intermittent failure is claimed.

[ADR0085](decisions/0085-reviewed-manual-event-allocation.md) records three owner-approved policies: current event-scoped allocation.manage plus guest.read for manual review/publication; explicit acknowledgement of the exact unassigned list/count; overall/target/explicit-inclusion-chain capacity counting with ambiguous native containment blocked pending venue-authorized correction. EventManage separately enables seating. These policies do not grant roster editing, master venue access, guest-map or admission authority. Manual runtime implementation is in progress; no migration268 or acceptance is claimed yet.

The #104 personal setup journey remains verified in PR335: creator-private30-day drafts, explicit saves distinct from reads/mode changes, current organization-level event.manage, optimistic versions, exact review and canonical event/optional guest-module commands. Applying/discarding cannot undo event data; durable recovery never recreates an event or repeats capability changes. Remaining presets, authored translations and readiness are owning follow-ups.

Source imports, full hierarchy maintenance, approved resource bindings, guest-safe projections and broader spatial tools remain #105 obligations. Manual assignment/capacity checks precede optimization; #107 admission remains distinct from RSVP. No whole-issue or Phase9 acceptance, owner preview, PAC or deployment activation is claimed.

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
2. The first native [#105](https://github.com/TeraflopsBH/eventor/issues/105) editing/revision/review/publication journey is verified in PR336. Capacity confirmation and reviewed source/event adoption are verified in PR337/338; continue usable manual allocation. Preserve remaining #105 obligations explicitly; the full administration backlog is not a new spatial gate.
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
