# Successor PostgreSQL schema design — v0.3

**Status:** proposed logical schema baseline; not executable DDL
**Database target:** PostgreSQL 18 (latest supported 18.x minor in CI/deployment; PostgreSQL 19 remains a development release at this design date)  
**Date:** 2026-11-10  
**Depends on:** PR #19 / Issue #13, ADR 0004–0006, RSVP & Invitation Design v0.3, Cancellation & Event Disruption Design v0.3, accepted MVP and role model  
**Historical source:** `docs/implementation-design/v0.2/eogp_schema_v0.2.sql` (read-only reference)

This document defines the successor relational model before writing executable migrations. It does not alter the v0.2 snapshot and does not claim PostgreSQL validation. Names are proposed; exact column types, constraints and migration mechanics belong in the DDL review.


## 1. Non-negotiable invariants

1. Every tenant-owned row has one explicit owner `organization_id`.
2. Same-organization relationships use composite foreign keys including `organization_id`; UUID equality alone is insufficient.
3. Cross-organization collaboration is represented by explicit grants and event-owned snapshots, not by weakening tenant foreign keys.
4. A booking can complete without an operational event, guest, invitation, RSVP, allocation or check-in row.
5. A booking cancellation and an event cancellation are separate aggregates and decisions.
6. Invitation, delivery, RSVP response, participation, admission credential and attendance are distinct lifecycles.
7. Historical customer-visible values and policy revisions are snapshotted; changing current configuration cannot rewrite past agreements or responses.
8. Resource availability is protected transactionally across holds, confirmed reservations, closures, discrete assets and pooled capacity.
9. Actor attribution identifies the acting organization membership or external capability principal; authorization still occurs in the application service.
10. Notifications are asynchronous effects from a transactional outbox. Delivery failure does not reverse a committed business decision.
11. Every important command is auditable, idempotent and concurrency-aware.
12. Optional event capabilities default off and are enabled by versioned configuration, not duplicated booleans.

## 2. Ownership and key conventions

### 2.1 Tenant keys

- Primary keys: UUID.
- Tenant-owned tables: `organization_id UUID NOT NULL`.
- Candidate key: `UNIQUE (organization_id, id)` on every tenant-owned aggregate/table referenced by tenant-scoped FKs.
- Same-tenant FK shape: `FOREIGN KEY (organization_id, parent_id) REFERENCES parent(organization_id, id)`.
- Actor context: `actor_membership_id` references `organization_memberships(organization_id, id)`; system work uses a dedicated service-principal/job identity. Never invent a human actor for a worker.
- External actions use a typed principal/action reference, token hash and audit context; they are not organization memberships.

### 2.2 Cross-organization keys

The data owner remains explicit on each aggregate. A collaboration grant stores grantor organization, grantee organization, scope, purpose, projection, validity and revocation. An event-owned venue snapshot stores source organization, source venue/space revision and content hash as provenance, while the event's usable geometry/layers/resources are copied into rows owned by the event organization.

A foreign key to another tenant's master venue row is not a substitute for a snapshot. Revocation blocks future use/access but does not erase historical snapshots or decisions.

### 2.3 Common record conventions

Use `created_at`, `updated_at`, actor membership/principal, immutable revision numbers and explicit lifecycle timestamps where relevant. Avoid a generic untyped `scope_type + scope_id` when the target is a known relation. Use typed nullable FK columns plus a CHECK, or a dedicated supertype with enforced typed targets.

Use `timestamptz` for instants and explicit IANA timezone identifiers for local schedule interpretation. Time intervals are half-open `[starts_at, ends_at)`; enforce `ends_at > starts_at`.

## 3. Proposed domain table inventory

This is the logical inventory, not a requirement to create every optional table in the first deployment migration. Migration files are grouped by dependency and may create optional-domain tables without requiring their rows to exist.

### 3.1 Identity, tenancy and authorization

| Proposed relation | Purpose / key invariants |
|---|---|
| `organizations` | Tenant root and operating profile defaults |
| `users` | Global login identity; not tenant authorization |
| `organization_memberships` | User-to-organization membership; unique organization/user |
| `service_principals` | Narrow machine/job identities, owner organization and permitted purpose |
| `roles`, `permissions`, `role_permissions` | Permission catalogue and role bundles |
| `user_role_grants` | Membership-based grant with typed nullable scope FKs; exact scope/type consistency |
| `authorization_policies`, `authorization_policy_revisions` | Versioned approval/authority policy where configuration is required |
| `external_action_capabilities` | Purpose-bound external principal/action, token hash, expiry/revocation and target aggregate; never store raw token |

The accepted role catalogue is a permission baseline, not a fixed list of GHB job titles. Business authority is separate from platform technical administration. High-risk booking cancellation/commercial actions may require dual control.

### 3.2 Configuration, branding and documents

| Proposed relation | Purpose / key invariants |
|---|---|
| `brand_profiles`, `brand_profile_revisions`, `brand_assets` | Organization/venue/event typed scope; immutable published revisions |
| `document_templates`, `document_template_revisions` | Typed owner scope and immutable rendered-template revision |
| `config_catalogues`, `config_catalogue_revisions` | Typed scope; published version |
| `config_catalogue_options`, `config_catalogue_option_revisions` | Stable option identity separate from immutable label/value revisions |
| `config_catalogue_revision_options` | Composite identity ensures selected option revision belongs to selected stable option and catalogue |
| `booking_form_definitions`, `booking_form_revisions`, `booking_form_catalogue_bindings` | Versioned public/staff booking intake definitions |
| `booking_price_lists`, `booking_price_list_revisions`, `booking_price_items` | Versioned pricing; currency, tax basis and effective period explicit |
| `cancellation_policies`, `cancellation_policy_revisions` | Booking policy pinned at confirmation; customer-visible terms snapshot separately retained |

A referenced option/template/form/price revision is retired, not deleted or repurposed. Historical records preserve the labels and terms shown at the time.

### 3.3 Venue, space and resource inventory

| Proposed relation | Purpose / key invariants |
|---|---|
| `venues` | Provider-owned venue |
| `venue_buildings` | Composite key includes organization and venue |
| `venue_levels` | Composite key includes organization and building |
| `venue_spaces` | Space hierarchy FK proves venue/building/level consistency |
| `venue_space_revisions` | Immutable master spatial revision |
| `floor_plan_assets`, `spatial_layers`, `spatial_objects` | Revision-owned geometry and semantic layers |
| `source_plan_artifacts`, `source_plan_mappings` | Controlled import provenance; raw sensitive source excluded from Git |
| `resource_types`, `resource_pools`, `resource_units` | Venue-owned fungible pools and individually reservable units |
| `resource_skills` / qualifications (if personnel scheduling is enabled) | Skill/eligibility constraints, not merely commercial line items |
| `venue_space_time_blocks` | One authoritative occupancy relation for active holds, bookings and closures |
| `resource_reservations` | Discrete unit or pooled quantity reservations, tied to source commercial line and time interval |

For venue hierarchy, candidate keys and composite FKs must reject a building from another venue and a level from another building. Resource inventory belongs to the provider; organizer access is only through the approved booking projection or an event-owned snapshot.

#### Space occupancy

`venue_space_time_blocks` is the only authority for space occupancy. It contains organization, space, typed origin, kind, state, interval, optional hold expiry, and audit/idempotency fields. A GiST exclusion constraint with `btree_gist` protects active overlapping intervals for the same organization/space. Expired holds must be transitioned to expired by a worker and opportunistically before reservation commands; a volatile `now()` predicate is not used.

A hold transitioning to a confirmed booking must retain continuous exclusion protection. Confirm/release/reschedule locks affected spaces in stable sorted order and commits all required blocks atomically.

#### Resource capacity

Commercial resource/service lines and physical reservations are separate. Discrete units use per-unit overlap protection. Pooled capacity is serialized by locking the pool row; for every segment of the requested interval, the peak sum of active reservations plus requested quantity must not exceed capacity. A naive sum of every row that intersects the full requested interval is incorrect. Tests must use independent concurrent connections.

### 3.4 Booking and commercial workflow

| Proposed relation | Purpose / key invariants |
|---|---|
| `booking_inquiries` | Immutable public/staff intake; no event/guest dependency |
| `booking_inquiry_attachments`, `booking_inquiry_annotations` | Restricted attachments and staff annotations, distinct from submitted values |
| `booking_drafts`, `booking_draft_revisions` | Separate editable draft and immutable revisions derived from inquiry or staff-created |
| `booking_offers`, `booking_offer_revisions` | Immutable offer and exact customer-visible terms |
| `booking_records`, `booking_confirmed_snapshots` | Confirmed commercial agreement, policy/price/form snapshots and contracting parties |
| `booking_approvals`, `booking_status_history` | Append-only decision/history with scoped actor membership |
| `booking_resource_lines` | Requested, offered/approved and delivered quantities/values; not a reservation itself |
| `booking_party_contacts` | Explicit requester, contracting party, payer, organizer and authorised booking contacts |

A booking can be created directly without inquiry. Setup, rehearsal, event-use and teardown blocks may be separate intervals. Confirmation rechecks policy/draft revision and availability and commits booking plus all required reservations in one transaction.

### 3.5 Booking cancellation

| Proposed relation | Purpose / key invariants |
|---|---|
| `booking_cancellation_requests` | Append-only requests from authorised external booking contact or internal party; requester/principal and reason |
| `booking_cancellation_decisions` | Approval/rejection/withdrawal/expiry decisions, actor scope, time and reason |
| `booking_cancellation_effects` | Exactly-once effective cancellation result and pinned commercial consequence snapshot |
| `booking_cancellation_followups` | Refund/deposit/credit/manual financial and venue follow-up obligations; no assumed payment execution |
| `booking_disruption_notices` | Venue-side disruption facts projected to linked organizer/event or external booking contact |

A request is not an effective cancellation. Rejected/withdrawn requests do not release occupancy. The confirmed booking's policy revision is pinned; later policy edits cannot change its terms. Effective cancellation and release of future space/resource blocks occur atomically and exactly once. Completed work/history remains.

### 3.6 Event, capabilities and responsibility

| Proposed relation | Purpose / key invariants |
|---|---|
| `events` | Organizer-owned operational event; distinct from booking |
| `event_sessions`, `event_session_spaces` | Event sessions bind to event-owned venue snapshots. Migration `000124` gives staff with `event.manage` scoped list/create commands for sessions and revokes direct runtime writes. New sessions start planned and inherit the parent event time zone. Migration `000125` adds a details revision and limits title and timing edits to planned sessions on draft or planned events. |
| `event_capability_sets`, `event_capability_revisions`, `event_capability_overrides` | Versioned optional modules, default off; explicit dependency rules |
| `event_responsibility_assignments` | Accountable party, performing party, approver/informed parties, scope/grant and due/status; created after collaboration grant relations exist |
| `event_status_history` | Lifecycle projection history, not sole decision evidence |
| `event_change_requests` | Organizer-initiated cancellation, postponement or rescheduling request with expected event revision and lifecycle status |
| `event_change_approval_decisions` | Append-only approval/rejection/return decisions with actor, authority, time and reason |
| `event_decisions` | Immutable effective outcome created only when an approved or immediately executable change is committed |
| `event_schedule_revisions` | Immutable timezone-aware original/replacement schedule snapshots; a material change can require RSVP reconfirmation |
| `event_decision_sessions` | Sessions/capabilities affected by the effective event decision |
| `event_disruption_resolutions` | Organizer response to a provider-owned booking disruption: relocate, amend, postpone, cancel or unresolved |

No operational event is created by confirming a venue booking. Capability activation does not imply responsibility assignment. A task may be performed by a collaborator, but accountable party and grant are explicit.

### 3.7 Cross-organization collaboration and venue snapshots

| Proposed relation | Purpose / key invariants |
|---|---|
| `collaboration_grants` | Grantor/grantee org, scope, purpose, projection, actions, validity and revocation |
| `collaboration_grant_revisions` | Immutable changes to grant scope/terms |
| `venue_snapshot_shares` | Provider-approved source revision/layers/resources shared for a specific event |
| `event_venue_snapshots` | Event-owned immutable copy with source org/revision/hash/grant provenance |
| `event_venue_snapshot_layers`, `event_venue_snapshot_objects`, `event_venue_snapshot_resources` | Event-owned permitted projection; no write-through to provider master |
| `booking_event_links` | Separate-owner relationship and collaboration context; this is the only canonical booking/event association relation |

The organizer can continue to read historical event snapshot provenance after source changes/revocation, subject to retention/access policy. Revocation prevents new use or further collaboration actions, not historical audit.

### 3.8 Guest registry, invitations, RSVP and attendance

| Proposed relation | Purpose / key invariants |
|---|---|
| `persons`, `person_contact_points`, `person_identifiers` | Organizer-owned persistent person identity and contact channels |
| `event_participations` | Event-specific inclusion/eligibility; separate from person and RSVP |
| `guest_groups`, `guest_group_memberships`, `guest_relationships` | Event/organization-scoped group and relationship data |
| `guest_notes`, `guest_custom_field_definitions`, `guest_custom_field_values`, `guest_tags` | Restricted organizer data and versioned fields |
| `invitations`, `invitation_revisions` | Issuance/reissue lifecycle and schedule/policy context |
| `invitation_links` | Token hash only, purpose-bound, revocable, expiry separate from RSVP deadline |
| `invitation_deliveries` | Delivery attempts associated to an invitation; delivery failure does not change RSVP |
| `rsvp_responses` | Append-only answer history, source/channel, received/recorded timestamps, actor and correction reference |
| `rsvp_policies`, `rsvp_policy_revisions` | Versioned deadline, choices, timezone and response-change rules |
| `participation_status_history` | Eligible/waitlist/withdrawn/cancelled status separate from answer |
| `admission_credentials` | Admission-only credential lifecycle, separate from invitation link |
| `attendance_records`, `checkin_stations` | Physical arrival/check-in, correction and station history |

No response is unanswered, never an implicit decline. A cancellation or schedule revision must not overwrite old RSVP answers. Guest operations are absent when the relevant capabilities are disabled.

Migration `000128` makes persistent person profiles accessible through organization-scoped commands. Grant `guest.registry.read` to browse and view profiles, and `guest.registry.manage` to browse, create, edit and archive. An event-scoped role grants no Registry-wide access. Commands expose identity names and revisions, record searches and profile views without names in audit, and keep contact values outside these projections. Archive preserves the person and existing participation references. Resolve eligible or waitlisted participation in unfinished events before archiving.

Migration `000129` exposes paged profile changes and participation history on the Registry profile. Organization Registry permission is required for the profile. Each participation requires `guest.read` or `guest.manage` on its event. Changes show actions and revisions, with history reads recorded in audit.

Migration `000130` lets event managers enable an event guest list. A staff member with Registry access and `guest.manage` on that event can link an active person once. The link stores the selected participation status and an immutable snapshot of identity names. Later Registry changes preserve the event's pinned display name. Earlier participations retain their existing name projection.

Migration `000131` lets staff with `guest.manage` revise a person's status for a single event. Status edits use optimistic revisions and append participation history and audit events. Staff must revoke outstanding invitations before withdrawing a guest or taking the guest off the eligible list. Reopening eligibility requires an active Registry profile.

Migration `000132` stores Registry email and phone contacts using the API's tenant-bound encrypted envelope. Contact views require `guest.registry.contacts.read` or `guest.registry.contacts.manage` in addition to Registry access. Revisions guard consent and primary-contact changes. New values start unverified. Contact values and fingerprints stay out of audit and mutation responses.

Migration `000133` adds a dedicated event guest roster with status filtering and pagination. The roster uses the event's pinned identity names for linked profiles and supports read-only `guest.read` grants alongside `guest.manage`. Roster reads expose neither Registry profile IDs nor contact values.

Migration `000134` adds an encrypted CSV preview to an enabled event guest
list. The preview accepts UTF-8 name-only data up to 64 KiB and 500 rows. It records row errors,
repeated names in the file and possible same-name Registry matches without creating guests.
Preview reads require Registry management and event guest management permissions.

Migration `000135` commits the clean rows of a reviewed CSV batch atomically.
It rechecks the event and current Registry names, skips rows with preview errors
or possible matches, and records the resulting participations. A retry returns the
prior batch result.

### 3.9 Event cancellation, postponement and communications

| Proposed relation | Purpose / key invariants |
|---|---|
| `event_notification_campaigns` | Purpose-specific event communication (cancellation, postponement, schedule update or RSVP reconfirmation) linked to an effective event decision and fixed audience semantics |
| `event_notification_recipients` | Immutable recipient snapshot and qualification reason; stores only the minimum encrypted contact-point snapshot needed for delivery/retry, under restricted access and retention |
| `event_notification_delivery_attempts` | Per-channel campaign attempt/provider result/retry/suppression, separated from invitation delivery attempts |
| `notification_templates`, `notification_template_revisions` | Separate invitation, reminder, cancellation and postponement templates |
| `outbox_events` | Transactional publication after authoritative state changes |
| `background_jobs` | Idempotent asynchronous execution and retries |

Campaign recipient snapshot is fixed at confirmation; retry must not recalculate audience. Recommended default is all active invitees, with accepted/tentative, all previously invited and permitted custom audience choices. The event cancellation commits independently of email/SMS delivery. Queued invitations/reminders are suppressed, but historical invitations/deliveries/responses remain.

A venue cancellation creates a scoped disruption notice. It does not cancel the organizer's event or create guest messages unless the organizer decides or explicitly delegates that task.

### 3.10 Audit, jobs, documents and reporting

Retain dedicated audit events for privileged actions, approvals, sensitive reads/exports and external capability use. Outbox records are not audit records; notification delivery rows are not business decisions. Create `outbox_events` and the minimum worker/job ledger in the platform foundation migration so booking/event transactions can insert outbox messages from the first workflow. Background job state is operational and cannot become the authoritative booking/event lifecycle.

## 4. State machines and transactional commands

### 4.1 Booking lifecycle

Inquiry → separate draft/revisions → offer/revisions → approved/accepted as configured → confirmed. Cancellation requests are a separate child workflow. Booking becomes cancelled only when the effective cancellation command passes policy/authority checks and commits the decision, status projection, commercial effects and reservation release atomically.

### 4.2 Event lifecycle

Draft/planned → scheduled/active → completed, cancelled or postponed (with later rescheduled schedule revision). Exact allowed transitions must be explicit and guarded by event revision/expected state. Cancellation is not deletion and is not an RSVP response.

Migration `000126` implements the organizer planning sequence as draft → planned → ready for approval → approved → scheduled. The publish action records the approved schedule revision in the audit event. Review and approval freeze event details and session edits. Staff can return the event to planning to revise it. Commands check both details and schedule revisions. Submission, approval and publication require a current schedule and a resolved disruption queue for the event. Each transition records the acting membership in status history and audit. Publication grants no public access. Cancellation, postponement and rescheduling continue through the existing event change commands.

Migration `000127` adds scheduled → active → completed for events and planned → scheduled → active → completed for sessions. A session can be scheduled after the parent event is scheduled and can start or finish while its event is active. Pending event changes block starting or closing the event. Scheduled and active sessions must finish before the event closes. Unscheduled plans may remain as planning records. Session commands check both the session details revision and the parent event schedule revision and record the acting membership in audit.

### 4.3 Command transaction rules

- Require idempotency keys on externally retryable commands and state-changing public actions.
- Lock aggregate and affected reservation rows in deterministic order.
- Revalidate expected revision, active policy revision and permissions at commit time; a stale preview cannot authorise a changed aggregate.
- Persist decision, audit event, state projection, resource effects, suppression state and outbox event in one database transaction.
- Do not call email/SMS providers inside the transaction.
- Use transactional outbox workers with idempotent provider submission and per-recipient delivery state.
- A booking cancellation transaction must not partially release reservations.
- An event cancellation transaction must not wait for delivery, and delivery failure must not revert event state.

## 5. Row-level security and runtime roles

The v0.2 schema has no RLS. The successor must explicitly choose a defense-in-depth policy. Proposed baseline:

