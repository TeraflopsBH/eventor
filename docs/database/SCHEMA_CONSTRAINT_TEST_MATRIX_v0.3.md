# PostgreSQL integrity and concurrency test matrix — v0.3

This matrix tracks executable PostgreSQL integration coverage and remaining gaps for the v0.3 successor schema. A checked item has a corresponding assertion in the current CI suite; unchecked items remain future test work. API authorization cases require route-level tests and are not proven by database constraints alone.

## Tenant relationships
- [x] Same-organization person merge target accepted.
- [x] Cross-organization person merge target rejected.
- [x] Same-organization credential replacement is accepted; the delivery-configuration smoke test replaces the credential envelope with distinct bytes and verifies the new envelope is used by the SMTP test command.
- [x] Cross-organization credential replacement is rejected with SQLSTATE 42501 when an active membership from another tenant invokes the organization-scoped command.
- [x] User actor with active membership in owning organization accepted.
- [ ] User with no membership in owning organization rejected.
- [ ] Member without operation permission rejected by API authorization.
- [x] Cross-organization delegated task projection/status command succeeds only with an active grant naming the exact task ID and a local `task.perform` role permission; its audit row records the performer in the event owner’s tenant.
- [ ] Expired grant blocks new access without erasing historical records.
- [x] Revoked grant blocks new booking links, event snapshots, session bindings and snapshot child additions without deleting historical records.

## Global identity and authentication boundary
- [x] General runtime cannot SELECT, INSERT or update global user identity/password-hash rows directly.
- [x] Authentication role can resolve users and their organization memberships but cannot read venue/booking/event business data or mutate memberships.
- [x] Tenant-filtered member-profile view exposes only the active organization’s membership/profile projection.
- [x] Database-backed staff sessions store only SHA-256 hashes of opaque session/CSRF tokens, bind to one user/organization/membership tuple, expire and revoke server-side, and are hidden from runtime/worker roles.
- [x] Authentication-role CI checks cover session/rate-limit table privileges; API tests cover Argon2id login, origin allow-list, CSRF double-submit, active membership lookup and revocation.

## Cross-organization grant and RLS lifecycle
- [x] Grantor and grantee can see their own shared grant row; unrelated tenant cannot.
- [x] Only an active member of the grantor organization can propose a grant.
- [x] Proposal, first grant revision and audit event are written atomically.
- [x] Only an active member of the grantee organization can accept a grant.
- [x] Repeated acceptance by the same actor is idempotent and does not duplicate the audit record.
- [x] Booking-event link ending/revocation and venue snapshot share revocation/expiry require an active local membership plus reason code and write one lifecycle audit record.
- [x] Grantee cannot invoke the grantor-side revocation command.
- [x] Grantor can revoke; grantee retains historical visibility while the grant is marked revoked.
- [x] Revoked grant blocks new venue snapshot copies, booking-event links, session bindings and new snapshot child rows.
- [x] Venue snapshot share is constrained to grant scope, validity window and exact published source revision/content hash.
- [x] Provider-approved layer/resource IDs must belong to the exact source revision/venue; duplicates and foreign IDs are rejected.
- [x] Copied snapshot layers must match approved source layers; each copied object must map to the exact copied layer for its source object's layer; copied resources must match approved pool/unit IDs.
- [x] Recipient RLS exposes only approved source rows while the share and grant are active.
- [x] A read-only `venue.snapshot.read` grant can SELECT its approved source revision but cannot create/use an event snapshot.
- [x] Revocation hides provider-owned source rows from the recipient but retains its already-copied event-owned snapshot.

## Venue hierarchy
- [x] Valid organization → venue → building → level → space accepted.
- [x] Space pointing to a building from a different venue is rejected by the composite organization/venue/building foreign key; `tests/database/migration_smoke.sql` attempts the cross-venue reference and requires a foreign-key violation.
- [x] Space pointing to a level from another building rejected.
- [x] Space with a level but no building rejected.
- [x] Cross-organization hierarchy reference rejected.

## Configuration integrity
- [x] Catalogue revision includes option and the option's own revision.
- [x] Option revision belonging to another stable option rejected.
- [x] Option from a different catalogue revision rejected.
- [ ] Retired option remains historically readable but cannot be newly selected where policy forbids it.
- [x] Published catalogue and option revisions reject UPDATE/DELETE.
- [x] Published catalogue membership rejects new child rows.
- [x] Published form revisions and form-to-catalogue bindings reject mutation.
- [x] Published venue-space revisions and spatial layer/object children reject mutation or late additions.
- [x] Concurrent revision publication and child insertion use independent connections; the insert waits on the parent lock and is rejected after publication commits.
- [ ] Published price-list, cancellation-policy, RSVP-policy, notification-template and event-capability revisions have dedicated mutation regression cases.
- [x] Cancellation effects reject an unpinned policy revision and preserve the explicit NULL/no-policy booking snapshot.

