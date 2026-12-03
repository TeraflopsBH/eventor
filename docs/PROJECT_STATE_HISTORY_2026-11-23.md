# Archived project-state history

This is a historical snapshot, including superseded claims and past environment limitations. Use [current project state](PROJECT_STATE.md) and [the roadmap](ROADMAP.md) for active work. Read an individual historical section only when its evidence is needed.

# Current integration baseline — 2026-11-23

The baseline is GitHub `main` at `cb3ff4a6cd620e2744dfd8e5967efbbd4abb5f23`, after [guest reference exports](https://github.com/TeraflopsBH/eventor/pull/199). Its post-merge [contracts and PostgreSQL](https://github.com/TeraflopsBH/eventor/actions/runs/45286111357) and [secret history](https://github.com/TeraflopsBH/eventor/actions/runs/45286111245) checks passed. This baseline also includes member search and organizer/provider guest-access browser coverage.


API and staff identifier validation now accepts the canonical UUID shape used by persisted PostgreSQL identifiers, including legacy version/variant bits. Authentication, organization authorization and authenticated encryption boundaries remain covered by regression tests; see [ADR 0011](decisions/0011-database-uuid-compatibility.md).
## Organizer and Registry

- The bilingual Events workspace manages event creation, editing, archival, planning, approval, publication, start and close. Session management includes listing, creation, revision-checked title and timing edits, scheduling, start, completion and confirmed cancellation. Migrations `000121`–`000127` cover this work.
- Staff can create, search, edit and archive persistent Registry profiles and review permission-filtered participation history. Bulk archival checks every selected profile and commits in one transaction. Contact values and source references are encrypted and use separate Registry grants. Staff can record or revoke contact verification and manage mutual or directed Registry relationships with dedicated grants. Supervised merges can preserve non-overlapping closed event history and restore the source.
- Event teams activate the guest list, link Registry profiles with pinned event names and searchable guest references, optionally set staff roster names, and manage participant status, categories, internal and restricted tags, group hierarchy, roles, placement preferences and rules, event relationships, encrypted custom fields and encrypted staff notes. Name, status, category, internal tag and group filters apply to roster exports and personal saved views. Bulk category, status and internal tag edits are transactional.
- CSV and XLSX imports support explicit column mapping, worksheet/header selection, encrypted staging, separate profiles, matched profile reuse or update, and exact source-reference matching with reviewed creation for unmatched references. Imports and exports provide row diagnostics or permission-filtered data. Roster CSV/XLSX exports include the event guest reference.
- Organization managers can search members by name and inspect current scoped grants and role permission bundles from staff settings, create or retire reusable event role presets, assign or revoke them for individual events, and suspend or restore member access with session revocation.

- Organization settings include the name, operating profile and default time zone with revision checks. New event forms use the organization time zone.

- Browser acceptance verifies that a venue-provider session cannot read organizer guests. An event-scoped member grant exposes only that event roster and does not grant Registry access. Revocation removes roster access while the member session remains active.

- Provider staff can find their permitted bookings and record append-only disruption notices with public summaries and optional affected UTC times. Provider-to-organizer delivery, acknowledgements and linked-event resolution remain open under #112.

## Open work

Issue #104 remains open for broader event settings and admin controls and reviewed resolution for linked contacts, identifiers, active relationships and open or overlapping event history. Roster extensions include broader configurable filtering and bulk controls. Venue allocation remains under #106. The [blueprint gap analysis](BLUEPRINT_TO_REPOSITORY_GAP_ANALYSIS_v1.0.md) and [roadmap](ROADMAP.md) track the remaining product areas.

Issues #105–#107 cover venue geometry, allocation, admission, check-in and the operations cockpit. Issue #112 covers disruption coordination. Issue #108 covers secure native Linux and production Docker Compose installation.

## Verification and installation

Local development uses the pinned application tools and PostgreSQL 18.6. Repository CI verifies OpenAPI, staff build, PostgreSQL migrations/RLS/concurrency, systemd units and reachable Git history. The optional live HTTPS and SMTP checks require configured targets. Full deployed acceptance remains scheduled on the final acceptance VM.

The repository has [systemd templates](../deploy/systemd/README.md), [development Compose](../compose.dev.yaml), role bootstrap and migration scripts. Both release installation paths still need secure bootstrap, configuration, health checks, upgrade and recovery verification.

> Historical status entries below are retained as an audit trail. Where they conflict with this current baseline, this section and the current roadmap supersede them.

---

## Booking and organizer integration evidence — 2026-11-17

- PR #136 — organizer approval and schedule publication (migration 000126), merged at `022b206`. Post-merge [contracts/PostgreSQL](https://github.com/TeraflopsBH/eventor/actions/runs/44124806464) and [secret-history](https://github.com/TeraflopsBH/eventor/actions/runs/44124806030) passed.
- PR #135 — revision-checked session editing (migration 000125), merged at `daf0f54`. Post-merge [contracts/PostgreSQL](https://github.com/TeraflopsBH/eventor/actions/runs/44121701709) and [secret-history](https://github.com/TeraflopsBH/eventor/actions/runs/44121701595) passed.
- PR #134 — session listing and planned-session creation (migration 000124), merged at `55d7f4c`. Post-merge [contracts/PostgreSQL](https://github.com/TeraflopsBH/eventor/actions/runs/44118575011) and [secret-history](https://github.com/TeraflopsBH/eventor/actions/runs/44118574903) passed.
- PR #132 — organizer event list/create/update/archive, immutable initial schedule/capability setup and bilingual staff workspace (migrations 000121–000123); squash-merged at `fd82a264975d82d1f4700745fba103504d0360fe`. Exact-head and post-merge OpenAPI/API, PostgreSQL 18.6 migrations/RLS/concurrency/browser/backup-restore, staff-web, systemd and secret-history checks passed.
- PR #128 — staff booking-cancellation workspace and booking-revision-aware detail projection (migration 000119); squash-merged at `43a157d4f2eb25c06a76aefd094c5a8000b1ee17`. Exact-head OpenAPI 3.1, PostgreSQL 18.6 migrations/RLS/concurrency, staff-web tests/type-check/build, systemd verification and secret-history scan passed. Post-merge `main` contracts/PostgreSQL and secret-history workflows passed.
- PR #129 — public customer cancellation request/status journey and status-capability persistence (migration 000120); squash-merged at `da421567f68fd93976582374bf1ad8b493549d02`. Exact-head OpenAPI/API tests, PostgreSQL 18.6 migrations/RLS/concurrency (including populated upgrade and logical backup/restore), staff-web regression tests/build, systemd verification and secret-history scan passed. Post-merge `main` contracts/PostgreSQL workflow #43934221982 and secret-history scan #43934221882 also passed.
- Cancellation backend commands and migrations 000115–000118 were integrated earlier through PR #116. The full integrated cancellation slice now includes staff review, approved execution with atomic reservation release, a public single-use request capability and a separate reusable read-only status capability. Customer request submission does not itself execute cancellation or move money.
- The new public cancellation page has source-level security regression tests for fragment-only token handling, history cleanup, locale continuity, cookie omission and logger redaction. Existing Chromium/Firefox browser acceptance still exercises authentication and guest invitation; a dedicated end-to-end browser journey for public cancellation remains a follow-up.
- Optional external HTTPS/SMTP acceptance probes are skipped when no endpoint or sandbox is configured. CI results are not production or deployed-host acceptance.

## Integration result — 2026-11-15

**Cumulative integration PR #85:** [squash-merged into `main`](https://github.com/TeraflopsBH/eventor/pull/85). Merge commit: `3377fe0ab9016c57884d15a5353242dfa876bfa5`; merged PR head: `69cb8a44882b7ece99ba9be987a345a5bd569395`. GitHub reports the PR closed and merged. The merge commit is the current `main` tip at the time of this checkpoint.

**Exact PR-head repository CI:** [Contracts and PostgreSQL migrations #43703214468](https://github.com/TeraflopsBH/eventor/actions/runs/43703214468) passed all four jobs: OpenAPI 3.1 contract, staff-web tests/type-check/build, PostgreSQL 18.6 migrations/RLS/concurrency including populated migration upgrade and logical backup/restore rehearsal, and systemd verification. [Secret history scan #43703213760](https://github.com/TeraflopsBH/eventor/actions/runs/43703213760) passed. The optional external acceptance run [#43703214438](https://github.com/TeraflopsBH/eventor/actions/runs/43703214438) skipped SMTP sandbox and public HTTPS probes because their repository variables/secrets were not configured; skipped is not passed.

**Included code-review hardening:** the public HTTPS probe now requires a final 2xx response, checks security headers on the final response block, and prohibits HTTPS-to-HTTP redirects. The public booking-offer bearer token is removed from browser history after capture, with a regression assertion. The integration branch's duplicate push trigger was removed while PR validation remains enabled.

**Production-release evidence remains deferred:** no approved staging environment, representative deployed-database snapshot, SMTP sandbox credentials, target Linux host, off-host backup destination or encryption-key recovery path was available. Browser-driven workflows, real provider delivery, representative deployed-schema upgrade, off-host backup/PITR/key recovery and target-host/network checks are not claimed as completed. Production readiness remains unverified until these activities have owners and evidence.

**Historical PR reconciliation:** the implementation PR stack through #81 and the conflicting source PR #82 are closed as superseded by merged PR #85. The safe worker/browser acceptance additions formerly in #82 have been ported to [follow-up PR #99](https://github.com/TeraflopsBH/eventor/pull/99), based on current `main`; its exact-head CI is green and it is ready for independent review. PR #99 excludes the conflicting alternate migration 000074 and the branch-coupled upgrade script. Do not merge the alternate migration.


---

# Project state

**Status:** accepted product/domain design baseline; PostgreSQL 18 implementation, canonical OpenAPI v0.3, Fastify staff API/workers and Vue 3 staff web across stacked draft PRs #26–#81; booking-offer and guest-invitation delivery, public RSVP, organizer invitation workspace and staff-recorded RSVP/correction slice implemented in draft PR #81; staff-recorded RSVP/correction implementation at `dfc13826b37904674df3dfa0e17abe9ac3c51388` passes both required workflows (#43640523487 and #43640531550); subsequent changes are documentation-only; production-readiness review and external acceptance remain open  
**Last updated:** 2026-11-14  
**Implementation status:** PR #28 adds the commercial offer lifecycle; stacked PR #29 adds organization price-list management; stacked PR #30 adds organization cancellation-policy management; stacked PR #31 adds versioned organization tax configuration; PR #32 adds pinned-profile tax calculation; PR #33 adds explicit per-adjustment tax classification and allocation; PR #34 adds PostgreSQL calculation fixtures for inclusive/exclusive bases, mixed tax codes, residual-cent allocation, configured rounding methods, manual overrides and not-applicable profiles; PR #35 adds runtime-role regression guards for offer tax/adjustment snapshots, the customer-safe offer projection, approval evidence and booking confirmation snapshot propagation; PR #36 adds a rollback-only transactional offer-to-acceptance-to-approval-to-confirmation fixture with successor price-list, tax-profile, cancellation-policy and approval-policy revisions; PR #62 adds persisted organization/customer locales and locale-aware booking-offer email delivery; the locale-settings slice adds permission-checked organization defaults and global staff-user language preferences. The latest integrated PR #76 head `b2597e486a169e2de4773f669859ddbaa2add397` passed the complete PostgreSQL 18.6 migrations/RLS/concurrency and configured database regression suite, OpenAPI 3.1 validation, API tests/type-check/high-critical dependency audit, staff-web regression tests/type-check/production build/high-critical dependency audit, and full-history Gitleaks. Exact-head PR workflows: [integration run #43493397499](https://github.com/TeraflopsBH/eventor/actions/runs/43493397499) and [Gitleaks run #43493397490](https://github.com/TeraflopsBH/eventor/actions/runs/43493397490). No production database deployment is claimed.



**Superseding integration status (2026-11-13):** The current PR #76 head is `8ad9eba52263b5757b7413a5ebbfc2b9b48375d0`. It includes a test-only regression for overlapping reservations on the same discrete resource unit (`2e2587f6dd2f31d0b9d2dc868b6844c341369ebc`) and documentation-only matrix reconciliations. Both required PR-triggered workflows passed on the exact current head: [PostgreSQL/OpenAPI/API/staff-web integration #43523363633](https://github.com/TeraflopsBH/eventor/actions/runs/43523363633) and [full-history Gitleaks #43523363650](https://github.com/TeraflopsBH/eventor/actions/runs/43523363650). The schema constraint matrix now records 77 verified assertions and 28 unchecked broader scenarios; the unchecked items are remaining coverage work, not failures in the configured CI suite. Browser-driven workflow acceptance, provider sandbox testing, migration-upgrade rehearsal from a prior deployed baseline, backup/restore/PITR drill, production-host validation and production operational/security approval remain outstanding. No PRs have been merged.

**Integrated validation note (2026-11-13):** Historical progress entries below may describe tests or CI as pending because they were written before GitHub Actions was restored. Those statements are superseded by the successful descendant-stack validation linked above. Application-code validation passed on `b2597e486a169e2de4773f669859ddbaa2add397`; the current documentation-only PR #76 head `5486e1b84d4de052ebb503058c24b5b6a0302ef2` also passed both required workflows (#43518852081 and #43518852121). Browser-based end-to-end testing, production-host installation, backup/restore drills, migration-upgrade testing from a prior deployed baseline and production security/operational review remain open. All stacked PRs remain draft/open and unmerged; branch protection/rulesets are not configured.

**Current integration status (2026-11-14):** Draft PR #81 (`feat/guest-invitation-runtime-phase1`) is open and unmerged on base `fix/booking-offer-email-worker-db`. Its exact head `50c3464a84df046c2358a0487c706485eb1ab3cb` passed [Contracts and PostgreSQL migrations workflow #43637897722](https://github.com/TeraflopsBH/eventor/actions/runs/43637897722) and [Secret history scan #43637897737](https://github.com/TeraflopsBH/eventor/actions/runs/43637897737). The guest-invitation slice includes capability-protected RSVP, organizer issue/reissue/revoke controls, encrypted delivery, SMTP attempt history, authorization immediately before SMTP submission, effective-schedule validation, idempotency lock-order protection, immutable attempt history, actor-context binding and restricted execution of trigger-only security-definer functions. CI evidence is repository-level only; no external provider, target-host, browser acceptance, backup recovery or prior-production-schema rehearsal is claimed. The external acceptance record remains deferred and production remains blocked.

**Staff-recorded RSVP implementation (2026-11-14):** Draft PR #81 now includes a permissioned staff RSVP command (`rsvp.record`), separate correction permission (`rsvp.correct`), explicit late-deadline override (`rsvp.override_deadline`), event/participation serialization, current effective-schedule binding, source/respondent/received-time attribution, encrypted restricted notes, append-only corrections that must target the current response, and audit events. The organizer participation projection exposes the current response ID so staff can create a correction from the workspace. The staff UI includes English and Bosnian capture controls. Exact-head verification passed on `dfc13826b37904674df3dfa0e17abe9ac3c51388`: [Contracts and PostgreSQL migrations #43640523487](https://github.com/TeraflopsBH/eventor/actions/runs/43640523487) and [Secret history scan #43640531550](https://github.com/TeraflopsBH/eventor/actions/runs/43640531550). The PostgreSQL fixture verifies the command, audit evidence, permission boundaries, late override, correction ordering, encrypted notes and append-only protection.

## Product

Eventor is a reusable, self-hosted platform that can operate as a venue booking/resource system, a full event operations platform, or a configurable combination. GHB Sarajevo is the first reference organization/venue, not the product's only intended deployment.

## Established direction

- API-first modular monolith.
- Vue 3 + TypeScript + Vite staff and guest-facing applications.
- Fastify + TypeScript API and background workers.
- PostgreSQL as the authoritative datastore.
- SVG-based spatial editor and map rendering.
- WebSockets with transactional outbox.
- C++ OR-Tools CP-SAT optimization worker/service.
- Self-hosted Linux deployment; Docker is optional, not mandatory.

## Agreed domain behavior

### Operating scope and party responsibilities

- A venue provider is not automatically the event organizer. Venue booking and venue-side service delivery are distinct from organizing the renter's event.
- Organization-level operating profiles establish defaults: venue provider, event organizer or hybrid. They are configuration presets, not product/license tiers.
- Booking/event-level scope can override organization defaults and independently activate only the modules required for that booking/event.
- A booking can be completed without creating an operational event or collecting guest-level data.
- Distinguish venue provider, booking requester/customer, contracting party, event organizer and operational operator; these roles may belong to different entities.
- Organizer-side guest management, invitation/RSVP, seating, check-in, external prerequisites and live event cockpit are optional for venue-provider-only workflows.
- Task/module responsibility and scoped collaboration must be explicit. A booking customer does not automatically become a tenant/member or gain access to the venue provider's workspace.
- Accepted cross-organization model: venue and booking data remain provider-owned; operational event and guest data remain organizer-owned; collaboration uses explicit grants and immutable, revision-pinned venue-space snapshots. See [Cross-Organization Collaboration v0.3](implementation-design/v0.3/CROSS_ORGANIZATION_COLLABORATION_DESIGN_v0.3.md) and [ADR 0006](decisions/0006-cross-organization-collaboration.md). The initial migration implementation is present in draft PR #26; broader authority/tenant review remains open.
- The venue provider retains its own venue/facility and contracted service responsibilities. Eventor records assigned operational ownership; it does not transfer duties or make legal determinations.

### Optional event capabilities

- An operational event is created only when the booking/event scope requires it; confirmed venue booking alone does not create one.
- Guest Registry, invitations/RSVP, seating, check-in, external prerequisites and event-day cockpit are independently optional capabilities.
- Capability activation and task responsibility are explicit; module defaults may be overridden for an individual event.
- The organizer's guest data is not made visible to the venue provider solely because it supplies the space. Cross-party access is task-specific and explicitly granted.
- See [RSVP and Invitation Design v0.3](implementation-design/v0.3/RSVP_AND_INVITATION_DESIGN_v0.3.md) and [ADR 0005](decisions/0005-separate-invitations-rsvp-attendance.md).

### Booking

- Public inquiry is a relatively simple intake, not a complex booking configuration exercise.
- Staff review an inquiry and may create a separate editable booking draft prepopulated from it.
- Drafts can change dates, spaces, resources, services and prices without changing the original inquiry.
- Offer/approval and explicit confirmation are distinct workflow stages.
- Staff can also create bookings without an inquiry.
- Preserve original requested values, offered/approved values and delivered/actual values separately.
- Rehearsals are separately schedulable reservations with their own date, time and duration.
- Historical records pin the form and catalogue revisions and retain the labels/answers shown at the time.
- Customer language is explicit interaction data, not inferred from a name, nationality or location. A public inquiry may submit a validated `customerLocale`; otherwise it inherits the organization's persisted `default_locale`. The resolved locale is retained on the inquiry and carried to the capability-protected offer projection and queued offer email. Initial supported locales are `bs-BA` and `en`; staff-user language preferences are global across organizations, while organization default changes require `organization.manage`; user preference overrides organization fallback.
- Organization price lists reuse the existing versioned price-list schema. Staff can create lists, author draft revisions and line items, and explicitly publish immutable revisions through permission-checked database commands. Offers pin exact published revision IDs. See [Price-list Management Design v0.3](implementation-design/v0.3/PRICE_LIST_MANAGEMENT_DESIGN_v0.3.md).


### Invitations, RSVP and attendance

- Invitations, delivery attempts, invitation-link validity, RSVP answers, participation/waitlist eligibility and physical attendance are separate lifecycle dimensions.
- Guest self-service RSVP uses a high-entropy, opaque, revocable invitation link; no guest account is required by default.
- Email is the initial delivery channel; channels, templates and reminder cadence are configurable.
- Staff can record responses received in person, by telephone, email, written communication, a representative or another configured channel, without requiring a guest link or email address.
- Capture source, response-received time, server-recorded time, authenticated operator and optional restricted notes/reason.
- Response history is append-only. Changes/corrections add a new record and do not erase the prior response.
- RSVP choices, deadline, event timezone, reminder policy and response-change rules are versioned event configuration.
- No response remains unanswered; it is not an automatic decline. Invitation delivery failure does not change RSVP state.
- RSVP response and physical attendance/check-in are separate. Accepting an invitation never creates attendance.
- Guest operations are optional and assigned to the organizer or explicitly contracted operating party; a venue-only booking requires no guest records, invitations or RSVP.

### Guest registry

- Persistent person records are separate from event-specific participation.
- Reuse profiles across events; support duplicate detection and supervised merge.
- Support custom fields, attachments, import/export and history with permissions and audit.

### Spatial model and seating

- Model venues, buildings, floors, rooms, zones, rows, positions, physical features and count-based capacity pools as distinct concepts.
- Do not interpret every numeral or colored region in a source plan as an individual seat.
- Support both zone-only allocation and precise zone/row/position allocation.
- Seating constraints include together/avoid, preferences, exclusions by table/row/zone/room/building/distance/session, hard and soft rules, locked assignments and scoped reruns.
- Support manual, category-based, hybrid and solver-assisted allocation.
- Solver output is a proposal with diagnostics and preview; a person explicitly commits it.

### Guest portal and operations

- Personalized portal/QR shows only the relevant guest's permitted information and a sanitized public map.
- No public guest directory or internal security information.
- Staff cockpit is role-configurable and shows live status, map, counts, alerts, history and permitted controls.
- Role-specific workspaces expose only required data.

### Configuration and branding

- Admins can add, modify, retire, reorder and publish forms, fields, options, catalogues, services, equipment, prices and workflow rules without code changes.
- Support dependencies/conditional visibility where needed, but do not impose elaborate conditional forms without a validated requirement.
- Version and publish configuration; support rollback. Retire referenced options rather than deleting them or changing their meaning.
- Branding inherits Organization → Venue → Event, with versioned snapshots for invitations, portal, QR/guest cards, maps, signage and reports.

### External prerequisites

- Model external coordination (for example, police coordination when required) as a configurable event-readiness checklist.
- Track requirement, responsible authority, internal coordinator, submission/scheduled/completed status, dates, references and restricted attachments.
- Do not build internal law-enforcement methods, findings or inspection management. Cockpit shows only appropriate readiness status.

## Reference deployment cautions

- GHB room capacities, venue descriptions, current rates, discounts, operating hours and rental policies require confirmation by GHB before enforcement.
- Existing GHB form options are reference data, not hardcoded product behavior.
- The supplied mosque workbook is a grid-like spatial drawing. Preserve the source and map approved objects deliberately; do not blindly convert cells/numbers into seats.
- The source venue workbook and sensitive operational details must not be committed unless explicitly reviewed and sanitized.

## Operating model

See [Operating Model](OPERATING_MODEL.md) and [ADR 0004](decisions/0004-optional-event-operations-scope.md). This accepted product requirement is reflected in the successor v0.3 designs and implementation draft; historical Blueprint v1.2 and Implementation Design v0.2 files remain unchanged snapshots.

## Cancellation and event disruption

The accepted v0.3 design covers customer/organizer-initiated booking cancellation, venue-provider-initiated booking cancellation, organizer-owned event cancellation/postponement, guest notification campaigns and cross-organization disruption handling. Booking and event outcomes remain independent; invitation, RSVP and attendance history is preserved. The workflow is tracked in [Issue #21](https://github.com/TeraflopsBH/eventor/issues/21) and documented in [Cancellation and Event Disruption Design v0.3](implementation-design/v0.3/CANCELLATION_AND_EVENT_DISRUPTION_DESIGN_v0.3.md). Initial schema and API contract coverage is included in draft PR #26. GHB-specific commercial terms, approval thresholds and operational policies still require confirmation.

## Successor database and API baseline

The accepted successor logical model and API design derive from ADRs 0004–0006, the RSVP/invitation and cancellation designs, and the venue-first MVP/role model. The database integrity baseline was merged in PR #24 and the aligned logical schema/API design in PR #25. The executable migration and OpenAPI baseline is PR #26; the separate remediation branch in PR #27 adds migrations 000022–000046 for reviewed integrity findings, database-backed staff sessions, the notification campaign-preparation worker, audited campaign review/confirmation, the private public-organization route directory, rate-limited/idempotent public inquiry submission, and permissioned staff inquiry projections/commands with assignment and immutable history; PR #27 also contains the Fastify API/worker bootstraps and the public intake/staff inquiry routes. Both remain draft/unmerged and require review.

## Executable schema and API contract draft

The accepted executable database/API baseline is split across two stacked drafts:

- [PR #26](https://github.com/TeraflopsBH/eventor/pull/26) contains the initial 21 ordered PostgreSQL 18 migrations, least-privilege role bootstrap, checksum-verified migration runner, database integrity/RLS tests and the canonical OpenAPI v0.3 contract.
- [PR #27](https://github.com/TeraflopsBH/eventor/pull/27) is a separate remediation draft based on PR #26. It adds migrations **000022–000046**, database-backed staff sessions, Fastify command routes, notification preparation/delivery workers, tenant-owned SMTP configuration, the audited campaign review/confirmation/queue/cancellation lifecycle, delivery reconciliation, optional Resend callbacks, a private public-organization route directory and a published public booking-form projection, plus the initial Vue staff workspace.

- Migration **000043** adds `eogp.get_public_booking_form_revision(...)`, a constrained projection of the exact requested revision of an active form. The API validates answers against that immutable revision before encryption and the database submission command rechecks that the same revision remains published.
- Migration **000044** adds `eogp.get_booking_inquiry_capabilities(...)` and `eogp.list_booking_inquiry_assignees(...)`. The capabilities projection requires inquiry read permission and returns only separate action flags; the roster requires assignment permission and returns only active same-organization membership IDs and display names. No colleague email/contact data is exposed.
- Migration **000045** adds `eogp.convert_booking_inquiry_to_draft(...)`, a permission-gated, idempotent atomic conversion command. It creates a separate booking draft with immutable revision 1, preserves the original ECP1-encrypted submission inside a ciphertext wrapper, changes the inquiry to `converted`, and appends attributed status history and an audit event. Direct runtime table access to booking drafts/revisions is revoked.
- Migration **000046** adds `booking.draft.read` and `booking.draft.manage`, both restricted to active organization-scope grants while a draft has no booking record. It adds permission-checked current-draft/revision-history projection and an optimistic-concurrency successor-revision command. Values stay in ECP1 ciphertext in the database and are decrypted by the API after authorization; successor revisions preserve the pinned source form revision, validate the dynamic answer schema, append space/resource lines and audit an attributed revision event. Stale revision numbers, invalid/retired space/resource references, and active holds on the previous revision are rejected. Runtime direct access to draft/revision/child/offer tables remains revoked.
- Public field-schema v1 is documented in `docs/product/PUBLIC_BOOKING_FORM_SCHEMA_v1.md`; it supports typed text/number/date/time/choice/checkbox fields, required values, lengths/ranges, pinned option membership and unknown-key rejection. Unsupported schema versions and properties fail closed.

The PR #27 branch now includes migrations 000040–000046, public booking-form retrieval, encrypted/rate-limited inquiry submission, permissioned staff inquiry inbox/detail/assignment/status/annotation APIs, exact published-revision lookup, and server-side field-schema v1 answer validation before encryption. Migration 000044 adds a restricted assignee roster and per-membership inquiry capability projection. Migration 000045 adds atomic inquiry-to-draft conversion with immutable revision 1 and an encrypted submission snapshot. Migration 000046 adds protected draft reads and immutable successor revisions with ECP1 encryption and concurrency/hold safeguards. The Vue staff workspace includes a permission-aware inquiry inbox, detail view, assignment, review status, internal notes, status/assignment histories, inquiry conversion and a permission-aware booking-draft editor with immutable successor revisions. Historical CI note: run #43027314682 validated an earlier implementation checkpoint, while run #43118342383 later failed before any job step started because of a runner/startup problem. Those events predate the restored integration pipeline and do not describe current validation. The latest integrated PR #76 head `b2597e486a169e2de4773f669859ddbaa2add397` passed the configured PostgreSQL 18.6, OpenAPI 3.1, API and staff-web checks in [run #43493397499](https://github.com/TeraflopsBH/eventor/actions/runs/43493397499), with full-history Gitleaks passing in [run #43493397490](https://github.com/TeraflopsBH/eventor/actions/runs/43493397490).

The canonical OpenAPI v0.3 contract contains **159 paths and 184 operations** (verified by counting path entries and operation IDs in the current YAML). It passed the repository's structural/security checks, pinned OpenAPI 3.1 validation and Redocly on PR #76 head `b7337629a680157b867250d82a1ca1abb8fbcb01` in integration run [#43517933864](https://github.com/TeraflopsBH/eventor/actions/runs/43517933864). The subsequent count-correction and project-state documentation updates are documentation-only; the current PR #76 head is `5486e1b84d4de052ebb503058c24b5b6a0302ef2`, with exact-head integration run [#43518852081](https://github.com/TeraflopsBH/eventor/actions/runs/43518852081) and full-history Gitleaks run [#43518852121](https://github.com/TeraflopsBH/eventor/actions/runs/43518852121) both passed. The API implements staff authentication/session lifecycle, selected booking-reservation release, organizer event-change commands, notification campaign review/confirmation/queue/cancel/reporting/reconciliation, tenant SMTP configuration/test, optional signed Resend callbacks, and two narrowly allow-listed anonymous public intake operations: GET of an active organization's latest published booking form and POST of an encrypted, idempotent inquiry submission with a durable ten-per-source-per-UTC-hour rate limit. Staff inquiry operations include a permission-filtered inbox, decrypted detail with form schema, internal annotations, assignment and status histories, assignment/unassignment, controlled review-status transitions and append-only internal notes. Inquiry source/history tables are not directly selectable by the runtime role. Submitted answers are validated against the exact immutable published revision using field-schema v1 before encryption; unsupported schemas and unknown answer keys fail closed. Attachment references are currently rejected. The Vue staff workspace now also includes the commercial offer lifecycle, approval policies, organization price lists, cancellation policies and tax-profile configuration. The wider venue administration, guest, spatial and event workspaces remain incomplete.

No production database has been migrated. The commercial workflow, price-list management, cancellation-policy management and tax configuration/calculation remain stacked draft PRs pending code review, migration upgrade/recovery testing, and production security/operational review. Their accumulated current implementation has passed the integrated PostgreSQL 18.6 CI suite; no production deployment is implied.

## Database schema review and remaining validation

The initial [Database Review v0.2](database/DATABASE_REVIEW_v0.2.md) records findings in the historical 86-table starter schema. Earlier v0.3 migrations were executed successfully against PostgreSQL 18.6 in CI. The later commercial migrations 000058–000063, plus the subsequent booking-form and allocation migrations through 000071, have since executed successfully in the integrated PostgreSQL 18.6 CI environment. Issue #2 and related schema issues remain open for deeper DDL/RLS/authority review, broader constraint-matrix coverage, migration upgrade testing and backup/restore validation. The v0.2 SQL remains a historical reference rather than the executable successor schema.

## Accepted MVP boundary

The recommended first production release is **venue booking and venue operations** for the GHB reference deployment, with GHB acting as venue provider by default. It is complete without an operational event or guest-level records. Guest registry, invitations/RSVP, seating, guest portal, admission/check-in, organizer prerequisites and full event cockpit are later optional capabilities; an organization/event can activate them when it is responsible for those tasks.

The accepted initial scope and acceptance scenarios are in [MVP Scope v0.1](product/MVP_SCOPE_v0.1.md); the baseline role and permission model is in [User Roles and Permissions v0.1](product/USER_ROLES_AND_PERMISSIONS_v0.1.md). Organization-specific assignments, approval thresholds and GHB capacities, service inventory, prices and operating policies still require validation before production configuration.

## API contract review

The imported OpenAPI v0.2 contract passed YAML parsing and local structural checks (36 paths, 46 operations, unique operation IDs, 172 resolved local references); that historical check was not a full OpenAPI semantic validation. The canonical v0.3 contract is [`docs/api/openapi.v0.3.yaml`](api/openapi.v0.3.yaml) and is validated in CI by the strict Eventor structural/security validator, the pinned OpenAPI 3.1.1 validator and Redocly lint. It currently contains **159 paths and 184 operations**. The first API command routes, database-backed Argon2id staff sessions, CSRF/origin validation, OpenAPI TypeScript declaration generation, route tests and tenant-aware notification preparation/delivery workers are implemented on PR #27. An initial Vue 3 + TypeScript + Vite staff workspace now provides login/session restoration/logout, tenant SMTP configuration with write-only credentials and test email, and campaign review/confirmation/queue/pre-send cancellation. The staff UI now provides permission-filtered campaign listing, campaign progress and paginated delivery reports, plus audited operator reconciliation and separate authorized retries. API permission checks remain authoritative. Remaining OpenAPI operations, broader staff application workflows and production readiness remain open under Issues #3, #17 and #21. Email delivery uses each organization's own configurable SMTP server by default; no third-party delivery service is required. Resend is an optional SMTP/callback choice only for organizations that select it; signed delivery/bounce callbacks and migration 000039's stable pre-submission Message-ID correlation can resolve uncertain Resend outcomes without resending. Other providers and SMS remain unimplemented. Campaign confirmation remains distinct from queueing.

## Imported design artifacts and reconciliation

The working design sources are now in the repository:
- [Technical Blueprint v1.2](blueprint/v1.2/Event_Operations_Platform_Technical_Blueprint_v1.2.md).
- [Implementation Design v0.2](implementation-design/v0.2/Event_Operations_Implementation_Design_v0.2.md).
- [Consolidated PostgreSQL schema starter](implementation-design/v0.2/eogp_schema_v0.2.sql) — 86 table definitions (64 core + 22 booking/configuration).
- [OpenAPI v0.2 draft](implementation-design/v0.2/eogp_openapi_v0.2.yaml).
- [64-item backlog](implementation-design/v0.2/EOGP_Backlog_v0.2.csv) and [GHB rental-form capture](implementation-design/v0.2/GHB_Rental_Form_Reference_v0.2.csv).
- [Design reconciliation report](DESIGN_RECONCILIATION_v0.2.md).

The separate v0.2 booking SQL addendum duplicates all 22 booking/configuration table definitions already present in the consolidated schema and is therefore not included as an additional executable schema file. The source workbook, rendered workbook image and spatial observations register remain outside GitHub pending venue-owner review.

## Immediate next steps

1. Review the stacked commercial PRs in order. Tax configuration is implemented in PR #31 as an organization-owned, versioned profile catalogue; automatic percentage calculation now consumes the exact pinned tax-profile revision in PR #32; statutory interpretation and full invoice/tax workflows remain validation gates.
2. Expand PostgreSQL functional/concurrency fixtures across migrations 000058–000064 and the complete offer/approval/confirmation workflow. Runtime-role snapshot consistency guards and a rollback-only transactional commercial lifecycle fixture now cover offer preparation, customer acceptance, independent approval, confirmation, pinned tax/price/cancellation/approval revisions and snapshot integrity. The lifecycle fixture also proves that missing and expired exact space holds block confirmation, then verifies that a live hold converts to confirmed booking occupancy without changing the commercial snapshot. It exercises resource preflight for missing and expired pooled/discrete holds, rejects a partially covered pooled quantity, and verifies split pooled holds plus a discrete-unit hold convert to the matching confirmed booking resource lines. The fixture passed on the earlier integration head `a071460` in [run #43474596399](https://github.com/TeraflopsBH/eventor/actions/runs/43474596399). It was subsequently re-executed as part of the complete configured PostgreSQL regression sequence on PR #76 head `b2597e486a169e2de4773f669859ddbaa2add397` in [run #43493397499](https://github.com/TeraflopsBH/eventor/actions/runs/43493397499).
3. Complete browser-driven acceptance of the implemented internationalization workflows. [ADR 0007](decisions/0007-internationalization.md) remains the governing locale, content-translation, formatting and communication policy. The implementation now includes Bosnian (`bs-BA`) and English (`en`) catalogues, localized staff workflows, locale-aware formatting, persisted organization defaults and global staff-user language preferences, customer locale persistence through public inquiries and booking offers, locale-aware offer email delivery, and versioned multilingual public-form content. Verify language switching/fallback, translated authored content, date/number/currency presentation and customer-language continuity in the browser; no browser acceptance is claimed yet.
4. Keep the staff frontend modular and feature-oriented. [ADR 0008](decisions/0008-modular-staff-frontend.md) establishes the extraction direction; the existing large `App.vue` is to be decomposed incrementally without an all-at-once rewrite.
5. Review offer preparation's effective-period checks against the new price-list revision model, and ensure the staff UI can explicitly select the exact published revision.
6. Expand venue, building, space and resource administration workspaces after the commercial configuration layer is complete.
7. Keep production deployment blocked until GHB validates inventory, capacities, prices, tax treatment, cancellation terms and approval authority.

## Open questions / validation gates

- Confirm GHB capacities, room/resource inventory, pricing and current rental policy.
- Validate actual approval/offer stages and who is authorized to approve/confirm.
- Confirm RSVP deadline, reminder schedule, response-change policy and guest contact-channel requirements.
- Confirm which guest and staff data fields are mandatory and who may view them.
- Review the venue spatial drawing with an authorized venue representative.
- Confirm public deployment hostname, reverse-proxy boundaries, email delivery and retention requirements.


## Internationalization architecture

[ADR 0007](decisions/0007-internationalization.md) is the accepted cross-cutting direction for i18n. Eventor will use stable locale-independent identifiers and translation keys; organization defaults and staff preferences determine the staff interface locale, while customer-facing flows may resolve an explicit customer language preference or request before falling back to the organization default. Missing translations fall back predictably to the configured fallback locale and are never replaced by machine-translated text at runtime.

Locale is distinct from timezone and currency. Date/time rendering must use the event or booking timezone where the domain requires it, with locale controlling presentation only. Monetary values retain their ISO currency code and exact stored amount; locale affects formatting, not calculation. Customer-facing communications and vendor-authored translatable content must resolve language explicitly and preserve the exact rendered wording in issued/historical snapshots where that wording forms part of an accepted commercial record.

Implementation now follows those boundaries: organization defaults and staff-user preferences are persisted separately; public inquiries can carry an explicit customer locale and retain the resolved locale; booking offers and their email delivery preserve that customer language; and multilingual public-form content is stored in versioned form revisions. The staff client uses separate `bs-BA` and `en` catalogues, locale-aware formatting and explicit fallback behavior. Locale remains distinct from timezone and currency, and no runtime machine translation is used. Browser-driven acceptance of these flows remains outstanding.


## Staff frontend structure

The i18n foundation is organized under `apps/staff-web/src/i18n/`: language catalogues are separate from runtime setup and locale-aware formatting helpers. The root application currently consumes the runtime and translates the shared authentication/workspace shell. The legacy workflow implementation remains in `App.vue`; future work must extract feature views, composables and shared components incrementally under ADR 0008 rather than adding more unrelated workflow logic to the root component.


The first legacy workflow extraction is now represented by `apps/staff-web/src/features/booking-inquiries/presentation.ts`. Inquiry answer display, assignee-name resolution, inquiry date display and booking-money display helpers have been moved out of `App.vue` into a feature-owned presentation module, with the existing behavior retained. This is an intentionally small first boundary; inquiry state/API orchestration and the large workflow template remain in the root component for subsequent composable/view extraction. The extracted money/date helpers currently preserve the prior default-locale behavior and should be aligned with the explicit i18n formatting context as those workflows are migrated.


The booking-inquiry workflow now has a feature-owned composable at `apps/staff-web/src/features/booking-inquiries/useBookingInquiries.ts`. It owns inquiry list/detail state, filters, capability-derived actions, answer view-model generation, loading/refresh, assignment, status changes, conversion and internal annotations. The root component supplies shared session/busy/message/error and booking-draft cleanup dependencies, and retains the existing template bindings. Authorization remains enforced by server APIs; UI capability checks remain in place. This is an incremental extraction: the inquiry template and booking-draft/offer sub-workflows remain in `App.vue` for later slices.


The booking-inquiry workflow now has a feature-owned composable at `apps/staff-web/src/features/booking-inquiries/useBookingInquiries.ts`. It owns inquiry list/detail state, filters, capability-derived actions, answer view-model generation, loading/refresh, assignment, status changes, conversion and internal annotations. The root component supplies shared session, busy/message/error and booking-draft cleanup dependencies while retaining the existing template bindings. Authorization remains server-enforced; client capability checks remain presentation/interaction gates. The inquiry template and booking-draft/offer sub-workflows remain in `App.vue` for later extraction.


The booking-inquiry workspace presentation is now isolated in `apps/staff-web/src/features/booking-inquiries/BookingInquiryView.vue`. The feature view owns the inbox, filters, pagination, inquiry detail, assignment/status/conversion actions, internal notes and history. It receives the existing composable state/actions as an explicit workspace contract and emits the booking-draft open action. The booking-draft editor and commercial offer/approval/confirmation presentation remain composed by `App.vue` through named slots; their state, API orchestration and behavior were not moved in this slice. The root component now retains only inquiry state bindings needed by those adjacent booking-draft operations and navigation/session lifecycle.


Booking-draft state and commands are now isolated in `apps/staff-web/src/features/booking-drafts/useBookingDraft.ts`. The composable owns the loaded draft, editor fields, capability-derived editability, loading, revision refresh, immutable revision creation and reset behavior. It receives the shared API client, busy/message/error state and inquiry-refresh callback explicitly. `App.vue` retains only the small coordination handler that supplies the selected inquiry's draft reference and read capability, while commercial-offer state and commands remain separate for a subsequent extraction. Sign-out/session reset clears the draft composable through the existing inquiry lifecycle callback.

The commercial booking-offer workflow is now isolated in `apps/staff-web/src/features/booking-offers/useBookingOffers.ts`. It owns offer preparation and successor revisions, issue/idempotency state, customer capability handling, organization SMTP email queueing and delivery reconciliation/retry, approval decisions, eligibility checks and explicit booking confirmation. The root composition layer supplies the API/session/draft dependencies and continues to own the adjacent price-list, cancellation-policy and tax-profile administration workflows. Server-side authorization, immutable revision semantics and transactional final availability checks remain authoritative.

The staff commercial-configuration workflows are now separated into four feature composables: `features/booking-prices/useBookingPriceLists.ts`, `features/booking-taxes/useBookingTaxProfiles.ts`, `features/booking-approvals/useBookingApprovalPolicies.ts`, and `features/booking-cancellations/useBookingCancellationPolicies.ts`. Each owns its own editor state, selection/computed revision state, loading, validation, create/save/successor-revision and explicit publish commands. Price-list configuration receives the published tax-profile revision projection as an explicit dependency; this keeps tax-profile ownership separate while allowing compatible revisions to be selected. `App.vue` now composes these modules and retains the existing workspace templates and shared session/message/busy state.


The four organization-level commercial configuration workspaces are now isolated as feature-owned Vue views: `BookingPriceListsView.vue`, `BookingTaxProfilesView.vue`, `BookingApprovalPoliciesView.vue` and `BookingCancellationPoliciesView.vue`. Each receives its matching feature composable as an explicit workspace contract plus the shared busy state, and imports the existing inquiry date formatter rather than duplicating formatting logic. `App.vue` now selects and composes these views; it retains the tax-profile published-revision projection needed to supply compatible tax revisions to the price-list feature. The views preserve the existing forms, revision histories, validation guidance and explicit publication actions without changing API behavior.


Campaign review and delivery operations are now a feature module under `src/features/campaigns/`. `useCampaigns.ts` owns campaign lookup/list pagination, review and delivery progress state, delivery-attempt filtering, audited reconciliation, separate retry authorization, and confirm/queue/cancel commands. `CampaignWorkspaceView.vue` owns the corresponding presentation and receives the composable workspace plus shared busy and SMTP-readiness state. The root composes the feature and delegates its sign-out/session-reset behavior; campaign API contracts and server-side authorization are unchanged.


The organization email-delivery workspace is now a feature module under `apps/staff-web/src/features/email-delivery/`. `useEmailDelivery.ts` owns SMTP configuration editing, credential-retention/clearing behavior, configuration revision testing, and the optional Resend signed-callback setup. `EmailDeliveryView.vue` owns the SMTP readiness and callback presentation. The root composes this feature and exposes its configuration readiness to campaign operations. SMTP remains vendor-configurable and provider-agnostic; Resend is only an optional callback integration when the configured SMTP host is Resend. API contracts and server-side credential encryption/signature verification are unchanged.


The staff application shell and authentication lifecycle are now separated into `src/features/application-shell/`. `useStaffSession.ts` owns session restoration, sign-in/out, principal and organization display state, and centralized API error handling; it receives a reset callback so feature state is cleared on authorization expiry and sign-out. `StaffApplicationShell.vue` owns the authenticated shell, language selector, login presentation, navigation, shared notices and footer. The public customer offer route is independently rendered by `src/features/public-booking-offers/PublicBookingOfferPage.vue`, which owns the customer capability-link review and accept/reject interaction. `App.vue` now composes these boundaries with the existing staff feature workspaces.


The booking-draft editor and commercial offer/approval/delivery/confirmation presentation are now extracted into `apps/staff-web/src/features/booking-drafts/CommercialBookingWorkspaceView.vue`. The view has two explicit presentation modes for the existing inquiry-view slots and receives the draft and offer composable state/actions through a typed workspace contract. `App.vue` retains only composition: it wires the booking-draft state into the offer composable, provides the combined workspace, and preserves the inquiry view's open-draft event. The draft and offer composables remain the owners of their respective state, validation, authorization gates, API orchestration, idempotency and reset behavior. No API contracts or server-side commercial rules changed.


Booking inquiry and commercial configuration date/currency presentation now follows the active staff locale. Pure helpers in `features/booking-inquiries/presentation.ts` require explicit locale inputs; date formatting additionally requires an explicit timezone and localized empty-value label. The feature-owned `useInquiryPresentation.ts` composable bridges Vue I18n's active locale and the browser-resolved local timezone into those helpers. Booking inquiry, booking draft/offer, price-list, tax-profile, approval-policy and cancellation-policy views now use this shared formatter. Locale changes affect presentation only; stored timestamps, ISO currency codes, monetary values and commercial calculations are unchanged.


The booking inquiry and commercial booking workspaces now use feature-scoped `bookingInquiry` and `commercialBooking` translation namespaces in both English and Bosnian (`bs-BA`). Inquiry lifecycle enum values are mapped to localized labels for presentation while their API values remain unchanged. Booking draft, offer preparation, delivery reconciliation, approval and confirmation wording is translated at the view boundary; identifiers, policy codes, tax allocation tokens, currency codes, stored values and customer-entered content remain domain data. The locale catalogue remains the single source for visible workflow copy.


The public customer booking-offer page now uses the `publicOffer` English/Bosnian catalogue and provides an explicit language choice. Date and number formatting follow that selected locale. Customer-entered names/notes, organization-authored cancellation terms, currency codes, tax basis values and API/domain values remain unchanged.


Booking inquiry, draft and offer composables now receive the active locale translator from the application composition layer. Inquiry assignment/status/conversion/annotation confirmations and feedback, draft JSON/revision validation and notices, and offer preparation/issuance/email reconciliation/retry/approval/booking confirmation messages are localized through the `bookingInquiry` and `commercialBooking` catalogues. Workflow commands, domain enum values, API payloads, idempotency, immutable revision behavior and server-enforced availability/authorization remain unchanged. Server-originated API error messages are still displayed as returned; this change localizes client-owned workflow messages.

The four commercial-configuration workflow composables now receive the active locale translator from `App.vue`. Price-list, tax-profile, approval-policy and cancellation-policy client-owned validation errors, JSON parsing feedback, create/revision/publication confirmations and success notices use the `commercialConfiguration` namespace in both English and Bosnian (`bs-BA`). Dynamic revision/count values are interpolation parameters; domain codes, currency/tax values, statuses, identifiers, API payloads and server-originated errors remain unchanged. Static configuration-view copy is localized in the follow-up presentation slice.

The four commercial-configuration views now use the active Vue I18n locale for their headings, labels, descriptions, help text, placeholders, option labels, revision history and displayed status/tax/cancellation-mode values. The `priceView`, `taxView`, `approvalView` and `cancelView` namespaces are present in both English and Bosnian (`bs-BA`), with shared display-value labels. Stored status values, enum values, identifiers, codes, customer-authored terms, JSON examples and API payloads remain unchanged; only their presentation labels are localized. Together with the workflow-composable messages added immediately before this slice, the four configuration workspaces now have localized static copy and client-owned validation/confirmation/notice feedback.

The staff campaign-review and email-delivery workspaces now use feature-scoped Vue I18n catalogues in English and Bosnian (`bs-BA`). Campaign UI copy includes campaign review, authorization, delivery progress, audited reconciliation, separate retry warnings, privacy notes and display-only status labels; campaign timestamps use the selected locale. SMTP UI copy includes configuration fields, readiness/test states, write-only credential guidance, and the optional Resend callback setup. Their composables receive the same typed translator from the App composition boundary for validation, confirmation prompts and success/error feedback. Provider event identifiers, SMTP configuration values, campaign purpose/audience values, IDs, statuses in API models, and all request payloads remain unchanged.

The staff application shell and session composable now use the selected locale for shell accessibility/navigation labels, language selection, footer copy, session-expiry and permission-denied feedback, generic unexpected-error fallback, and sign-in/sign-out notices. The typed translator is injected from `App.vue`; server-provided API error details remain intact and are interpolated into the localized permission-denied prefix.

Staff API error presentation now maps the stable API problem `code` values (including authentication/session codes) to the active English or Bosnian (`bs-BA`) catalogue. The staff session's shared `showError` path uses this formatter, so booking, campaign and email-delivery workspaces receive localized known errors without duplicating mappings. The public booking-offer capability page uses the same formatter. Unknown/future codes retain the server-provided title and code as a fallback; HTTP status, request ID, server messages, authorization behavior and API response contracts are unchanged. The catalogue covers the API and session-auth error codes present in the current implementation.


A focused localization audit of the commercial booking workspace found remaining hardcoded presentation copy in draft-change and offer-preparation headings/actions, explanatory placeholders, offer reference labels, and the tax summary caption. These are now resolved through the existing `commercialBooking` English/Bosnian catalogue; existing shared keys are reused for delivery reconciliation and approval placeholders. JSON examples, ISO timestamp examples, currency codes and protocol identifiers remain literal technical examples. No workflow state, API payload, domain value or server behavior changes.


A staff-frontend residual-copy and accessibility audit found one remaining untranslated operational fallback in the booking inquiry list: the missing requested-date label. The view now uses the existing `bookingInquiry.dateNotSpecified` English/Bosnian catalogue entry. Other inspected staff views use translated accessible names for navigation/home controls, and their visible button/input labels provide accessible names; the public offer brand label is the product name. Required/email/URL/number constraints rely on native HTML constraint validation, whose browser-generated messages follow the browser locale rather than application copy, so no custom validity behavior was introduced. No API, form semantics, workflow or domain behavior changed.


## Customer locale persistence (PR #62)

Migration 000065 adds an organization-level `default_locale` (initially `en`) and a required `customer_locale` on booking inquiries. Existing inquiries inherit their organization's default locale. Public inquiry submission accepts an optional validated `customerLocale`; omission inherits the organization default. The database command preserves the existing idempotent submission function for compatibility and applies the explicit locale through a narrowly granted wrapper.

The capability-protected public offer projection exposes only the resolved locale alongside the existing customer-safe terms. The public offer page initializes its Vue I18n locale from that projection. The booking-offer email claim projection carries the same locale to the worker, which localizes its subject, body and currency formatting in English or Bosnian. Commercial terms, currency codes, timestamps, offer capabilities and workflow values are unchanged. Organization-default locale administration, customer preference across separate inquiries, reusable versioned email templates and staff-user locale persistence remain follow-up work.


### Locale preference administration

Migration 000066 adds an optional global `users.locale_preference` for `bs-BA` and `en`, with narrowly scoped `eventor_auth` column privileges. The authenticated staff principal exposes the user's saved preference and the active organization's default locale. On sign-in/refresh, the client resolves user preference → organization default → English. The language selector saves to the global user account.

The organization settings view reads the tenant default and whether the active membership has `organization.manage`. Changing the default uses a SECURITY DEFINER command that rechecks that permission, validates the supported locale, and records an audit event only when the value changes. It does not overwrite staff preferences or historical inquiry locales. The organization default is a customer-language fallback, not a forced staff UI locale.


## Public booking form locale experience

The customer-facing booking inquiry form is now available as a dedicated public Vue page at `/book/{organizationSlug}/{formCode}`, separate from the authenticated staff shell and the capability-protected offer page. It loads the safe published-form projection, initializes the interface language from the organization's persisted `default_locale`, and allows an explicit Bosnian (`bs-BA`) or English (`en`) selection. The selected locale is included in the idempotent public inquiry submission and is persisted by the existing migration 000065 locale-aware submission command.

Migration 000067 extends the safe public form projection with `defaultLocale`. The existing `locale` field continues to identify the language of vendor-authored labels/options in the immutable published form revision; it is not silently overwritten by the customer's interface choice. When those languages differ, the page identifies the authored-content language. The form renderer supports the existing v1 field types and delegates authoritative answer validation to the API against the exact published revision. Requester details and answers continue to use the existing encrypted submission path, rate limiting and idempotency controls.

The public page and customer-owned chrome are translated in English and Bosnian. Vendor-authored field labels, descriptions and option labels remain unchanged. Date-time fields require an ISO 8601 value with an explicit UTC offset, matching the existing API validation contract. Public booking form UI still requires browser-driven acceptance. Migration execution, API tests/type-check, staff-web tests/type-check and production build have since passed in the exact-head PR #76 integration workflow [#43493397499](https://github.com/TeraflopsBH/eventor/actions/runs/43493397499).


## Versioned multilingual booking-form content

Published booking-form schema v1 supports optional `contentTranslations`, keyed by the supported BCP 47 locales `bs-BA` and `en`. Each locale snapshot contains a translated form name and optional per-field label, description, help text, placeholder and option-label overrides. Stable field codes, option values, validation constraints and submitted answer keys remain language-neutral. Because the translation snapshot is part of the existing immutable `booking_form_revisions.field_schema`, publication and historical inquiry revision references preserve exactly the content that was published; no separate mutable translation table or migration is needed.

The API validates translation snapshots fail-closed: unsupported locales, unknown field codes, unknown option values, unsupported properties and invalid text bounds reject the published schema. The public inquiry form renders the selected locale's content while preserving the selected interface language and submitted customer locale. Missing individual translations fall back to the base revision language; the page tells the customer when any authored content remains in that language. Vendor-authored text is never machine-translated or silently inferred.

The staff-side form authoring/editor workflow is not yet exposed in the staff feature set. Migration 000068 now adds tenant-scoped, `booking.manage`-protected database commands to list forms, create a form and draft revision, save the latest draft, and publish it. Direct runtime access to form definition/revision tables is revoked; publication requires a non-empty field list and activates the existing immutable-revision guard. Every write records an audit event. The staff API now exposes tenant-scoped form listing, form creation, draft revision creation/editing and publication through authenticated, CSRF-protected routes. Mutations use the shared idempotency mechanism, and creation/draft updates reuse the public-form schema v1 validator, including strict `contentTranslations` checks. Invalid schemas are rejected before database commands run. The staff authoring UI, translation completeness review and locale previews remain follow-up slices. The privilege/schema smoke test and migration executed successfully in the exact-head PostgreSQL 18.6 integration workflow [#43493397499](https://github.com/TeraflopsBH/eventor/actions/runs/43493397499); API checks and staff-web tests/type-check/build also passed there. Browser-driven authoring acceptance remains outstanding.


## Booking form authoring workspace

The stacked staff-web authoring slice builds on the tenant-scoped booking-form commands and staff API. The modular Vue feature provides organization form listing/creation, successor draft creation, editing for every schema-v1 field type and its language-neutral constraints, stable field/option identifiers, Bosnian/English authored content, per-language completeness counts, and a customer-facing field/option preview. Draft saves and explicit publication use the authenticated API; published revisions remain immutable and edits require a successor draft. The UI deliberately keeps field validation authoritative on the API through the shared schema-v1 validator. The implementation remains in draft PR #68; staff-web tests, type-check and production build passed in the exact-head PR #76 integration workflow [#43493397499](https://github.com/TeraflopsBH/eventor/actions/runs/43493397499). Browser-driven authoring acceptance remains outstanding.


## Booking form authoring safeguards

The follow-up authoring slice adds deterministic field ordering controls and client-side draft validation aligned with the public schema-v1 validator: unique stable field codes, supported field types, type-specific constraint ranges, select option bounds/uniqueness, multi-select limits, and translation locale/content integrity. Renaming a field or option migrates its translation keys; base-language copy remains in the canonical schema fields, and translation reads no longer mutate the draft. Secondary-language completeness counts only customer-visible source content that actually needs translation. API validation remains authoritative.

A lightweight staff-web test harness now uses Node.js 22.16's built-in test runner and native TypeScript type stripping, avoiding a new test-framework dependency. The focused suite covers schema validation boundaries, field ordering, translation-key migration, base-language versus translated editing, read purity, completeness counts, and save/publication validation gates. Run it with `npm test` from `apps/staff-web`. The suite has since passed in the exact-head PR #76 integration workflow [#43493397499](https://github.com/TeraflopsBH/eventor/actions/runs/43493397499), alongside staff-web type-check and production build. Browser validation remains outstanding.

## Public booking-form workflow verification

The public booking page now delegates its locale-aware content resolution, per-field fallback detection, initial answer state, multi-select toggling and bounds checks, numeric normalization, and inquiry payload construction to a small pure TypeScript module. This keeps the browser page thin and makes the customer-facing workflow directly unit-testable. The locale selector also renders its own language labels independently of booking-field context.

The public-form unit suite covers translated form/field/option content and fallback, translation completeness warnings, checkbox/multi-select initialization and selection behavior, required/minimum/maximum choice bounds, number coercion, requester normalization and omission of blank optional contact details. It verifies that inquiry submission carries the exact `formRevisionId` from the loaded immutable public projection and the explicitly selected `customerLocale`, without synthesizing a latest revision. The API's existing integration coverage separately verifies retrieval of a published form, exact-revision lookup, stale-revision HTTP 409 behavior, answer validation before persistence, and encrypted inquiry storage.

These changes are in draft PR #71, stacked on PR #70. The public-form and staff-web regression suites, API tests, type-check and production build have since passed in the integrated PR #76 workflow [#43493397499](https://github.com/TeraflopsBH/eventor/actions/runs/43493397499). Browser-driven public-form submission and staff acceptance remain outstanding.

## Inquiry-to-draft source schema continuity

The inquiry detail and converted-draft workspace now share one answer-presentation helper. It interprets answer values using only the field schema returned for the inquiry's immutable source form revision. The converted-draft editor displays the original submitted answers as a read-only, human-readable section, including select/multi-select option labels, while the editable JSON remains available for staff-authorized successor revisions. Unknown legacy answer keys remain visible rather than being silently discarded.

The API integration test now asserts that the decrypted draft projection includes the exact source form revision ID, its original field codes/schema, and the decrypted submitted values. The database smoke test also asserts that the permission-checked initial draft projection joins and returns the original revision schema alongside the encrypted ECP1 snapshot. Existing conversion idempotency, source-inquiry immutability, and successor-revision lineage remain unchanged.

These changes are in draft PR #72, stacked on PR #71. Their database/API and staff-web regression coverage, type-check and production build have since passed in integrated PR #76 workflow [#43493397499](https://github.com/TeraflopsBH/eventor/actions/runs/43493397499). Browser-driven inquiry-to-draft acceptance remains outstanding.

## Schema-aware booking draft answer editor

Converted booking drafts now use the full field definitions from their pinned source form revision to render structured staff editing controls for text, textarea, email, phone, number, date, time, select, multi-select and checkbox answers. The original submitted answers remain visible as a read-only reference above the editor. Drafts without a source form schema retain the existing JSON editor fallback.

Before creating a successor revision, the staff-web composable validates required answers, text length limits, numeric bounds/integer constraints, checkbox acceptance, select option membership and multi-select bounds against the pinned schema. Numeric strings are normalized to numbers. Unknown historical answer keys are retained when known fields are normalized; the immutable source form revision ID/schema are not changed. The API remains authoritative and revision creation still uses the existing optimistic expected-revision check.

English and Bosnian validation messages were added. Focused tests cover schema validation and legacy-key preservation. These changes are in draft PR #73, stacked on PR #72. The schema-aware editor regression tests, staff-web type-check and production build have since passed in integrated PR #76 workflow [#43493397499](https://github.com/TeraflopsBH/eventor/actions/runs/43493397499). Browser-driven editing acceptance remains outstanding.


## Structured booking-draft allocation editor

The staff booking-draft editor now loads a permission-checked, tenant-scoped allocation catalogue alongside the draft. The catalogue exposes active spaces at active venues (including venue/name/code and configured capacity) and reservable resource types with the combined capacity of their active pools. The API contract is documented at GET /booking-drafts/{draftId}/allocation-options; the database projection requires the same booking.draft.read authorization as draft retrieval and returns no cross-organization inventory.

Space and resource JSON arrays are replaced with structured row controls. Staff can select active venue spaces and reservable resource types, choose a usage phase, set explicit-offset ISO 8601 intervals, optional expected attendance and positive resource quantities. Client validation checks catalogue membership, interval ordering/offsets, duplicate allocations, space capacity and active resource-pool capacity. These capacities are catalogue limits, not live availability: the existing server-side revision command and final reservation/booking confirmation remain authoritative for current availability and concurrency.

The allocation helper has focused Node test coverage for catalogue membership, timestamp validation, capacity bounds, duplicate rows and stored-line normalization. The endpoint, migration and frontend changes are in draft PR #74, stacked on PR #73. The API/database tests, migration execution, type-check and production build are covered by the successful exact-head PR #76 integration workflow [#43493397499](https://github.com/TeraflopsBH/eventor/actions/runs/43493397499). Browser-driven acceptance remains outstanding.


## Booking-draft allocation availability preview

Draft PR #75 adds a read-only availability preview on top of PR #74. The authenticated tenant-scoped endpoint calls a permission-checked database projection. Space intervals are compared with overlapping active holds, confirmed bookings and maintenance blocks; expired holds are excluded when their expiry is at or before the proposed interval. Resource quantities are aggregated by resource type and compared with estimated remaining capacity across active pools during the overall booking interval. Pool usage includes pooled and individually tracked resource reservations, with held reservations clipped at their expiry time.

The staff editor exposes an explicit Check availability action, displays per-space conflicts and per-resource available quantities, and marks results stale when the draft revision, overall dates or allocation rows change. If overall booking dates are missing or invalid, resource availability is reported as not checked rather than guessed. The preview is strictly advisory and read-only: it never places holds, and reservation commands/final booking confirmation remain authoritative.

API route tests assert tenant/member scoping and preview response handling. Migration execution, API tests, database regression fixtures, staff-web tests, type-check and production build have since passed in integrated PR #76 workflow [#43493397499](https://github.com/TeraflopsBH/eventor/actions/runs/43493397499). Browser-driven availability-preview acceptance remains outstanding. PR #75 is stacked on PR #74; no PRs were merged.


## Booking allocation alternatives

Draft PR #76 extends the read-only booking-draft availability preview with conflict-free alternatives from the originally selected space's venue. Alternatives must be active, belong to an active venue, have no overlapping confirmed booking/maintenance/active hold, and satisfy the line's requested capacity when configured. Staff explicitly apply a suggested space; this changes the allocation input and invalidates the previous preview, so another check is required.

Resource results now include a per-active-pool capacity breakdown for the overall booking interval, accounting for pooled and individually tracked reservations and expiring holds. The breakdown is informational: the current booking resource-line model identifies a resource type and quantity, not a specific pool, so the UI does not pretend to assign or reserve a pool. A future allocation-model change would be needed before staff can pin a pool explicitly.

The API request carries optional requested space capacity into alternative matching. English and Bosnian staff copy, route tests, OpenAPI and API/staff documentation were updated. The migration, API route tests, staff-web tests, type-check and production build are covered by the successful exact-head PR #76 integration workflow [#43493397499](https://github.com/TeraflopsBH/eventor/actions/runs/43493397499). Browser-driven acceptance remains outstanding. PR #76 is stacked on PR #75; no PRs were merged.

## Integration stabilization follow-up (2026-11-13)

GitHub Actions is running again on the public repository, so the full accumulated PR #72–76 stack has now been validated on the descendant integration branch rather than relying on static review. The CI workflow includes the staff-web regression suite, OpenAPI 3.1 validation/lint, API type-check/tests, and PostgreSQL 18.6 migration, RLS, tenant-isolation, concurrency, booking and notification checks.

Both Node projects now commit npm-generated lockfiles (apps/api/package-lock.json and apps/staff-web/package-lock.json). CI installs from those files using npm ci, so transitive dependency resolution is repeatable and a lockfile/package mismatch fails the build. Dependabot continues to monitor dependency updates.

A composable-level race was found while adding tests for the allocation availability preview: an earlier request could complete after the inputs changed or after a newer preview and overwrite the newer state. The composable now sequences preview requests, invalidates pending responses on input changes/editor reset, and only lets the latest request update result/error/busy state. Two regression tests cover input invalidation and out-of-order overlapping responses.

The prior `6da5aecd` validation record is historical. The latest PR #76 head `b2597e486a169e2de4773f669859ddbaa2add397` passed the complete PR-triggered integration workflow [#43493397499](https://github.com/TeraflopsBH/eventor/actions/runs/43493397499) and full-history Gitleaks [#43493397490](https://github.com/TeraflopsBH/eventor/actions/runs/43493397490). The PostgreSQL job completed its full configured regression sequence, including booking confirmation/resource-hold quantity, delegated task, identity-role and append-only-history checks; OpenAPI/API and staff-web checks also passed. PRs #26–76 remain open and draft; no PRs have been merged. Branch protection/rulesets remain unconfigured, so required-check enforcement is not active.

## Dependency audit remediation (2026-11-13)

A high-severity npm audit gate was added to CI for both Node projects. The first run exposed seven high-severity staff-web findings in Vue I18n, Vue and Vite, plus a high-severity Nodemailer advisory in the API. The affected direct dependencies were upgraded to Vue 3.5.45, Vue I18n 11.4.19, Vite 7.3.8 and Nodemailer 10.5.0; both committed lockfiles were regenerated from npm's resolver.

The refreshed API and staff-web dependency trees each report zero vulnerabilities at the configured high-severity threshold. The API test/build suite and staff-web 42-test regression suite, type-check and production build all passed during the lockfile refresh workflow. The Nodemailer 10 upgrade also required treating the accepted-recipient result as optional in the transport adapter; an empty accepted list remains a rejected test delivery.

The temporary one-shot lockfile-refresh workflow removed itself after committing the refreshed lockfiles. The normal integration CI must still pass on the final updated branch head before any merge consideration.


## Booking-offer email lifecycle acceptance gap — 2026-11-13

A focused review of migrations 000058, 000059 and 000065, the API notification worker/SMTP transport, and current database smoke coverage found no confirmed delivery state-machine defect. The implementation's lease, retry, uncertain-outcome and manual-reconciliation behavior is exercised by API tests with fake SMTP outcomes, but the PostgreSQL suite does not yet execute the full booking-offer delivery lifecycle through a real worker database login.

This is now tracked explicitly in [Issue #78](https://github.com/TeraflopsBH/eventor/issues/78). The critical test boundary is `session_user = eventor_worker`: using `SET ROLE eventor_worker` from a migrator connection does not prove the worker-login guard. Issue #78 defines deterministic database-backed acceptance for worker claims, lease expiry/concurrency, uncertain outcomes, staff reconciliation, bounded transient retries, permanent failures, one-time manual retry, idempotency, audit, tenant isolation, secret redaction and fixture cleanup. It is a test-coverage gap, not a confirmed production defect; external SMTP provider-sandbox acceptance remains separate and outstanding.


## Schema constraint matrix evidence reconciliation — 2026-11-13

The matrix was reconciled against the actual PostgreSQL test files and the CI workflow invocation list. Two previously unchecked scenarios were individually verified and marked complete:

- Peak simultaneous pooled-resource quantity across disjoint sub-interval holds intersecting one longer request is asserted in `tests/database/migration_smoke.sql`, which runs in the database integrity smoke step.
- A second overlapping reservation for the same individually tracked resource unit is rejected, while the original hold remains intact. The direct regression is in `tests/database/review_regressions.sql`, executed by the PostgreSQL workflow's PR review remediation regression step.

The second regression was added in commit `2e2587f6dd2f31d0b9d2dc868b6844c341369ebc`; the matrix updates are documentation-only. Exact-head integration and full-history secret scanning passed on `8ad9eba52263b5757b7413a5ebbfc2b9b48375d0`. No other unchecked scenario was marked complete merely because related behavior or a nearby test exists.


### Multi-space booking confirmation regression — 2026-11-13

Expanded `tests/database/booking_commercial_end_to_end_snapshot_smoke.sql` to use two distinct venue spaces at the same requested time. The fixture now asserts that confirmation with only one of the two required live holds is rejected without creating a booking or changing the valid hold; after the second exact hold is supplied, the accepted offer confirms and both space reservations are converted to confirmed booking occupancy. This is a test-only change; no production SQL or application behavior changed.

The regression passed in the exact-head PostgreSQL 18.6 integration workflow [#43529841040](https://github.com/TeraflopsBH/eventor/actions/runs/43529841040). OpenAPI/API and staff-web jobs also passed. Full-history Gitleaks passed in [#43529840899](https://github.com/TeraflopsBH/eventor/actions/runs/43529840899). The schema constraint matrix now records **78 verified assertions and 27 unchecked scenarios**. The expiry-worker/confirmation race and explicit independent-connection proof of hold-to-booking serialization remain unchecked; code review indicates row-level updates and the final conversion-count check make a concurrent expiry cause the confirmation transaction to roll back rather than commit a partial booking, but that reasoning is not a substitute for a dedicated concurrency regression.

The test commit and matrix/documentation commits were followed by a final documentation head `e0d30351ca8c524698dbd34ace870f16c5b92eb8`. Both required workflows passed on that exact head: [PostgreSQL/OpenAPI/API/staff-web integration #43529974210](https://github.com/TeraflopsBH/eventor/actions/runs/43529974210) and [full-history Gitleaks #43529974065](https://github.com/TeraflopsBH/eventor/actions/runs/43529974065). PR #76 remains open and draft. No PRs have been merged.


### Space reservation terminal-state reuse regression — 2026-11-14

Added a dedicated PostgreSQL lifecycle regression after the selected booking-reservation release test. It reuses the exact interval of a cancelled booking's released space reservation, adds a cancelled draft hold, and creates a valid future-dated draft hold that is allowed to expire naturally. The fixture waits for the deadline and invokes the real `eogp.expire_space_holds` command; the runtime test then inserts a new active hold over the same space/time interval. This proves that released, cancelled and worker-expired rows no longer block a new reservation.

The first fixture attempt intentionally exposed two correct database protections: a new hold cannot be inserted with a past expiry, and an active hold's expiry cannot be backdated by UPDATE. The final test preserves both protections by using a one-second future expiry and waiting for wall-clock expiry before invoking the worker command. No production SQL or application behavior changed.

New tests: `tests/database/booking_space_reuse_fixture_smoke.sql` and `tests/database/booking_space_reuse_runtime_smoke.sql`; CI invokes the owner fixture and runtime-role insertion as separate steps. The schema constraint matrix now records **80 verified assertions and 25 unchecked scenarios**. The remaining expiry/confirmation independent-connection serialization scenario is still unchecked; this regression does not claim to prove that race.

The code/test head `8b7eaeadce3395edb16b72a13f454b25fb0e8643` passed both exact-head PR workflows: [PostgreSQL/OpenAPI/API/staff-web integration #43532405231](https://github.com/TeraflopsBH/eventor/actions/runs/43532405231) and [full-history Gitleaks #43532405237](https://github.com/TeraflopsBH/eventor/actions/runs/43532405237). PR #76 remains open and draft; no PRs have been merged.

## Independent worker/runtime space-expiry race regression — 2026-11-14

Added a persistent test hold on an otherwise free venue space, then exercised expiry and confirmation through two genuinely separate database logins. The `eventor_worker` connection invokes `eogp.expire_space_holds` and deliberately keeps its transaction open after the hold row is updated. The independent `eventor_runtime` connection calls `eogp.confirm_booking_reservations`, waits on that row update, and continues only after the worker commits. The test asserts the runtime conversion reports zero confirmed space holds and observes the row in the committed `expired` state; it also asserts that the runtime call actually waited for the worker transaction.

This proves the worker-first ordering and row-level serialization for the expiry/low-level reservation-conversion boundary. It does **not** yet prove the confirmation-first ordering or exercise rollback of a newly created booking through the high-level `confirm_booking_from_offer` command after its earlier preflight. The broader continuous hold-to-booking protection under both race orderings remains unchecked. No production SQL or application behavior changed.

New files: `tests/database/booking_expiry_confirmation_race_fixture.sql` and `scripts/db/test_space_expiry_confirmation_race.sh`. CI runs the fixture as owner and the competing operations through the real `eventor_worker` and `eventor_runtime` logins. The schema constraint matrix now records **81 verified assertions and 24 unchecked scenarios**.

The exact PR #76 head `29ae4412c9de6f3b59ffdd5845fd5b014a5bafb7` passed the PostgreSQL 18.6 migrations/RLS/concurrency, OpenAPI 3.1, API, and staff-web integration workflow [#43535797883](https://github.com/TeraflopsBH/eventor/actions/runs/43535797883) and full-history Gitleaks [#43535797925](https://github.com/TeraflopsBH/eventor/actions/runs/43535797925). PR #76 remains open and draft; no PRs have been merged.

A follow-up tightened the shell regression to assert `session_user = 'eventor_worker'` explicitly before invoking expiry, in addition to the runtime-login assertion. The current exact code head `0fe85c3115b9fd07f1e8be71aceaf482a3cb51f4` passed PostgreSQL 18.6 migrations/RLS/concurrency and all configured OpenAPI/API/staff-web checks in [#43536068002](https://github.com/TeraflopsBH/eventor/actions/runs/43536068002), with full-history Gitleaks passing in [#43536068199](https://github.com/TeraflopsBH/eventor/actions/runs/43536068199). The race log confirms runtime waited 1,986 ms for the worker transaction, converted zero holds, and observed the committed `expired` state. This is the worker-first ordering only; confirmation-first and high-level booking rollback remain unproven.
## Concurrent space-overlap transaction regression — 2026-11-14

Added `scripts/db/test_space_overlap_concurrency.sh` to exercise the venue-space exclusion constraint through two independent `eventor_runtime` PostgreSQL logins. The first transaction inserts a live hold and keeps it uncommitted. The second transaction attempts the same space and half-open time interval, waits for the first transaction to commit, and must then fail with SQLSTATE `23P01`. The test verifies exactly one active hold remains and removes its test row through the owner/migrator cleanup path.

The exact CI log records a **1,993 ms wait** by the second runtime connection followed by the expected exclusion violation. This proves that concurrent overlapping space claims cannot both become active; it does not change production SQL. The schema constraint matrix now records **82 verified assertions and 23 unchecked scenarios**.

The exact code head `5b069ace028cacd24682dc6b9d36bdbcbd413547` passed PostgreSQL 18.6 migrations/RLS/concurrency, OpenAPI 3.1, API and staff-web checks in [#43537134477](https://github.com/TeraflopsBH/eventor/actions/runs/43537134477), with full-history Gitleaks passing in [#43537134460](https://github.com/TeraflopsBH/eventor/actions/runs/43537134460). PR #76 remains open and draft; no PRs have been merged.
## Schema-matrix evidence reconciliation: cross-venue building reference — 2026-11-14

Rechecked the unchecked schema matrix against the existing PostgreSQL smoke tests and found that the cross-venue building-reference case was already covered. `tests/database/migration_smoke.sql` creates two venues and one building for each, then attempts to create a space in Venue A that references Venue B's building; the test requires a foreign-key violation. The workflow runs this file in the `Run database integrity smoke tests` step. No new test or production code was needed.

The matrix now records **83 verified assertions and 22 unchecked scenarios**. This is evidence reconciliation only; it does not add new runtime behavior.

## Self-hosted systemd service templates — 2026-11-14

Added example systemd units for the API and notification worker under `deploy/systemd/`, with separate unprivileged service accounts, separate root-managed environment files, restart/shutdown policies, journal logging and filesystem/kernel hardening. The units resolve Node.js through the system service PATH and use the API/worker entry points defined by `apps/api/package.json`. Installation, release-symlink and environment-file permission guidance is included in `deploy/systemd/README.md`; the self-hosted deployment runbook now links to these templates.

Both unit definitions passed `systemd-analyze verify` in the available validation environment. This is syntax validation only: the environment did not contain the target Eventor release, service accounts, Node.js runtime or PostgreSQL endpoint, so no process-start, network, restart, graceful-shutdown or target-distribution test is claimed. The 120-second worker stop timeout must be checked against the configured maximum in-flight operation timeout. A tested reverse-proxy configuration, target-host validation, automated backups and restore/PITR drill remain outstanding. No production-readiness claim is made.

## Invitation-revision append-only regression — 2026-11-14

Added explicit owner-level mutation coverage to `tests/database/event_cancellation_postponement_smoke.sql`. Using a real invitation revision created by the test's existing fixture, the regression attempts both UPDATE and DELETE and requires the append-only trigger's SQLSTATE `55000` for each operation. The enclosing fixture transaction rolls back, so the regression leaves no persistent data. This closes the previously unchecked invitation-revision mutation case; no production SQL changed.

The schema constraint matrix now records **84 verified assertions and 21 unchecked scenarios**. The new assertion passed in the configured `Verify event cancellation and postponement after invitation delivery` PostgreSQL CI step.

Exact code/test head `7716a91e7f4391c35e163a112c50762969b4602a` passed PostgreSQL 18.6 migrations/RLS/concurrency, OpenAPI 3.1, API and staff-web checks in [#43537639673](https://github.com/TeraflopsBH/eventor/actions/runs/43537639673), with full-history Gitleaks passing in [#43537639689](https://github.com/TeraflopsBH/eventor/actions/runs/43537639689).

## Deployment acceptance preparation — 2026-11-14

Added a dedicated `systemd` CI job to run `systemd-analyze verify` against both service templates after preparing the referenced service identities, working directory, documentation path and environment files. This is repeatable unit-file validation, not target-host startup or operational validation.

Added `docs/operations/EXTERNAL_ACCEPTANCE_EVIDENCE.md` as the execution record for the remaining external gates: browser-driven multi-tenant business workflow acceptance, Resend/SMTP sandbox acceptance, migration upgrade rehearsal from a representative prior schema, backup/restore/PITR drill, and target-host/network acceptance. Linked it from the self-hosted deployment runbook.

No target host, isolated acceptance database, prior-schema snapshot, provider sandbox credentials/non-production sender, backup destination, encryption-key recovery arrangement, or approved RPO/RTO is currently recorded. These activities therefore remain deferred and production remains blocked. No production database, provider account or deployment host was accessed or changed. Do not infer a pass from CI.

## Tenant-scoped delivery credential replacement regressions — 2026-11-14

Extended `tests/database/organization_delivery_configuration_smoke.sql` to replace the SMTP credential envelope with distinct EDC1 payload bytes, then verify the SMTP test command receives the replacement envelope rather than the prior one. The test also attempts replacement for the same organization using an active membership from a different organization and requires SQLSTATE `42501`. The existing revision/audit assertions ensure the rejected cross-tenant call does not create an extra configuration revision.

Both credential replacement matrix items are now checked. The schema constraint matrix records **86 verified assertions and 19 unchecked scenarios**. No production SQL changed.

Exact code/test head `11bca61a059d324faf33af3dbbd1bdfc06c34858` passed the PostgreSQL 18.6 migration/RLS/concurrency, OpenAPI, API and staff-web workflow [#43538091780](https://github.com/TeraflopsBH/eventor/actions/runs/43538091780), with full-history Gitleaks [#43538091860](https://github.com/TeraflopsBH/eventor/actions/runs/43538091860).
## Schema-matrix evidence reconciliation: distinct resource-unit overlap — 2026-11-14

Reconciled the discrete-unit capacity item against `tests/database/review_regressions.sql`. The test reserves four different individually tracked units from the same pool for the same overlapping interval, verifies all four holds remain active, and rejects a fifth unit against the booking-line quantity limit. A separate assertion in the same file rejects an overlapping reservation on the same discrete unit. This proves concurrent occupancy across distinct units, not simultaneous database transaction scheduling; the matrix wording now makes that scope explicit.

The schema constraint matrix now records **87 verified assertions and 18 unchecked scenarios**. No production code changed.

## Staff RSVP response history — 2026-11-14

Added a permission-scoped organizer read projection and endpoint for complete append-only RSVP response history per event participation. The projection requires an active membership, trusted actor-context binding and event-scoped or organization-scoped `invitation.manage`; it returns response source, respondent kind, received/recorded timestamps, actor membership attribution, sequence and correction linkage/reason. Restricted note ciphertext is never returned. The organizer workspace can expand each participant's RSVP timeline and formats timestamps in the active staff locale.


The staff RSVP response-history slice at commit `e19449ffac52dfdc4b0a0d06deb9bc83c77a2ac3` passed both required PR workflows: [Contracts and PostgreSQL migrations #43641739115](https://github.com/TeraflopsBH/eventor/actions/runs/43641739115) and [Secret history scan #43641739117](https://github.com/TeraflopsBH/eventor/actions/runs/43641739117). Verification included OpenAPI 3.1 validation, PostgreSQL 18.6 full migration chain and RSVP history smoke assertions, staff-web type-check/production build, systemd unit validation and full-history secret scanning. PR #81 remains a draft and is not merged.


## Booking cancellation vertical — 2026-11-16

The current review stack is #120–#125:
- #120 staff cancellation request queue, submission and decisions.
- #121 external customer request/status capabilities.
- #122 pinned-policy preview, approved execution and atomic eligible-reservation release.
- #123 staff cancellation review workspace.
- #125 public customer request and status pages, including a separate 30-day status capability returned with successful submission.

The request capability is single-use. The status capability is read-only, contact/booking scoped, and stored as a hash; the raw token is returned only by the API. Public links carry tokens in URL fragments, remove them from browser history, and send them in headers. The public form does not rely on a staff session.

Commercial consequences remain manual until the policy JSON semantics and settlement rules are formally defined. Eventor preserves the confirmed price and pinned policy snapshots, but does not infer fees or initiate deposits, refunds, credits or payment movements. Customer `self_service` mode remains blocked from the request path until a dedicated atomic direct-execution workflow exists. Provider disruption notices/follow-ups and customer-facing email delivery remain outstanding.


## Cloud development checkpoint — 2026-11-16

Remote main matched `ff24d14ffe91c8d70c7f6f04d0907852b2b7394b`; initial branch `work` was clean. Local Node 24.22.1 validation: API 108 passed/2 skipped, staff web 48 passed, API and frontend builds passed. PostgreSQL 18.6 applied all 120 migrations ; the event-change command smoke failed at fixture setup because its referenced organization was absent (foreign-key violation), so runtime behavior remains unvalidated. Vite served the application HTML locally; this is not browser acceptance or full API startup validation. README and project baseline were refreshed. No feature implementation, commit, push or merge was performed.

GitHub REST/GraphQL access returned HTTP 403; PR #129 and latest Actions status remain independently unverified, and live issues #104/#112 could not be read. The cloud draft saves dependency/build instructions, startup guidance and api.github.com access. Review/save settings and publish; then retry GitHub access before reconciling issues. Next: read the complete design/contract for #104, implement an authorized event-administration vertical slice, and validate PostgreSQL authorization plus API/UI behavior. Keep both installation modes required and defer final VM acceptance.


### Follow-up environment verification — 2026-11-16

The network diagnosis is confirmed: the enforced runtime allowlist lacks `api.github.com`, while saved draft revision 3 includes it. The proxy rejects CONNECT before GitHub authentication; token access has not yet been tested. Activate the saved network configuration before retrying REST/GraphQL.

An isolated `eventor_validation` database in the existing development PostgreSQL container now contains the committed synthetic CI fixtures and all 120 migrations. Populated upgrades through 000074 and the 000077 forward-migration assertion passed. The repository upgrade script stopped because ADMIN_URL was absent; its forward assertion and remaining migration steps were then executed explicitly against eventor_validation, without resetting the original database. Event-change command authorization and cancellation/postponement SQL smoke tests passed as eventor_migrator; guest invitation capability smoke passed as eventor_runtime. The earlier missing-fixture failure is resolved. This is selected database validation, not the complete CI suite or final acceptance.


### Verified GitHub access and event administration follow-up — 2026-11-16

GitHub API access is now working in the newly published environment. PR #129 is merged at da421567f68fd93976582374bf1ad8b493549d02. Its post-merge runs 43934221982 and 43934221882 passed; latest main ff24d14 also passed contracts/PostgreSQL run 43936836187 and secret-history run 43936836236. This supersedes the earlier access limitation.

Live inspection discovered existing PR #132 (event administration core), so development continued there instead of duplicating it. Repairs remove the duplicate OpenAPI event collection path, align staff tab types, bind the database fixture tenant/actor, and add migration 000122 to revoke direct runtime event writes. Local contract validation, API tests (109 pass, 2 skip), staff tests (51 pass), production builds, and the event administration SQL test passed. Full updated-head CI and broader product review remain required before merging. Issue #104 remains open for session administration and the persistent Guest Registry. Issue #112 remains open for disruption notices, linked-event follow-up, amendment/postponement integration and final workflow acceptance. No final VM acceptance is claimed.


## Integration receipts — 2026-11-24

- PR #205 source-reference transfers merged as `5f757c887e604d1f1886884249f3a06405956cdb`. Post-merge contracts/PostgreSQL run `45362411313` and secret-history run `45362411321` passed. Migration 183 preserves reference encryption identity; the populated 182→183 rehearsal covers backfill and tenant isolation.
- PR #206 reviewed current-state restoration merged as `7f6bcdcc0fedec5944af6764465516201683ba3c`. Exact PR head `cf14dac2b4f4bbd2e90f9634551177e555c39b37` passed all five required checks and was CLEAN before squash merge. Post-merge contracts/PostgreSQL run `45404712081` and secret-history run `45404712074` passed. Migration 184 allows explicit return/keep choices for current transferred contacts/references, keeps removed references deleted, rejects stale or actor-mismatched reviews, rechecks current field permissions and records immutable private evidence. Both browsers passed; native checks passed before the final evidence-hash column addition, which final Docker/CI acceptance covered. ADR 0013 describes the correction boundary. The user-requested stop checkpoint was reconciled on resume.

- PR #207 bulk roster group changes merged as `789696636d5d70bae1af083075c244b7b4af359c`. Exact PR head `f2d36764826538a62103e3a0d84df7527f01a975` passed all five required checks and was CLEAN before squash merge. Post-merge contracts/PostgreSQL run `45406989186` and secret-history run `45406989335` passed. Migration 185 adds atomic 1–50 guest group add/remove with current authority/revision checks, existing role preservation, default member assignments and retired removal. Full app, native PostgreSQL, fresh Docker and both browsers passed locally; Redocly passed with 38 existing warnings.

- PR #208 competing-primary contact review merged as `edaf1beae965c02d72e2b0561dd9c7b68282cba1`. All five required checks passed on exact head `eb19e736f90abd8911cf858435a2452726021662`, CLEAN before squash. Post-merge contracts `45408864860` and secret-history `45408865143` passed. Explicit primary-flag correction uses the existing audited contact editor and fresh merge preview; cancellation and stale-consent protection passed in all three merge browser variants in both browsers.

- PR #209 language persistence/navigation fixes merged as `28cb7a09c5af3c0d6718baa8cf94afc5abc85616`. Required checks passed on exact head `7ff82ecc25affab24072a71b0ea26b0575bd2e57`, CLEAN before squash. Post-merge contracts `45419076733` and secret-history `45419076745` passed. Browser fixtures now expect revoked sections to disappear and account for current grants after shared fixture changes.
- PR #210 preview polish merged as `28f37fe5566e53e68476e686766f9e61ba3b274c`. Required checks passed on exact head `0a67cc5e2a1607cac3a908f2aaef8e59ab4112e7`, CLEAN before squash. Post-merge contracts `45421323539` and secret-history `45421323442` passed. Bosnian numeric 24-hour dates, generated reference codes, SMTP under Settings, preferred-name help and private Registry labels (migration 186, ADR 0014) passed full app, native/fresh Docker and both-browser acceptance. The source branch recorded its already-included squash baseline through a merge without rewriting published history.

## 2026-11-25 — RSVP settings and bulk roster-name restoration

- PR #214: checked head `d963ca982360da1c57dae2ee49c099d6110c6ae3`; contracts `45517205943`, secrets `45517205714`, all five required checks/CLEAN. Merged main `a12b65b8ee9b00ec2ea4ff169987c156cf21a63f`; post-merge contracts `45517906890` and secrets `45517906960` passed. Migration 189/ADR 0016 preserve issued invitation policy snapshots. An older delivery-history fixture's successor-policy insert was moved to owner setup after runtime direct policy writes were revoked; behavioral assertions remain runtime-scoped.
- PR #215: checked head `ced2093a277a28be447fbab9cea6da3f92dc01d5`; contracts `45518016047`, secrets `45518016037`, all five required checks/CLEAN. Merged main `f4fc051e29210855145bb748d60dd4dce823d999`; post-merge contracts `45518780190` and secrets `45518783619` passed. Migration 190 wraps existing per-row reset without rewriting Registry names or recorded event identities. Full application, fresh PostgreSQL and Chromium/Firefox acceptance passed locally.

## 2026-11-25 — Host bootstrap and development database retention

- PR #216: checked head `bf2093255549d74cc25ccd39dd5e9ae9727b397c`; contracts `45519272108` and secrets `45519274974`, all five required checks/CLEAN. Merged main `cb1d15831f4a9a51536a8e74c308f0249ad4fa6b`; post-merge contracts `45520048707` and secrets `45520048589` passed. Host-only account provisioning preserves the existing identity/privilege boundary; no HTTP route or schema migration was introduced.
- PR #217: checked head `ae2ae4e6729696c546afd18be9d9581d5c163fa3`; contracts `45520932614` and secrets `45520932562`, all five required checks/CLEAN. Merged main `25bb314ab3ca09c2c766bb593cd98dfa45fe47fc`; post-merge contracts `45521624367` and secrets `45521624406` passed. Isolated lifecycle acceptance verified a real backup restore and failed-backup refusal without touching the stopped user preview/default development database. The obsolete pre-wording-fix CI run was cancelled; the final exact head completed successfully.

### Verified integration — Registry classifications (#218), 2026-11-25

Checked head `9d39f214d021e352d5f75b3ba523b66afe4c4981` passed all five required checks with CLEAN merge state; PR contracts `45568313985` and secrets `45568313679` succeeded. Squash main `17e04c04bd11ee2099097c393dd990821faa9629` matches the checked tree. Post-merge contracts `45569418413` and secrets `45569418415` passed. Migration 191/ADR 0018 preserve reviewed disjoint classifications and guard both restoration paths. The user preview remains stopped.

### Verified integration — Registry relationships (#219), 2026-11-25

Checked head `d34d7121e4b1a114dfbb58970b2a09fe723c4739` passed all five required checks with CLEAN merge state; PR contracts `45574411482` and secrets `45574411315` succeeded. Squash main `b50da4a2fd5f82d71acb1b8c7d78fca87310c261` matches the checked tree. Post-merge contracts `45575310141` and secrets `45575309986` passed. Migration 192/ADR 0019 preserve reviewed active relationship direction/attribution and guard both restoration paths. The user preview remains stopped.

### Verified integration — Existing-account membership onboarding (#220), 2026-11-25

Checked head `76a7ff88dad20e1bbb4e1bcf70895215b5feb905` passed all five required checks with CLEAN merge state; PR contracts `45575664776` and secrets `45575664806` succeeded. Squash main `594468b7cee4294aa57faa46d72ac243c31ce5cb` matches the checked tree. Post-merge contracts `45576797145` and secrets `45576797109` passed. ADR 0020 defines explicit host provisioning without account/session/role changes. The user preview remains stopped.

### Verified integration — Registry classification filters (#221), 2026-11-25

Checked head `655c740891073b232f66edf5d1568b85b4f9ac0b` passed all five required checks with CLEAN merge state; PR contracts `45615199360` and secrets `45615198961` succeeded. Squash main `946410af4ef2e4a621954ca613cd6fd6b32b8d02` matches the checked tree. Post-merge contracts `45616192807` and secrets `45616192184` passed. The initial CI mobile failure was reproduced with richer booking grants and repaired by containing navigation overflow. Migration 193 retains retired-label filters and consistent exports. The user preview remains stopped.

### Verified integration — Contextual bilingual workspace headings (#222), 2026-11-25

Checked head `b99fbf6e7fa51244bccb32adcef4574d828ffb46` passed all five required checks with CLEAN merge state. Squash main `b6a3c94000fe26831f9997935fd0bcb9a07d33e3` matches the checked tree. Post-merge contracts `45617577494` and secrets `45617577661` passed. Headings/help follow the selected section in both languages; navigation, sessions and permissions retain their existing behavior. The user preview remains stopped.


## 2026-11-25 — Booking/event association foundation (#223)

Migration 194/ADR 0021 expose existing association commands under exact event and local booking/accepted partner-grant authority. Duplicate creation is serialized before audit, terminal meaning cannot be silently changed and cached retries recheck authority. Checked head `aded19004def37f11d78933bfa35b97c50b8fb26` passed all five checks/CLEAN; squash main `745b6d4b2b73a8f643f3aa9afc999485ed6c1df2` has the identical tree. Post-merge contracts `45620849659` and secret history `45620849359` passed. Full local application/fresh PostgreSQL migration, tenant, grant, retry and concurrency tests passed. Staff selectors and notification workflows were explicitly deferred to subsequent slices.


## 2026-11-25 — Events linked-booking selector (#224)

Migration 195 projects local reference labels only under current booking authority. Bilingual Events controls search permitted bookings and explicitly confirm associations; external/restricted references remain generic. Checked head `2d3603a44ab70a6d44bea1900bcad56233fe31bc` passed all five checks/CLEAN; squash main `fe5cec3df1a970c14eec609a80f15141d565e3ec` has the identical tree. Post-merge contracts `45623757322` and secrets `45623757442` passed. Full local application/fresh PostgreSQL/Chromium/Firefox tests and synthetic desktop/mobile inspection passed. Partner setup and lifecycle correction remain open.


## 2026-11-25 — Explicit local disruption inbox APIs (#225)

Migration 196/ADR 0022 reuse event-owned disruption receipts. Senders need exact booking/event management and an active local link; event managers read/acknowledge allowlisted published public facts without source access. Original snapshots, provenance and acknowledgement survive retries/concurrency; internal notes remain private. Checked head `b7b7df823049abb7affdbaeb129832c48389043d` passed all five checks/CLEAN; squash main `1d6a585bbe83a800ac90aeb0196fcd52ae1ec919` has the identical tree. Post-merge contracts `45625280596` and secrets `45625280632` passed. Full/fresh PostgreSQL/real API concurrency and revocation acceptance passed; partner delivery, email and resolution remain open.


## 2026-11-25 — Bilingual disruption inbox (#226)

Staff preview a public local source notice, confirm publication and acknowledge event-owned receipts. Event-only managers can acknowledge intentionally shared facts while source reads/publication remain denied. Source selection shows dates/summary text, summaries are escaped and denial clears private rows. Checked head `dc57cc615ccf0c5f72c9fa4f02a623a4362dbb93` passed all five checks/CLEAN; squash main `13f323190aceeb3d301632418b31035e167489e1` has the identical tree. Post-merge contracts `45626497026` and secrets `45626497096` passed. Full local application/Chromium/Firefox and synthetic desktop/mobile inspection passed; partner/email delivery and resolution remain open.


## 2026-11-25 — Attributed link ending (#227)

Migration 197 exposes the existing one-way association ending under exact event management, including after source-grant revocation. Previous receipts remain; new publication is blocked, and source booking/event/grant facts remain unchanged. Checked head `f76f429ff487d03149113fd528cfa262b0e78d93` passed all five checks/CLEAN; squash main `8c32544ab9714c9c8861fd1b945b765c1289d223` has the identical tree. Post-merge contracts `45628197700` and secrets `45628197752` passed. Full/fresh SQL/API concurrency and Chromium/Firefox cancelled/confirmed mobile ending acceptance passed.

## 2026-11-25 — Permissioned collaboration lifecycle APIs (#228)

Migration 198/ADR 0023 expose party-scoped list/detail and recipient acceptance/grantor revocation while revoking direct runtime reads. Current role/state/window/actor authority is checked on retries. The old proposed-revocation constraint failure was reproduced and fixed without fictitious acceptance. Checked head `52a6f826b952bb53cd7a42081171e95e3a483dff` passed all five checks/CLEAN; squash main `449ce2cb0ca2c22be8f711731dcf0fdcd5d4ab88` has the identical tree. Post-merge contracts `45631105545` and secrets `45631105546` passed. Full application/fresh PostgreSQL/real API and both acceptance-revocation race orders passed. Staff controls, new proposals/discovery and partner delivery were deferred to following slices.


## 2026-11-25 — Settings Partner access (#229)

Migration 199/ADR 0024 add captured immutable party names, reviewed fingerprint-bound acceptance and bilingual Settings controls. Names are published in each party's own tenant; legacy unknowns stay null and directory RLS remains unchanged. Interactive acceptance rechecks scope/configuration on first use and cached retry. Checked head `08b510740e630564dff339aa7e7b95a0707a9d6b` passed all five checks/CLEAN; squash main `f6039be2d630b7834fe19856660a051a17db2ec9` has the identical tree. Post-merge contracts `45671121922` and secrets `45671121975` passed. Full/fresh PostgreSQL, populated 198-to-199 upgrade, real API stale/retry, Chromium/Firefox and synthetic desktop/mobile inspection passed. New proposal/discovery and partner booking/notice controls remained follow-ups.

## Interrupted integration reconciled — 2026-12-01

- #230 (migration 200), checked head `bef6da065a76b086724999eba6504069ed550cd7`, merged `807378fc9e82fc1abe5a9590ea1b0218bc708ee5`; identical tree, all five checks/CLEAN. Post-merge contracts `45685329607` and secrets `45685329612` passed.
- #231 (migration 201), checked head `e800af88d0f87d93bc20e32f315ff8cacc688722`, merged `e69d1c9cf86e8c4e55c4ee03f7c291830383bb2c`; identical tree, all five checks/CLEAN. Post-merge contracts `45686861923` and secrets `45686861645` passed, rechecked on resumption. Full application/fresh upgrade/migration/RLS/concurrency/auth-role and real concurrent API proposal→review→accept→link passed locally before interruption; authority removal denies cached creation. Logs remain ignored under `booking-proposal-*`. No UI proposal creation was delivered by this API slice.
- Documentation #232–240 fast-forwarded clean main to `fbd8dfe7a40e701953ec9e36203473539e6d19b6`; contracts `46073827305` (four jobs) and secrets `46073827382` passed. ADR 0025/R1–R9 accepted as future design, not activated authority migration. Exact blueprint SHA-256 `e8ab359ce26203e3c86e11403086433172ec114420c00b33a520126bf850a2d8` retained. No owner preview or final VM was started.


## 2026-12-01 — verified dependency, documentation and partner proposal UI integrations

- #247 checked `080a33e25a93a793ad56de70dcaff7b7a443b1ad`, merged `94f53641372986050d3d72250fa548953e8b9b5e`, identical tree/all five exact-head checks. Post-merge [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46594871092) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46594871114) passed. Patched transitive cross-spawn dependency and stabilized fixed-date unit fixtures; no authority change.
- #246 checked `9fd930200012482b834c8be9b2b7080fdd37d30c`, merged `d1db05c0fc6fdd2759a5ff5d28b976810b6db9b9`, identical tree/all five exact-head checks. Post-merge [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46596207251) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46596207360) passed. Mutable documentation guidance, immutable archive/source/navigation checks and bounded PostgreSQL signing-key download retry. Approved source payloads remain unchanged.
- #248 checked `e6e0dc1ebb9cec3634e2ec4fa8be140961bea3bc`, merged `33ecf001dbf83fab1f0d290c8ed172585ad37800`, identical tree/all five exact-head checks. Post-merge [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46597569340) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46597569195) passed. Reviewed booking-link proposals, stable lost-response retry and explicit partner references, without directory or new authority. Full local/fresh PostgreSQL/Chromium/Firefox and mobile/Bosnian checks passed. No migration beyond 201.

Optional SMTP/HTTPS probes were skipped, not passed. Interactive owner preview remained off; no production installation acceptance was claimed.

## 2026-12-01 — source publication foundation #249

Checked `881525f2b0a2e9d1ee1c6ef6f5c04aed6f8a777c`, squash merged `100ba325f318adc31b43d146fb13f20c33384ad9` (migration 202), identical tree/all five required checks. Exact [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46602967849) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46602967845), then post-merge [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46657559871) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46657559826), passed. Explicit fixed public-notice grant and immutable safe publication commands; private-source RLS and linking-only grants unchanged. Fresh PostgreSQL 18.6/full SQL/auth-role and ten independent runtime publications passed with one row/audit, no private canary and revoked/raw-recipient denials. This is source-side foundation, without HTTP/UI or recipient consumption. Optional live probes skipped, not passed.

## 2026-12-01 — deliberate source-sharing API #250

Checked `feeba46ffeb1f0a9d5b55c5ab59bf65d193b0b70`, merged `399ce4a576f6959132d63a31bac29099994563d2` (migrations 203–204), identical tree/all five required checks. Exact [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46659552754) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46659552765), then post-merge [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46660973886) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46660973897), passed. Two source routes expose fixed notice-sharing proposals and explicit immutable safe publication. Current source/notice/grant guard protects cached replies. A real independent lock reproduced statement-start expiry bypass (201 after expiry), then verified post-lock wall-clock denial (403, zero publications). Published 202/203 migration bytes remain unchanged. Full local application/fresh PostgreSQL/upgrade/RLS/concurrency/auth-role/runtime tests and populated 202→203→204 history preservation passed. Optional probes skipped, not passed. Owner preview remained off; recipient/UI/release acceptance was not implied.

## 2026-12-01 — partner event receipt backend #251

Checked `e4b027e64753d216769d78a964a7b42126591716`, merged `f5328495a9cb851595470343af9605636f45f5b5` (migrations 205–206), identical tree/all five required checks. Exact [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46662669501) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46662670572) passed. Post-merge [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46664196388) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46664196459) passed. Selection/copy is exact-event scoped over safe explicitly published snapshots; no raw application-role or private source access. Ten runtime copies/one receipt/audit, alternate-grant provenance retention, event-only authority, independent link/notice grants, source withdrawal/end denial, retained historical read/ack, canonical HTTP retries/conflicts and unchanged booking/event facts passed locally and in CI. Full application 172 API tests passed/two skipped, fresh PostgreSQL 18.6/upgrade/RLS/concurrency/auth-role, populated 204→205→206 history preservation and source/recipient runtime/API tests passed. Staff publishing/copying controls and complete contended cross-party acceptance remain open; optional probes skipped, not passed; owner preview off.

## 2026-12-01 — reviewed notice-sharing proposals #252

Checked `1333c4f02b01a40c5f5c267422ff65efa90c5025`, merged `18e21775a159f44ff75470b5f6d132cb664e3bf5`, identical tree/all five required checks. Exact [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46665837267) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46665836908) passed. Post-merge [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46667429412) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46667429489) passed. Fixed reviewed link/notice kind uses the existing narrow source API, translated action labels and immutable retries. No schema or authority changes (206). Staff tests/type-check/build and real Chromium link/null-expiry plus Firefox notice/finite-expiry flows passed, including review without write, exact allowed action, committed lost-response retry, one grant, recipient acceptance and authorization cleanup. English desktop/Bosnian375px notice-review screenshots were captured and inspected, with escaped text/contained layout/DD.MM.YYYY HH:mm. Owner preview and acceptance services were off after the run; source publication/recipient-copy staff controls remain open.

## 2026-12-01 — core partner notice lifecycle coverage #253

Checked `fde663c17c8a8a5580e748bfae55c93ff7e7960a`, merged `934586811e3ccbcfc591e47f2955585160f94683`, identical tree/all five required checks. Exact [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46671403101) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46671403199), then post-merge [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46673101714) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46673101671), passed. Eight independent observed-lock cases cover publication/withdrawal, copy/withdrawal and copy/link-ending both orders, post-lock expiry and uncommitted source publication. Temporary event-role bindings are revoked in finally, preserving downstream browser workspace selection. The initial fixture leak was reproduced and corrected, with matrix plus following Chromium/Firefox flows passed. No application/schema/authority change beyond 206. Optional probes skipped; owner preview off.


## 2026-12-01 — reviewed partner notice staff controls #254

PR #254 checked `0f91a2e64c07a8e340654fa3d2d027069e209a66` with all five required checks passed and CLEAN merge state ([contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46736431547), [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46736431641)). Expected-head squash merged `fbcb28d6f2043a48ec887b703f4e6c4f18b6fa3f`; fast-forward main had the identical tested tree. Post-merge [all four contract/database jobs](https://github.com/TeraflopsBH/eventor/actions/runs/46738053764) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46738053659) passed. Schema 207 detail-only capability hint and explicit source/recipient reviewed controls retain existing mutation authority, privacy, provenance, stable retries, withdrawal behavior and separate acknowledgement. Full local application/database/upgrade/race/browser checks and English desktop/Bosnian mobile visual checks passed. Optional SMTP/HTTPS probes were skipped, not passed; no production acceptance or owner preview publication.


## 2026-12-01 — unknown-date organizer postponement #255

PR #255 checked `b364d81bfb326eb49d1a692fe94685dd1adea2e4` with all five required checks/CLEAN ([contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46739976744), [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46739976686)). Expected-head squash merged `45c438021ace6cc3aba5a4103f4c5ccd951cae2e`; main fast-forwarded with identical tested tree. Post-merge [all four contract/database jobs](https://github.com/TeraflopsBH/eventor/actions/runs/46741725352) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46741725365) passed. Schema 208 supports unknown-date postponement through existing separate commands, preserves schedules/RSVP/late delivery outcomes and excludes rejected future proposals from the effective original schedule. Full local application, fresh PostgreSQL and populated 207→208 digest checks passed. Optional SMTP/HTTPS skipped, not passed; preview off and no production acceptance.


## 2026-12-01 — reviewed organizer response planning #256

PR #256 checked `0e7b879143db0999ab7835e4e69eea8b047cef78` with all five required checks/CLEAN ([contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46750817146), [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46750816834)). Expected-head squash merged `3cd423ce70ef156bec2619453b82cec728b683b1`; main fast-forwarded with identical tested tree. Post-merge [all four contract/database jobs](https://github.com/TeraflopsBH/eventor/actions/runs/46752813492) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46752813311) passed. Schema 209 records immutable intended responses and preserves observed legacy state, independently from first acknowledgement/effective event changes. Full local app (175 API passed, two skipped), fresh PostgreSQL, populated 208→209 preservation, observed plan/ack/history races/expiry, current-authority API retries and new/existing Chromium/Firefox controls passed. EN desktop/BS mobile reviews/history inspected. SMTP/HTTPS skipped, not passed; preview off and no production acceptance.


## 2026-12-02 — Verified event-change review foundation #257

PR [#257](https://github.com/TeraflopsBH/eventor/pull/257) tested `86fcfac92d7f102fc72101f484021ee42ccf4991` passed all five required exact-head checks ([contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46755200033), [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46755200036)) and CLEAN mergeability. Expected-head squash `b3c833435bf9ad8c39d838a6ae358f53835c5883` has the identical tested tree. Post-merge [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46758314361) (all four jobs) and [secret history](https://github.com/TeraflopsBH/eventor/actions/runs/46758314161) passed at that SHA. Schema 210, ADR 0029. Local full application checks: 177 API tests passed, two skipped; staff tests/build, OpenAPI/docs, fresh PostgreSQL 18.6 upgrades/full migration/RLS/auth-role, observed submission/approval/execution expiry for cancellation/postponement and request/decision reads, actual database API reads/revocation, populated 209→210 history digests. Optional SMTP/HTTPS skipped, not passed. Owner preview off; no terminal disruption resolution, PAC activation or production/VM acceptance.


## 2026-12-02 — Reviewed event-change controls #258 integration

PR [#258](https://github.com/TeraflopsBH/eventor/pull/258) exact head `66c70abab23f051e5eed371c9dbf774060a4b0f2` passed all five required checks ([contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46839289666), [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46839289404)) and CLEAN mergeability. Expected-head squash `751e9658a56212ee41e689e0005a12d2bb2be1c4` has the identical tested tree. Post-merge [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46840959716) (all four jobs) and [secret history](https://github.com/TeraflopsBH/eventor/actions/runs/46840959784) passed at the merged SHA. Schema 211/ADR 0030; 181 local API tests passed, two skipped, staff/OpenAPI/docs, fresh/upgrade/full PostgreSQL/RLS/auth, SQL privacy/history/clock-boundary rollback/date-only guards, observed post-lock expiry and both withdrawal/execution races, real API retries/revocation, populated 210→211 preservation and Chromium/Firefox controls/neighbor flows. Initial exact run failed test locale isolation after the preceding browser left its shared account in Bosnian; explicit test preference fixed it and both engines passed the full same sequence. No application locale behavior or migration was rewritten. Optional external probes skipped; owner preview off, no PAC/final VM acceptance.


## 2026-12-02 — Superseded notice and event-change handoff detail

Historical active-state detail moved here to keep the current handoff concise. Its dated pending/check wording is superseded by newer integration receipts above and the active project state.

Under #104/#112, source managers propose fixed booking-link or public-notice scopes with both current collaboration management and organization/exact-booking management. Recipient, purpose and validity are explicit; recipient review/acceptance remains separate. Shared party names are immutable and acceptance uses a reviewed fingerprint. No directory or new managed role permission is introduced. Settings Partner access supports both reviewed proposals, with unchanged kind/body/key across uncertain retries.

Source publication is deliberate: the accepted exact notice grant authorizes only an immutable allowlisted snapshot. Private source-notice RLS remains closed. Recipient event managers select published notices only for active exact booking associations and explicitly copy one into their own inbox. Selection deduplicates source notices and excludes existing receipts before pagination. Original snapshot/grant provenance is retained on duplicates or alternate grants. Source withdrawal/link ending blocks new use, while historical receipt read/ack remains under current event authority. Acknowledgement does not resolve a disruption or accept a booking/event change.

The staff-controls extension adds source notice selection/review/publication inside owned grant details and partner selection/review/receipt inside the event inbox. Migration 207 adds a detail-only `canPublishBookingNotice` hint using existing permission checks over authorization inventory, without reading provider source records. GET hints never authorize mutation; all commands/cached replies still recheck current rights, grant validity and association. Review creates no write; uncertain retries keep their immutable body/key. Stale choices clear without erasing authorized historical receipts; authorization denial clears protected views. Late replies after unmount are ignored. Source recording, grant acceptance, publication, receipt, acknowledgement and resolution remain separate; no email or automatic booking/event decision follows.

Full application checks passed locally (172 API tests, two skipped; staff tests/build and both OpenAPI validators). Fresh PostgreSQL 18.6/upgrade/full migration/RLS/concurrency/auth-role and source/recipient API/race checks passed. Populated 206→207 rehearsal preserved grants, notices/publications, receipts, events and audits. Real Chromium/Firefox checks passed both controls, no write on review, committed-lost-response retries, safe wire/text projection, event-only recipient authority, stale-grant rejection, retained acknowledgement after withdrawal and denied-view cleanup; existing Partner access/local-inbox browser flows also passed. English desktop/Bosnian mobile reviews were captured and inspected. PR #254 exact-head and post-merge integration passed as recorded above.

Core contention coverage verifies publication/withdrawal, copy/withdrawal and copy/link-ending in both orders, post-lock expiry and uncommitted-publication denial. Each success retains one safe publication/receipt/audit; each denial leaves no partial effect. Test-only role bindings are revoked in a finally block to preserve later browser workspace selection. This is concurrency evidence, not complete lifecycle or production acceptance.

The integrated #112 extension supports postponement with replacement date unknown through existing organizer change-request/approval/execution commands (migration 208, ADR 0027). Submission creates no schedule or effective decision. Execution retains historical answers/schedules, revokes older invitation credentials and suppresses ordinary sends; an older replacement cannot reopen RSVP after a later indefinite postponement. Rescheduling still requires a complete replacement. Full application checks (172 API tests passed, two skipped), fresh PostgreSQL 18.6 upgrade/migration/RLS/concurrency/auth-role checks, and populated 207→208 history-digest rehearsal passed locally and exact-head/post-merge integration passed as recorded above. No staff change-review controls, terminal disruption resolution or provider amendment is claimed.

Integrated: explicit organizer response planning (migration 209, ADR 0028). Reuses event-owned receipts with an expected revision and immutable plan/actor/time history. Planning does not acknowledge or execute the selected event/booking action. Explicit acknowledgement remains available after planning starts and preserves progress. Event-scoped history/commands check current rights before lookup, after receipt locking and on cached retries; source withdrawal retains authorized event history. Reviewed bilingual staff controls preserve the captured revision/body/key across uncertain replies, clear stale reviews and protected data on denial, and ignore late replies after teardown. Full local application checks passed (175 API tests passed, two skipped), along with fresh PostgreSQL 18.6 upgrade/migration/RLS/auth-role, contended plans/acknowledgement and plan/ack/history post-lock expiry, real database API retries/revocation, and populated 208→209 history-digest preservation. Chromium/Firefox passed new controls and existing local/partner notice flows; English desktop/Bosnian mobile history and confirmation reviews were visually inspected. Exact-head/post-merge integration passed as recorded above; no terminal resolution is claimed.

Integrated: the event-change review foundation (migration 210, ADR 0029): safe bounded organizer request/decision read context and existing-command authority rechecked after the event lock. An exact-event submission-after-expiry failure was reproduced with a rolled-back synthetic request before the correction. New reads separate public facts/proposed schedules from executed evidence and exclude internal reasons, approval explanations, generic venue JSON and member/guest data. Action hints do not expand command rights. Full local application checks passed (177 API tests passed, two skipped), with fresh PostgreSQL 18.6 upgrades/full migration/RLS, extended command/history scope/privacy/pagination tests and real database API reads/revocation. Observed lock tests cover expiry for cancellation/postponement submission, approval, execution and request/decision reads, followed by current-authority success. Populated 209→210 retained compared event, decision, schedule, guest, plan, audit/outbox and authorization-history digests. Exact-head and post-merge integration passed as recorded above; no terminal resolution is claimed.

Integrated slice: reviewed event-change controls (migration 211, ADR 0030). Adds scoped private explanation reads, encrypted append-only withdrawal by the original requester with current initiation rights or a current kind-specific approver, and actor-bound effect review/transactional execution through existing commands. Withdrawal retains approvals and never reverses an executed change. Date-only replacements retain venue information; changed locations and ambiguous legacy original schedules remain blocked in the reviewed path. Explicit campaign preparation remains separate from confirmation/delivery and broader audience/template preview acceptance. Bilingual controls freeze captured bodies/keys, recover uncertain replies, reject stale reviews and clear protected data on denial. Full application checks passed locally (181 API tests passed, two skipped), fresh PostgreSQL 18.6 upgrades/full migration/RLS/auth-role, extended SQL privacy/history/date-only/clock-boundary rollback, five observed post-lock expiry cases, both withdrawal/execution contention orders, real API encryption/retry/revocation and populated 210→211 preservation over sixteen tables/three tenants. Chromium/Firefox passed core actions, known/unknown-date proposals, separate approval/rejection/execution, committed-lost-response retry, stale effect review, read-only privacy, Bosnian date/mobile and denial cleanup. Private-detail heading focus and return-to-trigger passed in both browsers; English desktop and Bosnian mobile reviews were visually inspected. Exact-head integration passed; post-merge contracts remain pending as recorded above. No full #112 acceptance is claimed.


## 2026-12-02 — Event response completion #259 integration

PR [#259](https://github.com/TeraflopsBH/eventor/pull/259) exact `705a4fa576a95ee6b4146be660453d205b35aba3` passed all five required checks ([contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46842910200), [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46842910036)) and CLEAN mergeability. Expected-head squash `b50113a6012dc8efbc52ae3138e64e2ec72e911f` has the identical tested tree. Post-merge [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46844715439) (all four jobs) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46844715473) passed at the merged SHA. Schema 212/ADR 0031. Local full app: 183 API tests passed, two skipped; staff/OpenAPI/docs; fresh/upgrade/full PostgreSQL/RLS/auth, SQL evidence/privacy/immutability/stale/legacy, four observed lock-expiry cases, competing completion/plan/acknowledgement and duplicate proof, real API retries/revocation, populated 211→212 preservation (21 tables/three tenants), new and neighboring Chromium/Firefox controls. Synthetic desktop/mobile reviews are linked in the PR. No full #112/PAC/production acceptance; owner preview remains off.


## 2026-12-02 — Booking reservation security #260 verified

PR [#260](https://github.com/TeraflopsBH/eventor/pull/260) tested `a4cca59fd030190e068c9f64fc287f192123dc29` passed all five required exact-head checks ([contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46848324230), [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46848324184)) and CLEAN mergeability. Expected-head squash `43e2a07833d2aa1638e02d78d4917b3e541a36a3` has the identical tested tree. Post-merge [contracts](https://github.com/TeraflopsBH/eventor/actions/runs/46851530422) (all four jobs) and [secrets](https://github.com/TeraflopsBH/eventor/actions/runs/46851530426) passed at the merged SHA. Schema 213/ADR 0032. Both old expiry failures were reproduced and rolled back; four observed lock-expiry regressions, current-authority rehearsals, canonical committed confirmation/selected release, fresh/full PostgreSQL/RLS/auth, full application checks (183 API passed, two skipped; staff/OpenAPI/docs) and populated 212→213 data/signature/security/ACL preservation over 169 scoped tables/four tenants passed. No amendment/PAC/production acceptance or optional external probe pass is claimed.

## 2026-12-02 — reviewed booking date-request local receipt

Migration 214/ADR 0033 adds immutable request-only source/target history, authenticated encrypted explanations, current exact-booking/organization management and actor-bound advisory availability review. The Booking changes tab separates this existing booking-owned scope from organization cancellation-policy administration. No original confirmation/reservation, commercial approval/customer decision, effective amendment, event or notification is changed. Current commercial evidence versioning remains future work.

Local full checks passed: API186 passed/two optional skipped; staff60 passed plus production build; OpenAPI repository/semantic validators and docs integrity. Final fresh PostgreSQL18.6 historical populated rehearsals/full migration/RLS/auth checks, SQL immutable/stale-real-source-label/interval/capacity/privacy/source-preservation regressions and four observed permission-expiry waits (context/preview/record behind booking locks; record behind deferred source-snapshot FK locking) passed. Restored-authority commands succeeded in rollback rehearsals. Real API committed encrypted detail, one exact cached command, unchanged source and cached/read denial after revocation. The populated213→214 rehearsal compared169 pre-existing scoped tables/four tenants plus reservation function signatures/security/ACLs: all677 snapshot lines unchanged.

Chromium/Firefox passed booking-only navigation, no write on review, captured lost-response body/key retry, private detail/edit/read focus, stale reload, Bosnian dates/mobile fit, denied protected-state cleanup and late-reply teardown. The production-build runner passed in both browsers. Existing provider notice recording/history/idempotency passed through the new navigation in both browsers. Desktop/mobile synthetic captures were inspected and retained under development/screenshots/booking-date-change. Final isolated services were stopped; owner preview remained off. Exact-head integration receipts are recorded separately after observed CI.

Initial PR #261 head `7b98e2b754aef97cb00e3bdbdd660e71b9813db8` passed four required checks but database CI [46901986158](https://github.com/TeraflopsBH/eventor/actions/runs/46901986158) stopped in the existing collaboration browser: its exact-booking sender now legitimately starts in Booking changes, while the test assumed Settings. The regression now opens Settings explicitly before Partner access. The complete collaboration flow passed locally in Chromium/Firefox after that test-only correction; full exact-head CI must pass on the successor head before merge.

## 2026-12-02 — commercial confirmation authority local receipt

The amendment impact review reproduced expired-grant existing-booking disclosure behind four observed draft/offer/revision/booking locks using an isolated commercially accepted/approved source; all retry effects were rolled back. Migration215/ADR0034 preserves the owning organization-scoped commercial predicate, signature/ACLs and all original business text, adding only saved lookup/current-authority checks at those four locks and after fresh effects/audit before return. No permission or policy changes.

Seven native cases passed: first confirmation behind draft/offer/revision locks and replay behind those plus the booking lock. Each observed the specific blocking owner PID, expired only its synthetic organization grant, required42501 and unchanged draft/offer/revision/booking/snapshot/contact/status/line/reservation/actor-audit projections, then restored authority and verified exact fresh2space/3resource conversions or original replay in rollback rehearsals. The source fixture reuses the complete owning commercial acceptance/approval setup with unique synthetic actors/codes. Final freshPG18.6/historical upgrade/full migration/RLS/auth and complete ordinary commercial/cancellation SQL regressions passed. Populated214→215 compared171scopedtables/fourtenants, commercial signature/security/ACL metadata and every other function body: all686snapshotlines unchanged. Docs/diff checks passed. Parent#261 and this correction still need their own observed integration receipts; optional/production acceptance is not inferred.

PR #261 exact head `509272bda84d677f6f896b8ca2ba087903c98cf9` passed all five required checks ([contracts46905517045](https://github.com/TeraflopsBH/eventor/actions/runs/46905517045), [secrets46905517022](https://github.com/TeraflopsBH/eventor/actions/runs/46905517022)) with CLEAN merge state. Expected-head squash merged as `c1c8114159ece1ffd81c47c6c65eb4cd1ebf78e8`; fetched main exactly matched the tested tree. Post-merge [contracts46908138737](https://github.com/TeraflopsBH/eventor/actions/runs/46908138737) and [secrets46908138964](https://github.com/TeraflopsBH/eventor/actions/runs/46908138964) are tracked independently; no success inferred at receipt creation. The unpublished215 child was rebased onto that main with an identical tested tree before receipt-only updates.

PR #261 post-merge verification completed: contracts46908138737 reported all four jobs successful at `c1c8114159ece1ffd81c47c6c65eb4cd1ebf78e8`; secret history46908138964 also succeeded at that SHA. Together with exact-head all-five/CLEAN and tested/merged tree equality, schema214 is fully verified. Optional live SMTP/HTTPS acceptance remains unverified.

PR #262 exact head `a7d80ea0ee696dff2d70a3740243199bc600af1d` passed all five required checks ([contracts46908433575](https://github.com/TeraflopsBH/eventor/actions/runs/46908433575), [secrets46908433736](https://github.com/TeraflopsBH/eventor/actions/runs/46908433736)) with CLEAN merge state. Expected-head squash merged as `040c5bc9fcbde770dd149979a9b56d1e8ef999ed`; fetched main exactly matched the tested tree. Post-merge [contracts46910916236](https://github.com/TeraflopsBH/eventor/actions/runs/46910916236) completed all four jobs successfully at that SHA; [secrets46910916341](https://github.com/TeraflopsBH/eventor/actions/runs/46910916341) also succeeded there. Schema215 is fully verified. The unpublished provider-notice delivery branch was rebased onto this main while retaining its uncommitted draft. No owner preview or real SMTP was activated.


## 2026-12-02 — reviewed provider notice email backend local receipt

Migration216/ADR0035 adds a distinct reviewed selected-contact informational notice purpose to the existing worker/SMTP transport, with no mandatory recipient policy, new managed grants, guest/event authority or booking amendment. Five typed tables retain forced-owner-RLS jobs, append-only attempts/results/private reconciliations and a worker-only tenant index. Frozen ciphertext/public notice facts, locale/renderer1, sender revision and numbered failed replacement chains preserve the exact review. Staff commands require current organization/exact-booking management, actor fingerprints and post-wait/final authority. HTTP exposes explicit allowlists and purpose-audited decryption, rejects arbitrary recipient/message/settings inputs, and reauthorizes original cached command receipts. Current transport history remains separate from cached creation. Shared SDK types are ready; staff controls remain a successive required slice.

Full application checks passed:194 API tests/two optional external probes skipped,60 staff tests/build, both OpenAPI validators and docs integrity. Fresh PostgreSQL18.6 historical upgrades/full migration/RLS/auth tests passed. Populated215→216 preservation matched all685snapshot lines over171 existing scoped tables/four tenants plus all existing function bodies/signatures/security/ACLs. Native tests used real API/worker/database roles and fake SMTP only: exact rendered message, scoped private reads, one cached dispatch, definite retry, simulated lease expiry/attempt fencing, immutable uncertainty/reconciliation/replacement history, cohort contention, stale changed sender/recipient reviews, pre-dispatch configuration/recipient blocking and denied revoked cached/read access. Nine naturally observed2-second grant-expiry waits denied42501 with unchanged job/index/reconciliation/audit facts; restored-authority rehearsals succeeded and rolled back. A concurrent completion/new queue blocked on the actual tenant-index advisory lock preserved discoverable pending work. SMTP head identity/time was restored; only synthetic fixture jobs were cleaned up. No live SMTP, owner preview, PAC/production/Phase9 or complete#112 acceptance. Exact-head/post-merge receipts follow only after observed checks.


Initial #263 head `3a90c71bf26edf95795e3b607cd692968f27b061` passed four required checks but contracts run46927410943 failed the global queue-directory security inventory: the new deliberately global worker tenant index was absent from its explicit list. The test now includes that exact index in both inventory/privilege checks and requires worker SELECT while denying runtime/auth/PUBLIC and worker writes. Earlier local full migration checks did not execute this separate auth-role test; its initial local receipt overstated that check. The separate auth-role check and successor exact-head CI must pass before integration. No migration, runtime privilege or RLS policy was weakened.


## 2026-12-02 — reviewed provider notice email staff-control local receipt

The Booking changes notice history now offers explicit existing-contact and message-language selection, configured public sender/destination and exact plain-text review before queueing. The captured message language remains independent of interface-language changes. Metadata history and separately audited private message/attempt/verification evidence distinguish submission from actual inbox delivery. Unknown submission requires a reviewed verified sent/not-sent outcome and internal explanation; a definite failure can receive a separately reviewed immutable successor. No new schema, managed grant or client authorization rule. Date/email children share an active-child busy gate; only the matching child completion clears it. Parent denial clears protected bookings/notices/drafts and all children; late replies are fenced on context change/unmount.

Staff60 tests/production build passed. Chromium/Firefox passed development and production-build acceptance: explicit choices/no queue on preview, exact message retention through interface-language changes, review/edit/detail focus, committed-lost queue and reconciliation replies with identical body/key and one effect, private retained explanation, failed replacement revision2 with original history intact, sibling/date/parent busy gates, stale reset, Bosnian dates/375px fit, denial cleanup and late teardown. The final production run also exercised unavailable-preview contract rendering with a controlled browser response; actual disabled/changed SMTP and recipient backend rejection was verified separately by native acceptance. Existing date-change and provider notice recording/history browser flows passed in both engines with their owning synthetic fixtures. [English desktop and Bosnian mobile captures](development/screenshots/booking-notice-email/README.md) were inspected; all data is synthetic. The new opt-in fixture and production runner are wired into existing database CI after backend acceptance. No actual SMTP transport/worker daemon or owner preview was started; isolated acceptance services exited. Integration CI/merge receipts remain pending.


The final notice-control production-browser rehearsal also verifies that an unavailable contact-decryption response is translated into Bosnian without leaking the English fallback. All four new notice API error codes have EN/BS catalogue entries; the shared private-explanation message now covers both booking and event use. Staff60 tests/build and Chromium/Firefox passed again after the translation change. Parent backend head878 passed normal exact-head contracts46947171505 and secrets46947171433 (all five/CLEAN), but main advanced with license-onlya2a6f77. Backend branch377 preserves that owner change through an ordinary merge and requires its own exact-head checks; the unpublished UI child was rebased with only LICENSE added to its previous tested tree. No schema216 modification or early merge was made.


PR263/schema216 exact head377603910d5f09bb7d6fd9fb5f2d11cd41c9fb99 passed all five checks/CLEAN (contracts46950403418, secrets46950801244), preserving the concurrent license-only main change. Expected-head squashc9c1e1d0e624e20ad7fd5be4ca480cd7744a2938 exactly matched the tested tree. The unpublished staff child was rebased with an identical tested tree. Postmerge secrets46953217954 passed; contracts46953217938 initially failed the pre-existing completion browser assertion saved!=null. Its Retry label appears immediately when an attempt starts, before the intercepted first POST commits, so waiting for that label could race the subsequent evidence GET. The regression now deliberately holds the first request, proves Retry is visible but disabled and completion is still null, then releases it and waits for the actual uncertain-reply alert before inspecting committed evidence/retrying. Chromium/Firefox passed this deterministic case and the full owning completion flow locally. No application behavior changed. The original postmerge failed job was retried on c9; all five postmerge passes remain required before the verified baseline advances.


PR263 post-merge verification completed: contracts46953217938 attempt2 reported all four jobs successful at `c9c1e1d0e624e20ad7fd5be4ca480cd7744a2938`; secrets46953217954 also succeeded there. Together with exact-head all-five/CLEAN and tested/merged tree equality, schema216 backend integration is fully verified. The original completion timing-race failure remains recorded above; the deterministic fix passed locally in both engines and is included in the successor staff PR. Optional live SMTP/HTTPS probes remain skipped, not accepted. The unpublished future217 initial-source ledger draft compiled/backfilled/read only inside a rollback transaction and was confirmed absent afterward; it is not part of this staff slice or the verified216 runtime.


Initial staff PR264 head1c402257eb2a506c75b7503673fa071ecd60bf80 passed four required checks but database run46959296330 stopped at the new email-browser denial assertion (five selects still present). The test had waited on any descendant alert, so the earlier stale sibling alert could satisfy it before the denied reload returned. The corrected case deliberately holds the403 response, proves that the old child alert exists while the direct parent alert is absent, then releases the denial and waits for the direct parent alert before requiring all protected controls to disappear. Chromium/Firefox production acceptance passed this deterministic sequence; full application checks passed again (194 API/two optional skipped, staff60/build, OpenAPI). No product code changed. Successor exact-head checks remain required before merge.


# Verified integration264 — 2026-12-02
PR https://github.com/TeraflopsBH/eventor/pull/264
Exact head b7c1cb129b3d2df43bff0776206e395b0057dfb7: all five SUCCESS/CLEAN; contracts46964299682 and secrets46964299713.
Expected-head squash 9d43190693b0a9b7f9795c7b201c72540efd0760: fetched main tree matches b7 exactly (git diff exit0).
Postmerge contracts46967582111: all four jobs SUCCESS; secrets46967581817 SUCCESS, both push runs queried at exact9d.
Deterministic completion lost-reply and email parent-denial test corrections retained with their historical failures in state archive. No actual SMTP/HTTPS/owner-preview/PAC/production acceptance.

Unpublished217 local verification: full application197 API passed/two optional skipped, staff60/build/OpenAPI; PostgreSQL18.6 historical upgrades and full217/checksums, broad RLS/concurrency and separate auth-role suite, canonical commercial/cancellation, existing reservation/commercial post-lock authority and date-request regressions passed. Initial date fixture lacked its committed730 booking prerequisite; after owning review→reservation-authority→runtime-confirmation setup, date requests passed. New native requires217 and passes four naturally observed grant-expiry waits, rollback, exact initialization/idempotency, owner RLS/raw-role denial, head FK, unknown/mismatched source rejection and real API privacy/scope.

Populated216→217 preservation compares176 original tenant tables across all six synthetic tenants, five global tables, old ledger prefix and all original routine definitions/signatures/security/ACLs (1062 snapshot lines). All matched; two compatible historical sources received exact initial versions/heads. An early draft used the RLS-filtered organization table and omitted backfill. Corrected enumeration uses the existing owner-only187 organization index with tenant forced RLS unchanged. The first development preservation probe also had an empty RLS-filtered scope; it is superseded by explicit administrator-enumerated all-tenant preservation and nonempty coverage assertions. Added committed216→217 clone rehearsal uses a genuine canonical confirmation/cancellation before applying217; passed with three compatible sources on populated local clone and unchanged original snapshots. The historical-upgrade driver now stages216, runs this isolated rehearsal, then applies217 to the original fresh database. The modified combined driver subsequently passed its complete fresh PostgreSQL18.6 run, including the new clone rehearsal and old party-history comparison. No217 publication/integration or effective amendment is claimed.


# Verified integration265 — 2026-12-03
PR https://github.com/TeraflopsBH/eventor/pull/265
Exact head ee220ad2696975857c7011dc5505c4485c2dab58 all five SUCCESS/CLEAN: contracts46970362851 all4, secrets46970362876.
Expected-head squash3437cfc0378570dbf73a50e728c0db7d564dde72; fetchedmain tree identical to testedhead.
Postmerge contracts46998921779 all4SUCCESS and secrets46998921851SUCCESS at3437. Optional HTTPS/SMTP skipped, not passes. No actual SMTP/owner preview/PAC/production acceptance. Published1–217 frozen.


2026-12-03 unpublished218/ADR0037 local verification: one private append-only provenance-bearing date-request source binding; three existing private/source/review/context routines adapted without changing signatures/security/ACLs or public response shapes. Initial draft DDL compiled in rollback and was confirmed absent afterward. A populated217 direct-DDL scratch clone preserved all178 old scoped tables across three actual tenants, five global tables, old ledger and unchanged routine bodies plus every old routine signature/security/ACL (541 snapshot lines). One compatible old request indexed as legacy_index; original rows/blocks/material fingerprint unchanged. Dedicated committed217→218 clone rehearsal and complete historical/full PostgreSQL18.6 driver passed. The older216→217 rehearsal is now explicitly bounded to217 rather than accidentally applying a future tail.

The extended native requires218 when requested, observes the owning blocker PID and natural one-second grant expiry for four original waits plus new head/version/binding-insert waits. Denial leaves no request/binding/audit effects; restored rehearsals roll back. New review hashes reject old format, real API creates exact reviewed_request binding, owner mutation/mismatched snapshot/cross-tenant reads fail and private ACLs remain. Current-schema exact cached retries, encrypted private detail, revocation denial and original source fingerprint preservation pass. A separate actual old217 API→218 migration rehearsal passed: identical committed old body/key returned unchanged201, reusing obsolete review with a new key returned412, old encrypted explanation remained readable, legacy_index provenance was retained and revocation blocked cached retry. The isolated rehearsal database was removed afterward.

Full197 API/two optional probes skipped, staff60/build, OpenAPI and documentation checks passed. Fresh owning date SQL and canonical commercial/cancellation fixtures passed; broad RLS/pool/revision concurrency and separate auth-role passed. An initial auth-role run preceded the broad fixture suite and failed its required≥5 organizations assumption (only3 present); rerunning after the owning broad fixtures passed, without changing product code or test assertions. Date production Chromium/Firefox passed review/no-write, exact lost-reply retry, private detail/focus, stale reload, Bosnian/mobile, denial cleanup and late teardown. Transient8080/4173 services stop through runner traps. No UI redesign, real SMTP, owner preview, PAC/production acceptance or effective amendment/head transition. Exact-head and postmerge checks remain required before218 integration.


# Verified integration266 — 2026-12-03
PR https://github.com/TeraflopsBH/eventor/pull/266
Exacthead3d9c7670473e1ce7d0dde4d0954fd18c5aa25c2d all5SUCCESS/CLEAN: contracts47001263081 all4, secrets47001263097.
Expected-head squashb0fe63f589d7a508e44043674e23a3012e89d1ff; fetchedmain tree identical to testedhead. Unpublished219child rebase preserved exact tree.
Postmerge contracts47003084554 all4SUCCESS, secrets47003084521SUCCESS atb0. Optional external probes skipped, not accepted. Published1–218 frozen; no actualSMTP/ownerpreview/PAC/production/effectiveamendment.


2026-12-03 unpublished219/ADR0038: continuing source-transition audit reproduced old118 preview, fresh cancellation without future eligible releases and existing-effect replay returning protected results after an exact-booking grant naturally expired behind an observed booking lock. Follow-through reproduced approve/reject/return decision and request-helper acceptance behind request locks, plus staff request submission behind a booking lock. Separate synthetic actors and isolated clones were used; attempted runtime writes rolled back and reproduction clones were removed. A helper authorization result is not a demonstrated HTTP cached-receipt disclosure. The fix was completed across five owning routines before publication, retaining initial/current predicates and adding saved-lookup/final checks without business-rule or grant expansion.

Mechanical normalization verified all five original business bodies unchanged except added authorization and saved FOUND plumbing. Initial authorization still precedes lookup, and exact post-wait/final check counts match preview5/execution7/request-helper2/decision3/submission4. Populated218→219 preservation matched1081 digest lines:179 old scoped tables across all six actual tenants, five global tables, old ledger prefix, every non-owning routine body and every old routine signature/owner/security/ACL. Only the five intended bodies differ. New private helpers/tables/permissions are not introduced. A preliminary two-routine run expected HTTP200 for execution; the existing contract returns201, so only the new test expectation was corrected. The expanded fixture snapshot initially retained an unused parameter after broadening request coverage; only the test arguments were corrected. Both failed preliminary runs are superseded by final all-case passes.

Final native coverage passed twenty observed natural two-second grant-expiry waits with the actual owning blocker PID: preview booking/snapshot/policy(3); request authorization request lock(1); approve/reject/return decisions behind request locks and approved decision late audit(4); staff submission booking/snapshot/policy/request-insert/audit-insert(5); fresh no-future-release execution booking/request/snapshot/policy/effect-insert/audit-insert(6); existing-effect replay booking lock(1). Every expired command denies42501 without a protected result; complete request/decision/booking/physical reservation/effect/follow-up/status/audit/initial-source projections match baseline. Restored-authority rehearsals roll back. Missing-request errors remain P0002 for preview/helper/decision and55000 for execution. The fixture closes its first request by a real independent rejection, creates a real staff request and independently approves it; no fictional lifecycle status is inserted. Only its own reservation timestamps are temporarily moved into the past to exercise the no-release branch, then restored exactly before genuine API cancellation.

Actual API preview200 retained pinned policy/no-store; execution201 released five eligible reservations, created one effect/manual follow-up with moneyMovementExecuted=false, preserved initial source and returned an identical cached201 receipt. Revocation denied the cached retry. Final fresh PostgreSQL18.6 historical/full migration, broad RLS/pool/revision concurrency, separate auth role, canonical complete commercial/cancellation and date request SQL passed. All twenty native cases passed again on the final fresh database. Full application197 API/two optional probes skipped, staff60/build/OpenAPI/docs passed for unchanged application contracts. Chromium/Firefox public cancellation submission/retry/scoped status/bilingual revoked-link handling passed again on the final five-routine schema; transient8080/4173 processes stop via traps. No real SMTP, owner preview, PAC/production or effective amendment/head transition. Exact-head and post-merge integration remain required.


# Verified integration267 — 2026-12-03
PR https://github.com/TeraflopsBH/eventor/pull/267
Exact03ec63c4e564b82983e10c3c7badf8f192f5babe all5SUCCESS/CLEAN: contracts47005311335 all4, secrets47005311330.
Expected-head squashaf9d6db260f78f519ecebe6512afb71af1e4ff95; fetchedmain tree exactly matches testedhead; unpublished220child rebase preserved its tree.
Postmerge contracts47060330380 all4SUCCESS and secrets47060330343SUCCESS ataf9. Optional external probes skipped, not acceptance. Published1–219 frozen; no actualSMTP/ownerpreview/PAC/production/effectiveamendment.


2026-12-03 unpublished220/ADR0039 closes five isolated actual-SQL lifetime reproductions: manager expiry during issuance/revocation, target deadline passing during issuance, request credential expiry during its row wait, and cached reply after separate status authority expires. Each used an observed owning blocker PID and natural two-second deadline; attempted writes rolled back and reproduction clone was removed. Actual current external submission is the six-argument120 function; the obsolete five-argument118 body was not patched. Existing resolve/status getters already recheck expiry in their final query and remain unchanged.

Only issuance, revocation and six-argument external-submission bodies change. Original scopes/actions/contact rules, 180-day issue limit, use counts, record timestamps, 30-day status lifetime and response shapes remain. Fresh calls check current manager authority or actual clock after waits and before return. Cached external replies hold a share lock on the exact still-live original status credential; consumed/expired request credentials retain safe original replay while separate status authority remains valid. Staff API expiry validation still precedes cache lookup; no new promise of expired-target staff receipt access is introduced. Mechanical comparison verified unchanged manager business bodies except current-authority/deadline guards and unchanged external business body except reviewed clock checks and live-status cache authorization.

Draft220 compiled in rollback and all three original definitions were confirmed unchanged afterward. Populated219→220 preservation matched1081 lines across179 old scoped tables/six actual tenants, five global tables, old ledger prefix, every non-owning routine body and all old signatures/security/ACLs. Fresh PostgreSQL18.6 historical/full migration, broad RLS/pool/revision concurrency, separate auth role, canonical complete commercial/cancellation and date SQL passed. Twenty actual own-blocker natural two-second cases passed: manager issuance cohort/contact/book/index/audit5; target deadline book/index2; manager revoke capability/audit/already-revoked replay3; fresh bearer submission capability/contact/book/policy/request/index/audit/idempotency8; cached status authority original/status capability2. Denial snapshots show no partial domain effects; restored authority or renewed target input succeeds in rollback. Missing-contact42501 and missing-capabilityP0002 are preserved. All twenty passed again with final lookup-error and public-status checks.

Actual API verified hash-only persistence, staff issuance/revocation and exact cached receipts, public routes bypassing staff restoration, one encrypted request/status delegation and bounded five-field status projection. Wrong request scope returned404; a consumed and expired original request still replayed under live status authority, changed payload conflicted409, expired/revoked/mismatched status authority denied and revoked manager cached calls returned403. Booking status/reservations/original source remain unchanged; request is not cancellation. Full197 API/two optional probes skipped, staff60/build/OpenAPI/docs passed. Chromium/Firefox public submission/retry/scoped status/bilingual revoked-link flow passed on final220; transient8080/4173 and owner15173/18080 were observed without listeners afterward. No actual SMTP, money movement, owner preview, PAC/production or effective amendment/head transition. Exact-head/postmerge integration remain required.