- Separate migration owner, runtime application role, read-only/reporting role and worker role.
- Runtime roles are not superusers, table owners or BYPASSRLS.
- Tenant tables enable and force RLS where compatible with connection pooling and service operation.
- Use transaction-local tenant/actor context; never session-persist tenant identity across pooled requests.
- Policies must validate active membership or a narrowly scoped collaboration/external capability for the requested projection/action.
- Security-definer functions are exceptional, schema-qualified, fixed-search-path and audited.
- Background jobs must carry explicit tenant and service-principal context.
- Integration tests run as the real non-owner runtime role, including cross-tenant negative tests.
- Application-level permission checks remain mandatory; RLS is not a replacement for business authorization.

Exact RLS policy layout must be reviewed alongside the connection-pool/context strategy before migrations.

## 6. Migration decomposition proposal

Use ordered immutable files, each transaction-scoped, with `SET LOCAL search_path` and schema-qualified extension/function references. No giant one-shot import of v0.2 SQL.

| Order | Migration group | Content |
|---|---|---|
| 000001 | Platform and tenancy | schemas, approved extensions, orgs, users, memberships, service principals, migration ledger, outbox and worker/job foundation |
| 000002 | Authorization and audit | permission catalogue, roles/grants, audit foundation |
| 000003 | Configuration | typed scopes, branding, templates, catalogues and revision pairing |
| 000004 | Venue hierarchy | venues/buildings/levels/spaces, spatial revisions and tenant-safe hierarchy |
| 000005 | Resource inventory | resource pools/units and qualification model |
| 000006 | Booking intake and drafts | inquiries, attachments, annotations, drafts and immutable revisions |
| 000007 | Offers and confirmation | price revisions, offers, approval, confirmed snapshots, booking contacts |
| 000008 | Occupancy and reservations | unified space-time blocks, GiST exclusion, resource reservations and pooled capacity transaction functions |
| 000009 | Booking cancellation | pinned policy, cancellation request/decision/effect/follow-up, provider-owned booking disruption notice; no cross-tenant event FK |
| 000010 | Event foundation | event, schedule revisions, sessions and event capability revisions |
| 000011 | Collaboration and snapshots | grants, grant revisions, provider share, event-owned snapshot and booking/event links; add event-side references to provider disruption notices only through scoped collaboration projections |
| 000012 | Responsibility and disruption handling | event responsibility assignments, task-party scopes, event disruption acknowledgements/resolutions with grant checks and no unvalidated cross-tenant FK |
| 000013 | Guest registry and participation | persons, contacts, event participation, groups, custom fields and tenant-safe self-references |
| 000014 | Invitations and RSVP | invitations, token hashes, delivery, policies and append-only responses |
| 000015 | Event decisions and communications | change requests, approval decisions, effective cancellation/postponement decisions, campaigns, recipient snapshots, templates and notification attempts |
| 000016 | Spatial allocation and attendance | event allocation, admission credentials, check-in and attendance, all capability-gated |
| 000017 | Operational hardening | indexes/retention and operational job support not created in foundation migrations |
| 000018 | RLS and grants | enable/force RLS, policies and runtime grants after all referenced relations exist |

This ordering is a draft, but dependency ownership is explicit: outbox/worker foundations precede all transactions that write to them; event responsibility tables follow collaboration grants; event-side disruption acknowledgement is tenant-owned and grant-scoped. Migration boundaries should be confirmed against the actual DDL dependency graph. A clean database and an upgrade path from any deployed pre-release schema are separate test targets. No existing production data migration is assumed.

## 7. Validation gates before calling the schema implementation-ready

1. Confirm PostgreSQL major-version support and extension availability, especially `btree_gist`.
2. Complete exact entity/key/constraint review, including external actor and service-principal attribution.
3. Validate all DDL on a fresh disposable database with the pinned target PostgreSQL version.
4. Apply migrations under the actual migration role; run application tests as a non-owner runtime role.
5. Test tenant isolation, RLS, cross-org grant expiry/revocation, and typed-FK negative cases.
6. Test concurrent space overlaps and pooled capacity using independent connections.
7. Test atomic booking confirmation/cancellation and reschedule replacement-before-release.
8. Test event cancellation, fixed recipient snapshots, outbox retries and delivery partial failure.
9. Test data retention, audit access, backup/restore and upgrade/recovery behavior.
10. Generate a schema diagram and document each table's owner, retention class and sensitive fields.

Until these gates pass, the schema remains a reviewed design or draft migration set, not production-ready.

## 8. Decisions intentionally not assumed

- GHB cancellation windows, fees, deposits, refunds and approval thresholds.
- GHB room capacities, current prices and service inventory.
- Whether personnel reservations are named individuals or capacity pools in each service category.
- Public booking link expiry and identity assurance policy.
- Exact data retention/legal basis and guest contact suppression requirements.
- Whether RLS is enabled for every tenant table or a specifically justified subset; the decision must be explicit and testable.
- Exact PostgreSQL major version and deployment packaging.

These require explicit product, GHB or infrastructure validation. They must not be invented as seed configuration.


## Event administration command boundary (000121–000122)

Events now have `details_revision` for optimistic metadata updates, separate from the immutable schedule revision counter. Creation atomically records the event, original schedule, empty draft capability revision and audit entry. Existing `event.manage` grants govern list/create/update/archive. Migration 000122 revokes direct INSERT/UPDATE/DELETE on `events` from `eventor_runtime`; writes must pass through permissioned commands. Session administration and persistent Guest Registry workflows remain outside this slice.

Migration 000123 pins the four event-administration SECURITY DEFINER functions to `pg_catalog, eogp`, excluding the public schema in accordance with the authentication-role security audit.

## Event guest import review (000134–000137)

Preview staging stores encrypted source and normalized name fields in `guest_import_rows`, alongside validation codes and candidate person IDs. A reviewed commit may link an active Registry profile from a staged candidate list if its revision still matches the operator's selection and it has no existing event participation. The commit records the selected IDs and revisions in the batch mapping snapshot for replay and uses normal participation commands to pin the guest identity and audit the link. Clean rows and reviewed matches commit in one transaction. Rows with validation errors and unresolved matches are skipped.

Migration 000137 exposes an audited report of preview diagnostics and committed outcomes. It reads the batch and rows in one query, requires the same permissions as import preview, and returns row numbers, issue codes, outcome and match counts.

Migration 000138 shares the event display-name projection between the paged roster and CSV/XLSX exports. The export requires event `guest.read` or `guest.manage`, returns display name, participation status and category code, and audits the filter and row count. Interactive exports are capped at 20,000 matching rows and return a limit error for larger results.

Migration 000139 adds organization-scoped `guest.registry.export`, which must be granted in addition to `guest.registry.read` or `guest.registry.manage`. The export uses the directory's name and archive filters. The projection contains names and profile status. The audit event records row count and archive selection.

Migration 000140 adds XLSX worksheet and header selection to the existing encrypted import stages. The batch records the workbook digest and numeric selection. Rows retain their worksheet coordinates and use the shared permissioned preview, duplicate review, commit and report commands. The XLSX reader bounds archive expansion and imports names from text cells.

## Event guest categories (000141)

Categories belong to an individual event and have a stable code and label. Retirement preserves the reference for existing participations and prevents new assignments. Category changes verify the participation revision and update its event-scoped category reference and compatibility code together. Older unregistered category codes remain readable, and the event roster does not reinterpret them using a newly registered code.

Migration 000142 lets staff filter the roster and its CSV/XLSX exports by category and status. Assigned and retired categories use their stable IDs. The unassigned filter includes only rows with no category code.

## Internal event guest tags (000143)

Internal tags reuse `guest_tags` and `event_participation_tags`. Event guest readers can view internal tags. Staff with `guest.manage` can create and retire tags and update a participation's internal tag set with a revision check. Retired tags can remain assigned until explicitly removed. The commands preserve existing public and restricted tag links and omit them from the internal catalogue and roster projection.

## Supervised Guest Registry merge (000144)

The `person_merge_records` table records both profile IDs and revisions, the name resolution, the reason, the reviewer, the review audit reference and the optional restoration. The command locks both profiles in UUID order, rechecks their revisions, and requires the separate `guest.registry.merge` grant plus Registry management. The original source row holds its own names in merged state. Restoration clears the source's merge target, reactivates that row and records the correction.

## Event guest groups (000145)

Event group configuration and membership commands reuse `guest_groups` and `guest_group_memberships`. Groups have stable codes and can retire with existing memberships intact. Membership updates compare the participation revision, preserve the roles of retained memberships, and use the existing default member role for new links. The roster returns group IDs under event guest-list permissions.

## Event roster name search (000146)

Roster search matches event display names and the name fields pinned to the participation. The staff API accepts the name query in a CSRF-protected POST body. CSV and XLSX exports can use the same name, category and status filters. Audit metadata records whether the name filter was applied.

## Event guest relationships (000147)

Guest managers can create and end mutual and directed relationships between participations in one event. The command serializes changes under the event lock, rejects duplicate active links and keeps ended links for history. Relationship reads use the event display-name projection and require `guest.manage`. The projection omits restricted notes.

## Internal event guest custom fields (000148)

Definitions use the existing custom-field catalogue with stable codes and scalar text, integer or boolean types. Event guest managers can read and update values. The API encrypts values with keys bound to the event, participation and field. The write command checks the participation revision. Retirement preserves readable values and allows an explicit clear. Audit entries record the field ID, revision and clear status.

## Bulk event guest categorization (000149)

Guest managers can set or clear the category for up to 50 distinct event participations in one transaction. The command applies individual category permissions, revision checks and audit entries to each guest in stable order. A failed update rolls back the batch. The response counts processed and changed rows.

## Bulk event guest status changes (000150)

Bulk status updates use the shared selection validation and the individual participation status command. Changes and status history commit together. The invitation prerequisite and each selected participation revision are checked within the same transaction.

## Personal event roster views (000151)

Staff can save name, status and category filters under their own membership for an event they can read. The API encrypts view names and searches, binds the encrypted payload to the owner and view ID, and uses a keyed label digest for per-owner uniqueness. The database checks event access and ownership on every operation. Audit entries contain view IDs without names or searches.

## Guest import column mapping (000152)

Staff can map separate source columns to first, last, display and preferred names before preview. The mapping uses distinct one-based column positions. Import batches record the selected positions and workbook coordinates, and encrypted staging contains the projected source values. Standard headers remain supported.

## Separate profiles for reviewed import rows (000153)

Staff may explicitly create a separate profile for a valid staged row with a Registry name match. Each row has one resolution, and the batch records separate-profile rows alongside reuse choices. Ordinary clean rows still check for matches discovered after preview.

## Reviewed profile updates from guest imports (000154)

Staff can apply staged name changes to an active Registry match at its reviewed revision. Blank optional cells preserve the current values. New event links capture the updated names and existing links retain their pinned identity snapshots. Batch metadata records only the selected row, profile and revision. The row report distinguishes updated profiles from unchanged reuse.

## Event group membership roles (000155)

The roster exposes existing membership roles by group ID. Staff can edit roles and group membership together under a single participation revision. Existing roles survive requests that omit role changes, and new memberships default to member. Retired groups preserve their recorded roles until staff remove the membership.

## Event group hierarchy (000156)

Event guest groups have an editable label and type, with an optional parent inside the same event. The parent foreign key enforces the boundary, and commands hold the event write lock while checking for cycles, retiring groups or changing parents. Group revisions protect edits. Retirement preserves existing links and blocks new links to the retired parent.

## Supervised merge of closed event history (000157)

A merge reviewer needs event guest access to the source participations and can merge non-overlapping history from completed, cancelled or archived events. The review binds the exact historical participation identifiers through a digest. The destination shows the preserved participations in its permission-filtered history. Original person IDs, snapshots and dependent event records are preserved. Restoring the source removes the destination history links. Open events, overlapping histories, source contacts and identifiers still require separate resolution.

## Guest Registry source references (000158)

Source-system references reuse `person_identifiers`. The format namespace and uppercase source code scope a keyed exact-match fingerprint to one organization and source. The value is encrypted with a key bound to the person and source. Separate read and write permissions protect the feature, and each add, replace or removal checks the profile revision. Audit records retain the opaque reference ID and revision.

## Guest import matching by source reference (000159)

A mapped import can select an uppercase source-system code and a distinct reference column. The preview matches against active Registry profiles by keyed fingerprint, requires reference read access and reports unmatched values at row level. Staff can review and reuse or update a match. The commit rechecks reference ownership and the reviewed profile revision. Names and source references remain encrypted in import staging, and reports contain outcomes and error codes.

## Staff-confirmed contact verification (000160)

Staff with the dedicated verification grant can record in-person confirmation or a successful phone callback, and can revoke verification. The contact records the verification method, time and organization membership independent of consent and primary-channel preferences. The same contact revision protects both evidence and preferences. The audit log contains the contact ID and verification method, and the workflow performs no contact delivery.

## Bulk event guest tags (000161)

Staff can add or remove one internal tag across up to 50 selected event guests in a single transaction. The batch uses individual tag assignment checks and revision handling. Retired tags may be removed. Other assignments are preserved, including restricted assignments.

## Restricted event guest tags (000162)

The restricted tag catalogue and individual assignments require dedicated event-scoped grants in addition to basic roster access. New restricted names are encrypted with keys bound to the event and tag. Legacy restricted names are visible only through the permissioned catalogue. Restricted codes have their own namespace. Ordinary roster projections and bulk edits omit restricted tags, and assignment revisions preserve each classification independently.

Staff notes require a dedicated event grant alongside roster access. The encryption key is bound to the organization, event, participation and note. Withdrawal retains the protected record and audit metadata while hiding the note text from subsequent reads. The staff notes API handles versioned note envelopes and leaves older rows in place.

Event participations receive an immutable human-readable reference from an event-scoped counter. Existing nonblank references are preserved and skipped when allocating a new code. The staff roster and export filters accept an exact case-insensitive reference alongside the existing name search.

## Guest Registry relationships (000163)

Organization-scoped relationships between active Registry profiles support mutual and directed links. Separate Registry grants cover read and management access. Composite foreign keys and forced tenant RLS confine each link to one organization. Ending a relationship records its end while preserving history. Supervised merges hold sources with active relationships for separate resolution.

## Bulk Guest Registry archival (000164)

An authorized Registry manager can archive up to 50 selected active profiles from one page. Each profile uses the existing archival checks and audit record. The batch validates revisions and rolls back all changes if any profile has outstanding participation or another conflict.

## Event roster membership filters (000165)

Roster pages and exports can combine an internal tag and an event group with existing name, status and category filters. The shared membership predicate omits restricted tags. Personal views preserve the selected same-event tag and group IDs, and retired options remain usable for filtering existing assignments.

## Reviewed creation from unmatched source references (000166)

Reference managers can select individual unmatched rows. The commit verifies the staged fingerprint and creates the Registry profile, its protected reference and its event participation in one transaction. Inactive owners are reported separately. A reference claimed after review causes a conflict and rolls the batch back. Replays compare the selected rows without retaining plaintext reference values.

## Event-specific staff roster names (000167)

An event guest may have a staff roster display name in addition to the recorded identity. Authorized staff set or clear this value with the participation revision. The roster, search and roster export use the staff display name. Invitations and Registry identity use their recorded names. The audit records the operation and revision without storing the display name.

## Event group placement preferences (000168)

Event groups can record a preferred placement and expected size for planning. Both fields are optional and can be cleared. Edits use the existing group revision and preserve omitted settings. Later allocation work owns the application of these preferences.

## Group-to-group placement rules (000169)

A same-event group pair can have a required or preferred rule to stay together or apart within a table, zone or room. The pair is symmetric and has one active rule for each scope. Rules are retained after retirement. The projection marks rules involving retired groups as inapplicable. Allocation consumes these planning inputs in a later stage.

## Organization access directory and event role presets (000172–000173)

Organization access lists use the existing tenant-filtered member profile projection and require the organization-wide management permission. The database runtime account has no direct write privileges on memberships, role presets, grants or permission codes. Organization managers can create event role presets from event-level permission codes. Creating a preset and granting it to a member are separate commands. Scoped authorization routines recheck staff grants before replaying completed commands.

## Member event role grants (000174)

Organization managers can grant event role presets to active members for open events in their organization. Assignment reuses a current grant for the same member, role and event. Tenant-scoped serialization and row locks coordinate concurrent changes with permission checks. Revocation retains the original grant, including its expiry, and records the acting membership in audit. Organization and other grant scopes retain their existing access paths.

## Event role preset retirement (000175)

Organization managers can retire custom event role presets. The catalogue retains their names and permission codes for review. Retirement prevents new assignments while preserving existing scoped grants until explicitly revoked. Retirement and assignment use the same tenant lock so concurrent operations serialize.

## Organizer session cancellation (000176)

Event managers can cancel planned, scheduled or active sessions on draft, planned, scheduled or active events. Cancellation checks the session details and parent schedule revisions, locks the parent event before the session, increments the session revision and records the transition in audit. Completed and cancelled sessions retain their final status.

## Organization membership access (000177)

Membership access has a revision separate from identity and role grants. Organization managers can suspend and restore active/suspended memberships with a matching revision. Suspension revokes sessions for that membership and organization, and reactivation requires an active global user. A tenant lock serializes administrative changes and the command preserves another active organization administrator. Audit records contain the membership ID, new status and revision. See [ADR 0010](../decisions/0010-organization-membership-access.md).

## Organization profile settings (000178)

Organization members can read their selected organization's name, operating profile and default time zone. Organization managers update these fields with a settings revision. The command validates the time zone against PostgreSQL's time zone catalogue and audits which fields changed. New event forms use the configured default; event schedules retain their own recorded time zones.

## Organization member search (000179)

Organization managers can search member display names with the same tenant, actor and permission checks as the member directory. Search text is sent in the request body and matched as a literal case-insensitive substring. Results retain the directory's current scoped-grant projection and page size. Empty searches use the existing member-list API.

## Event roster export references (000180)

Roster exports include the same immutable participation code shown in the staff list. CSV and XLSX append a guest_reference column alongside the existing display name, participation status and category fields. The export retains the same roster permissions, filters and row limit.

## Provider booking disruption notices (000181)

The provider notice workspace reuses booking_disruption_notices. Booking-scoped or organization-scoped booking.manage grants permit directory access and recording/reading notices. The directory and history are paginated. Runtime direct table privileges are revoked, and commands preserve append-only history and audit references. The staff projection contains public notice facts and omits provider operational summaries. Delivery across organizations and event-owned acknowledgement/resolution remain a separate workflow.


## Reviewed Registry contact transfers (000182)

Non-conflicting email/phone contacts may move to a reviewed duplicate-profile destination only with explicit resolution and contact-management permission. The review fingerprints both contact sets; parent-profile locks serialize contact writes and merge/restoration. Contact IDs, ciphertext, fingerprints, consent, primary flags and verification evidence remain unchanged. `person_merge_contact_transfers` is an append-only tenant-scoped journal of merge/contact references and transferred revisions; runtime roles cannot access its table or invoke the private legacy transition helpers.

Restoration returns unchanged transferred records to the source and advances contact revisions. Edited contacts cause SQLSTATE `P1821` / API `MERGE_CONTACTS_CHANGED` before either the merge or its contacts change. Duplicate values, competing primaries, unsupported contact kinds and the existing identifier/relationship/event blockers require separate reviewed resolution.


## Reviewed Registry source-reference transfers (000183)

Supported `external-ref-v1` identifiers can move through an explicit review with source-reference management authority. The logical person association changes while reference IDs, fingerprints, encrypted values and their original `encryption_person_id` remain stable. A same-organization foreign key protects that private binding; insertion or ciphertext replacement sets it to the current owner. The API decrypts using the stored identity and omits it from the HTTP projection. A populated 000182-to-000183 rehearsal verifies the cross-tenant backfill and forced RLS.

The private append-only transfer journal retains reference IDs and canonical v1 state hashes, without copying values. It intentionally permits later removal of the current identifier. Unchanged rows can return atomically to the source; edited or missing rows raise SQLSTATE `P1831` / API `MERGE_REFERENCES_CHANGED` and leave profiles and contacts intact. Exact source-reference import matching follows the current owner. Source/destination profile revisions account for reference-set changes, and legacy merge entry points cannot bypass the resolution requirement. See [ADR 0012](../decisions/0012-reference-encryption-identity.md).

