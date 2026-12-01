# Eventor project state

> **Design authority update — 2026-11-27:** [Blueprint v1.3 and companions](blueprint/v1.3/README.md), [documentation authority](DOCUMENTATION_AUTHORITY.md) and [ADR index](decisions/README.md) govern the approved design. PR #239 merged at `3941f87200bcc28f74267d403ef06cf42c70551d` with [all five post-merge checks passed](https://github.com/TeraflopsBH/eventor/actions/runs/46067011709). This is the verified documentation integration baseline, not a replacement for the application development checkpoint below. Verify actual checkout, unpublished changes and live GitHub before resuming; no scope, priority, code or environment change.

Updated 2026-12-01. This page is the current development handoff. Detailed receipts remain in the [state archive](PROJECT_STATE_HISTORY_2026-11-23.md).

## Verified integration baseline

Application `main` is verified through [booking collaboration proposals #231](https://github.com/TeraflopsBH/eventor/pull/231), `e69d1c9cf86e8c4e55c4ee03f7c291830383bb2c` (migration 201). All five exact-head checks passed; the merged tree matched. Post-merge [contracts/PostgreSQL](https://github.com/TeraflopsBH/eventor/actions/runs/45686861923) and [secret history](https://github.com/TeraflopsBH/eventor/actions/runs/45686861645) passed. The prior #230 selector also passed both post-merge workflows; its pending wording is superseded. Security/fixture #247 is verified at `94f53641372986050d3d72250fa548953e8b9b5e`, with post-merge [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46594871092) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46594871114) passed. It refreshes the affected transitive dependency and stabilizes unit-test time, without changing business authority.

Documentation #232–240 is integrated at `fbd8dfe7a40e701953ec9e36203473539e6d19b6`; all five post-merge checks passed ([contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46073827305), [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46073827382)). These commits change documentation, not application behavior. Blueprint v1.3 and the approved successors now govern design; illustrative engineering choices and future acceptance remain separate.

## Latest implementation slice and resumption

The #104/#112 API proposes narrow booking-link access with both organization collaboration management and organization/exact-booking management. Recipient, purpose and validity are explicit; only `booking.event.link` and an empty projection can be proposed. Existing grant/revision/audit/name capture are reused. The proposal is unaccepted and changes no booking/event facts; recipient review/acceptance remains separate. Finite validity, explicit nullable expiry, canonical retry fingerprints and current-authority checks are covered by full application, fresh PostgreSQL/upgrade/RLS/concurrency/auth-role and real API workflow tests (archive).

The Events selector lists only accepted/effective partner booking-link scopes for an authorized event manager, excluding existing associations before pagination. It reads captured names and scope identifiers, not provider source records or a directory. Settings Partner access reviews/accepts/revokes existing grants with captured names and stale-review protection.

The current staff UI slice adds reviewed booking-link proposals in Settings Partner access: permission-filtered owned-booking selection, explicitly shared recipient reference, purpose and UTC validity, deliberate no-expiry choice, and an explicit review before proposal. No directory or new authority is introduced. Uncertain responses retain the same immutable request/key; a committed lost-response retry returns one grant. Recipient acceptance stays separate. Chromium/Firefox real-API checks cover both validity choices, self-recipient rejection, no write on review, escaped purpose, acceptance, scoped-source denial, permission cleanup and mobile/Bosnian output. Fresh database/upgrade/RLS/concurrency/auth-role and staff checks passed locally; exact-head and post-merge CI remain separate integration requirements; consult live PR/checkpoint evidence.

Next: scoped cross-organization notice publication. OAC-17/ADR 0023–24 forbid inferring a global organization directory. New OAC design requires delegation within an explicitly delegable ceiling; its exact policy and activation still need owning review. Do not introduce organization-wide role-grant changes from a stale pending question or infer approval of an exact ceiling.

The resumed documentation consistency review preserves the exact archive and all original payloads. Mutable reading guidance now reflects approved OD-01/02 design status and remaining implementation gates. `./scripts/dev/check.sh docs` verifies archive/source identities and Markdown file destinations; `python3 scripts/dev/docs-context.py topic booking` provides compact navigation. Integrity is not semantic equivalence or release acceptance.

The interactive preview remains **off** at the owner's request. Its former disposable database was removed on stop; recreate any future owner preview with persistent named storage and a verified local backup. Acceptance uses isolated databases and separate ports. Earlier weekly-limit percentages are historical, not a current budget constraint.

Preview feedback already includes persistent language, permission-aware tabs/error isolation, Bosnian `DD.MM.YYYY HH:mm`, optional generated event codes, preferred-name help, SMTP under Settings and Registry label badges such as VIP.

## Implemented workflows

- **Bookings:** public configurable inquiries, staff inquiry-to-draft review, allocation availability/alternatives, versioned offers, customer decisions, approval, confirmation, pinned pricing/tax/policy snapshots, communications and delivery worker. Cancellation includes staff review/execution, eligible reservation release, and separate customer request/status capabilities. Requests, booking cancellation and event cancellation remain separate decisions. Commercial settlement remains manual.
- **Provider disruptions:** permitted-booking search and append-only notice recording/history with public summaries and optional affected UTC times. Projections omit operational summaries. Recording does not send notifications or change booking/event status. Explicit local event-inbox publication and receipt acknowledgement are available; partner/email delivery and event resolution remain open under #112.
- **Organizer events:** bilingual creation, revision-checked editing, archival, planning, approval, publication, start and close. Sessions support listing, creation, timing/title edits, scheduling, start, completion and confirmed cancellation. Scoped managers can publish versioned RSVP settings while preserving issued invitation policies. Event guest capabilities are optional.
- **Registry:** persistent profile search/edit/archive, classification-filtered search/export, permission-filtered participation history, encrypted contacts and source references, contact verification, relationships and internal configurable labels. Supervised reversible merges cover unlinked profiles, non-overlapping closed-event history and explicitly reviewed non-conflicting contact, supported source-reference and non-overlapping classification transfers and non-conflicting active relationship transfers. IDs, encrypted values, consent, primary status, verification evidence and reference encryption identity are preserved. Restoration can return unchanged transferred records or explicitly reviewed current records while keeping unselected records at the destination and removed references deleted. Stale reviews require a fresh review. Initial contact conflicts, overlapping/edited classification correction, changed relationship correction and other linked/overlapping cases remain open; see ADR 0013/0018/0019.
- **Guest lists:** Registry links with pinned event identity and guest references; participant status, categories, internal/restricted tags, group hierarchy, roles, placement preferences/rules, relationships, encrypted custom fields and staff notes. Personal saved views and transactional bulk category/status/tag/group changes and recorded-name restoration are available. Bulk group changes preserve existing roles and unrelated memberships; retired groups remain removable. Name/status/category/tag/group filters apply to exports; CSV/XLSX exports include guest references.
- **Imports:** mapped CSV/XLSX review with worksheet/header selection, encrypted staging, separate profiles, matched reuse/update and exact source-reference matching. Authorized staff can review unmatched references before creating profiles; diagnostics and exports are permission-filtered.
- **Access administration:** member name search, scoped-grant/permission inspection, reusable event role presets, grant/revocation and member suspension/restoration. Suspension revokes the affected member's sessions. Organization name, operating profile and default time zone use revision checks; new events use the organization time zone. Email-first sign-in, membership switching and explicit host-managed platform administration are implemented; host-only initial-account and existing-account membership commands are available; broader tenant onboarding and a complete global account-management console remain open.
- **Invitation/RSVP foundation:** opaque scoped invitation capabilities, guest response flow, staff-recorded responses/corrections/history and delivery processing. RSVP remains separate from physical attendance.

Authenticated browser tests verify that a venue-provider session cannot read organizer guests. An event-scoped member grant exposes only that roster and does not grant Registry access. Revocation removes roster access while leaving the member session active.

Canonical UUID validation accepts identifiers already stored in PostgreSQL, including legacy version/variant bits. Tenant authorization and authenticated encryption retain their boundaries; see [ADR 0011](decisions/0011-database-uuid-compatibility.md).

## Next work, in roadmap order

1. Continue [#104](https://github.com/TeraflopsBH/eventor/issues/104): broader organization/user/member administration and event settings; initial-merge conflict resolution for contacts and unsupported identifiers, relationship conflict/correction and open/overlapping event history; remaining configurable roster/bulk controls. Audit existing commands before adding aggregates.
2. Complete collaboration/disruption work under [#112](https://github.com/TeraflopsBH/eventor/issues/112): provider-to-organizer delivery, acknowledgement, linked-event resolution and booking amendment/postponement acceptance. Provider notice recording alone does not complete this issue.
3. Implement venue geometry/editor [#105](https://github.com/TeraflopsBH/eventor/issues/105), advisory allocation [#106](https://github.com/TeraflopsBH/eventor/issues/106), then admission/check-in and operations cockpit [#107](https://github.com/TeraflopsBH/eventor/issues/107).
4. Complete both secure native Linux and production Docker Compose installers under [#108](https://github.com/TeraflopsBH/eventor/issues/108), including bootstrap, configuration, health, upgrade and recovery.
5. Run final integrated acceptance on the acceptance VM after the release candidate and both installers are complete. Production readiness and deployed-host acceptance remain unverified.

The [roadmap](ROADMAP.md) and [blueprint gap analysis](BLUEPRINT_TO_REPOSITORY_GAP_ANALYSIS_v1.0.md) retain the broader backlog. Public customer-cancellation browser acceptance covers submission, idempotent retry, cookie omission, fragment cleanup, reusable scoped status, unchanged booking confirmation and bilingual revoked-link errors. Both cancellation routes skip staff-session restoration, preserving the link locale even when staff cookies are present. Full organizer/venue collaboration acceptance remains a follow-up.

## Development and verification

Read this page, [AGENTS.md](../AGENTS.md), the relevant [design](implementation-design/v0.3/) and [decisions](decisions/) before editing. The [local guide](development/LOCAL_DEVELOPMENT.md) describes setup, focused checks and logs. Use the existing checkout and inspect local changes before switching or pulling.

```bash
./scripts/dev/doctor.sh                 # read-only workstation checks
./scripts/dev/check.sh quick            # contracts, API types, staff tests/types
./scripts/dev/check.sh api 'test name'  # focused API regression
./scripts/dev/check.sh web              # staff tests and build
./scripts/dev/check.sh full             # full application checks before PR
```

Full application checks are distinct from CI. Exact-head CI also runs dependency audits, PostgreSQL 18.6 migration/upgrade/RLS/concurrency and browser integration, systemd verification and reachable-history secret scanning. Live HTTPS/SMTP probes are optional and skipped without configured targets; a skip is not a pass. Check the exact PR SHA and required checks before merging, then inspect post-merge workflows.

Docker is optional for development PostgreSQL; the native regression runner can use installed PostgreSQL 18 binaries. [Development Compose](../compose.dev.yaml), role bootstrap/migration scripts and [systemd templates](../deploy/systemd/README.md) exist. These are foundations for the two release installers, not evidence that installation or recovery acceptance is complete.

## Product boundaries

Keep the API-first modular monolith, tenant/field-level permissions, immutable commercial/event history and optional event capabilities. Venue providers do not gain organizer guest access through booking ownership. Solver proposals require human review/commit. Configurable policies, venue measurements and reference-deployment operational/legal facts require evidence rather than assumptions. The [approved Blueprint v1.3](blueprint/v1.3/README.md), [architecture](ARCHITECTURE.md), [authority register](DOCUMENTATION_AUTHORITY.md) and [accepted ADRs](decisions/README.md) own the detailed design rules; current implementation is verified against actual code, contracts and tests.