## Space reservations
- [x] Adjacent half-open intervals (10:00–11:00 and 11:00–12:00) both succeed.
- [x] Identical/overlapping intervals for the same room cannot both be active.
- [x] A released space hold cannot be revived; a new hold cannot be inserted with an already-expired deadline.
- [x] Runtime and worker roles cannot UPDATE/DELETE space-time block rows directly; lifecycle changes use controlled commands.
- [x] Accepted draft resource and space holds are converted atomically to confirmed booking reservations through a permission-gated command; retries do not duplicate occupancy or audit history.
- [x] Cancelled booking reservations are released only by caller-selected IDs (resource and/or space rows); mixed invalid IDs are rejected atomically, partial release leaves unselected rows intact, and retries emit no duplicate audit.
- [x] Editable booking drafts can release explicitly selected live resource/space holds during amendment or reallocation through a runtime-only, permission-gated command; exact IDs, actor/reason audit attribution, retry idempotency, mixed-invalid-ID atomic rejection, accepted-offer protection and resource/space locking are exercised by the commercial end-to-end fixture.
- [x] Overlap is rejected even when one claim originated as a temporary hold and the other as a booking reservation (the commercial end-to-end fixture attempts a new overlapping draft hold after confirming the booking and asserts SQLSTATE 23P01 plus no persisted hold).
- [x] Released/cancelled/expired interval no longer blocks a new reservation (CI releases a cancelled booking's selected space reservation, expires an overdue draft hold through `expire_space_holds`, retains a cancelled draft hold, then verifies the runtime role can create a new overlapping hold).
- [ ] Hold extension that creates a conflict is rejected atomically.
- [x] Booking with multiple spaces/times commits all or none (the commercial end-to-end fixture verifies incomplete two-space confirmation leaves the existing hold untouched, then confirms both space/time reservations together).
- [x] Concurrent overlapping space-hold transactions on separate runtime connections result in at most one active reservation; the second transaction waits for the first commit and then receives exclusion SQLSTATE 23P01.
- [ ] Reschedule conflict leaves the prior confirmed schedule unchanged.

- [ ] A space-time block has exactly one typed, tenant-safe origin reference.
- [ ] A hold-to-booking conversion retains continuous exclusion protection under concurrent confirmation/expiry.
- [x] Expiry worker and runtime reservation conversion serialize on the same hold row; an independent-login worker-first regression proves conversion waits for expiry commit and cannot convert the terminal hold.

## Equipment/personnel
- [x] Same discrete unit cannot be reserved for overlapping time.
- [x] Different discrete units in one pool can hold overlapping intervals within the booking-line quantity; `review_regressions.sql` reserves four distinct units for the same interval and rejects a fifth.
- [x] Pooled capacity is never exceeded under concurrent requests.
- [x] A booking resource line’s peak simultaneous quantity cannot be exceeded across separate pools.
- [x] Individually tracked unit reservations are included in the booking resource line quantity limit; a fifth overlapping unit is rejected when the requested quantity is four.
- [x] Pooled and individually tracked reservations share one aggregate pool-capacity invariant.
- [x] Pooled reservation idempotency compares the booking resource line as part of the payload.
- [x] Disjoint sub-interval reservations that both intersect a long requested interval are evaluated by peak simultaneous quantity, not incorrectly summed across the entire interval.
- [x] Adjacent half-open pool intervals do not count as simultaneous.
- [x] Expired pooled and individually tracked holds are expired by the worker; pool capacity is reclaimed and the same discrete unit can be reserved again.
- [ ] Resource line request/approval/delivery values remain separate from actual reservation records.

## Event cancellation, postponement and guest communications
- [x] Cancellation after invitations were delivered preserves invitation records, RSVP answers (accepted/tentative/declined/pending), completed-session state and attendance history.
- [x] Cancelling an event revokes outstanding invitation links, suppresses queued/failed invitation sends, preserves already delivered history, and rejects new invitation, link, delivery and RSVP activity.
- [x] Cancellation notification audience snapshots include all active invitees, including declined and unanswered invitees; queued campaign recipient sets and audience rules are immutable.
- [x] Postponement preserves original RSVP answers on the original schedule revision, retires old links/pending sends, and allows new invitation/RSVP activity only against the replacement schedule.
- [x] New postponement and reschedule requests both require a pinned replacement schedule revision; migration preflight stops rather than inventing schedule data for legacy postponed requests without one.
- [x] Postponement reconfirmation audience snapshot selects accepted/tentative invitees and excludes declined/unanswered invitees.
- [x] A provider booking-disruption notice alone does not cancel/postpone the organizer-owned event or create a guest-notification campaign; an explicit organizer decision is required.
- [x] Event decision kind must match its executed change request; notification campaign purpose and published template must match the decision.
- [x] Organizer event-change submission checks active membership, event-scoped initiation/postponement permission, current event revision and one unresolved request per event.
- [x] Approval/rejection and execution are separate permission-gated commands; execution records the decision, status history, session outcomes, audit event and transactional notification outbox atomically.
- [x] Cancellation, postponement and rescheduling commands enforce the event decision/status mapping; stale revisions, missing event scope and cross-tenant actors are rejected.
- [x] Runtime API route tests cover fail-closed staff authentication and CSRF/origin checks, private-reason encryption, Idempotency-Key replay/conflict and custom-audience input validation.
- [x] Worker-only tenant-scoped outbox processing prepares a fixed, reviewable campaign preview from accepted/tentative, active-invitee, previously-invited or custom audience rules; verified permitted contact snapshots remain encrypted and exclusions are retained.
- [x] Worker processing is idempotent, locks outbox rows with SKIP LOCKED, retries with bounded backoff and dead-letters after the configured attempt ceiling; worker tests prove no delivery attempts are created during preparation.
- [x] Organizer campaign review returns the fixed recipient snapshot, channel totals, exclusion totals and published template content without exposing encrypted contact values.
- [x] Campaign confirmation requires event-scoped send permission, a current matching event decision, a complete recipient-count snapshot and an active published template; confirmation is attributed in audit history.
- [x] Runtime cannot directly mutate campaign/recipient/exclusion/delivery tables; campaign confirmation does not queue delivery or create delivery attempts.
- [ ] Email/SMS delivery-provider adapter, callback handling and delivery retries.

## Append-only and issued business history
- [x] Runtime role lacks UPDATE/DELETE privileges on append-only history tables.
- [x] Table triggers also reject UPDATE/DELETE when executed by the table owner.
- [x] Booking draft revisions reject UPDATE/DELETE.
- [x] Invitation revisions reject UPDATE/DELETE under owner-level access; `event_cancellation_postponement_smoke.sql` uses a fixture revision and requires SQLSTATE 55000 for both operations.
- [x] Issued offer terms reject mutation; only one terminal offer decision transition is permitted.
- [x] Booking-event link grant provenance is written to audit history and substantive link fields cannot be rewritten.
- [x] Booking-event link and venue snapshot share lifecycle transitions are one-way and auditable.

## Optional modules and responsibility
- [ ] New event has no guest/invitation/RSVP/check-in/prerequisite/cockpit modules unless explicitly enabled by its event preset or configuration.
- [ ] Booking-only flow is possible with no event/guest records.
- [ ] Module-specific routes return a safe disabled/not-enabled error when capability is off.
- [ ] RSVP does not depend on check-in or seating.
- [ ] Check-in does not require accepted RSVP.
- [x] Delegated task projection/status operations expose only an allowlisted task view and require a task-specific cross-organization grant plus local role permission.
- [ ] Each assigned task has accountable/performed party and scoped visibility for event-owner management and every optional task projection.
- [ ] Venue provider cannot read organizer guest/RSVP data through booking or task links unless a narrowly scoped grant authorizes the exact projection.

## Execution requirements
Run against the supported PostgreSQL version with the non-owner application role. Concurrency tests must use multiple independent connections/processes. Record migration version, server version, test command and output in CI artifacts.

## Booking date-change request preparation (214)

`tests/database/booking_date_change_requests.sql` verifies immutable reviewed source/target records, unchanged original confirmation/reservations, stale fingerprint rejection, exact-booking authority, private history separation, finite supported target bounds, uniform offsets, own-source exclusion, half-open boundaries and combined pooled/named-unit live/expired demand. `apps/api/scripts/booking-date-change-concurrency-smoke.mjs` observes current-authority expiry behind booking and source-snapshot locks, proves rollback/restored authority and exercises real API encryption/idempotency/current-scope revocation. Browser review and integration receipts remain in project state; these checks are not effective-amendment or production acceptance.

## Commercial confirmation current authority (215)

`apps/api/scripts/booking-commercial-authority-concurrency-smoke.mjs` derives an isolated accepted/approved source from the existing complete commercial fixture. Seven observed owner-blocked waits cover first confirmation behind draft/offer/offer-revision locks and replay behind those plus the booking lock. Expired organization grants deny; source/commercial/reservation/audit projections remain unchanged. Restored authority preserves exact conversion counts or the original replay receipt, with rehearsals rolled back. Ordinary full commercial snapshot/cancellation regressions remain required. No amendment or new permission is inferred.

## Provider notice delivery review and recovery (216)

`apps/api/scripts/booking-disruption-email-runtime-smoke.mjs` verifies scoped encrypted contact/public source projection, no raw table/private-helper access, exact review/queue and immutable attempt/result/reconciliation/replacement history. Actual API plus fake SMTP checks exact shared text, one idempotent dispatch, unchanged cached creation receipt, separate current submission state, encrypted private reconciliation and revocation denial. Competing cohort requests yield one queue; changed reviewed/queued contact or sender never silently dispatches substituted data. Nine observed wall-clock permission-expiry waits cover contacts, preview, queue/advisory/sender, detail, reconciliation/advisory/row, metadata and late tenant-index insertion; denial rolls back delivery/index/reconciliation/audit effects and restored authority succeeds in rollback rehearsals. Worker lease expiry is separately simulated and remains uncertain; stale attempts cannot complete another lease. No real SMTP is invoked. Fresh/full and populated-upgrade integration receipts remain separately recorded.

## Initial commercial source identity (217)

`tests/database/booking_commercial_source_backfill.sql` checks exact compatible original-snapshot coverage across the existing private tenant index, including typed version/head binding and absence of fabricated incompatible evidence. Run immediately after populated216→217 as well as after fresh fixtures. An empty fresh dataset is not populated-upgrade evidence.

`apps/api/scripts/booking-commercial-source-runtime-smoke.mjs` requires217 and verifies actual confirmation initialization, private initializer idempotency, absent legacy evidence, exact head foreign key, forced owner tenant isolation, raw runtime/worker denial, immutable version/head and unknown-kind/version/mismatched-source rejection. Four independently observed natural permission-expiry waits cover initial ledger insertion and booking/head/snapshot reads; denial leaves no partial confirmation/source/audit effects, while restored-authority rehearsals roll back. Actual API checks preserve organization-only commercial scope, deny exact-booking-only/cross-tenant/revoked access, and retain exact decimal metadata without private document projection. The canonical complete commercial fixture also checks unchanged source identity after cancellation. No effective amendment, actual SMTP or production acceptance is implied.

## Date-request source binding (218; integration pending)

`tests/database/booking_date_change_source_binding_coverage.sql` requires218 and checks exact version/request/snapshot coverage and registration provenance. `scripts/db/test-upgrade-000217-to-000218.sh` commits only the canonical old request/history prefix in a disposable217 clone, applies218 through the migration runner and verifies unchanged original request/block bytes and source fingerprints, explicit legacy indexing, idempotent registration, unchanged history source hints and rejection of pre-upgrade reviews. The historical driver now rehearses both216→217 and217→218 independently before applying the full tail.

`apps/api/scripts/booking-date-change-concurrency-smoke.mjs --require-source-binding` requires the new schema. In addition to the original four observed waits, it observes current-authority expiry behind source-head, source-version and binding-insert waits; request/binding/audit effects roll back. Real API coverage preserves encrypted detail, exact cached creation replies and revocation denial. New rows carry exact current initial-source binding and reviewed provenance; owner mutation/mismatched snapshot and cross-tenant reads fail, and public projections remain unchanged. A separate local actual API rehearsal across217→218 also passed: an old committed body/key retained its exact201 receipt and private detail, the same obsolete review with a new key required412, backfill retained legacy provenance and revocation denied the old cached retry.

## Cancellation current authority (219; integrated in PR267)

`apps/api/scripts/booking-cancellation-authority-concurrency-smoke.mjs` creates a genuine accepted/approved commercial source and submitted cancellation request using the canonical fixture prefix. Observe the owning blocker PID and natural two-second grant expiry behind preview booking/snapshot/policy locks, fresh no-future-release booking/request/snapshot/policy/effect-insert/audit-insert locks existing-effect replay booking lock, request-authorization request lock, approve/reject/return decision request locks and a late decision audit insert, plus staff submission booking/snapshot/policy/request-insert/audit-insert locks. These twenty observed waits cover the five patched staff routines. Every denial returns42501 without a protected result or partial booking/request/reservation/effect/follow-up/status/audit/source effects; restored-authority rehearsals roll back. Missing-request errors retain their original meaning for preview, execution, decision and authorization. Genuine rejection, new staff submission and independent approval establish the later execution fixture without fabricated status transitions. The actual API verifies pinned preview, genuine cancellation/release, one effect/follow-up, exact cached receipt and denial after revocation. Mechanical business-body comparison and populated preservation separately cover unchanged rules/signatures/security/ACLs and original data. No amendment, fee/refund or actual SMTP is involved.

## Booking capability current authority (220; integrated in PR268)

`apps/api/scripts/booking-capability-authority-concurrency-smoke.mjs` uses genuine canonical commercial/contact/capability preparation and an independent exact-booking manager. Twenty observed owning-blocker natural two-second deadline cases cover manager issuance cohort/contact/book/index/audit(5), requested issuance deadline book/index(2), revocation capability/audit/already-revoked replay(3), fresh bearer submission capability/contact/book/policy/request/index/audit/idempotency(8), and cached status authority original-capability/status-capability waits(2). Denials preserve complete domain snapshots; restored authority or an explicitly renewed target deadline succeeds in rollback. Missing-contact42501 and missing-capabilityP0002 retain their meaning after authorization rechecks.

Actual API coverage verifies staff issuance/revocation/cache/hash-only persistence, public session bypass, one encrypted request and scoped status delegation, original consumed/expired request retry under live status authority, payload conflict and expired/revoked/mismatched status denial. Request status, physical reservations and initial commercial source remain separate. Populated preservation, fresh migrations and existing commercial/public browser regressions are separate verification gates. No real SMTP or money movement is involved.


## Cancellation source observations (221; integrated in PR269)

`booking-cancellation-source-record-smoke.mjs` retains the complete genuine commercial/cancellation fixture and verifies all three observed source records, private table/helper ACLs, forced tenant-owner isolation, append-only history, provenance/idempotency and exact parent/booking/version FKs. Rollback-only legacy/future-source simulations verify unavailable missing heads and rejection of unsupported source kinds. `test-upgrade-000220-to-000221.sh` commits genuine pre-migration cancellations in two tenants of a disposable clone and uses the real migration runner: original rows remain exact, only compatible effects acquire legacy provenance, old requests/credentials remain unbound, and incomplete historical price evidence stays unavailable. The combined historical driver includes this rehearsal. `booking_cancellation_source_coverage.sql` checks exact effect coverage across every indexed tenant while retaining forced owner RLS.

Existing cancellation contention coverage adds six observed natural-expiry waits: staff insertion and effect execution each wait on the initial head, version and their source table. Existing capability coverage adds ten: staff issuance and target deadline each wait on head/version/capability source; external submission waits on head/version/request source/status-capability source. All rollback snapshots now include the three source tables. The original forty deadline cases and actual staff/public API checks remain intact. These checks grant no mutable-head, amendment, money-movement or deployment acceptance.


## Supported current cancellation source (222; integrated in PR270)

`booking-current-cancellation-source-smoke.mjs` retains genuine canonical confirmation/request/independent approval/cancellation commands. It checks exact original adapter rows and previews, legacy missing-head preview/policy/effective execution without invented metadata, unknown kind/version denial in current preview/policy/fresh execution and the actual pinned-effect trigger, inconsistent accepted-offer lineage, private helper ACL/tenant scope, and an unchanged historical effect retry under a rollback-only future-kind simulation. Catalog relaxations exist only within restored test savepoints. Four old bodies are mechanically identical apart from source selection; populated upgrades preserve all old data/ledger, non-owning bodies and every old routine's security/ACL metadata.

The public221-to222 rehearsal commits an actual pre-migration cancellation, applies the real runner and verifies the exact original receipt plus original bookings/requests/effects/follow-ups/snapshots/version/head/source records. It is wired into the combined historical driver. Existing contention scripts retain their56 cases and add preview current-head/version waits:58 observed natural-deadline cases with rollback/restored-authority or renewed-target success. Actual staff/public API and existing browser regressions remain owning gates. Current source selection is not approval of a mutable head or any remaining effective-amendment work.


## Cancellation approval source (223; integrated in PR271)

`booking-cancellation-approval-source-smoke.mjs` checks genuine observed/unbound/missing-head initial approvals without invented or relabelled metadata, unsupported current and stale observed source denial before decisions, independent rejection/return and historical receipt authorization, private tenant/helper ACLs and restored rollback-only source simulations. Actual API approval is blocked behind an observed execution booking lock while execution completes its request-state check without a deadlock; approval then succeeds once, retains an exact cached retry and is denied after grant revocation. Two independently observed API connections racing to approve produce exactly one201, one409 and one decision, with booking confirmation unchanged.

Existing contention coverage adds five approval waits (booking/head/version/snapshot/request-source read):33 cancellation +30 capability =63 observed natural-deadline cases with complete domain/source rollback and restored authority/renewed target success. Run these suites sequentially on a shared database: the request-source read probe uses a table-wide ACCESS EXCLUSIVE lock that can delay another suite's snapshot setup past its short test deadline. Parallel execution requires separate database clones. CI steps are sequential; no assertion or deadline is weakened.


## Retained history and request-link source (224; integrated in PR272)

`booking-cancellation-history-capability-source-smoke.mjs` creates genuine requests/independent rejections/links. Exact legacy history is retained without inventing observations; a simulated different current head cannot replace recorded original terms. Unknown recorded history/status terms stay null, and stale/unknown fresh request links fail before mutations. Original creation receipts remain exact while live status reads show later decisions. Same-contact multi-request status access remains allowed; a genuine other-contact request is denied. Actual API checks cover non-consuming/hash-only context, bounded history/status projections, cache/no-store, required bootstrap headers and public session bypass. All catalog simulations are restored savepoints.

Two observed natural history permission-expiry waits behind request-source reads deny42501 without protected results/domain changes and succeed after restoration. Capability coverage adds six owning waits: request context book/head/version/capability-source read(4), fresh submission capability-source read(1), status context capability-source read(1). Together with33 cancellation cases,36 capability and2 history cases total71 actual natural-deadline assertions with complete snapshots and restored-authority/renewed-target checks. Shared-database suites run sequentially. Four changed old bodies are restricted mechanically to typed source routing, source guard and identical final authorization checks; populated preservation and fresh/historical/application/browser verification remain separate gates.

## Separate date-amendment proposal preparation (225; integrated in PR273)

`booking-amendment-preparation-runtime-smoke.mjs` uses a genuine canonical confirmed commercial fixture with supported encrypted answers and recorded original dates. Reviewed intake produces one separately encrypted proposal with shifted canonical dates and retained other answers. Exact original booking/draft/revision/snapshot/source/head/reservation rows are compared. Stale review, invalid reason, duplicate preparation, missing independent organization draft authority and private immutable provenance are checked. Canonical proposal pricing remains usable; public offer capability and ordinary booking insertion are blocked by purpose. Real API calls check bounded source-free preview, encrypted intake/preparation, competing commands201/409, retained context, exact receipt and revoked-authority denial.

Six observed natural-expiry waits cover context and retained receipt behind booking/preparation lookups and ordinary issuer authority/validity behind the new purpose lookup. Failed issuance rolls back credential/state; restored valid authority succeeds. API unit regressions check source decryption/re-encryption, preserved non-date answers, explicit projection, no second creation on cached replay, current replay authority, unsupported answers and rejection of unsupported/invalid input. Populated224→225 preservation and fresh historical/full migrations/RLS/auth/commercial checks are separate receipts. No staff workflow, effective amendment or release acceptance is inferred from API preparation.


## Staff proposal capability/workflow (226; integrated in PR274)

`booking-amendment-staff-fixture.mjs` verifies current combined permission reports true, removing independent organization draft authority reports false with all original context fields unchanged, and a genuine exact-booking-only actor retains that context with false. Synthetic mutations roll back; only the validated disposable fixture account receives a browser password. `booking-amendment-staff-browser-smoke.mjs` checks explicit no-write review, exact lost-reply retry, canonical revision creation/reopen, original source preservation, no ordinary offer controls, Bosnian mobile dates, denied-proof cleanup, late replies and hidden proposal controls with retained booking-only history. The existing draft editor is reused, and same-type planned resource configurations retain separate values with aggregate capacity validation. Populated225→226 preserves all old data/ledger/non-owning bodies and signatures/security/ACLs; no effective amendment or release acceptance is claimed.


`booking-amendment-capability-deadline-smoke.mjs` creates independent permanent exact-booking and expiring organization draft grants, observes the actual permission-row wait, lets only the draft grant expire naturally and asserts exactly unchanged booking history with false. Restoring that grant returns true. The original private226 draft reproduced stale true before the post-lock recheck; that failed trial is retained separately. This is the seventh owning expiry case for225/226, not additional effective-amendment acceptance.


## Internal proposal pricing/discovery and actual catalogue times (227; local implementation)

`booking-draft-offer-reference-smoke.mjs` prepares real canonical prices for a bound proposal, checks exact offer discovery under independent draft/commercial authority and current actor context, and verifies bounded no-store API output/strict input/runtime-only helper execution. Four observed natural-expiry cases cover management/read behind offer metadata and role-permission rows; management expiry hides the reference while retaining draft rights, whereas base read expiry denies42501/HTTP403. Restored authority succeeds. A fifth owning catalogue wait reproduced stale collection disclosure and now denies with restored success. Together225/226/227 have twelve actual proposal-related natural-expiry cases.

The collection API is exercised with historical null/known dates, and actual create→read records a new catalogue's insertion time between server clock samples. Populated upgrade checks separately confirm historical creation times remain null and compare all old catalogue columns; other old rows/ledger/non-owning bodies/signatures/security/ACLs remain exact. The one changed old collection body is checked mechanically against062 except explicit final authority checks; its projection is unchanged.

Production Chromium/Firefox tests select named published revisions without defaults, save/reopen the same internal price offer with exact policy/draft IDs, retain original commercial source and both same-type resource configurations, omit ordinary issue/email/approval-decision/confirmation controls and suppress pricing for draft-only discovery. Bosnian mobile editor/history, denied-proof cleanup, late responses and zero page errors remain checked. The tax zero-entry path reproduces and guards the string/number rendering correction. Existing fresh/full and exact-head/post-merge checks remain separate; no effective-amendment/release acceptance follows.


The public `test-upgrade-000226-to-000227.sh` clones the populated221 checkpoint, advances only through226, inserts a synthetic old catalogue and runs227 through the real ledger runner. It requires every prior catalogue field to stay exact, the legacy time to remain null and a subsequent catalogue's default time to fall between actual server clock samples. The combined historical driver invokes this automatically; no old source migration is rewritten.

## Customer offer deadline after waits (228)

`apps/api/scripts/booking-offer-customer-deadline-smoke.mjs` uses genuine synthetic canonical issued offers and observes capability/offer/revision waits crossing offer or independently shorter capability deadlines for both decisions (12 cases). It requires expired transition/history exactly once, no accepted/rejected history, credential exhaustion/revocation and exact replay. Public API checks retain expired410/no-store, unexpired201, staff-session bypass and committed receipts after expiry. Populated preservation/fresh/integration receipts remain independent and belong in project state.

## Current offer review/approval authority (229)

`booking-offer-approval-authority-smoke.mjs` uses genuine canonical issued offers and independent approval-only staff. Thirty-four observed SQL expiry waits cover three decisions behind membership/grant/permission/offer/revision/count/audit waits, two readers behind authority/metadata waits and the exact receipt authorizer behind authority/offer/revision waits. Four actual API waits cover fresh denial/rollback and cached approval behind permission/offer/revision locks; restored authority returns exact original receipts, including after a canonical successor. It also verifies creator separation, actor/exact revision binding and private helper ACLs. Populated preservation, mechanical old-body reconstruction, fresh/full and exact-head/post-merge receipts remain distinct in project state/archive.

## Exact amendment commercial review context (230)

`booking-amendment-commercial-review-smoke.mjs` composes genuine canonical accepted/approved/confirmed sources, date requests, encrypted separate proposals and prices. It tests all three independent commercial read audiences without draft authority, actor/tenant/non-commercial denial, stable/actor/material fingerprints, stale booking/draft rejection, original-domain preservation and real API no-store/input projection. Thirteen observed authority waits plus offer/source/proposal deadline waits cover every added owning boundary. A separately coordinated review/initial-confirmation race observes both waits and the retry's held original offer, then requires both operations to complete without inversion. Exact context is not execution authority. The API unit boundary also preserves decimal/microsecond precision, rejects malformed/effective projections and requires staff even with an external offer token. Populated/fresh/application/integration receipts remain distinct in project state/archive.


## Immutable commercial space display labels (231)

`booking-offer-space-label-smoke.mjs` uses genuine canonical prepared/issued offers to verify recorded space labels survive catalogue rename, the actual public SQL/API preserves them without staff-session restoration, two observed catalogue metadata waits reject actual authority/validity expiry with original terms retained, and explicit successors capture later labels while retaining old history. The230→231 upgrade rehearsal creates a real issued offer at published230, compares original offer/revision/ledger evidence, then uses an actual runtime connection to require null historical labels without removing space lines or changing other commercial fields. The combined historical driver includes it. The public browser suite covers saved/unknown display, bilingual fallback/Bosnian mobile dates, fragment cleanup and absence of staff/catalogue requests; presentation fixtures are separate from native database evidence. Populated preservation and mechanical routine-body/security comparison remain separate receipts.


## Exact customer-facing amendment preview (232)

The existing genuine commercial-review harness accepts `--customer-preview` and runs the same independent audiences, actor/tenant denial, stable/material binding, stale source/draft/price/expiry, original preservation, actual API/privacy and initial-confirmation ordering cases through the new read. It adds stable/material/actor preview-fingerprint checks and four new-action-only audit waits for management authority and offer/source/proposal deadlines, with rollback, restored positive behavior and private projector ACLs. These are20 expiry cases plus the separately coordinated ordering race, not additional effective-amendment acceptance.

API boundary tests preserve decimal/microsecond context and unknown labels, drop nested privacy canaries, reject inconsistent/malformed/authority-bearing fields and non-string enum coercions, enforce no-store and deny external tokens without staff authentication. Actual Chromium/Firefox staff preview tests inspect original/proposal customer terms, omit encrypted/private source values and retain stale/mismatch/403/late cleanup, price successor history and Bosnian mobile behavior. Shared ordinary projection extraction is checked mechanically and with genuine public SQL/API/label regression; populated/fresh/full/integration receipts remain separate.


## Date-only amendment capacity review (233)

`booking-amendment-commercial-review-smoke.mjs --capacity-review` reuses the genuine source/proposal/pricing and independent-audience/tenant/current-authority/deadline/race cases through the new read. It adds new-action-only audit expiry waits, actual space-plan metadata waits, stable/material/actor fingerprints, real space/mixed-pool/named-unit live and naturally expired holds, half-open boundaries and canonical equivalent/changed quantity/configuration/duration/time-zone/duplicate-resource revisions. Unsupported plans have unknown availability; original booking/source/reservations stay exact. Private helper/new-reader ACLs are checked separately. The unchanged214 owner retains its dedicated joint-demand and scope regressions.

API boundary tests drop source/conflict/privacy canaries, preserve precise commercial context, enforce no-store/staff scope and reject inconsistent supported/available/reason/hold flags and unsupported input. The three related API test files share synthetic metadata only. Chromium/Firefox presentation covers real positive capacity, unsupported state, context reset/late-response cleanup and existing customer-preview/price/history/privacy/mobile behavior. Populated/fresh/application/integration results remain separate receipts in project state.


## Explicit amendment recipient authorization (private234)

`booking-amendment-recipient-authorization-smoke.mjs --synthetic-only` creates its own genuine canonical confirmation/request/proposal/pricing through the shared synthetic fixture. It checks explicit attestation, selection/withdrawal history, exact encrypted snapshots, primary/role/action non-authority, changed-contact and changed-journal proofs, actor/booking/tenant boundaries, competing selections, management-only access without draft authority, unchanged independent approval/confirmation reads, append-only/private-table boundaries and original booking-domain preservation. Real HTTP checks cover contact decryption purposes, idempotent/conflicting/retained receipts and current management access.

Observed new waits cover journal reads, journal commands, contact rows, journal insertion and the authorization audit. Each rejects natural management expiry and each original/proposed/offer deadline, preserving the original booking and no partial journal row. A real cached HTTP receipt additionally rejects management expiry behind its offer lock. These21 cases are distinct from the existing230/232/233 owning review tests. The shared fixture extraction retains those three modes for separate regression runs.

API tests enforce staff/CSRF/strict fields, explicit true attestation, purpose-bound name/email decryption, no-store, private-field filtering and consistent current/withdrawn/issuance flags. Chromium/Firefox checks exercise no default choice or checked attestation, real selection/withdrawal, lost-reply retry with the same key/body, exact context rejection, denial/editor recovery, late-response disposal, later-revision invalidation and Bosnian mobile dates. Populated/fresh/full application/browser and exact-head/post-merge results are separate project-state receipts.

## Initial confirmation catalog ordering (private235)

The rollback-only initial-confirmation probe has a234 reproduction mode and a235 `--expect-ordered` mode. Observe the real runtime confirmation blocked by a pool, prove its held row remains available before cleanup, let that hold expire naturally and require ordinary23P01 with no partial booking/conversion/history. Require valid-hold confirmation after the same real pool wait. Existing exact-booking authority tests additionally expire grants behind unit and pool waits; current-authority conversion must still pass and roll back. Preserve the named-unit acquisition and rollback atomicity probes, fresh/full migrations, old data/ledger/routine security and unrelated function bodies. See [ADR0052](../decisions/0052-booking-confirmation-catalog-lock-order.md); local evidence and integration status belong in project state.

The235-only helper privilege assertion lives in `tests/database/booking_confirmation_catalog_order_smoke.sql` and runs after full migration. Keep the shared historical `booking_confirmation_runtime_smoke.sql` unchanged so older-schema upgrade rehearsals do not require235 objects.

## Draft reservation parent ordering (private236)

Use `booking-confirmation-parent-ordering-probe.mjs --rollback-only` on235 for the observed same-draft cycle/draft-first controls; add `--expect-ordered` on236 for actual runtime confirmation/writer serialization, observed root waits with catalog rows free, natural requested-hold expiry rejection and exact rollback. Assert private helper ACL separately in the full-current-schema `booking_draft_reservation_parent_smoke.sql`; never place it in a shared historical test. Preserve both primitive bodies except the conditional insertion, all old data/ledger/routine security, existing235 tests and independent-parent catalog/expiry controls. Seed canonical core regressions before probes that deliberately leave overdue synthetic holds; those old fixtures assert a tenant-wide expiry count and must not be reseeded after such probes.

## Retained amendment recipient history (private237)

Require exact tenant/known amendment offer/booking lineage, manager-only access without draft authority and no public/independent approver contact access. Prove immutable ciphertext/revision evidence after contact edits, canonical repricing and natural offer/original-source expiry;20-row pages and exclusive cursor remain stable across appends, foreign cursors reject. Observe natural management expiry behind booking, proposal-offer and read-audit waits, with no partial audit or protected-domain changes. Verify runtime-only function execution, no overload/public/auth/worker or journal-table grant, strict API decryption/projection/no-store/input behavior, bilingual actual browser pagination/mismatch/denial/late cleanup and fresh/populated preservation. The original234 ACL smoke explicitly excludes only the new retained reader; its separate237 smoke owns that exact function and verifies a single signature, all audiences and no raw journal access. Unknown helpers remain subject to the old strict scope checks.

## Private amendment issue context (private238)

The separate current-schema native suite calls the deliberately private helper under owner execution with explicit actor context; actual runtime execution must reject. Require stable exact/actor/journal/revision/contact proofs, absent/withdrawn/stale selection rejection, manager-only predicate without extra draft authority and unchanged ordinary-purpose guards. Observe three added waits (journal/contact/audit) for management and each original/proposed/offer deadline:12 cases, with all nested audit/domain effects rolled back. Preserve every old data/ledger/routine/security record on a new237 clone and fresh historical/full/core tests. Advisory capacity and context fingerprints are not reservation or public-credential authority.

## Private amendment issue bindings (private239)

Require exact immutable source/terms/recipient/contact/locale/deadline binding; deferred organization/revision/token FK must reject both orphan and unrelated ordinary credentials at commit. Preserve canonical capability scope and original confirmed commercial/reservation facts. Test private runtime/auth/worker/PUBLIC ACLs, ordinary amendment issuance rejection, legacy public read/decision rejection, append-only evidence and non-reassignable/non-extendable/non-resettable credentials. Competing private issuers must serialize before shared draft/offer lock upgrades and yield one issue. Observe management and original/proposal/offer expiry behind booking and canonical issue-audit waits (eight cases), plus management expiry behind retained revocation booking/offer/capability/audit waits (four cases), with complete rollback. Retained revocation must survive contact changes and natural source/credential expiry. New native suite: `booking-amendment-issue-binding-smoke.mjs --synthetic-only`. Controlled owner execution does not establish future staff/public API authorization or fulfillment acceptance.

## Private amendment customer context (private240)

Require exact canonical issue/capability/decision/idempotency/public-fingerprint lineage and append-only context evidence, with displayed locale independent of initial delivery locale. Prove strict original/proposed acknowledgement, no PII/private proofs in projection, non-consuming read, unknown scope, ordinary exact cached-receipt delegation, issuer-role independence, retained receipt after identity/source changes, changed body/locale rejection and one-decision acceptance/rejection races. Observe original/proposed/quote expiry behind binding FK, canonical decision audit and context audit (nine cases): canonical status, terminal capability revocation/consumption, history, idempotency, context evidence and all audits must roll back; a later fresh retry may record only expiry. Expired context must never be classified as agreement. Verify first-revocation timestamp preservation and unchanged ordinary bodies/security. Native suite `booking-amendment-customer-context-smoke.mjs --synthetic-only` supports both runtime database aliases and controlled owner execution only. All six new signatures and raw table access stay unavailable to application/auth/worker/PUBLIC; no active HTTP or browser acceptance is implied.

## Explicit amendment customer publication (241, in progress)

Require old private false/null preservation and immutable publication/nonce; exact nine runtime adapter grants with private engines/raw tables closed. Verify current organization booking management and original-issuer restriction for explicit active-link retrieval, current exact source/contact/deadline checks after waits, retained status/revocation after stale context, unknown/foreign scope, no private material in public or retained projections and rollback after key mismatch. `booking-amendment-publication-smoke.mjs --synthetic-only` exercises actual runtime adapters and HTTP publication/replay/link retrieval with hash-only credential storage; focused DTO/HTTP tests cover strict acknowledgement and projection privacy. Customer browser coverage is owned by `run-booking-amendment-publication-acceptance.sh`: unchecked original/proposed review, locale reset, Bosnian mobile dates, cookie omission, fragment cleanup and exact lost-reply request/key/locale retry. Passing evidence must be recorded separately; these requirements alone grant no test credit.


## Private amendment approval evidence (242, in progress)

Verify exact published issue/revision/source/policy/requirements/canonical-decision identity, stable fingerprints, inherited creator separation and independent approval-only read without draft authority. Current private reader authority must survive booking/request/draft/offer/revision/audit waits; natural expiry must reject without a partial audit. Later policy publication, agreement, source/contact edits, successor revisions and source/capability expiry preserve historical evidence and explicit non-fulfillment flags. Private/unknown/foreign issues and runtime/auth/worker/PUBLIC execution remain denied. `booking-amendment-approval-evidence-smoke.mjs --synthetic-only` uses controlled owner execution for this private reader and real runtime execution for canonical approvals; it is not active staff API/browser or fulfillment acceptance.


## Authenticated amendment approval review (243, in progress)

Require exact wrapper-only runtime grant and unchanged private242/table grants; populated old data/ledger/functions/table ACL/RLS/policies/triggers must match. Verify strict safe DTOs, all four already supported policy condition types, pinned counts/creator/actor/state action consistency, and no contact/credential/raw answers. Real runtime/HTTP tests cover approval-only no-draft reads, manager read-only and forbidden writes, creator separation, exact canonical replay, all decisions, customer agreement ordering, historical successor, private/foreign/unknown denial and added-audit expiry rollback. A manager retaining read authority must receive no expired approval action. Chromium/Firefox cover authenticated links/session restore, actual organization switching with full-reload cleanup, approval-only no draft requests, pending request/key retry, blocking outcomes, unchanged source, Bosnian mobile history and denied/late sign-out cleanup. Existing publication/browser workflows remain regression gates. Passing receipts are separate from these requirements.


## Date-only amendment fulfillment (working246 / ADR0063)

Require real customer acknowledgement and independent canonical approvals, explicit authenticated current confirmer apply, stable exact-intent recovery using the existing command cache, and unchanged immutable initial confirmation. Prove non-overlap/self-overlap with actual held-to-confirmed replacement rows, one effect/head transition/audit/outbox, full target conflicts, hold/date/authority expiry at observed waits, competing reservation/expiry/cancellation/configuration writers, deferred/immediate/response-storage failure and backend interruption rollback. Current cancellation/capability/request observations must use exact version2; old requests/links cannot acquire fresh action authority; retained receipts/history follow their recorded source. Preserve initial/legacy behavior and all published migration checksums; populated old-row/routine/security and fresh historical upgrades are separate gates.

`booking-amendment-fulfillment-smoke.mjs --synthetic-only` owns native HTTP apply/recovery, current cancellation, stale request denial, full response-storage rollback and observed natural confirmer expiry after physical replacement. `run-booking-amendment-fulfillment-acceptance.sh` owns genuine customer/independent-approver/confirmer browser flow, unchecked explicit apply, uncertain same-key/request recovery, retained reload and Bosnian mobile terms. These test requirements and script presence alone grant no acceptance; current verified receipts and remaining gaps belong to project state.

### Existing-account staff invitation journey (verified forward250 / PR311)

`staff_membership_invitation_commands.sql` covers immutable captured identity and authored-address replacement, unknown accounts staying unknown after later creation, alias privacy, every existing membership state, review/context binding, audit rollback, exact acceptance recovery after issuer loss and membership suspension/revocation, bounded attempts and private table/helper ACLs. `staff-invitation-postgres-smoke.mjs` observes actual blocker PIDs and natural invitation/session/issuer expiry, committed revocation, a late audit-write deadline and concurrent exact acceptance: denied writes leave no membership/accepted receipt/audit; one concurrent submission creates one membership/audit and no role. Its synthetic ciphertext uses the test API's actual tenant contact key so retained fixtures remain readable through the ordinary manager projection.

`staff-invitation-http-smoke.mjs` uses real staff cookies/CSRF, verifies indistinguishable issuance metadata and exact credential recovery after command-cache removal, rejects wrong recipients/unsupported input/stale review, confirms separately committed failed-attempt reservations and target-owned acceptance receipts, then assigns finite event access, switches workspace and exercises permitted event versus denied Registry use. Accepted receipt recovery does not restore a suspended member, and original workspace access remains independent. Chromium/Firefox exercise normal sign-in, private fragment removal, lost-response retry, separate role/workspace selection and Bosnian mobile presentation. Current project state records remaining local/integration gates; optional or skipped probes and synthetic acceptance do not establish production readiness or complete new-account onboarding.

### Matching Registry contact retention (forward251 verified bounded implementation)

`registry_matching_contacts_smoke.sql` exercises explicit retention versus refused ordinary transfer, unchanged source/destination facts, strict restoration, stale destination edits after route expansion, confirmed group withdrawal, separate-person isolation, audit rollback, individual re-opt-in refusal and reviewed restoration retaining current withdrawal. The real invitation participation projection reports the verified primary route ready before withdrawal and not ready afterward. This is current route-readiness evidence, not real SMTP acceptance.

`registry-matching-contacts-postgres-smoke.mjs` observes actual blocker PIDs for a contact edit committed ahead of a pending merge, natural permission expiry after merge/withdrawal parent waits and late audit waits, complete state rollback and concurrent revision-checked withdrawal. `registry-matching-contacts-browser-smoke.mjs` covers both engines through comparison, distinct retention acknowledgement, merge, strict restoration, scoped withdrawal with cancelled confirmation, exact merge/withdrawal lost-reply recovery, refused individual consent change and reviewed restoration, plus Bosnian mobile layout and denied/late contact cleanup. Existing contact merge and current-record restoration regressions remain mandatory. Fresh/populated preservation and exact-head/post-merge verification are separate gates; see current project state.

### Event/session draft save recovery

`event-draft-recovery-browser-smoke.mjs` exercises real authenticated event/session creation through both Chromium and Firefox: commit the save, lose its response, retry unchanged details with the exact same request key, recover the original ID and verify one draft/session. It also checks the selected local instant, current-denial removal of the loaded list and private editor, and Bosnian390px layout. `event-draft-recovery.test.mjs` executes the actual Vue state module for changed-input keys, cancellation/reset, duplicate-submit exclusion, old-workspace success/error isolation, operation-owned busy state and stale session close/reopen responses. Existing event/session API tests retain cached-replay authorization checks and current denial. No migration, new domain permission, lifecycle transition or capability is introduced. This is recovery within the existing24-hour server receipt window and open local form; cross-device/reloaded/cancelled drafts, persistent AES setup and indefinite receipt recovery remain unsupported.

### Exact event/session local-time choices (verified bounded UI)

`event-local-time.test.mjs` verifies exact zone round trips, winter/summer offsets, explicit repeated-clock choices, refusal of skipped/invalid times, half-hour transitions, a skipped calendar day and preservation of recorded seconds/fractions. `event-local-time-browser-smoke.mjs` uses the existing real authenticated create/update APIs in Chromium/Firefox with a browser timezone different from the selected event zone. It checks zero event writes for missing/skipped choices, invalidation after input/zone changes, both event occurrences, actual chronological ordering, session creation and exact recorded timestamp preservation during title edits, with Bosnian390px local/UTC preview and keyboard table scrolling while the session list is open. Explicit occurrence edits preserve the untouched endpoint’s recorded precision. The existing draft-recovery and RSVP browser journeys remain regressions. Responsive paint is explicitly observed before the unchanged document-width assertion, including runs without capture; recovery checks require the committed original receipt, exact retry body, fresh browser contact read and readonly withdrawal before interceptor teardown. These are input interpretation checks; server authorization, event/session revisions and chronological/domain guards remain authoritative. No database, wire-contract or permission change. See project state for actual verification/integration status; this does not complete persistent AES setup, presets or cross-device resume.

### Reviewed separate draft copy (forward252; verified bounded integration)

`event_draft_copy_smoke.sql` checks explicit description/session choices and default-off behavior, new identity/unscheduled planned sessions, unchanged source rows/history and empty excluded destination children/capability defaults. It covers exact retained receipts after source edits, stale source/session fingerprints, foreign/duplicate/legacy outlines, bounded review, duplicate code, complete late-audit rollback, event-only/foreign/revoked-session refusal and private helper ACLs. `event-draft-copy-concurrency-smoke.mjs` observes real blocker PIDs before independent source edits, identical concurrent copy/recovery and natural session expiry after the parent wait. A final-audit barrier additionally proves complete destination/audit rollback after session or organization-grant expiry. All probes require disposable synthetic fixtures.

`event-draft-copy-http-smoke.mjs` uses real sign-in/CSRF and current sessions to verify retained recovery after ordinary cache deletion plus source edit, changed-body refusal, one new draft, event-only creation isolation and revoked-session refusal. `event-draft-copy-browser-smoke.mjs` uses Chromium/Firefox for explicit review/confirmation, copy choices, actual new dates, lost-response exact retry/new-ID receipt, independent session editing, stale-source review, current-denial cleanup and Bosnian390px layout. API tests cover strict typed/unknown-field refusal, trusted session binding, scope-before-lookup, current cached/final authority and safe errors. These checks do not assert full presets, recurrence, capability inheritance or wider AES/Phase9 acceptance.

The active draft-copy integration additionally exercises valid long unbroken event titles and source codes, including an open session form at390px. A controlled old-build case produced940px document width; constrained tracks and wrapping preserve the unchanged mobile-width assertion. Browser checks wait for the actual Bosnian DOM and translated source editor, and use stable capture targets across locale changes. Earlier failed PR314/316 receipts retain their original scope; this reproduction does not establish their cause.
### Authorized event finder and calendar (UI projection; verified bounded integration)

`event-portfolio.test.mjs` checks composing name/code and lifecycle filters over supplied authorized records, selected-zone date overlap, inclusive date selection with an exclusive recorded end, DST/multi-day intervals, exact midnight and stored fractions below milliseconds, explicit undated inclusion, invalid dates/zones and locale week starts/leap/year boundaries. It does not change timestamps or domain facts. `event-portfolio-browser-smoke.mjs` uses the actual scoped event list in Chromium/Firefox: name/status/date → calendar day by keyboard → exact existing sessions, with no domain writes, selected-zone differences, undated inclusion, event-only isolation, current-denial reset and Bosnian390px layout. Filters/counts/calendar are in-memory projections of the existing authorized list; scope exit clears them. No schema, API, permission, lifecycle or venue availability change. Structured venue filtering, server pagination/read models, dashboard/readiness and wider OAC-13 acceptance remain separate.


### Ordinary organization operational roles — forward253 (verified bounded integration)

`organization_operational_roles_smoke.sql` checks approved codes/current catalogue classification, ordinary versus tracked managed authority, exact create/grant/revoke receipts, no self/admin/reference delegation, canonical colleague event creation and Registry guards, revoked access, finite ceilings, expiry preservation, stale/inactive target review, invalid paging, retirement, private ACLs and late-audit atomic rollback. `organization-operational-roles-postgres-smoke.mjs` observes actual blocker PIDs for revoked issuer and expired session after waits, concurrent exact create/grant with one canonical effect/audit, and final-session rollback. All fixtures are synthetic and independently bounded.

API tests check strict non-coerced choices, scope-before-connection, actual trusted session, exact retained command input, final/cached current authorization and safe conflict codes. The Chromium/Firefox journey covers: existing-account invitation/acceptance, reviewed operational definition and finite assignment, lost successful reply/exact retry, real colleague event/profile use, independently denied sensitive fields, separate event-role preservation, Bosnian390px layout and revocation. `organization-operational-roles-http-smoke.mjs` verifies real-session finite expiry, cache-deleted recovery after expiry/revoke/retire, preserved original expiry, one assignment/audit, changed-body refusal and revoked-session denial. Local results and sequential regression/integration limits belong in project state; these are not production credit.


### Reviewed category import — forward254 (candidate)

`guest_import_categories_smoke.sql` checks normal event-scoped guest plus organization Registry permissions, other-event refusal, exact category snapshots, blank/unknown/invalid/retired codes, distinct columns, current sessions, source-field separation, existing-roster refusal, blank category profile updates, unchanged legacy response shapes, original participation IDs and identity meaning, retained receipts without reclassification and private ACLs. Late category-audit failure rolls back profile, participation, batch and audit.

`guest-import-categories-postgres-smoke.mjs` observes actual blocker PIDs before revocation/retirement, session/grant expiry and a final-audit expiry barrier; concurrent identical commits retain one identity/participation/category effect and one category-import audit. `guest-import-categories-http-smoke.mjs` uses real sign-in/CSRF/encryption for CSV/XLSX, duplicate and protected-reference choices, categorized export, cache deletion after manual edits/retirement, explicit reference-right revocation, catalogue drift, audit fault rollback/recovery and logout.

`guest-import-categories-browser-smoke.mjs` exercises file/column/duplicate review → commit/recover → roster/download across two events in Chromium/Firefox, with independent category IDs on reused Registry identities, skipped unknown categories, existing classification retention, Bosnian390px scroll and current-denial/file/late-response cleanup. Parser/API tests check explicit distinct mapping, exact values, blank cells, XLSX formula refusal, actual session binding and strict/cached/final authorization. Populated253 and fresh254 verification plus exact-head/actual post-merge gates are separately recorded in project state. No real data, SMTP or release acceptance.


### Forward255 — explicit current Registry label correction

`current_registry_label_restoration_smoke.sql`: strict compatibility, changed/re-added/removed/retired labels, explicit selections/acknowledgement, preserved current attribution/journals/contact withdrawal/reference ownership, cross-zone review, stale catalogue, final-audit rollback, retained receipt without reapplication and revoked-session/private ACL denial. `current-label-restoration-postgres-smoke.mjs`: observed owning blockers, natural session/grant expiry, late-audit rollback, concurrent exact one-effect recovery. Real HTTP/browser scripts cover exact typed choices, cache-deleted recovery after later edits, current denial, tenant/logout, review/confirmation/history, Bosnian mobile and late-response cleanup. Local results and integration limits belong in PROJECT_STATE and archive, not this test catalogue.

## Email-proven staff enrollment (forward256)

`email_proven_staff_enrollment_smoke.sql` checks atomic account/membership/proof-use evidence, current session/issuer, exact recovery without credential replacement, no initial roles, collisions, legacy NULL immutability, attempt bounds and private ACLs, including `SET CONSTRAINTS ALL IMMEDIATE` before fixture rollback. `email-proven-enrollment-postgres-smoke.mjs` observes an actual blocked PID before natural issuer expiry, final-audit deadline rollback, one concurrent effect, cross-organization email uniqueness and post-claim revocation/fencing. The isolated acceptance command clones an idle synthetic donor, migrates only the clone, runs these checks and the auth matrix, then actual TLS SMTP/HTTP and optional Chromium/Firefox email-proof/account/sign-in/role/event/Registry acceptance. Its disposable database, certificate and temporary services are cleaned on completion. No real SMTP or production/VM acceptance follows.


## Current Registry relationship restoration (forward257)

Candidate coverage: `current_registry_relationship_restoration_smoke.sql` checks combined record choices, independent field authority, original attribution/journals, ended/missing/new-ID preservation, strict compatibility, cross-zone review/commit, final-audit rollback, exact recovery after later edits and optional authorized history. `current-relationship-restoration-postgres-smoke.mjs` observes owning locks, natural session/grant expiry, final-audit expiry rollback and concurrent one-effect recovery. Real HTTP/browser probes cover the usable review-to-restoration/history journey; see PROJECT_STATE for actual results and remaining acceptance.


## Tenant member access inspection (forward258)

`tenant_member_access_inspection_smoke.sql` verifies independent organization/exact-event sources, summaries across history pages, expired/revoked/retired/tracked-managed sources, blocked target usability, private helper ACLs, scope/session/current reader authority and atomic safe read audit. `tenant-access-inspection-postgres-smoke.mjs` observes caller session/grant expiry behind target locks, target-source expiry after account contention, final-audit/projection expiry rollback and serialized source revocation. Actual HTTP/both-browser probes connect inspection to existing reviewed correction, ordinary colleague operations, independent access and retained history. No universal command simulation or new grant authority follows; PROJECT_STATE records actual results and limits.