## Reviewed current-state restoration (000184)

A separate restoration preview binds the actor, merge, both identities/revisions and current transferred-record state. The reviewed command returns only selected current contact/reference records, keeps unselected records at the destination, and requires acknowledgement of removed references. It preserves current consent, verification, values and encryption identity. Missing references cannot be returned or recreated.

Ordered parent and child locks, current field authority and review-state validation protect the atomic correction. SQLSTATE `P1841` maps to `MERGE_RESTORATION_REVIEW_STALE`. A private append-only correction record retains the reviewed state digest and returned/kept/removed IDs; the ordinary merge history exposes only the coarse restoration mode. Existing strict unchanged-record restoration remains available. See ADR 0013.


### Migration 185 — Atomic roster group membership batches

`set_event_guest_bulk_group` adds or removes one same-event group for 1–50 distinct participation IDs with expected revisions. It reuses the existing event write authorization/lifecycle lock and single-participation group command, locks selected participations in stable order, and commits all membership/revision/audit changes atomically. Stale, missing, cancelled or unauthorized selections reject the batch. Existing group roles and unrelated memberships are preserved; new memberships retain the established `member` default. Retired groups can only be removed. No new tables or direct runtime DML grants are introduced. The idempotent API rechecks current guest-management authority on replay.


### Migration 186 — Persistent Registry classifications

Organization-scoped `registry_labels` and `registry_person_label_assignments` provide internal labels such as VIP. Definitions have stable UUIDs and can be retired without deleting existing assignments. Registry management is required for creation, retirement and revision-checked assignment; Registry read is required to see them. Forced RLS, explicit actor context, composite tenant FKs and private table/helper grants protect the boundary. Audit stores assignment changes by label ID. Only the authorized Registry directory/profile reads gain label badges; public/event projections are unchanged. Labelled source profiles remain blocked from merging until separate reviewed resolution, preventing silent loss of classifications (ADR 0014). Existing profiles start without labels.


### Migration 187 — Explicit platform administration and workspace switching

`users.is_platform_admin` defaults to false; only host-owner provisioning can update it. Auth receives SELECT on this column, without UPDATE. Private global `platform_admin_organizations`, `platform_admin_access` and append-only `platform_admin_audit` records track organization IDs, managed memberships/role grants and host changes. They have no ordinary application table grants and are explicitly checked alongside other private global indexes by the auth-role smoke suite. Organizations retain ENABLE/FORCE RLS; a locked transactional backfill seeds only the private identifier index.

The guarded auth-only refresh helper reconciles an active platform administrator's managed memberships and system-role permissions across active organizations. Revocation removes managed grants, revokes affected sessions and restores prior non-active membership status while preserving independently active memberships/grants. Tenant commands cannot suspend a host-managed platform administrator. Target-membership locking and workspace-switch audit use narrow auth-only SECURITY DEFINER helpers instead of granting auth UPDATE on tenant membership tables. Session switching rotates credentials, revokes the old session and audits atomically while retaining the original expiry. See ADR 0015 and the host provisioning command in the local development guide.

### Migration 188 — Host-managed membership controls

Both organization member directory commands return `hostManaged`, derived from the selected membership's user platform flag under existing organization-management authorization. No table or permission grants change. The unfiltered directory delegates to the searched directory with an empty query so pagination, tenant checks and projections remain consistent. The staff UI labels host-managed access and omits unsupported tenant suspension controls; migration 187's server guard still rejects those commands.

### Migration 189 — Event RSVP policy publication

`get_event_rsvp_settings` reads the effective event time zone and current published RSVP revision under scoped `event.manage`. `publish_event_rsvp_settings` locks the event, validates answer codes, finite deadline, expected policy ID and effective time zone, then inserts a published revision and audit. Existing policy IDs are reused; event-wide increasing revision numbers avoid ambiguity with legacy multiple-policy data. Issued invitations keep their original policy references. Runtime direct policy-table writes are revoked; no new tables or mandatory services are introduced. See ADR 0016.

### Migration 190 — Bulk restoration of recorded roster names

`reset_event_guest_bulk_roster_names` validates a selection of 1–50 participation IDs/current revisions and reuses the normal permissioned, audited event-local roster-name command with a null override. Rows are processed in stable ID order inside the request transaction. Stale/invalid/cancelled/cross-event selections roll back the batch; unchanged rows retain their revisions and generate no extra per-row change audit. Registry names and pinned event identities are never rewritten. This adds no new tables or permissions.

### Migration 191 — Reviewed Registry label transfers

`person_merge_label_transfers` is an append-only, forced-tenant-RLS journal containing merge/label IDs and canonical assignment-state evidence. Runtime/auth/worker have no direct access. Reviewed merge adds `labelResolution=move_to_destination` for non-overlapping assignments, preserves original assignment author/time and retired label identity, and enforces the existing 100-label profile limit. Review evidence binds both assignment sets and retirement state; stable parent/definition locks protect commit. All legacy overloads route through explicit acknowledgement; renamed implementations are private.

Both restoration APIs guard label state before invoking the existing contact/reference/name restoration. Unchanged assignments return to the source; removed/edited assignments block with `MERGE_LABELS_CHANGED`. The current-record review lists returning labels separately from selectable contacts/references. No classification backfill, historical snapshot rewrite or public projection change occurs. See ADR 0018.

### Migration 192 — Reviewed Registry relationship transfers

`person_merge_relationship_transfers` records original endpoint IDs and a canonical transferred-state hash in an append-only, forced-tenant-RLS journal. Active links move only after explicit review and relationship-management authority. IDs, kind, direction, creation time and attribution remain unchanged; mutual endpoints retain canonical ordering. Ended history stays attached to the original profile. Self-links and duplicate active destination tuples remain blocked.

Review evidence binds both active relationship sets independently of profile revisions. Parent and relationship-row locks serialize creation/end against commit. Both restoration paths and the current-record preview enforce field authority and refuse changed/ended/missing transferred links with `MERGE_RELATIONSHIPS_CHANGED` before partial effects. Unchanged links return automatically, separately from contact/reference selection. Existing snapshots, public projections and completed merges are not rewritten. See ADR 0019.

### Migration 193 — Registry classification filters

A `(organization_id,label_id,person_id)` index supports tenant-scoped classification lookup. A Registry-read-authorized catalogue returns active and retired definitions. New directory/export overloads accept an optional label UUID and intersect it with existing name/profile-state filters before their page/export caps. Null and legacy overloads preserve existing unfiltered behavior and audit shape; selected IDs appear in internal read/export audit evidence. Unknown and foreign IDs produce empty results. Assignment history, public/event projections, direct-table ACLs and separate export authority remain unchanged. See ADR 0014.

### Migration 194 — Booking/event association commands

The existing `booking_event_links` table becomes a command-only application boundary. Creation requires exact event-management scope, plus booking-management authority for same-organization references or an accepted, active, booking-scoped `booking.event.link` grant for cross-organization references. Same-organization requests use no collaboration grant. Event-row serialization preserves one original row/audit under duplicate requests; existing active identical references are reused, while terminal or differently defined associations are refused.

The list projection contains event-owned association IDs/kind/status/time and retains terminal records. It excludes provider commercial/contact fields and guest data. Cached retries revalidate current source/event authority. Existing creator/grant/audit triggers and tenant RLS remain active; direct runtime/auth/worker table access is revoked. No backfill, parallel aggregate or booking/event/snapshot mutation occurs. See ADR 0021. Staff selectors, lifecycle correction and disruption delivery/acknowledgement remain follow-ups.


### Migration 195 — Permission-filtered booking references

An event-history index supports stable association pagination. The existing list command adds an optional nullable `bookingCode` display field only for same-organization bookings under current organization/exact-booking `booking.manage`. External or restricted references return null; another membership in the booking owner organization does not widen the selected tenant projection. Create responses retain the original identity fields. ACLs, tenant context, read audits and terminal provenance remain unchanged. The staff picker uses the existing scoped metadata lookup through a generic API alias. No booking/event data backfill or lifecycle change occurs.

### Migration 196 — Event disruption inbox commands

The existing `event_disruption_resolutions` aggregate accepts same-organization null-grant receipts and retains matching provider grants for cross-organization receipts. A unique event/provider/source-notice key stops duplicate publication; incompatible legacy data requires explicit reconciliation. Provenance/snapshot and the first acknowledgement are immutable, and receipt deletion is refused. Direct runtime/auth/worker access is revoked.

Scoped commands publish a local active-linked source notice under both exact booking/event management, list event-owned receipts under event management, and acknowledge only `received` receipts without rewinding advanced states. Publication snapshots allowlist public notice facts; unsupported legacy snapshots expose null source payload. Event/booking/resource/guest facts do not change. Both commands serialize concurrent duplicates and audit only the initial transition. API cached retries recheck current authority. See ADR 0022; partner publication, email delivery and resolution commands remain open.

### Migration 197 — Attributed event booking link ending

Scoped commands expose the existing active-to-ended association transition. Exact event management authorizes changing the event-owned link without source booking/grant authority. The existing trigger preserves immutable relation/provenance and writes the original actor/reason/audit. Identical terminal retries preserve that attribution; revoked links refuse relabelling and create still refuses reactivation. The fixed reason `event_manager_ended` denotes the command, not an inferred business reason.

Event-row then link-row locking serializes ending with creation and local notice publication. A publication committed before ending is retained; publication after ending is rejected. No source booking, event, reservation, collaboration grant or published receipt changes. Application roles retain command-only access. See ADR 0021; this is no migration/backfill of historical association meaning.


### Migration 198 — Permissioned collaboration lifecycle and unaccepted revocation

The existing revoke command permits proposed or active grants, but the original acceptance constraint incorrectly required a recipient actor for revoked proposals. The forward constraint fix requires genuine acceptance for active/expired grants and allows revoked grants to retain their actual accepted or never-accepted history. Actor/time pairing and revoked-status/time pairing remain enforced. No actors, acceptance facts, rows, permissions or API behavior are fabricated/backfilled. Existing command authority, one-transition audit and retry guards remain unchanged.

Runtime list/detail/action wrappers require organization-scoped collaboration management. Party metadata is allowlisted; detailed review additionally returns explicitly shared scope configuration. No organization directory or underlying provider/guest/commercial records are projected. Reads are audited, raw application-role grant table access is revoked, and acceptance/revocation use existing commands/audits under a grant row lock. Cached acceptance rechecks effective state/window and original actor; cached revocation rechecks grantor authority. Both race orders preserve authentic acceptance/revocation history. See ADR 0023.

### Migration 199 — Published party names and reviewed acceptance

Nullable grantor/recipient display names capture each party's own organization name at proposal/valid acceptance. The trigger reads only the current tenant, freezes published names and leaves legacy unknowns null; no backfill or directory RLS change occurs. Metadata adds party/state/window action hints. Detailed review adds a fingerprint of grant scope/configuration/purpose/validity, using epoch timestamp values for timezone independence. Interactive acceptance locks and rechecks that fingerprint on both first use and cached retries. Existing unpinned programmatic acceptance/idempotency remains compatible. See ADR 0024 and the populated 198-to-199 upgrade rehearsal.

### Migration 200 — Accepted partner booking options

The scoped event chooser reads only incoming active/accepted/effective booking grants with `booking.event.link`. It requires exact event management, omits all existing booking associations before pagination and projects only identities, captured provider name and shared purpose. No provider record/directory/configuration is queried. Current authority is independently checked by existing association creation. Reads are audited; runtime gets only function execution. SQL/browser regressions cover invalid windows/actions/status, exact event scope, source revocation between review/commit, terminal history, unchanged event/provider facts and denial cleanup. See ADR 0021.

### Migration 201 — Narrow managed-booking proposals

The proposal wrapper requires both organization collaboration management and organization/exact-booking management. It calls the existing proposal aggregate with fixed booking scope, only `booking.event.link` and an empty projection. Purpose and finite validity are validated; expiry is explicitly nullable. Existing name capture, initial revision and audit remain authoritative. Runtime receives only scoped function execution. HTTP idempotency normalizes IDs/text/times and rechecks both source authorities on cached creation receipts. Recipient acceptance stays separate, and no booking/event records change. See ADR 0023.

## Source-owned public disruption publications — migration 202

`booking_disruption_publications` retains an immutable deliberately published v1 safe snapshot, owned booking/source notice, accepted recipient/grant, timestamp and stable ID. Unique owner/grant/source notice prevents duplicate publications. Composite source/party FKs, forced source-only RLS, append-only guard and no raw runtime grants retain boundaries. `propose_booking_disruption_sharing` fixes the independent action to `booking.disruption.read`; `publish_booking_disruption_for_partner` checks dual source authority and exact current accepted scope before deriving the public-only snapshot. Source actors are audited privately. Recipient reads, HTTP/UI and event receipt consumption remain open; see [ADR 0026](../decisions/0026-explicit-partner-disruption-publications.md). Private notice RLS and linking-only migration 201 remain unchanged.

### Migration 203 — source publication HTTP replay authorization

`assert_booking_disruption_publication(org, booking, actor, notice, grant)` extracts migration 202's current dual source authority, accepted exact notice-sharing grant/window/configuration lock and owned-notice check. The source publication function and HTTP idempotency replay both use this guard; runtime receives execution only, without raw table access. Existing immutable publication history and ACLs are preserved. No new tables, recipient RLS or managed role permissions are added. Migration 202 remains unchanged.

### Migration 204 — grant expiry after a publication lock wait

The existing publication guard compares validity with `clock_timestamp()` after obtaining the grant lock, rather than the statement-start timestamp. Waiting across expiry therefore denies new publication and cached HTTP responses. Existing rows, snapshots, provenance and ACLs are unchanged. Independent lock-wait API regression verifies denial with zero publication rows.

### Migration 205 — safe partner publication consumption

Adds a recipient SELECT policy only to safe `booking_disruption_publications`, requiring current accepted/effective exact notice authority and an active recipient booking association. Raw application-role table privileges remain revoked. `assert_partner_disruption_receipt` validates actor context/current exact event management, locks the event then the exact notice grant and active association, and checks post-lock wall-clock validity. `receive_partner_disruption` retains one immutable event/provider/source-notice receipt with the original safe snapshot and grant provenance, and one private recipient audit. Existing event receipt reads/acknowledgement continue after withdrawal/link ending; current event authority is still required. No private-source RLS changes, new tables or managed-role expansion. HTTP/UI and full cross-party contention acceptance remain subsequent work.

### Migration 206 — event-filtered partner publication choices

`list_event_partner_disruption_publications(org,event,actor,offset)` requires exact event management and reads only eligible safe publications for active associations of that event, plus immutable captured provider names. It deduplicates source notices, excludes existing event receipts before pagination, returns at most 50 choices and audits access. No private source records, raw application-role table privileges or new role permissions are introduced. Copy uses migration 205's independent current-authority guard; HTTP requests/receipts share the OpenAPI-generated types.

### Migration 207 — advisory source publication control eligibility

`read_staff_collaboration_grant` returns an optional detail-only `canPublishBookingNotice` boolean. Current collaboration management is checked first; only the owning, accepted/effective, exact booking notice scope with empty projection is eligible. Existing `assert_booking_cancellation_permission(...,'booking.manage')` checks current membership and organization/exact-booking role inventory; insufficient booking authority yields false without reading a booking/source row. Incoming, unaccepted, revoked and linking-only scopes yield false. This is a navigation hint; source mutation/replay guards remain authoritative. No table, role grant, raw data privilege, historical row, shared name or acceptance-fingerprint meaning is changed; the replaced function retains its restricted execution ACL.


## Migration 208 — unknown-date organizer postponement

Allows null replacement only for postponement (reschedule still requires one; cancellation forbids one). Replaces existing submit/execute, guest lifecycle and invitation retirement functions with preserved restricted execution ACLs. Existing exact event permissions, actor binding, revision/approval/execution guards and immutable decisions remain. The latest executed schedule decision includes null when gating guest activity, preventing fallback to an older replacement after indefinite postponement. Executed decisions capture the effective original schedule, excluding rejected proposals. Earlier invitation credentials are revoked and queued/failed ordinary sends suppressed; historical schedules/answers and terminal delivery evidence remain. No historical data rewrite, new aggregate, permission expansion, booking/reservation change or automatic financial effect. See [ADR 0027](../decisions/0027-unknown-date-event-postponement.md).


## Migration 209 — organizer disruption response plans

Adds a zero-initialized response-plan revision to the existing receipt and an append-only tenant/event-qualified plan history with recorded actor/time/kind and the observed previous status/kind, preserving legacy projection meaning without inventing old plan actions. Existing source provenance, encrypted resolution notes and first acknowledgement are retained. Event-scoped commands authorize current exact `event.manage` before lookup and after receipt locking; cached replies reauthorize. One expected-revision command appends one plan/audit and sets planning progress without an effective decision or acknowledgement. History is bounded/private; raw runtime/auth/worker access remains revoked. Explicit acknowledgement may record its first stamp after planning starts without rewinding progress or revision. Source withdrawal/association ending does not erase event-owned history. No new managed permission, source-data grant, event/booking/reservation/guest change or PAC activation. See [ADR 0028](../decisions/0028-organizer-disruption-response-plans.md).


## Migration 210 — safe event-change review and post-lock authority

Replaces existing submit/decide/execute event-change functions with the same signatures/ACLs and existing business rules plus an owning-permission recheck after the event lock. Adds audited, bounded staff request and executed-decision read functions requiring exact current event management before lookup and after locking. Allowlisted public request/evidence fields and schedule references/UTC times/timezones exclude internal reasons, approval explanations, generic venue/schedule JSON, staff identities and guests. Submission/approval/execution hints reflect existing role/state checks and never authorize a command. Private projection/hint helpers have no runtime execution grant. No table, historical row, source grant, managed permission, booking/reservation decision or PAC activation changes. See [ADR 0029](../decisions/0029-event-change-review-foundation.md).

## Migration 211 — Reviewed event changes and withdrawal history

`event_change_withdrawals` retains tenant/event/request typed references, prior status/resolution time, recorded actor/display-name snapshot/time and EV1 encrypted reason. Forced tenant RLS, no raw runtime/auth/worker table ACL and an append-only trigger protect history. A request may be withdrawn only while submitted/under-review/approved, by its original requester with current initiation rights or a current kind-specific approver; expected status prevents silently accepting an intervening approval. Existing approval rows and event/booking state remain untouched. Private explanation/withdrawal reads use purpose-specific authority before lookup and after request locks, with audited reads and API-only decryption.

Execution review requires current event management and existing owning preview authority. Its private snapshot is inaccessible to runtime and hashes actor/event/request/schedule/session facts and currently eligible session IDs; only allowlisted facts and the fingerprint are returned. Reviewed execution also requires current execution rights, recomputes under request-then-event locks and delegates to the existing command. Post-execution session-count/outcome verification rejects clock-crossed effects atomically. Changed venue information and ambiguous legacy original schedules require an owning review and cannot execute through these date-only controls. Safe schedule projections add material-change/reconfirmation metadata; history hints add withdrawal/private-read/preview availability without authorizing mutation. Existing command signatures, permission catalogue and PAC grants remain unchanged. See [ADR 0030](../decisions/0030-reviewed-event-change-controls.md).

## Migration 212 — Event response completion evidence

`event_disruption_completion_evidence` links a receipt to an executed same-event decision through typed tenant/event foreign keys and a source-request execution guard. It retains the prior progress/kind, optional exact plan revision, resulting kind, actor/time and fingerprint. Forced tenant RLS, no raw application-role access and append-only triggers preserve history. A projection guard seals proven terminal kind/actor/time/plan revision, while first acknowledgement remains separately recordable. Legacy terminal rows are retained with no invented proof or plan.

Current exact event management permits bounded safe selection/history and explicit completion. Private projection/hash helpers have no runtime execution grant. Commands lock receipt then event, recheck authority after waits and compare actor-bound context/fingerprint and expected plan revision. Completion records the actual cancelled/postponed/rescheduled response without executing another change, inferring timestamp causality, fabricating acknowledgement or settling a provider booking. Earlier intentions may differ and remain in history. No existing data, permissions/presets or PAC activation changes. See [ADR 0031](../decisions/0031-event-disruption-completion-evidence.md).

## Migration 213 — Booking reservation authority after waits

Replaces existing conversion/release function bodies with unchanged signatures/ACLs and business rules plus the same exact grant predicate after the booking lock and before return. Saves the lookup's `FOUND` value across authorization reads. Expiry behind booking or later reservation rows raises insufficient privilege and rolls back all conversion/release/audit effects. Initial authorization-before-lookup, membership/actor binding, accepted-offer/snapshot guards, selected eligibility, capacity/exclusion behavior, lock ordering and response types remain. No table/history/permission/PAC changes or amendment activation. See [ADR 0032](../decisions/0032-booking-reservation-post-lock-authority.md).

### Reviewed booking date-change requests (migration 214)

`booking_date_change_requests` and `booking_date_change_blocks` retain immutable original accepted snapshot identity, source booking revision/code, actor/time, source/review fingerprints, encrypted internal explanation and every original/proposed reserved interval with frozen label/time zone/quantity. Typed tenant/booking source foreign keys prevent cross-booking interval reuse; append-only forced owner RLS and deferred count/uniform-shift guards preserve history. Private source/availability builders feed guarded current `booking.manage` context, preview, record and audited private-detail commands. Runtime has no raw table or private-helper access. A narrow current-authority wrapper supports authorized encryption and cached retries without exposing the older generic cancellation helper. Metadata history is bounded independently of private interval/reason detail.

Advisory availability excludes only the trusted original booking, conservatively counts live holds, combines pooled/named-unit demand and checks exact-unit overlap. No replacement hold or effective amendment is created. Only supported future source intervals with original commercial binding and independent flat spaces are eligible; all intervals move by one explicit UTC duration. Original booking, accepted evidence, physical reservations, approval/customer decisions, events and communications remain unchanged. See [ADR 0033](../decisions/0033-reviewed-booking-date-change-requests.md); commercial source versioning and effective replacement remain gated by the impact audit.

### Commercial confirmation current authority (migration 215)

The existing `confirm_booking_from_offer` body rechecks its unchanged organization-scoped commercial `booking.confirm` helper after draft, offer, offer-revision and booking locks, preserving each lookup's `FOUND` value. Existing-booking retries cannot disclose their receipt using expired authority; fresh confirmation rechecks after effects/audit before return. Signatures/ownership/ACLs, initial actor binding, accepted evidence, quantities, conversion, snapshots, contacts, history, ordering and response remain. No tables, scope expansion, grant/PAC activation or effective amendment is added. See [ADR 0034](../decisions/0034-booking-commercial-post-lock-authority.md).

### Reviewed provider notice email delivery (migration 216)

`booking_disruption_email_deliveries` retains immutable public notice/booking/contact/sender-review snapshots and numbered typed replacement lineage. One cohort can have at most one queued/sending/uncertain/submitted member; replacement follows a definitely failed predecessor. Separate append-only `booking_disruption_email_attempts`, `booking_disruption_email_results` and `booking_disruption_email_reconciliations` retain exact lease attempts, worker observations and encrypted operator evidence. All private tables force owner tenant RLS with no raw app-role ACLs. The worker-only tenant index carries pending organization IDs. Runtime receives scoped contact/review/queue/history/detail/reconciliation commands; private projections are explicitly decrypted/allowlisted by the API.

Current organization or exact-booking management, actor-bound fingerprints and post-wait/final checks protect source/queue/reconciliation. A scoped cohort lock precedes mutations; contact/source share locks remain compatible with worker claims. Attempt identifiers fence late completions, expired/unknown acceptance stays uncertain, definite transient retries are bounded and operator-confirmed not-sent evidence permits only a new explicit reviewed revision. SMTP disabling/rotation or changed recipient ciphertext blocks pending dispatch without silently substituting its snapshot. This never changes booking/event/guest/acknowledgement facts or activates automatic GHB recipient policy. See [ADR 0035](../decisions/0035-reviewed-provider-notice-email-delivery.md).

### Initial commercial source identity (migration 217)

Private `booking_commercial_source_versions` and `booking_commercial_source_heads` bind a booking to its exact immutable original snapshot and accepted offer. This bounded implementation permits only `initial_snapshot` version1; both records are append-only and the head cannot advance. Typed tenant/booking foreign keys and the insert guard reject borrowed or mismatched evidence. Existing original rows and commands remain unchanged. Backfill enumerates the existing owner-only organization index under per-tenant forced RLS; missing or inconsistent original sources receive no invented evidence. The snapshot insert hook initializes the same identity in a genuine confirmation's transaction, so failure or expired confirmation authority rolls everything back.

Only the purpose-scoped audited read is granted to runtime, under the unchanged organization commercial predicate (`booking.manage`, `booking.approve` or `booking.confirm`), checked before lookup, after locks and before return. Metadata and optional exact decimal strings are allowlisted; private documents, contacts and raw table/helper access stay closed. Ledger registration and original recording time are separate; absent legacy values remain null. No amendment, mutable head, current-terms redirection, approval, reservation replacement, communication or PAC activation is introduced. See [ADR 0036](../decisions/0036-initial-booking-commercial-source-ledger.md).

### Date-intake commercial source binding (migration 218; integration pending)

Private append-only `booking_date_change_source_bindings` references the exact tenant/booking-qualified request and initial commercial-source version. Its insert guard enforces the original snapshot match. `legacy_index` records later indexing of compatible historical requests; `reviewed_request` is created by a private hook in the genuine new request transaction. Registration never relabels original review/acceptance/approval time. Original request/block rows and material fingerprints remain unchanged; missing legacy evidence remains unbound.

New preparation requires the exact supported initial head/version, protected by share locks; the opaque review hash additionally binds its identity. Old uncommitted reviews require renewed review, while immutable creation receipts retain the unchanged current-authority retry path. History compares indexed versions without changing old source facts. Existing booking-scoped management remains the only intake authority; no version IDs, commercial documents or new fields are exposed by date endpoints. The head remains immutable version1; no effective amendment or other consumer transition is activated. See [ADR 0037](../decisions/0037-date-request-commercial-source-binding.md).

### Cancellation current authority (migration 219; integrated in PR267)

Five existing bodies change: cancellation preview/execution, request authorization, staff submission and decisions. Their existing organization/exact-booking review/execute predicates run after relevant booking/request/snapshot/policy waits and before protected returns; execution also rechecks existing-effect lookup and after fresh effects/audit. The request helper rechecks after its request lock; submission rechecks after booking/policy waits and final audit; decisions recheck their unchanged kind-specific permission after the request lock and final audit. Saved `FOUND` values preserve original domain errors. No table, signature/ACL, policy, request approval, resource eligibility, timestamp, financial follow-up, response or commercial source behavior changes. In particular, no-release execution and existing-effect replay cannot rely on a reservation-release command to supply their missing authority check. See [ADR 0038](../decisions/0038-booking-cancellation-post-lock-authority.md).

### Booking capability current authority (migration 220; integrated in PR268)

Only the existing issuance, revocation and six-argument external-submission bodies change. Staff commands retain their exact organization/exact-booking `booking.manage` predicate after relevant waits and before returning; issuance checks the requested deadline before insertion and final return. Fresh external submission checks the locked request credential's actual wall-clock deadline after waits/writes and before return, keeping original record timestamps. Expiry rolls back all request/status-capability/use/revocation/index/audit/idempotency effects.

Cached external replies require a share-locked, still-live exact original status credential. Consumed or expired original request credentials can still recover their original receipt while that separate status authority remains valid. Existing payload/key/hash matching, 30-day status lifetime, contact/action scope and response shapes remain; no renewal, new action/permission, source/head transition or effective cancellation is introduced. Existing resolve/status getters already check expiry again in their final query and stay unchanged. See [ADR 0039](../decisions/0039-booking-capability-current-authority.md).


### Cancellation source observations (migration 221; integrated in PR269)

Private append-only `booking_cancellation_request_sources`, `booking_cancellation_effect_sources` and `booking_cancellation_capability_sources` retain typed organization/booking/parent/version identities. Owner tenant RLS is forced; application, authentication and worker roles receive no raw access or private-helper execution. An added effect-scope uniqueness supports its typed FK without changing existing effect rows.

Parent AFTER INSERT hooks observe a compatible immutable initial source in the owning transaction. `insert_observed` describes registration, never customer review, approval or original import time. Unknown future source kinds fail until an explicit adapter exists; unavailable legacy evidence remains unregistered. Registration time and existing historical timestamps remain separate. Existing registrations are immutable and idempotent.

Old request and credential source facts are not backfilled. Only exact recorded effect policy and serialized confirmed-price evidence can receive `legacy_effect_match`. Missing evidence remains unavailable. No current/historical reader, public projection, cancellation rule, credential lifetime, commercial head or effective amendment is changed. New registration waits precede the owning final permission/deadline checks; failure rolls back domain and metadata together. See [ADR0040](../decisions/0040-cancellation-source-record-registration.md).


### Supported current cancellation terms (migration 222; integrated in PR270)

The private invoker `lock_supported_current_cancellation_snapshot` share-locks booking, recorded head/version and original snapshot. A recorded source must be the matching initial_snapshot version1 with exact original snapshot and accepted-offer lineage. Unknown or inconsistent recorded sources fail closed. Missing head metadata preserves the legacy original-snapshot path, without creating a version or assigning consent/provenance. Missing original snapshots retain caller-specific domain errors.

Current cancellation preview, fresh execution, request-mode validation and the effect-policy trigger use the adapter. Its snapshot share lock replaces their original snapshot share lock. The remaining business bodies and all signatures/security/ACLs remain unchanged. Initial confirmation/reservation conversion, retained effect retries and historical queue/detail/status readers remain separate. No current head transition, effective amendment, new permission or public shape is enabled; pending-request/customer/approval/capability/replacement adapters still need owning review. See [ADR0041](../decisions/0041-supported-current-cancellation-source.md).


### Cancellation approval source (migration 223; integrated in PR271)

The existing decision command's approval branch first share-locks the supported booking/head/version/original snapshot before taking its request update lock. It rechecks the unchanged approval permission after source waits. The private invoker `assert_booking_cancellation_request_current_source` then validates any immutable observed version against the current supported initial source and exact booking/snapshot/offer lineage. A mismatch raises the existing stale-revision condition before a decision/audit is written. Missing old request-source facts retain the existing initial-only behavior without fabricated provenance; a compatible initial observation can remain usable when only legacy head metadata is absent.

Rejection/return keep their original decision path. The existing API replay authorizer is unchanged: it runs only for committed retries, so historical receipts remain distinct from fresh eligibility and retain their current-authority checks. No table, signature, permission, timestamp or public result shape changes. Source observations are not customer consent; mutable heads, amended agreements and remaining customer/capability/replacement gates are not activated. See [ADR0042](../decisions/0042-cancellation-approval-source.md).


### Retained cancellation history and request links (migration 224; integrated in PR272)

Private invoker `read_retained_initial_booking_policy` reads the exact compatible initial version independently of the current head. Missing historical observations retain original-confirmation context without invented version/consent; unknown or inconsistent recorded evidence returns an unavailable policy reference. Queue/detail and external context use their typed request/capability observations. The unchanged queue/detail authorization predicates run before lookup and again before return.

Private `assert_booking_cancellation_capability_current_source` admits only a request-purpose capability with compatible supported current initial evidence and exact booking/snapshot/offer lineage. Request context and fresh submission call it before their existing final actual-clock checks; no read consumes a link. Committed submission retries still follow their original exact live-status-authority path before the new guard. Status context and specific status reads preserve existing booking/contact/action scope, including permitted same-contact history and denial of other contacts. No new table, grant, public shape, status lifetime, commercial agreement or head transition is activated. See [ADR0043](../decisions/0043-cancellation-history-and-request-link-source.md).

### Separate date-amendment proposal preparation (migration225; integrated in PR273)

`booking_date_amendment_preparations` is a private append-only, forced-owner-RLS binding between a booking, reviewed date request, supported initial commercial version/snapshot, immutable original draft revision and a separate prepared draft/first revision. Typed tenant foreign keys and unique request/draft bindings preserve provenance and prevent duplicate proposal aggregates. Original and prepared encrypted snapshot hashes describe preparation; they do not establish customer review or acceptance. No existing records are backfilled or modified.

The context/creation/receipt commands require both current booking management for this booking and organization draft management. They retain those predicates after owning waits and on cached retries. Supported structured original source dates and uniform shifts, capacity/resource lineage and fresh advisory availability are checked independently of the API's authenticated decryption, bounded canonical requested-window normalization and re-encryption. Raw answers and intake explanations never enter the context response. Preparation copies planned configuration into canonical draft aggregates; original answers, reservations, approvals, offers and commercial heads remain intact.

Purpose guards on new public offer capabilities and ordinary booking records prevent accidental initial-booking fulfillment of a proposal. The existing issuer rechecks unchanged management authority and actual validity before credential insertion and return after the added purpose lookup. No new permission, public amendment capability, successor source, effective amendment, hold conversion, event change, notification or settlement is activated. Staff proposal navigation/editor integration and reviewed delivery/customer acceptance/fulfillment remain subsequent work. See [ADR0044](../decisions/0044-booking-date-amendment-draft-preparation.md).


### Staff proposal capability (migration226; integrated in PR274)

The existing booking date-change context adds only `canPrepareAmendment`, evaluated from existing booking management plus independent organization draft management. It rechecks the independent draft deadline after its permission-row locks, catches absent/expired proposal authority as false while retaining the exact authorized booking history, then rechecks existing booking management before return. No table, permission, grant, signature, tenant projection or managed-platform authority changes. Request-specific preparation eligibility and the225 purpose/receipt guards remain separate and authoritative.


### Canonical draft offer discovery and catalogue creation time (migration227; local implementation)

`get_booking_draft_offer_reference` is a runtime-only security-definer read for a known draft. Existing organization draft read/manage is mandatory; current organization booking management additionally permits discovering the canonical offer ID. Other draft readers get false/null. Current actor/tenant and unchanged grant predicates are rechecked after permission and metadata waits; no cross-tenant reference, raw table access or managed grant is introduced. Null is not a fabricated offer or customer action.

The existing price-list reader previously projected an absent `created_at` column. A nullable column is added without a data backfill, followed by a default for subsequent inserts. Existing creation times remain unknown; revision/audit times are never substituted. The explicit collection contract/client permit historical null. Its existing projection/body is preserved except final unchanged management/actual-deadline checks before return. No price, policy, revision, booking, reservation or commercial head is rewritten. Canonical internal proposal pricing remains separate from delivery, formal approval/customer acceptance and effective replacement;225 purpose guards still block ordinary fulfillment.

## Customer offer post-wait deadline (228 / ADR0045)

Forward228 retains the existing054 customer-decision function signature, security/ACL and business body, refreshing its decision clock only after capability/offer/exact-revision waits and state checks. Fresh acceptance/rejection use the actual clock for both deadlines; the existing expired transition remains committed and exact idempotent receipts retain their original decision/time. No table, grant, public shape, policy or amendment activation changes.

## Current offer review/approval authority (229 / ADR0046)

Private `assert_booking_commercial_permission_current` invokes the unchanged091 actor/tenant/membership/organization/known-permission predicate and then evaluates the same grant clock after its locks. Runtime/authentication/worker roles cannot execute it directly. Existing offer and approval readers keep their any-of manage/approve/confirm audience and exact projections with post-read authority checks. The approval command preserves approval-only authority, issued/accepted/current revision, pinned rules, independent approver, counts and history; checks after owning waits, before mutation and after audit make stale attempts roll back completely.

Runtime-only `assert_booking_offer_approval_receipt` checks current approval action authority and exact offer/revision binding after its own locks. The API uses it for cached approval responses, preserving a recorded receipt after later successors without authorizing a replacement decision. Existing signatures/security/ACLs and business bodies stay intact apart from the documented authority/FOUND additions. No table, new permission definition/managed grant, policy, public shape or amendment activation changes.

## Exact amendment commercial review context (230 / ADR0047)

Runtime-only `read_booking_amendment_commercial_review` derives a preparation from a known same-organization offer after current commercial read authorization. It preserves the existing217/229 organization manage/approve/confirm audience without adding draft-management authority. The original booking is locked before its request, prepared new draft, proposal offer and latest draft-state offer revision; original immutable aggregate evidence is read without inverted row locks. Current initial source/version/snapshot/request fingerprint and exact current priced draft lineage must match. Pinned policy identities, exact decimal prices, requested dates, terms/requirements digests and actor bind the stable fingerprint; transient check time is excluded.

Source/proposal/offer deadlines and current permissions are checked after owning waits/audit. Explicit metadata omits private explanations/answers/contacts/credentials; audit is safe read-context metadata. API flags remain advisory-only/not-effective. There is no table, business mutation, new permission definition or source-head/capability/reservation activation. This is not an issuance, recipient, availability, customer or approval fingerprint; all owning downstream checks and225 purpose guards remain required.


## Immutable commercial space display labels (231 / ADR0048)

New canonical priced revisions capture same-organization `venueSpaceCode` and `venueSpaceName` inside each existing `terms_snapshot.spaceLines` entry. The existing063/064-transformed save body changes only that snapshot read and its immediately following current management/actual validity checks. Public065 successor reads the recorded fields without a current catalogue join. Missing historical code/name is null; existing terms/data remain untouched and space lines remain present. No new table, inferred old label, grant, source-head change, amendment issuance or reservation mutation is introduced.


## Exact original/proposal customer-facing preview (232 / ADR0049)

Private immutable `project_booking_offer_customer_terms(jsonb)` is the previous customer terms allowlist, extracted without catalogue access or value changes. The ordinary public reader retains its exact capability/locale/state/projection body apart from this call. Runtime/auth/worker roles cannot execute the helper directly. Runtime-only `read_booking_amendment_customer_preview` reuses230 current source/request/prepared proposal context, then reads exact immutable original/proposal snapshots without original aggregate row locks. Its purpose-bound stable preview fingerprint includes the actor-bound commercial fingerprint and both safe projections. Exact decimal-string price summaries remain separate from public line quantity/amount fields.

Current permissions and actual source/proposal/offer deadlines are rechecked after the added preview audit/source read. Explicit API projection excludes arbitrary answers/configuration/contact/approval/internal fields and rejects mismatched proposal dates/prices/context or malformed metadata. Staff bilingual saved-preview details clear with context/proof changes and never issue credentials or authorize a recipient, delivery, agreement, approval or effective replacement. No table, permission definition, managed grant, source-head or reservation mutation is introduced.


## Current date-only amendment capacity review (233 / ADR0050)

Private invoker `booking_date_amendment_plan_matches` compares the original/proposed requested window/time zone, exact shifted space/block/capacity multiset and resource-type/quantity/configuration multiset. IDs/codes/labels of resource lines are not physical demand identities; duplicate demand remains counted through `EXCEPT ALL`. Missing/mismatched plans are unsupported. Runtime/auth/worker cannot execute it directly.

Runtime-only `read_booking_amendment_capacity_review` reuses230 current known-offer commercial authority and immutable request,218 supported current original source and214 target availability calculation. It takes no original aggregate row locks, creates no hold and returns no private plan/source/conflict data. Added reads/audit are followed by current authority, source material equality and actual original/proposed-reference/draft/offer deadline checks. A changed physical plan returns `supported=false`, `available=null`, reason `proposal_plan_changed`; supported availability remains advisory. Fingerprints bind actor/current commercial/material source/target result. No table, managed grant, public credential, recipient, source head, reservation release/replacement or fulfillment is activated.


## Explicit amendment recipient authorization (private234 / ADR0051)

`booking_amendment_recipient_events` is a forced-tenant-RLS, append-only journal of explicit selection, replacement and withdrawal. It retains the exact proposal/commercial context, original-booking contact, encrypted name/email snapshot, actor and recorded time. A server-only sequence orders events; previous-event foreign keys retain the chain within one tenant/offer. An exact insert guard verifies current management authority, proposal/booking lineage, preceding event and contact snapshot. Runtime/auth/worker have no table or sequence access.

The staff reader and command use existing organization `booking.manage`, then230 known-offer context and booking-before-request/proposal locks. They serialize the journal with an organization/offer advisory lock. Actor-specific selection/withdrawal proofs bind the current commercial fingerprint, latest event and contact identity hash. No role, primary flag, notice usability or cancellation action supplies authority. A later event, revision or name/email identity change invalidates old review proof; old records remain historical. Unsupported/expired commercial context cannot supply current selection authority.

The API projects only authorized contact choices, current/retained selection status and immutable receipts, using ECP1 `other`/`email` purposes. Idempotent receipts do not assert current authority and require current management access after cache waits. Fresh reads/writes recheck source/proposal/deadlines after journal/contact/insert/audit waits; failed writes roll back the journal and audit effects. Independent approval/confirmation readers keep their existing contract without contact access.

No public credential, ordinary-offer purpose guard, approval/customer decision, source head, physical protection, SMTP queue or managed permission is changed. Public-link issuance/revocation and effective replacement retain their separate owning gates. Verification status remains in project state; private DDL is not deployed acceptance.

## Initial confirmation catalog ordering (private235)

[ADR0052](../decisions/0052-booking-confirmation-catalog-lock-order.md) adds a private current-confirmation-authority helper and changes only `confirm_booking_reservations` and `reserve_resource_unit` bodies. Conversion locks held-resource units by ID, then their pools by ID before reservation cleanup/conversion; the unit primitive explicitly locks unit then pool. Existing source binding, organization/exact-booking authority, command signatures/ACLs, ordinary confirmation count guard and historical records remain intact. No new table, public API or amendment fulfillment is introduced. Published1–234 remain frozen.

## Draft reservation parent ordering (private236)

[ADR0053](../decisions/0053-booking-draft-reservation-parent-order.md) adds a private invoker helper to lock the immutable revision's tenant-qualified draft root before draft-target resource reservation catalog locks. Only the two resource primitives receive conditional calls, before their existing future-expiry checks. No new state eligibility or authority is inferred; booking/maintenance targets and existing signatures/ACLs/security remain unchanged. No table/data backfill/API change; published1–235 remain frozen.

## Retained amendment recipient history (private237)

[ADR0054](../decisions/0054-booking-amendment-recipient-history.md) adds only `read_booking_amendment_recipient_history(uuid,uuid,uuid,uuid)`. It validates current organization management and known amendment/booking/offer lineage, reads immutable journal snapshots with a bounded exclusive event cursor, audits access and rechecks authority. No current source/deadline/contact identity is substituted into history; no selection proof, table/data backfill or old routine change. Current-recipient commands, public-purpose guards and original facts remain intact. Published1–236 remain frozen.

## Private amendment issue context (private238)

[ADR0055](../decisions/0055-booking-amendment-agreement-issue-context.md) adds only a private invoker helper, `booking_amendment_agreement_issue_context(uuid,uuid,uuid)`. It composes existing exact customer/commercial context and advisory capacity, serializes the recipient journal, verifies the selected recorded/current identity and rechecks source/authority after its audit. The proof binds actor/source/terms/selection/identity and excludes advisory capacity. No table/data backfill, old routine change, runtime execution grant, API, credential or effective transition. Published1–237 remain frozen.

## Private amendment issue bindings (private239)

[ADR0056](../decisions/0056-booking-amendment-issue-bindings.md) retains the existing `offer_accept` capability shape and adds immutable `booking_amendment_offer_issues` under forced tenant RLS and no application table grants. Exact source/proposal/recipient/contact/customer snapshot/locale/deadline evidence is bound to the organization, offer revision and token hash by a deferred composite foreign key. Private issuance serializes on the original booking before proposal locks, validates238, admits only an exact purpose binding, reuses canonical issuance and rechecks current source/identity/authority/deadlines after the canonical audit. Existing booking-purpose rejection remains. Bound credentials permit only monotonic use/revocation and retain immutable scope/history. Retained private revocation rechecks current management after waits/audit without future-date or current-contact prerequisites. Existing public offer read/decision bodies add only an explicit amendment rejection; ordinary signatures/security/behavior remain. No runtime execution grant, new API, public decision, SMTP delivery, hold, source-head transition or effective replacement is activated. Published1–238 stay frozen.

## Private amendment customer context (private240)

[ADR0057](../decisions/0057-booking-amendment-customer-agreement-context.md) adds immutable `booking_amendment_agreement_context_receipts`, linking exact issue/public fingerprint/displayed locale to canonical external decision history and its capability idempotency key. Tenant-qualified FKs, exact insert guard, forced owner RLS and append-only mutation rejection preserve meaning; expired request contexts are not accepted agreements. A private copy of228's canonical decision engine removes only239's legacy-client gate, while existing public signatures/bodies remain unchanged. Private parent ordering and current source/proposal/selection/identity/deadline checks surround canonical decisions and new context/audit writes. Exact retained retries precede fresh eligibility and verify recorded locale/context. The historical staff issuer need not retain its role for the valid bearer. Forward240 preserves053's first terminal-revocation instant during canonical use consumption without allowing scope reset or unrevocation. All six new signatures and table remain private. HTTP routes/requests are unchanged; new OpenAPI components describe only private projection types. Future publication must explicitly distinguish customer-enabled issues from older private credentials. No source-head/reservation/approval transition, SMTP or effective replacement. Published1–239 remain frozen.

## Explicit amendment customer publication (241, in progress)

[ADR0058](../decisions/0058-booking-amendment-customer-publication.md) adds immutable `public_access_enabled` and nonsecret `derivation_nonce` to issue bindings. All pre-existing private issues remain false/null and closed; neither may be promoted or rewritten. A separate six-argument issuer preserves239's current authority/source/contact/terms/deadline checks and records explicit publication. Nine narrow adapters alone receive API-role execution;239/240 engines and raw tables remain private. New public wrappers distinguish ordinary offers, private amendments and explicitly published amendments; version-aware views and strict original/proposed acknowledgement are mandatory for amendments. Ordinary delegation and canonical agreement history remain intact.

A separate exact booking/request locator exposes only current offer identity/lifecycle to organization booking managers, without opening the separately protected draft; booking-scoped management alone receives no offer identity. Retained staff issue history is paginated by immutable revision number and contains recorded recipient evidence, lifecycle and explicit customer decision context, without credentials or derivation material. A current original issuer may explicitly request an active link after source/contact/deadline checks and audit; API reconstruction must match the stored token hash and fails closed after key rotation. Raw credentials stay outside stored idempotency receipts, audit metadata and status. Revocation preserves first timestamp/history and remains available after source/contact/deadline changes. No original booking, approval, reservation or commercial head is changed by agreement. Local implementation/acceptance remains under verification; no release or owner preview activation.


## Private amendment approval evidence (242, in progress)

[ADR0059](../decisions/0059-booking-amendment-approval-evidence.md) adds only a private retained reader over an exact published issue, immutable offer revision and existing canonical approval decisions. It preserves the established organization commercial read audience without a draft-management prerequisite. Original booking → request → proposal draft → offer → revision locks serialize the projection with canonical approval writers, and current authority is checked after waits/audit. Pinned requirements, canonical decision IDs/counts, customer-safe original/proposed terms and immutable evidence identity are separate from the mutable latest-revision/state markers. Historical evidence survives policy publication, customer agreement, metadata/source changes, successors and expiry; it does not claim current fulfillment eligibility. No second approval ledger, mutation command, runtime grant or source/reservation transition is introduced.


## Authenticated amendment approval review (243, in progress)

[ADR0060](../decisions/0060-booking-amendment-staff-approval-review.md) adds one narrow runtime reader over private242's exact published issue and canonical pinned approval evidence. Known offer/optional retained issue scope uses the existing organization commercial audience without draft permissions. The extra review audit is followed by actual-clock read/approval checks; a manager may retain read access while expired approval actions are removed. Per-rule action hints reflect the existing canonical command's current authority, latest issued/accepted revision, actor history, counts/blocking and creator separation. The command and its retained receipt authorizer remain unchanged and authoritative. Older private issues and raw tables/private engine remain closed. No ledger, approval rule, source/head transition, reservation or effective replacement is added.

## Private recorded amendment commercial evidence (244, integration pending)

[ADR0061](../decisions/0061-booking-amendment-commercial-evidence.md) adds one private invoker reader for an exact published issue. It verifies initial source/request/preparation/proposal/policy lineage, composes the canonical customer history with the exact amendment acknowledgement/idempotency receipt, and reuses private242's pinned approval evidence. Accepted state alone is insufficient. The stable recorded fingerprint excludes bounded advisory source/latest-state observations. Current organization commercial authority is checked before lookup and after the new waits/read audit. Older private issues remain closed; runtime/auth/worker/PUBLIC receive no execution or raw-table grant. No new ledger, source kind/head, booking/reservation write, effective amendment or fulfillment permission is introduced.

## Private current amendment source review (245, integration pending)

[ADR0062](../decisions/0062-booking-amendment-retained-agreement-source-review.md) records the owner's retained-agreement rule: an already acknowledged accepted agreement survives quote expiry and later contact edits. One private invoker reader composes244 with current initial-source/material, exact accepted/current proposal, future dates and the existing time-shift plan comparator. It rechecks source/current authority after the outer audit and evaluates actual dates; changed source, incomplete agreement, historical proposal and unsupported plans cannot pass this bounded replacement review. No public link extension, runtime grant, source/head transition, hold or physical effect follows. Final serialized availability, required holds, cancellation/capability dispositions, atomic replacement/recovery and explicit staff fulfillment remain separate.


## Date-only amendment fulfillment (implemented246)

[ADR0063](../decisions/0063-booking-amendment-fulfillment.md) defines the bounded first date-only change from unchanged initial version1. `booking_amendment_effects` is a private forced-RLS append-only physical/commercial effect, tied to the exact published issue, canonical acknowledgement and approval evidence, old/new reservations and source versions. It is not a second command receipt store. Source version2 `amendment_offer` retains the immutable initial snapshot anchor and exact issue; guarded head transition and deferred completeness require the same booking's complete shift. All published1–245 bytes stay frozen.

The apply transaction locks current booking/source/request/proposal and ordered resource/catalog owners; it reconciles only this proposal's holds, privately releases old rows, secures real bounded target holds and converts before atomic effect/head/audit/outbox commit. Self-overlap has no committed protection gap. Typed current terms distinguish initial versus replacement commercial documents; original snapshots/source-offer identities and retained replay remain unchanged. Current cancellation approval/execution, source capture, request/capability guards and historical policy lookup follow their owning current or retained identity. Old requests cannot gain new-source authority even when policy IDs match.

Only three purpose-bound authenticated wrappers receive runtime execution; raw engine/table/proof helpers remain unavailable to runtime/auth/worker/PUBLIC. Fresh apply requires current organization `booking.confirm`, exact expected revision/review, complete agreement/approvals, current source/proposal, future dates and final holds/availability. Canonical API idempotency stores only the safe receipt and rechecks authority/dates after response storage before commit; retained replay checks current receipt authority. The outbox entry performs no automatic event, email or payment change. The exact applied proposal closes as confirmed, with fresh held-row insertion guarded after natural-key receipt recovery. Confirmed-booking reservation primitives take the booking parent before catalogs, avoiding a reproduced pre-FK cycle with fulfillment; existing signatures/ACLs/scopes remain unchanged. SQL246 has passed local migration/upgrade/preservation, multi-pool/unit workflow, contention and recovery tests in disposable databases; exact-head/post-merge integration and release acceptance remain separate.


## Private partner introductions (implemented247–248)

[ADR0064](../decisions/0064-private-partner-introductions.md) adds three private relations without replacing collaboration grants. `collaboration_partner_introductions` has forced tenant RLS and immutable captured identity, issuer, hash, derivation nonce and finite validity; only the first revocation can be recorded. Forward248 makes organization/issuer/command nonce unique and resolves retained issuance by that context before comparing hash/expiry, so cache expiry and key rotation cannot mint another link for the original command. Ambiguous existing nonces fail migration rather than rewriting history. `collaboration_partner_introduction_lookup` is a private exact-hash shared-identity index with exactly seven columns (hash, organization/introduction identities, captured name, issuance/expiry/revocation). It has no application/auth/worker/PUBLIC table privileges, directory function or tenant-context switch. Guarded synchronization preserves the exact source projection. `booking_collaboration_introduction_proposals` is an append-only forced-RLS source/recipient-party provenance pointer to the existing canonical grant, exact review fingerprint and purpose-digested command nonce. It is not a second grant or approval aggregate.

Current organization-scoped `collaboration.manage` controls deliberate issuance/history/revocation; link recovery additionally requires the original current issuer and a valid introduction. Provider review/submission requires both existing collaboration authority and exact `booking.manage`. A purpose-bound HMAC credential is re-derived using existing configured key material and immutable issuance context; recovery verifies its expected stored hash. Raw credentials never enter stored command receipts, nonce keys, provenance or audit. The server digests caller idempotency keys, including callers that mistakenly supply a credential as the key. No new permission string, inheritance, membership or PAC activation follows.

The actor/book/identity/kind/purpose/period fingerprint is concurrency evidence. Fresh proposals delegate the existing201/202 commands, serialize against revocation, and recheck current authority/expiry after relevant waits and final response storage. Retained receipt recovery checks current authority and unchanged canonical meaning, independently of later introduction expiry/revocation and ordinary cache retention. Metadata adds a separate nullable captured-introduction name/time; original acceptance names, fingerprints and lifecycle retain their meanings. New functions have explicit search paths/ACLs; old table policies, rows, function security and other function bodies remain unchanged. Populated246 preservation, runtime/SQL/browser checks and verified307/308 corrective integration are recorded in project state; release acceptance remains separate.


### Ordinary event-role expiry — forward249 (verified PR310)

[ADR0065](../decisions/0065-explicit-event-role-expiry.md) adds `eogp.grant_member_event_role(uuid,uuid,uuid,uuid,uuid,timestamptz)` over the existing `user_role_grants.expires_at` and tenant access lock. No table, RLS, policy, existing routine, historical row or permission catalogue is changed. Equal current scope/expiry recovers one grant; changing its lifetime requires explicit revocation and a new assignment. Current authority and finite future expiry are checked after target waits; grant/audit failure rolls back together. The existing six-argument grant/revoke SQL function remains unchanged. PR310 is verified through all five exact-head and post-merge checks at main `4d4df7c9a544b9cc62c91a2c9cfb44d3d870b4b4`; the full tested/merged tree matched. SQL1–249 is published and frozen.

### Existing-account staff invitations — forward250 (verified PR311)

[ADR0066](../decisions/0066-existing-staff-membership-invitations.md) adds tenant-owned, forced-RLS `organization_staff_invitations` with immutable captured recipient identity, encrypted authored email, purpose-bound credential hash and retained terminal history. A private exact-hash lookup locates one invitation; a private per-user attempt window enforces the separately committed authenticated request limit across workspaces. Runtime/auth/worker receive no direct access to these tables. Only purpose-bound runtime functions are executable; internal helpers have explicit revoked ACLs and fixed search paths.

Issuance/replacement/revocation require current tenant management authority. Replacement retains the original captured account; unknown issuance cannot retarget itself after later account creation. Recipient commands derive identity from the actual existing source staff session, acquire source/target access locks in stable order and temporarily install only the target tenant context. Acceptance inserts one new ordinary membership and audit, with no account change or role grant, and stores its canonical receipt in the target invitation rather than the unrelated source command cache. All prior membership states require their separate lifecycle. Exact accepted submission recovery preserves the original receipt without reinstating membership or requiring historical issuer authority. Old routines, permissions and published SQL1–249 remain unchanged. Local verification and remaining integration gates belong in current project state; PR311 is verified through exact-head and actual post-merge checks at main `548fe96b7e4b680ab4b34ed574c8f2c33e21a922`. SQL1–250 is published and frozen; no shared development database or owner preview has been activated.

### Reviewed matching contacts — forward251 verified bounded implementation

Verified bounded [ADR0067](../decisions/0067-reviewed-matching-registry-contacts.md) changes five existing function bodies and adds one private copy of the unchanged legacy merge implementation. No table, historical row, permission catalogue or existing routine ACL/owner is changed. Equal-consent matching email/phone contacts may be retained as distinct original records only through an explicit `retain_matching_contacts` choice and a fresh matching-aware review. Competing primary flags, different consent, internal source duplicates and unrelated merge blockers remain. Old transfer choices cannot authorize this case.

The original public twelve-argument merge function keeps its identity and receives the new guard, so existing compatibility calls cannot bypass the matching choice through a renamed cached target. Expanding a matching destination route advances its current contact revisions, invalidating older contact editors. The existing source transfer journal and current-record restoration retain their meanings. Read projections add current `matchingCount` and `matchingContactsPresent` metadata without exposing normalized fingerprints.

Contact preference writes preserve single-record behavior and primary-only matching edits. Explicit withdrawal updates every current record of that tenant/person/kind/fingerprint and clears primary flags atomically with affected-ID audit. Other individual matching-group consent changes are refused pending a separate evidence-aware decision; no consent ranking or automatic opt-in is introduced. Unrelated people and routes remain independent. Current authority is rechecked after parent and final audit waits. Published SQL1–250 remains frozen; candidate verification and integration status are recorded in project state.

### Reviewed separate event draft copy — forward252 (verified bounded integration)

[ADR0068](../decisions/0068-reviewed-event-draft-duplication.md) adds five routines and a tenant/actor/hashed-nonce unique partial index on existing append-only audit evidence. No relation, published routine, permission catalogue, RLS policy or historical row is rewritten. The private source projector fingerprints current source details/schedule and up to200 outlines; public context, copy and retained-receipt functions require the actual authenticated session and current organization-scoped `event.manage`. Event-only grants cannot create another event. Selection is explicit, bounded100 and rejects unsupported legacy code/title shapes instead of normalizing them. Canonical creation supplies new IDs, mandatory dates, an empty draft capability set and individually selected unscheduled planned sessions; description defaults off. Existing source rows and all excluded guests/credentials/grants/bookings/history remain independent.

Current authority is rechecked after waits and final audit/response storage. Exact retained nonce/body recovery survives ordinary command-cache deletion and later source edits; changed choices require another nonce/review. The audit stores hashes, exact new-ID receipt and source identity, without source descriptions, credentials or guest facts. Populated251 preservation verifies every prior function definition/ACL/owner, table authority/policy, row digest and historical ledger. Integration status belongs in project state; no runtime migration activation, PAC or production acceptance follows.


### Ordinary organization operational roles — forward253 (verified bounded integration)

[ADR0069](../decisions/0069-ordinary-organization-operational-roles.md) records the owner's approved subset: organization-wide `event.manage`, `guest.registry.read`, `guest.registry.manage`. Definitions and explicit colleague assignments use canonical roles/role_permissions/user_role_grants. An additive unique audit nonce index and eight new routines preserve exact immutable definition/request hashes and historical receipts. No table, permission catalogue, managed provisioning, published function, RLS policy or historical row changes. SQL1–252 is frozen.

Issuer authority requires an actual current session, active account/member/organization and independent ordinary organization-wide management plus every selected permission. Tracked platform-managed grant and role IDs cannot qualify. Catalogue scope must remain expected. For each required permission, longest current ordinary grant coverage is selected; the overall ceiling is the earliest of those maxima. Indefinite assignment requires all such coverage indefinite. Post-wait and final authority/session/expiry checks protect writes and cached/recovered replies. Self-assignment is refused.

Only newly authored immutable operational definitions can be assigned, retired or have their own attributed assignments revoked here. Exact review binds target identity/access revision, definition, source authority, current target grant evidence and expiry. Revocation preserves original expiry and unrelated grants; retirement blocks new assignments while retaining existing ones. Actor/org/action/hashed-nonce retained receipts survive ordinary cache expiry and cannot recreate revoked/expired authority. Paged context is bounded50, exposes only current eligible metadata and returns a non-directory unavailable projection for ineligible authority. API receives session identity only from authentication; UI holds pending exact retry data in memory and clears private state on scope/denial/exit. Current verification and integration limits remain in project state.


### Reviewed import of existing categories — forward254 (verified bounded integration)

[ADR0070](../decisions/0070-reviewed-guest-import-categories.md) adds six routines and replaces two public bodies while preserving their identities/ACLs/owners; no table, role assignment, permission catalogue, historical record or RLS change. Unchanged private copies retain preceding import/read behavior with runtime/auth/worker/PUBLIC execution revoked. Legacy batches keep their original shapes and command semantics. New mapped category batches use the existing versioned mapping snapshot and encrypted source/normalized rows; invalid source strings are not copied into plaintext metadata. Known row/category IDs/codes/labels are bound explicitly.

Preparation and selected-row commit use exact active categories of the current event, with event-before-category locking. Unknown/invalid/retired codes become row diagnostics. Existing roster category changes cannot be combined with a profile update here; blank mapped values preserve existing categories and leave new links unassigned. Canonical profile/link and category commands commit atomically with batch/audit state, or fully roll back. Committed retries return original counts and never reapply categories edited later.

The actual authenticated session is passed from the API. Current account/member/organization, existing import permissions and relevant reference-field rights are rechecked after waits/final audit and on cache recovery. Current managed access retains ADR0015 semantics; no delegation or PAC change. The member's organization Registry grant can combine with independently scoped event guest grants. Optional category mapping does not reinterpret legacy unmapped files, create catalogue options or import protected contacts/tags/custom fields. Exact-head/post-merge status belongs in project state.


### Current Registry label restoration — forward255 (verified PR321)

ADR0071 adds five owning routines and one unique applied-audit index; no table or permission. Existing merge/profile/assignment/journal/restoration records are reused. New explicit current-label review/commit retain every public strict entry point and prior routine body/ACL/owner. Actor/session/current authority and original contact/reference review compose with canonical unchanged relationship guards. Epoch-based current assignment/definition fingerprints bind choices; selected existing rows move with current attribution, removed rows remain absent. The append-only applied audit records safe IDs/counts, hashed key/payload and recoverable original receipt; no raw keys/private values or journal rewrite. Exact retries never reapply later label edits. History projection adds optional returned/kept/removed evidence.

### Email-proven staff enrollment — forward256 (verified PR322)

[ADR0072](../decisions/0072-email-proven-staff-enrollment.md) reuses `organization_staff_invitations`, global users and memberships. Private forced-RLS `staff_email_enrollments` captures the exact normalized-address identity digest, authored locale, public HTTPS application address and SMTP revision, plus fenced dispatch/proof-use state. `staff_enrollment_email_attempts` and `staff_enrollment_email_results` are append-only forced-RLS evidence. These tables have no direct runtime/auth/worker grants. The private global `staff_enrollment_email_tenant_queue` contains only tenant/wake-up timestamps; `staff_enrollment_attempt_windows` contains pseudonymous bounded request counters. Their exact fields and zero direct application grants are checked explicitly. Worker discovery is a narrow definer, without granting direct queue reads.

Only new email-purpose companions may bind an originally NULL invitation to the proven exact email identity during atomic acceptance. Old NULL and captured existing recipients cannot be retargeted; legacy list/link material excludes the new proof purpose. Three existing routine identities/ACLs persist with these reviewed body extensions; all unrelated bodies, old table RLS/ACL/policies, old row digests and ledger entries remain unchanged. New users become ordinary active accounts only after actual proof use, with recipient-owned Argon2id credentials and `email_verified_at`; an independently reviewed bounded role assignment remains necessary. Existing identities/credentials/verification/membership states are preserved. A keyed intent receipt recovers one effect without storing password material; actual deferred audit FKs are checked at commit.

The same worker privately derives purpose-separated hash-bound proofs and uses current issuer/configuration/deadline/lease checks. Submitted, uncertain and accepted are distinct facts. Unknown transmission never blindly retries; explicit replacement invalidates the old proof. No booking capability is manufactured for enrollment audit. See ADR0072 and project state for full verification and integration boundaries; published SQL1–256 is frozen.


### Current Registry relationship restoration — forward257 (verified PR323)

[ADR0073](../decisions/0073-current-registry-relationship-restoration.md) adds five routines and one unique applied-audit index, reusing existing merge/profile/relationship journals and current-record restoration. No old routine, permission, table, policy or journal is changed. Review binds actual session, current independent field authority, ordered original parents, current journalled rows, canonical epoch hashes and current labels/contact/reference evidence. Selected unchanged active relationship IDs return to their original endpoints with creation attribution intact; unselected links stay, ended links remain ended, missing IDs stay absent and new-ID re-additions are excluded. One atomic correction retains returned/kept/ended/missing IDs and an exact recoverable receipt. Cached and retained recovery recheck current authority and never reapply later edits. Existing strict paths and unsupported active-edit/open-history guards remain. Integration and acceptance status belongs in PROJECT_STATE.


### Tenant member access inspection — forward258 (verified PR324)

[ADR0074](../decisions/0074-tenant-access-inspection.md) adds one private current-session authority helper and one runtime reader. No existing routine, catalogue, role, grant, table, ACL/RLS policy or prior row is rewritten. Reuse the selected-tenant organization.manage directory boundary and exact organization/exact-event grant predicates. Complete current permission summaries are independent of the 50-source history page. Sources retain role/scope/issuer, assignment/expiry/revocation facts and exact tracked managed provenance; current role definitions are labelled as current, not reconstructed historical snapshots. Target membership/account usability suppresses current summaries without discarding source history or exposing global account details. Actual caller authority is checked before projection, after waits and after minimal read audit; observation time identifies the source snapshot, and caller authority is checked again after the complete projection. Existing explicit event/operational/member corrections remain owning commands. ADR0015/PAC activation and delegation authority are unchanged. Integration status belongs in PROJECT_STATE.

### Ongoing Registry event references — forward259 (published/frozen)

[ADR0075](../decisions/0075-ongoing-registry-event-references.md) owns the integrated bounded workflow. New explicit session-bound merge/recovery entry points retain original participation records. The old command now blocks ongoing destination/direct-alias records and requires the explicit mode, including after parent waits; closed-only transfers retain their existing pipeline. Canonical links/imports, archive guards and new-record restoration use the existing identities and current scoped authority. Nullable recipient reference/version contexts on invitation revisions and notification recipients fence new plans; historical contexts remain NULL and cannot regain validity through later merge/restoration. Invitation issuance, audience preparation, queue/claim and final submission use their owning current evidence; stale plans cannot be retargeted. A separate nullable invitation-link audit actor FK corrects the real public RSVP commit path without changing booking capability FK or existing actor kinds; actor shape requires exactly one appropriate external identity. Resolver base64 normalization retains the strict API contract. Populated258 preservation verifies all203 table digests/ACL/RLS/policies and the prior ledger,874 prior routine identities/owners/ACL,22 explicitly replaced owning bodies,27 added routines, and exactly three nullable unbackfilled columns with their intended constraints. Real isolated HTTP/TLS, Chromium/Firefox, observed concurrency/expiry/rollback and fresh legacy/auth checks pass locally; all five exact-head and actual post-merge checks pass as recorded in PROJECT_STATE.


### Organization contact profile — forward260 (published/frozen)

[ADR0076](../decisions/0076-organization-contact-profile.md) extends the existing organization profile with nullable `organizations.contact_details`, a bounded object containing optional general business email/phone/website/address. Historical rows remain NULL; read projections expose all four nullable keys to active selected-organization members. Omitted patch keys preserve current values, explicit null/blank clears, and the legacy six-argument writer preserves the new column. No public, partner, delivery or historical artifact projection changes.

The new eight-argument owning writer binds the actual authenticated session, serializes with organization-access changes, locks the organization with no-key-update (compatible with receipt FK key-share locks) without a share-lock upgrade, enforces the existing revision and rechecks clock-sensitive session/organization.manage before returning. The API rechecks completed receipt recovery and final commit after response-cache writes and deferred constraints. One revision and existing safe audit action cover combined edits; metadata records field names/flags, not raw contacts. A narrow invoker trigger prevents the pre-existing runtime table grant from writing the new column directly; legacy table ACLs remain unchanged. Only runtime receives the writer/authority-helper execution grants; auth and worker gain no contact write authority.


### Bulk internal guest fields — forward261

[ADR0078](../decisions/0078-atomic-bulk-guest-fields.md) adds two narrow owning routines without replacing existing routines or changing tables/grants/data. Actual selected-org/event staff session and guest.manage are required. The preparation routine reuses the existing1–50 selection parser and open-event writer boundary, locks all selected participations in stable ID order, verifies current revisions/status and locks the exact internal scalar definition. New non-null values require an active definition; retired clears preserve the existing single-guest contract. The API validates the same scalar rules, derives each participant's existing encryption key independently and invokes the canonical per-guest writer inside one command transaction. Its normal revisions/audits remain authoritative; final actual-session/permission checks follow cache writes and deferred constraints. Recovery requires current authority without reapplying the old selection. No new permission/catalogue, managed grant, raw audit value, schema aggregate or historical backfill.


### Preserved closed-event Registry overlaps — forward262 (published/frozen)

[ADR0079](../decisions/0079-preserved-closed-event-registry-overlaps.md) threads an explicit private closed-overlap mode through the existing owning transfer pipeline. Old signatures retain strict delegates and their ACL. Only the new reviewed entry points accept preservation of both records in completed/cancelled/archived events; ongoing overlaps remain blocked. Existing session/event/profile locks, complete state hashes, independent field permissions, append-only merge/transfer journals and current-state restoration are reused. No participation, invitation, RSVP, attendance or pinned identity is combined, deleted or rewritten. Exact retained receipts survive ordinary cache expiry and later restoration without remerge. New-mode base restoration/previews get a trusted actual-session envelope before and after effects, with final cache/deferred checks in the API; existing current-label/relationship restore envelopes remain authoritative. No table, permission catalogue, data backfill or managed grant change. Local complete-workflow, upgrade, current-source and rollback evidence is recorded in ADR0079; all five exact-head and actual post-merge checks passed, with the verified receipt in PROJECT_STATE.

The same forward migration corrects the owning participation-status command's current-identity check after a preserved merge: ordered original/root locks, after-wait mapping validation, active current root and unambiguous exact participation. Old participation IDs/person references, phase/revision/invitation/audit and event-only guest.manage remain intact. Native mixed-history probing reproduced the old rejection before this correction.


### Reviewed ongoing-event duplicate correction — forward263 (published/frozen; verified PR330)

[ADR0080](../decisions/0080-reviewed-ongoing-event-duplicate-correction.md) records the owner-approved explicit operational-record choice after separate ordinary invitation revocation and duplicate withdrawal. Ten new private shared-core overloads accept validated explicit choices; the ten published boolean signatures delegate with NULL operational context, preserving strict and closed-only behavior and ACL. No caller GUC or old review unlocks the new mode. Three actual-session preview/commit/recovery entry points bind complete event/participation/prerequisite evidence, exact choices, current independent field/event authority and retained receipts. Attendance or any admission credential on an affected ongoing overlap blocks correction. Mixed closed overlaps retain their separate preservation acknowledgement.

An active merge journal stores one original selected participation and its complete original record set per overlapping event. The canonical selector accepts only a correctly scoped active resolution with the exact current identity set and withdrawn duplicates. Individual and bulk status operations cannot reactivate or otherwise substitute a duplicate; original IDs, names, invitation/RSVP/status histories and later facts remain intact. Restoration uses the existing transfer policies and conditional actual-session envelope. The common lifecycle writer blocks restoring an older alias while a newer active operational resolution depends on its original records; read-only completed receipt recovery remains available. History projects chosen guest references/names only with independent current event guest access, after its existing audit/deferred effects; unavailable details are omitted.

No table, column, constraint, stored historical data, permission catalogue or old ACL change. Fifteen owning routine bodies are explicitly replaced and eighteen private/command overloads added; only the three reviewed entry points gain runtime execution. The bounded workflow is verified through all five exact-head and actual post-merge checks in PR330. Forward263 is published/frozen; PROJECT_STATE owns completed checks and remaining acceptance. Preview stays off; no admission/scanner, production/VM or release acceptance.


### Private resumable event setup — forward264 (published/frozen; verified PR335)

[ADR0081](../decisions/0081-private-resumable-event-setup.md) records creator-private setup, current organization-level event.manage, explicit-save30-day expiry and no event undo. Add event_setup_preferences and event_setup_drafts only: membership-bound ownership, forced tenant/creator RLS, strict typed inputs/schema version1, optimistic revision, stable initial request/receipt, exact session-bound review, terminal receipt and retained EventID. No backfill, direct application-role table access, old table/column/constraint rewrite or prior routine/ACL change. Nine new routines include two private helpers; seven narrow runtime entry points cover read, save, preference, review, apply, discard and final checks. PUBLIC/auth/worker receive no execution.

Apply atomically reuses create_organizer_event and explicitly selected enable_event_guest_registry, with exact review/revision/current actual session and final authority/deadline checks after waits. Durable terminal recovery survives command-cache expiry, later ordinary event edits and the former editable deadline without re-creation or capability change. Discard never deletes an Event. Private inputs clear on terminal transitions; audits contain safe revision/effect metadata, not draft contents. Reads/review/preferences cannot extend saved expiry.

Both populated263 upgrade variants preserve all203 old tables and940 prior routine bodies/identities/owners/ACL, original data/columns/constraints/ledger/RLS. Fresh264 core/RLS/auth and actual HTTP/contention/browser acceptance pass locally. All five exact-head and actual post-merge checks plus full-tree/live-head gates pass in PR335; forward264 is published/frozen. No preview, PAC, spatial, admission or release activation.

### Reviewed native venue layouts — forward265 (published/frozen; verified PR336)

[ADR0082](../decisions/0082-reviewed-native-venue-layouts.md) uses the existing provider-owned venue, room, revision, layer and object aggregates. Add only venue_layout_edits (version, source lineage and actual-session review) and append-only venue_editor_command_receipts. Both private sidecars force tenant RLS; application/auth/worker roles have no direct access. Twenty new routines include eleven narrow runtime entry points and nine private helpers. Existing routine bodies and identities remain unchanged. The declared owning ACL change removes runtime INSERT/UPDATE/DELETE on exactly venues, venue_buildings, venue_levels, venue_spaces, venue_space_revisions, spatial_layers and spatial_objects; SELECT is retained. No old data, columns, policies or migration ledger entries are rewritten.

Commands require a current actual session and scoped venue.manage; venue.read permits reading only. Native schema1 geometry is validated at the API boundary, persisted both canonically and as normalized objects, and checked for exact graph consistency. Unsupported source assets and legacy formats cannot silently become editable native documents. Logical coordinates and optional explicitly supplied measurements do not establish physical facts or approve capacity. Stable semantic object IDs survive copies; each revision owns separate physical rows.

Saves use optimistic versions and invalidate prior review. Publication requires exact version, document/semantic fingerprint, actual reviewing session and explicit confirmation, with fresh authority and graph checks after waits and final effects. Published geometry and metadata are immutable. Durable command receipts recover original results after cache expiry or later edits without repeating or overwriting effects. Safe audits and transactional outbox records contain identifiers rather than source geometry. Publication neither changes an event-pinned plan nor authorizes allocation, public guest projection or capacity approval.

Both populated264 preservation variants passed locally: all205 old tables and949 prior routine identities/bodies/owners/ACL remain unchanged, apart from the exact seven-table DML revocations above. New tables are initially empty. The complete workflow and all five exact-head/actual post-merge checks, full-tree/live-head guards and durable receipt pass in PR336; PROJECT_STATE owns the receipts. SQL1–265 remains frozen.

### Explicit native-layout capacity — forward266 (published/frozen; verified PR337)

[ADR0083](../decisions/0083-explicit-published-plan-capacity-confirmation.md) separates recorded capacity from geometry publication. Add venue_capacity_confirmations and venue_capacity_reviews only, both private with forced tenant RLS and no direct runtime/auth/worker/PUBLIC access. Confirmations preserve exact published native revision/hash, explicit overall/object ceilings, inclusion relationships, source reference, overlap treatment, actual reviewer and captured name/time. Corrections append a version linked to its predecessor; the current confirmation ID is compared before review and commit. A copied geometry revision inherits no approval. No old table/data/routine/ACL or permission catalogue is changed, apart from internal FK enforcement triggers for new relationships.

Six new routines include two private helpers and four runtime entry points for read, review, confirmation and final command checks. Actual session and current scoped venue.manage are required for new decisions and retained command recovery; venue.read permits reading only. Review binds session, source hash, current confirmation and complete typed document. New effects recheck current source/state after audit, deferred and cache effects; historical recovery returns its original receipt without replacing later corrections, while still requiring current authority. The SQL command returns internal outcome metadata which the API validates and removes before storing or returning the public receipt. No caller flag or transaction-ID heuristic authorizes recovery.

Only explicitly selected eligible native objects receive limits; individual seat/floor positions have capacity1, inclusion cannot cycle, and no labels/geometry are counted automatically. Overall and ancestor values are independent ceilings, not totals calculated from drawings. Bounded schema1 supports at most1000 object limits and whole numbers0–1000000 as engineering limits, without asserting actual venue facts. Source evidence remains a staff projection, not a guest map. Confirmation does not change venue_spaces.capacity, create/resize bookable resource inventory, reserve or release bookings, copy an event plan, assign guests or record attendance. Those consumers retain separate owning commands and acceptance.

Local preservation of both populated265 variants passes: all207 old tables/data/security/schema identities and969 prior routine bodies/identity/owners/ACL unchanged, exactly two initially empty private tables and six new routines/four runtime entries. Published SQL1–266 remains frozen. PROJECT_STATE owns the complete exact-head and actual post-merge receipts; no deployment or broader allocation activation is inferred from this schema description.


### Reviewed internal event-plan adoption — forward267 (published/frozen; verified PR338)

ADR0084 extends the existing venue_snapshot_shares/event_venue_snapshots/copied-child/event_session_spaces aggregates for an explicit same-organization planning copy. Two new private forced-tenant-RLS tables retain exact actual-session reviews and append-only approval/command provenance; they do not own a second geometry model. Shares gain a nullable native_approval_id proof FK and an exclusive authority constraint: existing cross-organization rows still require their original collaboration grant, while exact internal approvals require the same owner organization and no fabricated self-grant. Existing collaboration_grants self-grant prohibition remains unchanged.

Four existing share/copy/usability routines receive assertion-guarded internal branches, preserving their full legacy bodies, identities, owners, ACLs and attributes. Four additive child/session-binding guards require the reserved canonical graph and prevent appending after sealing or rewriting retained bindings. The creating command seals the complete bijective graph in its own transaction, explicitly deferring only the new named seal constraint while creating that graph. Source withdrawal is a separate attributed one-way decision synchronized with share revocation; it preserves event status, copied rows and historical receipts.

There are22 new routines and seven narrow runtime entry points: read/review/adopt/source-uses/withdraw plus two final-authority checks. Helpers, review/provenance tables and auth/worker execution remain private. New adoption and original recovery require current scoped source venue.manage plus target event.manage. EventManage-only readers can inspect copied event projections; source-only managers can list exact-source approval references and withdraw without target labels unless separately authorized for that exact event. No managed permission code or PAC grant changes.

Fresh adoption binds published native source/hash, the exact current explicit capacity/hash, selected source-order layers and required native/capacity ancestors, current event/session revisions/lifecycle/capabilities and the expected pin. Room-only copies disclose no geometry. Provider evidence/unselected geometry stay outside the event projection. A new planning version creates a new canonical copy/binding and preserves earlier versions. Current allocations, runs/locks or unsupported legacy/mixed bindings block replacement. Capacity correction or source inactivity blocks new operational use without rewriting history; original command recovery retains its recorded receipt with current authority. No booking, resource inventory, capability, assignment, attendance or public map effect follows.

Local real-migration preservation passes on populated schema266, including genuine native publication/capacity history:209 old tables retain all business rows and prior metadata except the exact share column/NOTNULL/exclusive-authority changes and four additive guards;975 old routines remain unchanged except the four asserted branches. The ledger retains all prior rows and adds the exact267 checksum. New private tables start empty. Actual SQL/HTTP/scoped session/CSRF/idempotency, observed contention/expiry/final rollback, fresh core/RLS/auth and complete staff Chromium/Firefox journeys pass locally. All five exact-head and all five actual post-merge checks passed for PR338 with full tested/merged tree equality and empty diff. PROJECT_STATE owns the receipts. SQL1–267 is published/frozen.


### Reviewed manual allocation — forward268 (published/frozen; verified PR339)

ADR0085 reuses canonical `event_allocation_revisions`, `event_allocations` and `event_allocation_locks`. Three new private forced-tenant-RLS tables retain actual-actor/session command receipts, exact15-minute reviews and sealed canonical revision provenance. Geometry remains in the approved267 event-owned snapshot. New nullable smallint `manual_workflow_version` columns on revisions and placements identify new command-owned rows; all predecessor values stay NULL, without interpreting old JSON markers. Two partial unique indexes enforce one new current publication per session and capacity-one committed precise positions within a new revision. Four additive guards protect canonical revisions, rows, locks and deferred revision completeness. New-table guards protect journals, reviews and sealed metadata.

Runtime loses all direct privileges on the four canonical allocation tables, including runs; existing routine bodies/identities remain unchanged. There are36 new routines with13 narrow runtime entries: scoped event/session indexes, current/historical workspace, complete-set preview, separate seating state/enablement, save/review/publish, reasoned state/lock changes and exact original recovery. Helpers and all new tables remain inaccessible to runtime/auth/worker/PUBLIC. No managed permission code, Registry-directory authority, EventManage or master-venue grant is added to allocation coordinators. Current event-scoped `allocation.manage` AND `guest.read` are required on reads, commands, replay and final effects; EventManage alone enables optional seating.

Each save records a reason and appends an immutable full-set draft. Review binds exact draft/published IDs, current source/capacity, roster labels/eligibility, groups/rules, lock history and actual session. Publication copies into a new canonical immutable revision and requires acknowledgement of the exact unassigned eligible list/count. Overall, target and explicit capacity-inclusion-chain limits all apply. Unexplained native containment blocks its target. Required explicit group rules and protected placements cannot be waived; preferences remain visible diagnostics. Neither drawn numbers nor area nor expected group size creates seats/capacity. Placement does not change roster, RSVP, invitations, admission, resource reservations or source binding.

Current-head/context comparisons and serialized final checks reject competing or stale changes. Final checks repeat after deferred/audit/outbox/cache effects. Original commands recover their original receipt after later revisions/source changes/cache expiry with current authority; they never repeat effects or overwrite later facts. Published history captures labels and approved source meaning, with later attributed actions in its timeline. Source-invalid cleanup can discard a draft, explicitly release a lock or withdraw publication without erasing history; it cannot make new placements. New placement requires an ongoing event/session with complete dates, guest registry, seating and a usable current internal source. Legacy/mixed allocations/locks, external sharing and occupied same-room overlaps remain blocked; different-revision physical equivalence is never guessed. Unsupported group ancestry/scope is diagnosed rather than silently dropping required rules.

Local populated267→268 preservation, core SQL, real HTTP/auth/CSRF/recovery/cache integrity and observed same-command/CAS/authority-expiry checks pass. Actual final-cache waits independently expire the session, allocation.manage and guest.read and verify complete artifact/journal/audit/outbox/cache rollback. Both complete built browsers, forced audit/outbox/deferred/cache failure probes, final review-expiry rollback, actual5000-record room-only HTTP publication and existing adoption regression also pass locally. All five exact-head and all five actual post-merge checks passed in PR339 with full tested/merged tree equality and empty full diff; durable receipt preceded baseline advancement. No runtime activation, full #106 closure, public guest map, solver, admission, owner preview, PAC or deployment acceptance follows. PROJECT_STATE owns the verified published baseline.

### Scoped online admission — published forward269 (verified PR340)

SQL1–269 is published/frozen. Forward269 adds private purpose/command, station revision, enrolled-device, actual-session lease, credential detail/transition, validation review/window and arrival-provenance tables, all under forced tenant RLS. Canonical credentials, stations, attempts and append-only attendance remain the owning aggregates. Their raw runtime table privileges are closed. Only six exact entry points are granted: assign_admission_purpose, revoke_admission_purpose, execute_online_admission, recover_online_admission, validate_online_admission and online_admission_workspace. Helpers and new tables have no runtime/auth/worker direct access.

New station/session uniqueness and an exact attempt station/session FK prevent new mismatches. The FK is NOT VALID to preserve historical mismatched attempts unchanged. A new credential guard preserves issue meaning and explicit linked revoke/replacement while allowing canonical SQL28 reviewed cancellation. Existing rows, RLS, old routines, policies, retained ACL and constraints/triggers are preserved except these exact reviewed forward deltas. No catalogue code, automatic managed grant, identity backfill or second attendance aggregate is added.

Nullable immutable user_sessions.authenticated_at is NULL for preexisting sessions. Auth alone gains SELECT/INSERT on the new column, preserving SQL94's other column boundaries. Actual password login records database statement time; workspace rotation carries its exact original text timestamp/NULL. Current server code requires269, so predecessor regressions assert preservation before applying later unpublished forwards.

Station revisions bind explicit positive per-minute per-device/operator validation budgets, operator purposes, reviewed windows and affected-lease acknowledgement. Leases bind exact current operational source and actual session, with current supporting authority and finite ceilings; renewals cannot reset the private committed validation counter. Pass material is digest-only, covers exactly one selected session and preserves the canonical one-active-credential index across all kinds. Unsupported legacy/other-session active credentials block fresh issuance. Review and final confirmation serialize the participation before credential state; simultaneous gates cannot append a second initial arrival. Metadata journals and generic caches never contain raw pass/device output. Final effects and recovery recheck current facts and clocks; all command/cache/effect writes roll back together on failure.

[ADR0086](../decisions/0086-scoped-online-admission-and-purpose-assignments.md) owns policy and remaining restrictions. Populated preservation, actual API/browser/concurrency/final-expiry tests and all five exact/post integration checks passed in PR340 with full tested/merged tree equality and a durable receipt before baseline advancement; PROJECT_STATE owns actual results. This does not activate preview, hardware, offline, PAC or deployment acceptance.


### Live supervisory admission monitor — published forward270 (verified PR341)

SQL1–270 is published/frozen. Forward270 adds two private forced-RLS publication metadata tables and one exact runtime read_admission_monitor entry point; its append-only helper remains private. An explicit partial index supports only the two existing admission outbox topic families. Old table data/ACL/owners/RLS, ledger prefix, routines and indexes remain unchanged. No permission catalogue or automatic managed grant is added.

The current supervisor boundary (actual session plus event.manage/checkin.manage) remains mandatory through every snapshot, stream poll and final effect. Scope-local cursor positions are assigned transactionally under the existing organization-access lock only for committed, available, previously unseen outbox rows. Publication does not rewrite source claims/published fields; existing notification consumption remains unchanged. Late older commits are collected without relying on source timestamps/UUID order. Batches200 and station lists100 are explicitly bounded.

Snapshot counts use canonical current event-roster eligibility and selected-session attendance/attempt/review facts. They do not infer physical people, occupancy, capacity or readiness. Historical correction records withhold the effective arrival total rather than inventing chain semantics. Duplicate validation and duplicate arrival-confirmation counts remain separate. Registered devices/recorded lease windows are not hardware or presence assertions. No names, credential material, private geometry or raw outbox payloads are projected. [ADR0087](../decisions/0087-live-supervisory-admission-monitor.md) records transport, current-source cleanup, local evidence and remaining limitations; all five exact-head and actual post-merge integration checks passed in PR341 with full-tree equality and a durable receipt before baseline advancement. This does not activate preview, hardware/offline/print, full Cockpit or deployment acceptance.


### Ordinary internal event checklist — published forward271 (verified PR342)

SQL1–271 is published/frozen. Published271 reuses `event_responsibility_assignments` without changing its columns, original rows, ACL or tenant/delegated policies. Three private forced-RLS extensions record command receipts, current assignment/acknowledgement provenance and append-only revision snapshots. One canonical UPDATE/DELETE guard protects newly owned checklist rows; legacy rows retain their original behavior. No backfill, new permission code, managed grant, extra task aggregate or old routine replacement.

Fifteen new routines expose six runtime entries: list_event_checklist_events, read_event_checklist, read_event_checklist_task, list_event_checklist_members, execute_event_checklist and recover_event_checklist. Helpers and extension tables have no direct runtime/auth/worker privileges. Actual staff session, organization access lock, task.assign coordination, exact assigned task.perform organization/task scope, current event context and assignee qualification are checked after waits/deferred/final cache effects. The existing organization operational-role allowlist stays unchanged; broader task-access provisioning is an owning110 follow-up.

Explicit revisions preserve create/assign/acknowledge/start/block/resume/complete/cancel and original receipt recovery. Reassignment creates a new epoch and resets current acknowledgement/progress/evidence while retaining prior history for coordinators; ordinary assignees see only their current epoch. Completed/cancelled tasks remain read-only in this first journey. Due instants and stable UTC snapshots never complete work automatically. Audit and `event.checklist.changed.v1` outbox intent commit atomically; original receipts are independent of later delivery retention. Ordinary work requires none of the guest, seating, admission, prerequisite or cockpit modules. It changes no booking, event lifecycle or independent readiness/approval fact. [ADR0088](../decisions/0088-internal-event-checklist-and-assigned-work.md) owns the bounded behavior and unsupported legacy/approver/external/correction/advanced-plan cases.

Populated270 preservation, actual-runtime command/CAS contention, observed natural actor/session/target qualification expiry, forced audit/outbox/deferred rollback and real HTTP/auth/CSRF/cache-integrity tests pass locally. The final HTTP test waits in the completed response-cache UPDATE after business effects, then observes natural source expiry and complete rollback. Full browser/current-candidate and exact/post integration remain pending; candidate presence confers no activation, whole110 or Phase9 acceptance.


### Explicit task-scoped staff access — published forward272 (verified PR344)

Published272 adds seven routines (four runtime entry points, two private helpers and one scoped SECURITY INVOKER audit-writer guard) plus two partial immutable-audit receipt indexes. No table/column/RLS/ACL, permission catalogue, canonical grant or published routine definition changes. One new audit-insert trigger protects only the new task-access receipt family against raw runtime forgery while retaining existing audit INSERT privileges and other audit actions. Populated271 preservation compares every prior row, ledger entry, owner, column privilege, policy, routine, constraint, trigger and index. The canonical roles/role_permissions/user_role_grants table and column write privileges remain closed to runtime/auth/worker; no authority backfill.

An explicit reviewed command creates one new ordinary task-scope role containing only task.perform and one canonical exact-task grant to another active colleague. Current independent organization.manage, event-covering task.assign and organization/exact-task task.perform bound the issuer and expiry. Exact tracked managed references do not qualify; the SQL253 ordinary organization-role allowlist is unchanged. Existing org/event role editors cannot adopt these task definitions. Assignment and progress remain separate canonical checklist commands; no event-wide performer scope is inferred.

Immutable audited command requests/receipts bind current task revision, target identity, role/grant definition, expiry, reason and reviewed issuer proof. Original recovery under current authority returns the recorded fact without reactivating expired/revoked access or undoing later task progress. Canonical finite-grant revocation clears expires_at to satisfy the original SQL10 constraint; the exact original expiry remains in the immutable creation/revocation receipts. Historical source state is validated against its recorded task/role/grant and supported revocation provenance.

Reads/review create no effects and expose no email/global-account IDs. The current actor/session, membership, independent sources and lifetime are checked after real waits, deferred audit/outbox effects and the completed response-cache UPDATE. Failures roll back roles, permissions, grants, audit, outbox and cache together. New issuance needs an active task/event; removing an existing source can retain completed/closed history without editing it. Outbox topic event.task_access.changed.v1 carries only scoped command/task/grant/action metadata, not notes or member labels. It implies no notification delivery. ADR0089 and PROJECT_STATE own boundaries and verified integration receipts; no whole110/EPW/PAC or production acceptance.

### Reviewed production timetables — published forward273 (verified PR345)

ADR0090 introduces two private forced-RLS append-only tables, `event_timetable_revisions` and `event_timetable_items`, referencing existing canonical responsibilities. Every explicit save/review/publication appends a revision with actor/session, exact request/original receipt, recorded timezone, structural source snapshot/fingerprint and explicit unplanned-work acknowledgement. Drafts do not supersede the current publication. Prior publications remain immutable, with supersession derived from a later publication. Absolute explicit windows permit zero-duration milestones; technical bounds are200 placed tasks and5000 ordinary tasks, never inferred capacities or staffing policy.

Full private context, edits, review, publication and history require current event-scoped `event.manage` plus `task.assign` and the actual staff session. The separate minimal per-task published window uses the existing exact current task-reader boundary and returns no other tasks, private references, historical plan labels or counts. No new permission, role grant, task assignment/actual, event lifecycle, booking, spatial geometry or capacity mutation. Copied spatial/native approval and own booking-link references are recorded without reading foreign provider commercial data. Task actual progress and ordinary session lifecycle remain live independent facts; structural/context changes require fresh review for a new publication.

Four runtime entries own read/full context, minimal task read, explicit commands and exact receipt recovery. Helpers/tables remain closed to runtime/auth/worker; a narrow SECURITY INVOKER audit trigger protects only this new command family while preserving earlier audit privileges/actions. Expected-version CAS and existing organization/checklist locks serialize edits. Deferred whole-graph validation, immutable audit/outbox effects, final current-source/clock checks after completed response-cache UPDATE and original recovery independent of later outbox retention protect history. Populated272 preservation, complete local/API/both-browser workflows and all required corrected exact-head and actual post-merge gates passed in PR345, followed by fresh durable receipt. SQL1–273 is published/frozen; broader dependency/cue/readiness/approval acceptance remains open.

### Reviewed production dependencies — published forward274 (verified PR346)

ADR0091 evolves the existing timetable revision head with `planning_format` (legacy1/new2) and an immutable typed `dependency_document`. Original rows retain every earlier column value, ID, label, window, fingerprint and receipt; new legacy defaults are accounted for explicitly. PostgreSQL18 adds two NOT NULL constraints and two CHECK constraints for these columns. No new task, revision-head table, permission, role, grant, index or ownership backfill. Existing forced tenant RLS and table/column closure remain. Seven new routines expose only three additional actor-bound runtime entries; two intentionally replaced routines retain their owner/ACL and support both original and graph-aware provenance/read projections. A new insertion guard refuses legacy new writes after a graph-aware head, preserving original-receipt recovery without silently dropping dependencies.

FS/SS/FF links have stable IDs, distinct placed canonical task endpoints and explicit signed elapsed-second lag. The existing200-timed-task envelope extends to600 links with at most31 days' signed lag. Bounded server analysis uses explicit starts as release instants and exact elapsed durations, computes advisory earliest/latest/slack against the earliest proposal's completion horizon and assumes no resource/calendar/capacity constraints. Whole microseconds and UTC day/remainder reconstruction retain remote-date precision. Cyclic preview is diagnostic only: no save can persist a cycle. Timing-conflict drafts are explicit and cannot be reviewed/published until corrected. Advisory before/after windows require a human copy into preparation and a separate save/review/publication; no automatic ripple, reservation or actual task execution.

Graph-aware fingerprints cover exact normalized dependencies/windows/structural sources. Current event.manage+task.assign and actual staff-session checks, expected-version CAS, immutable original receipts, scoped audit/outbox provenance and final post-cache source/clock checks reuse the existing owner boundary. Private graphs never enter the assigned-member minimal own-window projection. Original format1 reads/receipts remain supported; unsupported legacy analysis ranges retain the full original record with an explicit unavailable-analysis flag. Populated273 preservation, current domain/HTTP/contention/both-browser, fresh core/auth and complete predecessor workflow regressions pass locally. All required exact-head and actual post-merge gates passed in PR346, followed by a fresh fsynced durable receipt before baseline advancement. Published SQL1–274 is frozen.


### Internal production cues and coordination actuals — published forward275 (verified PR347)

ADR0092 adds two private forced-RLS append-only tables: event_run_sheet_revisions pins cue metadata/order to an exact published canonical timetable; event_cue_actual_revisions retains a stable event/task coordination stream across later run-sheet publications. No old routine replacement, canonical task/event/session mutation, permission, role/grant or backfill. Ten new routines expose four actor-bound runtime entries; existing owner-only history/audit guards are reused through five new triggers. Four new primary/unique indexes and one scoped audit-command uniqueness index protect provenance. Earlier rows/columns/ACL/RLS/policies/routines/indexes/constraints/triggers must remain unchanged through populated274 preservation.

Explicit draft/review/publication compares exact current source and retains earlier instructions, windows, owner labels and receipts. At most200 distinct already placed tasks; supported cue kinds are rehearsal/briefing/transition/break/technical setup/teardown with bounded private plain-text instructions and optional existing non-cancelled event-session reference. New actuals require the current publication, exact current actual revision and current timetable/source. Start/hold/resume/complete/skip are attributable coordination facts with server timestamps, never task performance or lifecycle execution. A later publication never resets terminal actuals or first-start history. Original recovery under current coordinator authority returns the original record without replay or requiring its old source to be current. No public programme projection is activated.

Current actual-session event.manage plus task.assign and final source/authority proofs after waits, deferred effects and completed cache updates remain required. New tables/helpers stay closed to runtime/auth/worker. Complete populated preservation/domain/HTTP/concurrency/both-browser,200-cue envelope and fresh core/auth pass locally. Complete current predecessor regressions and final cue browser repeat also pass. All required corrected exact-head and actual post-merge gates passed in PR347, followed by a fresh fsynced durable receipt before baseline advancement. SQL1–275 is frozen; whole110/M2 acceptance remains open.


### Internal staffing and exact own-shift responses — published forward276 (verified PR348)

ADR0093 adds two private forced-RLS immutable tables, event_staffing_revisions and event_staffing_responses, five indexes, five triggers and twelve new routines. Exactly five runtime entries execute/recover/preview/read the coordinated plan and read a current assignee's own shift; private helpers and tables remain inaccessible to runtime/auth/worker. No existing routine replacement, data backfill, permission code or role grant. Populated275 preservation compares every existing row, receipt, migration ledger and object definition/ownership/ACL/RLS policy.

The plan pins exact published canonical task windows, recorded members and assignment epochs, at most200 positive shifts with up to8 contained disjoint breaks each. Coverage uses half-open precise instants; overlapping same-member shift envelopes block review/publication. Missing shifts require exact unplanned acknowledgement, never minimum-coverage certification. Diagnostics materialize at most400 entries while retaining exact total/truncation. Save/review/publication are separate; new publication needs new staff consent. A qualified current exact assignee independently acknowledges or reports unavailability for that publication. Current-epoch own history excludes earlier assignees and other tasks. Canonical assignment/progress, permissions and attendance remain unchanged.

Actor/target eligibility, actual session and current source are rechecked after waits, deferred effects and completed response-cache updates. Audit/outbox/cache failures fully roll back the command. Local complete domain/HTTP/contention/preservation, actual200-shift/1600-break envelope, fresh core/auth and both built browsers pass. All five complete current predecessor suites pass; all required exact-head/actual post-merge gates and durable receipt passed in PR348. SQL1–276 is frozen. Cross-event availability, external workers, configured mandatory coverage, handovers, payroll, resources and whole110/M2 acceptance remain open.


### Reviewed production resource coordination — published277 (verified PR349)

[ADR0094](../decisions/0094-reviewed-production-resource-coordination.md) adds private forced-RLS immutable `event_resource_plan_revisions` and `event_resource_plan_items`, six indexes, five triggers and eleven routines. Exactly five runtime entries execute/recover/preview/read a plan and list qualified linked booking choices. Helpers and raw table/column access remain closed to runtime/auth/worker. No prior routine replacement, permission code, role grant or backfill. Published SQL1–277 remains frozen.

Each revision pins one confirmed same-organization linked booking's exact current commercial source and reservations, an exact published canonical timetable, normalized requirements, source fingerprint, reason and actual selected staff session. Current event.manage plus task.assign and independent scoped booking.manage are required. Positive whole quantities and precise positive use windows cover the complete task window and explicit setup/teardown. A maximum of200 requirements and10000 other published claims bounds accounting; excess scale blocks rather than truncates availability. Diagnostics are capped separately with an exact count and truncation indicator.

Publication counts current candidate requirements plus each other event's latest active published claims against the exact reservation, using half-open intervals and explicit recorded quantities. Selecting each event's latest publication/withdrawal before filtering booking prevents stale claims after changing source booking. Drafts never release a prior publication. Reasoned withdrawal copies the exact active publication into immutable history and ends only its coordination claims, even after link/source loss or event closure; current event/task/booking authority remains mandatory. Booking reservations, tasks, lifecycle and grants do not change.

Own event locking precedes private booking planning advisory locks; source booking/head/reservation/unit/pool/type/venue rows use SHARE NOWAIT to avoid waiting in an owning command's conflicting lock order. Current session, independent permissions, exact source and capacity are rechecked after effects, deferred constraints and completed response-cache updates. Exact original recovery cannot republish or reactivate a source. Candidate preservation/domain/contention/expiry/cache/HTTP, actual200-task/requirement and10000-other-claim analysis, real amended/released/cancelled source, both complete built browsers, fresh core/auth and all six complete current predecessor suites pass locally. Quick/contracts, API tests, builds, documentation integrity and dependency audits pass. All required exact-head/actual post-merge integration gates, full-tree equality/empty full diff and durable receipt passed in PR349. This section grants no whole110/M2 or deployment acceptance.


### Explicit internal task readiness — published278 (verified PR350)

[ADR0095](../decisions/0095-explicit-internal-task-readiness-verification.md) adds one private forced-RLS append-only `event_readiness_revisions` journal, four indexes, three triggers and thirteen routines. Five runtime entries execute/recover commands, read a requirement/workspace and list qualified events. Helpers and raw table/column access remain closed to runtime/auth/worker/PUBLIC. Existing objects, rows, grants, task progress and external prerequisite history are preserved; no backfill or new permission code. Published SQL1–279 remains frozen.

A configuration pins a canonical ordinary task and names its qualified verifier with explicit required/optional, independence and evidence choices. Current event.manage plus task.assign configures/retires; the current qualified assignee submits exact completed-task evidence; the current named qualified task.perform verifier explicitly verifies/rejects. Management alone cannot verify. The server assigns configuration epochs from requirement revisions, excluding caller-controlled UUID reuse. Nonmanagers receive only current qualified checks and the current configuration/assignment history; stale source evidence, reasons and attribution are withheld. Canonical task evidence remains private to its own projection.

Explicit finite validity is evaluated against the current clock. Source identity changes require manager adoption; task progress requires explicit submission at its exact current revision. Withdrawals and retirement retain history and can reduce claims on closed events. Exact original recovery never reactivates an old configuration or decision. At most200 active checks,50-item pages and exact aggregate counting apply; zero required checks means not configured. These are declared internal checks, not event/legal/external/capacity certification or automatic owning-action approval. External prerequisite coordination, other check types/dependencies and the constrained approval designer remain separate obligations.

Populated277 preservation, native domain/source/envelope tests and observed contention/natural authority expiry with deferred rollback have passed locally. Real completed-cache expiry and nested canonical-task correction rollback, both complete built browsers with reviewed390px captures, fresh278 core/auth and all seven complete current predecessors also pass locally. All five exact-head and all five actual post-merge integration checks, expected-head/ready-CLEAN/full-tree/empty-full-diff and fresh durable-receipt gates passed in PR350. No deployment, preview or whole EPW-M3/M4 acceptance.


### Recorded external prerequisite coordination — published279 (verified PR352)

[ADR0096](../decisions/0096-recorded-external-prerequisite-coordination.md) adds two private forced-RLS immutable journals for reviewed module configuration and exact canonical external-responsibility/prerequisite revisions. Seven indexes, five triggers and twenty routines provide eight runtime entrypoints; helpers/raw table or column privileges stay closed to runtime/auth/worker/PUBLIC. The intentional legacy change closes direct application privileges on `event_prerequisites` and `event_prerequisite_status_history`; existing rows, columns, routines, RLS/policies, constraints and prior triggers are preserved. Existing canonical append-only status-history protection is reused. Published SQL1–279 remains frozen.

The actual selected staff session/current event.manage controls module configuration. Workspace/status commands also need current task.assign; the named institution receives no account or grant. Explicit adoption binds the exact current optional `prerequisites` override, including legacy flags. Each newly created same-event external canonical pair has generated internal codes, no ordinary task metadata and no task-progress side effect. Exact before/after sources, module and record CAS, actual recorder snapshot, status-history/audit/outbox and retained original receipt commit atomically. Deferred and completed-cache checks revalidate current authority, source, module and event status. Historical receipt recovery never reactivates an older configuration or status.

Required/optional applicability, optional finite due times and bounded minimal references are explicit. Reported request/completion instants cannot be future; arranged schedules may be. Corrections start a new epoch and clear current positive claims while preserving history. Cancellation and retirement stop Eventor tracking only; module disabling/closed events preserve reducing actions, and retired IDs cannot be reused. Legacy rows remain read only with arbitrary reference JSON/reason notes withheld and nullable current-name attribution identified honestly. At most200 active managed records and50-item pages/history; summaries describe recorded statuses and confer no clearance or owning-action approval. Unsupported canonical drift, legacy adoption as managed pairs, external/delegated execution and automatic gates remain blocked or owning follow-ups.


### Published280 — reviewed production publication approvals (verified PR353)

ADR0097 adds two private append-only forced-tenant-RLS journals, production_approval_policy_revisions and production_approval_revisions. Policy versions bind explicit reviewer names/IDs, quorum/separation, actual administrator/session, reviewed digest, reason and original receipt. Requests pin an exact canonical reviewed graph-aware timetable version/source fingerprint and policy, proposer and explicit finite deadline. Revision decisions retain distinct latest votes and snapshots; execution binds the exact native publication input/receipt. Neither journal grants permissions or changes tasks, bookings or event lifecycle.

Both existing public publication writers retain their OIDs/ACLs and policy-off semantics. Their exact canonical bodies are copied to closed private cores; only fresh publish operations are gated by an enabled additional policy. The approved command invokes the graph-aware core once and refuses retrofitting an old native command. Ten scoped runtime entry points cover policy preview/configuration/recovery, instance execution/recovery and private reads/search. Raw table/column access and all private helpers remain closed to runtime/auth/worker. Six indexes and five triggers add immutable journals, restricted audit actions and complete-effect verification.

Current actual session/planning authority, administrator authority where applicable, exact subject/source/policy, independent current quorum excluding submitter and publisher, finite deadline and audit/outbox are rechecked after waits, complete deferred effects and completed HTTP cache writes. Stale/expired requests need fresh review, while permitted withdrawal preserves history and cannot undo execution. Original receipt recovery does not restore prior policy/head/status, requires current scoped access and tolerates retained-outbox deletion. Populated279 verification preserves every old row/object except the exact two intended function body replacements and proves identical closed canonical copies. Published SQL1–280 is frozen. PR353 passed all exact-head, actual post-merge and durable-receipt integration gates; the first post resource-browser logout ordering failure remains retained with its diagnosed cause and successful unchanged-code rerun.


### Published281 — internal operational issues (verified PR358)

[ADR0098](../decisions/0098-internal-operational-issue-workflow.md) adds three private append-only forced-tenant-RLS journals: `event_issue_commands`, `event_issue_revisions` and `event_issue_severity_revisions`. Versions preserve reviewed safe coordination, exact event/task source projections and fingerprints, current explicit ownership, proposal/review/resolution snapshots, cycle attribution and original command receipts. Event-local severity options retain stable IDs, exact historical labels and retirement. No catalogue seeds, permission codes, managed grants, changes to platform provisioning or writes to owning tasks/events/bookings/resources are added.

Optional original-report context uses the existing authenticated encryption envelope. Ciphertext and a keyed intent fingerprint remain immutable across issue revisions. Only its original author with current event coordination authority can separately retrieve it; retrieval is audited. Safe projections, histories, command receipts and outbox messages contain neither context nor a context-presence flag. Configured encryption is required for protected creation; random encryption and later login sessions do not change the command's stable intent.

The candidate adds nine indexes, seven triggers and22 functions, of which ten explicit entry points are callable by runtime. Existing functions retain their OIDs, definitions, ownership and ACLs; all existing tables/columns/constraints/policies/triggers remain intact apart from the documented extra restricted issue audit index/trigger. Runtime/auth/worker roles receive no direct table or column privileges. Deferred complete-record checks bind command, revision, exact audit and outbox, and current session/authority/source. Fresh execution checks again after deferred effects and completed HTTP-cache construction; historical receipt recovery preserves later source/history rather than re-executing the original action.

Local populated280→281 verification preserved every old row, permission, provisioning definition and database object. Domain and observed contention tests cover canonical source correction/explicit refresh, ownership, stale versions, retained labels, history pagination and rollback when actual stored session/grant deadlines pass. Actual-session HTTP tests also cover author/managed-role isolation, cache tampering, relogin recovery and final completed/deferred-cache expiry/source rollback. Both-browser EN/BS/mobile journeys and all required exact-head/actual post-merge integration checks pass in PR358, with a fresh durable receipt before advancement. Published SQL1–281 is frozen; this does not constitute whole EPW or final release acceptance.


### Published282 — ordered production-publication review

[ADR0099](../decisions/0099-ordered-production-publication-review.md) extends the existing immutable approval JSON journals with an explicit ordered format. No tables, columns, indexes, constraints, RLS policies, triggers, permission catalogue or provisioning change is added. Seven closed helpers validate/build stage documents, bind preceding recorded-decision fingerprints, derive latest-per-stage/member votes and recorded transitions, and evaluate current stage-specific quotas against one fresh clock after all reviewer locks. Exactly eight existing function bodies are replaced while retaining their OIDs/signatures/owners/ACLs: ppa_validate, ppa_policy_document, ppa_assert_policy, ppa_assert_record, ppa_current, recover_production_approval, execute_production_approval and ppa_projection. Canonical publication cores and public native publication wrappers remain byte-equivalent as database definitions.

Legacy documents/rows and request receipts retain their original meaning. Ordered policy stages carry stable IDs, explicit names and named distinct stage rosters/quorum; total reviewer entries remain bounded by20. A new decision binds its stage and exact preceding recorded-vote basis. Earlier changes invalidate later review without rewriting it. Current-role checks are separate from immutable recorded seals; the proposer/publisher exclusion and required quota apply independently to every stage. Source/policy/head/deadline changes fence new decisions/execution, with full final/deferred/completed-cache rollback and retained original recovery. Public scoped projections expose stage-specific capabilities; private count modes are never endpoint inputs.

Owned populated281 preservation, complete legacy/ordered domain/contention/actual HTTP/cache and both-browser acceptance, and all exact/actual-post integration gates pass in PR359; see [verified workflow evidence](../development/ORDERED_PRODUCTION_APPROVAL_VERIFICATION_2026-12-31.md). Published migrations1–282 are frozen.


### Published283 — typed production-publication conditions

[ADR0100](../decisions/0100-typed-production-publication-conditions.md) extends only the current production-publication policy/instance journals. Format3 pins ordered stages plus1–10 stable typed predicates over canonical window/unplanned ordinary-task counts and explicit nonnegative integer thresholds. Every predicate and every current independent stage quorum remains required. Actual evaluation uses the exact immutable canonical revision/windows/source; a separate admin-only read-only synthetic preview can never provide execution facts. Unknown or malformed conditions fail closed.

Four closed helpers validate/evaluate/derive/assert condition evidence. One explicitly granted runtime synthetic-preview entry retains actual selected-session administrative authority. Eleven exact existing body replacements extend strict parsing, policy/record seals, stage-format checks, current/submit/projection paths without changing OIDs/ACLs. No tables, columns, indexes, constraints, RLS, triggers, permission catalogue/provisioning, canonical publication core or public native wrapper changes. Pinned history/original receipts retain their recorded facts after later policy/source changes; current execution still uses all source/head/policy/deadline/authority/deferred/cache guards. Populated preservation and full acceptance status belong to the [verified workflow report](../development/CONDITIONAL_PRODUCTION_APPROVAL_VERIFICATION_2026-12-31.md). PR360 passes complete local and remote integration; published1–283 is frozen.


### Published284 — reviewed internal event handover (verified PR361)

[ADR0101](../decisions/0101-reviewed-internal-event-handover.md) adds one immutable forced-tenant-RLS `event_handover_revisions` journal, two explicit indexes (including the scoped audit-command index), three triggers and nineteen functions. Six runtime entries provide preview, execute, original recovery, list, detail and qualified member lookup; thirteen helpers and all direct runtime/auth/worker table/column access remain closed. All published1–283 rows and schema objects, routine OIDs/bodies/owners/ACLs, catalogue and provisioning are preserved. No new permission code or automatic grant is introduced.

The authenticated outgoing coordinator and independently qualified named incoming member require current scoped event.manage plus task.assign. Explicit offer and independent acceptance bind the exact canonical supported source, reviewed participants, checklist and current global revision. Source changes block acceptance without refreshing the original brief. Incoming decline and outgoing/current qualified organization administrator withdrawal preserve history and never undo acceptance. No task/role assignment, exclusive authority, cue completion, event closure or resource/booking mutation follows.

Snapshots include ordinary tasks without evidence notes, the latest published production plan and current head/staleness diagnostics, current published cues and all latest actuals with their original publication identities, and safe ordinary issue summaries. Earlier unresolved actuals remain visible even after a newer run sheet omits their tasks. Protected context, its presence/fingerprint, private reasons, unpublished plan contents and other module adapters are excluded. Resource/staffing/readiness/external/commercial/guest/admission obligations remain separate and are never inferred absent.

Preparation supports50 explicit checklist items,5000 items per source collection and a16MiB full snapshot, with50-item pages and one exact whole-source fingerprint. Over-limit sources fail closed; existing original briefs and reducing decisions remain available. One open offer and append-only global CAS history, exact command recovery, scoped audit/outbox, complete-record/deferred checks and completed HTTP-cache rechecks preserve atomicity. [Verification](../development/INTERNAL_HANDOVER_VERIFICATION_2026-12-31.md) owns actual current results; all ten exact and actual post checks, full-tree/empty-diff and durable-receipt gates passed in PR361. Whole EPW acceptance remains open.


### Published285 — reviewed ordinary-checklist templates (verified PR362)

[ADR0102](../decisions/0102-reviewed-ordinary-checklist-templates.md) adds two immutable forced-tenant-RLS journals: `checklist_template_revisions` and `checklist_template_applications`. The schema adds one explicit scoped audit-command index, five triggers and27 functions (eleven runtime entry points, sixteen closed helpers). Direct runtime/auth/worker table/column access and PUBLIC/helper execution remain denied. Exact populated284 preservation proves all old rows/objects/routine OIDs/bodies/owners/ACLs/catalogue/provisioning unchanged; published1–284 is frozen.

Current selected-session organization.manage controls manually authored configuration, saved draft review, explicit publication and retirement. Current target event.manage plus task.assign controls published-only discovery, exact target preview and atomic canonical creation of independent unassigned/not-started tasks without evidence. No new permission/provisioning behavior or source writer/core changes. Versioned generic labels and nullable elapsed offsets exclude actual people, progress, private notes, approvals, credentials, reservations and other operational records. The first date-based adapter refuses unknown-date postponement rather than reviving an old retained date; known replacements must match the canonical schedule. Historical applications remain readable and replayable under current authority.

One publication/event, exact head/source review, immutable original child commands/receipts, complete/deferred constraints and HTTP-cache rechecks fence creation and recovery. New publications add reviewed independent tasks rather than updating old ones. Bounds:1–50 declarations, elapsed offset±31536000seconds,5000 existing source tasks and50-item pages. The [verification record](../development/CHECKLIST_TEMPLATE_VERIFICATION_2027-01-01.md) owns current preservation/domain/pagination/DST/contention/natural expiry/HTTP/cache/both-browser results. All exact-head and actual post-merge integration gates passed in PR362; broader templates/series and whole EPW acceptance remain open.


### Published286 — reviewed finite event series (verified PR363)

[ADR0103](../decisions/0103-reviewed-finite-event-series.md) adds immutable forced-RLS `event_series_applications` and `event_series_occurrences` journals, four automatic indexes and a scoped audit-command index, four triggers and sixteen new routines. Five exact runtime entries provide preview, explicit creation, original recovery, list and detail; all helpers and direct runtime/auth/worker/PUBLIC table/column access stay closed. Populated285 preservation proves every old row/schema object/routine OID/body/owner/ACL, catalogue and provisioning unchanged. Published1–285 is frozen.

Current selected-session organization-scoped event.manage uses the existing creation lock boundary and a fresh common-clock check. Finite daily/weekly local-calendar configuration and explicit exact UTC candidates are independently validated. Gaps are never shifted, repeated clocks have no implicit offset, and configuration/head/prior ordinal identities bind review. Explicit selections invoke real create_organizer_event, with generated codes and independent empty-capability drafts. New applications create remaining occurrences without editing earlier events; immutable original evidence survives later owning edits. There is no booking, reservation, guest, send, permission or PAC activation.

Unique series/ordinal and actor/command identities, canonical original schedule/audit/receipt provenance, complete/deferred guards, explicit rearming before journal insertion, final current-child/head/authority checks and completed-cache equality preserve all-or-nothing execution/recovery. Bounds:100 ordinals/applications, daily/weekly interval1–52, local start years1970–2100, elapsed duration1–604800seconds and50-item list pages. The [verification report](../development/EVENT_SERIES_VERIFICATION_2027-01-01.md) owns current populated preservation, calendar/domain/envelope/contention/natural expiry/HTTP/cache/both-browser results. All exact-head and actual post-merge gates passed in PR363. Broader series/EPW obligations remain open.


### Candidate287 — reviewed rich-email authoring (unpublished)

[ADR0104](../decisions/0104-reviewed-rich-email-authoring.md) retains `notification_templates` and `notification_template_revisions` as canonical identities. Seven compatible sidecars record registered Studio identity, explicit publication policies, immutable source/review/publication versions, exact original commands, bounded self-test requests, append-only test facts and a closed worker tenant-discovery queue. The six tenant-owned tables force tenant RLS; the discovery queue exposes no source, recipient or guest record. Runtime/auth/worker receive narrow function entry points rather than direct sidecar access. No permission code, managed grant, existing routine definition or default publication policy is added or activated.

Five declared guards on existing audit, invitation, campaign and notification-template tables protect registered identities and unsupported legacy references, including both old and new parent identities. Similar legacy code prefixes remain unaffected. Published source/review history is immutable. The existing selected-session organization.manage boundary controls authoring and explicit configured publication; independent review binds actual author/reviewer account identities and requires current qualified reviewer authority at publication. Original command recovery rechecks current authority and exact stored command evidence, with deferred actual-COMMIT guards.

Explicit self-tests additionally require organization.delivery.manage, a current verified own account email, exact current publication/configuration and reviewed synthetic output. Five-minute review/queue deadlines, at-most-two-minute worker claims, one active request per actor and five new requests per minute bound the initial adapter. A stable attempt/Message-ID and submission boundary commit before SMTP bytes. Accepted/uncertain/late facts remain evidence after later authority changes; no automatic resend is allowed. A new intentional test explicitly acknowledges existing uncertainty without rewriting it. Neither publication nor a content self-test changes delivery_enabled or assigns a template to a real booking, invitation or campaign.

Candidate287 remains mutable until complete workflow, populated286 preservation and exact-head/actual post-merge integration gates pass. Published1–286 remain frozen. Assets, brand inheritance, additional document modes, actual customer/domain assignments and whole TDS-M1/#111 acceptance remain open. The source inventory and owning private checkpoint distinguish observed results from remaining verification.
