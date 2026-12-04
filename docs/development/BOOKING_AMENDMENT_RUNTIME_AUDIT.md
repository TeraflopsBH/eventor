# Confirmed-booking amendment runtime audit

Audit date: 2026-12-02. Scope: existing #112 amendment/postponement work, not a new roadmap track, permission activation or acceptance credit. Current verified implementation remains in [project state](../PROJECT_STATE.md).

## Governing requirements

[Cancellation/disruption design](../implementation-design/v0.3/CANCELLATION_AND_EVENT_DISRUPTION_DESIGN_v0.3.md) sections 7.2, 9.3, 10–12 require an independent booking change, replacement availability validation and preservation of original reservations until an agreed replacement commits. Section 16 leaves GHB-specific approval/offer/financial policy for confirmation; do not infer it. [Commercial workflow](../implementation-design/v0.3/BOOKING_COMMERCIAL_WORKFLOW_DESIGN_v0.3.md) sections 2–6 require immutable successor terms, exact customer decisions and pinned approval policy. Original confirmation/draft editing is not an amendment command.

## Observed runtime

- `/bookings/{bookingId}/amendments` is a contract placeholder, without a registered Fastify command.
- Confirmed drafts cannot be edited. `booking_records_source_offer_revision_uq` prevents producing a second booking from the same accepted offer. Preserve that original identity/idempotency anchor.
- `booking_confirmed_snapshots` has one immutable row per booking. Effective amendments need explicit versioned commercial evidence before current-terms consumers can follow a replacement; never overwrite the original snapshot.
- Reservation conversion checks the pinned accepted offer/root snapshot. Selected release requires a cancelled booking, so it cannot be reused as a confirmed-booking amendment shortcut.
- [ADR 0032](../decisions/0032-booking-reservation-post-lock-authority.md) addresses reproduced expiry behind booking/reservation waits without changing those rules.
- The existing allocation preview is advisory and draft-authorized. New booking-scoped review must not impersonate a draft or bypass its organization permission. Existing room hierarchy and lease/capacity semantics require explicit coverage; no new preview may imply that a proposal reserves resources.

The initial audit identified the following nine direct SQL consumers of the original confirmed snapshot. The schema216 reconciliation below adds the later date-intake consumer; preserve this original inventory as its historical audit point.

| Consumer | Owning concern before effective amendment activation |
|---|---|
| `confirm_booking_from_offer` | Keep original booking identity and exact initial-confirmation retries. Amendment drafts must not create another ordinary booking. |
| `confirm_booking_reservations` | Keep initial accepted-source/snapshot conversion separate from replacement commit. |
| `assert_booking_cancellation_request_policy` | New requests use the applicable confirmed terms; older requests retain their original pinned evidence. |
| `enforce_booking_cancellation_pinned_policy` | Preserve old request meaning; validate future request/source version binding explicitly. |
| `preview_booking_cancellation` | Current-terms preview and stale-request detection must distinguish original and amended evidence. |
| `execute_booking_cancellation` | Serialize against amendment; preserve exact commercial consequence evidence and release eligible reservations once. |
| `get_booking_cancellation_requests` | Preserve historical request projections and current action hints. |
| `get_booking_cancellation_requests_for_booking` | Same-booking history must not relabel an old request with replacement terms. |
| `resolve_external_booking_action_capability` | Review old capability/contact authority and terms visibility when a contract changes. |

This is a direct-consumer inventory, not a complete impact proof. Follow indirect callers, source offer references, booking resource lines, contacts/capabilities, live reservations and audits/outbox before enabling an effective amendment. There are no direct confirmed-snapshot reads in the API TypeScript source at this audit point; domain commands own those reads.

## Delivered bounded intake and remaining fulfillment

Migration214/ADR0033 implemented the first bounded intake: a reviewed provider-owned date-change request against the unchanged original confirmation and actual reserved intervals. Capture immutable source/target facts, labels and an internal explanation; current booking management is required before lookup, after waits and on retries. Checking availability creates no hold, offer, acceptance, approval, effective amendment, notification or settlement. Existing commercial history and reservations remain unchanged. A source change requires a new review.

The initial time-only flow must explicitly preserve interval duration/relative offset and explain its supported data limits. It must not infer a new venue, quantity, capacity, past-service correction or hierarchy rule. Requests and future fulfillment remain separate facts; the broader amendment placeholder and financial policy are not activated by request recording.

Effective fulfillment follows only after the impact inventory, versioned source binding, exact offer/customer/approval evidence, replacement/capacity locking, original-before-replacement rollback, stale cancellation/capability handling and recovery tests are complete. No cancellation, refund or money movement is implied by a request.

The first bounded intake is specified in [ADR 0033](../decisions/0033-reviewed-booking-date-change-requests.md): immutable date-change requests under existing booking management. Its new source reader also references original confirmed snapshots. Treat it as an additional consumer before effective amendment activation; the nine-row inventory above describes the pre-intake audit point, not an assertion that no later consumers exist. No current-terms consumer has been redirected or original source anchor repurposed.

## Commercial confirmation retry follow-up

The continuing inventory reproduced an expired organization confirmation grant still returning an existing booking receipt after each draft/offer/offer-revision/booking wait. Reservation conversion cannot guard that replay because it is not invoked. [ADR 0034](../decisions/0034-booking-commercial-post-lock-authority.md) retains the existing commercial permission/scope and source rules while adding current-authority checks around those waits and fresh completion. This is separate from the earlier exact-booking reservation correction and does not activate commercial amendments.


## Current-schema consumer reconciliation (216)

The [read-only inventory](../../apps/api/scripts/booking-amendment-impact-inventory.mjs) was run with the normal runtime database role against schema216 in an enforced read-only transaction. It read catalog metadata without tenant context or application records. All ten live snapshot-consumer body byte strings matched their repository migration source candidates. The ten are the original nine above plus `booking_date_change_source` from214. The conservative qualified-call closure contains15 routines, adding `preview_booking_date_change`, `read_booking_date_change_context`, `record_booking_date_change`, `submit_booking_cancellation_request` and `submit_external_booking_cancellation_request`. This remains a candidate inventory, not a complete impact proof or a claim that amendments are active.

Actual catalog bindings expose five snapshot foreign keys and the `booking_cancellation_effects_pinned_policy_guard` trigger. That trigger currently locks the original snapshot and requires its policy for a new effect. Updating only a preview or current-terms reader would therefore leave an inconsistent cancellation path. Existing staff queue/detail projections also derive `policyRevisionId` from the initial booking snapshot; future amended terms must not relabel older request history. Request/capability foreign keys bind booking/contact/action evidence without a typed commercial-version FK. Their new-action and retained-history behavior needs an explicit disposition before activation.

Both `venue_space_no_active_overlap` and `resource_unit_no_active_overlap` are non-deferrable and protect held/confirmed/blocked half-open intervals. A replacement cannot assume these existing constraints may be deferred. Before implementation, prove the owning lock/validation/replacement transaction preserves the original committed protection until the whole replacement commits, and that every target conflict/deferred failure restores all source/current-pointer/reservation effects by rollback. No constraint relaxation, early release or no-hold commercial policy is authorized by this observation.

Wider source use also needs review: resource lines reach draft creation/read, pool/unit reservation, capacity checks, offer preparation and date-block guards; live reservations reach expiry, allocation, initial conversion, cancellation and selected release; contacts reach notice review/claim/queue and external cancellation; capabilities reach offer/public decisions/expiry/email and external cancellation/status. Intentionally copied collaboration/event history must retain its original meaning. The helper reports these additional table consumers for navigation without treating them as a complete dependency graph.

Remaining effective fulfillment must still preserve initial confirmation identity/replays, bind exact accepted customer and pinned approval evidence, distinguish current commercial source from immutable original/history, serialize cancellation/replacement, handle stale requests/capabilities explicitly and pass populated upgrade/recovery/authority/concurrency/browser verification. No new schema, public API, policy, permission, deployment or acceptance credit follows from this inventory.

## Initial-source foundation (217; integrated in PR265)

[ADR 0036](../decisions/0036-initial-booking-commercial-source-ledger.md) accepts only an immutable original-source version1/head and a purpose-scoped metadata reader. Existing current/historical consumers are unchanged. The fresh217 catalog inventory matches13 direct snapshot-consumer body byte strings to repository sources and identifies19 conservative qualified callers, three related triggers and six snapshot foreign keys. The three additional direct consumers guard, initialize and read the initial ledger; the added hook calls the private initializer. Both reservation exclusions remain non-deferrable. Source matching is catalog navigation, not a complete dependency or activation proof.

Before any effective amendment, retain all remaining source/customer/approval/cancellation/capability/reservation/recovery dispositions above. The version1 record alone does not establish amendment eligibility or authorize a head transition. Populated216→217 backfill uses the existing private organization index and retains forced owner RLS; a committed nonempty historical-upgrade rehearsal guards against silently omitting tenants.

## Cancellation authority follow-up before source adapters (219; integrated in PR267)

The continuing owning-routine review reproduced cancellation preview, fresh execution without eligible future releases and existing-effect replay succeeding after an exact-booking grant naturally expired behind an observed booking lock. Rehearsals used isolated synthetic canonical commercial/approved-request data; attempted runtime effects rolled back and the isolated database was removed. The reservation-release check cannot protect the no-release or replay branches. Follow-through reproduced the same natural-expiry gap for approve/reject/return decisions and the request authorization helper behind a request lock, and staff submission behind a booking lock. All attempted writes rolled back. The helper result is not a demonstrated HTTP receipt disclosure. [ADR 0038](../decisions/0038-booking-cancellation-post-lock-authority.md) retains the existing predicates and business bodies while adding saved-lookup post-wait and final authority checks. This security correction precedes further source adapters; it does not activate commercial source transitions or change historical policy/effects.

## Required source dispositions before a mutable head

| Owning concern | Required disposition; not activated by the initial ledger |
|---|---|
| Initial confirmation and reservation conversion | Retain original accepted-offer/snapshot identity and exact initial retries. Never reinterpret them as amendment execution. |
| Date intake | Keep its initial snapshot lineage and recorded version binding. A new agreement kind needs a reviewed adapter and new material review; old history stays pinned. |
| New cancellation requests and previews | Use the supported current agreement and exact pinned policy/price; record source identity before mutation. Current singleton behavior remains until the successor is reviewed. |
| Decisions and pending cancellation requests | Keep original request meaning; a stale or unbound request must not acquire approval for replacement terms. Define re-review/fresh-request handling before activation. |
| Effective cancellation and pinned-policy trigger | Serialize with replacement, execute against the exact reviewed source/policy and preserve immutable consequences. Authorized existing-effect retries remain historical receipts. |
| Cancellation history/detail | Read each retained request/effect's own evidence; current booking revision may guide actions but must not relabel old terms. Unrecorded legacy facts remain unavailable. |
| Request credentials | Preserve exact booking/contact/action/lifetime authority and safe committed retries. Review unbound/older-source credentials before allowing any new action after amendment. |
| Status credentials | Preserve read-only retained evidence under current credential validity, without granting new contractual action or silently presenting replacement terms as the old request's terms. |
| Linked events, receipts and correspondence | Keep copied event history, acknowledgements and frozen messages separate from an effective booking amendment; existing source/contact/transport checks still apply. |

Bounded [ADR0040](../decisions/0040-cancellation-source-record-registration.md) registers new source observations and only exact legacy-effect evidence. It deliberately does not invent old request/credential version facts or activate any disposition in this table. Customer/approval evidence, atomic physical replacement and recovery remain owning gates.


## Supported current cancellation adapter (222; integrated in PR270)

[ADR0041](../decisions/0041-supported-current-cancellation-source.md) routes current preview, fresh execution, request-policy validation and pinned-effect policy validation through one private initial-only adapter. Recorded unknown/inconsistent sources are rejected; missing head metadata retains the legacy original-snapshot behavior without inventing a commercial version. Existing-effect retries keep their original receipt before current-source resolution. This partial adapter does not adapt historical projections, pending-request approvals, date handling or old credentials to an amended agreement. All remaining customer/approval/source/capability/atomic replacement and recovery dispositions above still apply before a mutable head.


## Pending cancellation approval adapter (223; integrated in PR271)

[ADR0042](../decisions/0042-cancellation-approval-source.md) guards only fresh approval against unsupported current or incompatible recorded source observations. It preserves legacy initial-only behavior without inventing source facts, separate rejection/return and retained committed receipts. Booking-before-request locks are required; actual API races cover orchestration as well as the SQL body. The existing request authorizer is a cache/replay callback, not a precheck on fresh commands, and remains unchanged. This is not customer acceptance or complete amended-source support; all remaining historical/capability/customer/approval/date/atomic replacement/recovery gates remain.


## Retained history and external request-link adapter (224; integrated in PR272)

[ADR0043](../decisions/0043-cancellation-history-and-request-link-source.md) keeps queue/detail policy references and status-link terms independent of the current head. Known compatible recorded initial sources retain their original evidence; unknown recorded evidence stays unavailable, and no-observation legacy fields retain original-confirmation context without invented source facts. Current request-purpose context/fresh submission additionally check link source compatibility; committed retries stay before that gate. Existing status scope is booking/contact/action, not a new single-original-request restriction. Actual same-contact/other-contact tests preserve that distinction. Remaining amended-agreement/customer/pinned-approval/date/atomic replacement/recovery gates are unchanged.


## Separate proposal foundation (225; integrated in PR273)

[ADR0044](../decisions/0044-booking-date-amendment-draft-preparation.md) adds private typed preparation provenance and reuses canonical drafts/revisions/lines for a reviewed date-request proposal. It requires independent organization draft management as well as booking management, supported initial lineage, recorded original dates and authenticated re-encryption with shifted canonical requested fields. Original confirmation/protection remains unchanged. The new purpose guard rejects public offer credentials and ordinary booking insertion for any revision of a bound amendment draft; the ordinary issuer retains current authority and actual validity after its added lookup. Staff review/editor226 is integrated in PR274; internal pricing/discovery227 is tracked separately in project state. No new agreement kind, mutable head, customer approval, holds, event changes, notification or financial settlement is activated; all remaining adapter/replacement/recovery gates above remain.


## Commercial adapter owner review (schema227; 2026-12-03)

The read-only inventory was repeated against the isolated final schema227 database. All15 direct snapshot consumers and31 conservative qualified caller candidates matched repository body bytes, with10 related triggers and seven snapshot foreign keys. This updates the earlier schema216/217 navigation counts, not their historical receipts or acceptance limits. The new `--commercial` mode reports13 selected canonical proposal/customer/approval/delivery owners with their signatures and qualified callees. Twelve match literal migration bodies; `save_booking_offer_revision` is transformed by063/064 and is explicitly unmapped rather than falsely credited as an exact body match. The tool reports those transformation candidates for manual review. Default JSON was compared unchanged before/after the tooling change.

| Existing owner | Required amendment adapter disposition |
|---|---|
|225 preparation reader and purpose guard;227 offer reference | Keep source/request/prepared-draft binding and independent action authority. Internal pricing is not issuance. Retain the public-credential and ordinary-booking purpose guards until reviewed successors exist. |
|048 offer save/get, transformed by063/064 for pricing | Reuse canonical revision, calculation and pinned catalogue evidence. Review original versus proposal terms explicitly; never copy customer agreement or approval from the original booking. |
|225 issuer | It still issues ordinary `offer_accept` credentials. An amendment needs exact original booking/source/request/proposal context in addition to the exact offer revision before this path may be enabled. Preserve validity and current authority after waits. |
|052 resolver,065 public projection,054 customer decision | Preserve exact-revision scope, supersession, decision history and committed replay semantics. Add reviewed amendment-purpose/public-context handling before any new credential can reach these routines. The current projection describes an ordinary offer and does not establish agreement to replace an existing booking. |
|050 approval read/decision | Reuse exact pinned requirements and separation of duties. Decisions currently require issued/accepted state. Preparation authority must not become a new prerequisite for independently authorized approval staff, and internal draft pricing must not bypass that state rule. |
|058 offer email queue | Recipient selection joins `draft.source_inquiry_id`; amendment drafts deliberately have no inquiry. Reuse the existing transport and reliability model only with an explicitly reviewed current booking-contact/recipient adapter and correct ciphertext purpose. Do not manufacture an inquiry or silently choose the original recipient. |
|215 ordinary confirmation;213 reservation conversion | Keep original identity/retries and ordinary confirmation purpose guard. Effective replacement needs its own reviewed source/customer/approval/capacity transaction with original protection preserved until commit and complete rollback/recovery coverage. |

The next bounded work should bind a commercial proposal review to its exact current draft/offer revision, retained original source and pinned requirements before enabling delivery or agreement. That review must define the public amendment context and recipient evidence, preserve approval-only authority, and identify every added wait/retry boundary. It is not a new aggregate, a no-hold policy, a source-head transition or permission activation. No runtime behavior or migration is changed by this audit; the remaining effective-fulfillment gates above stay in force.


## Bound review and recipient/public projection owner reconciliation (schema230; 2026-12-04)

ADR0047/schema230 now supplies the exact commercial context described above; it remains a read and preserves all remaining activation gates. The read-only `--commercial` inventory includes its current-authority helper and the existing booking-contact/disruption preview/queue owners. Against the isolated230 catalog it found20 selected owners,19 literal body matches and the unchanged explicitly unmapped063/064-transformed offer save. No owner was missing. Default JSON was byte-identical before/after this navigation extension. These counts are catalog navigation, not applied-ledger, complete dependency, authorization or fulfillment acceptance.

Recipient authority must stay separate from commercial review and notification routing. The ordinary058 queue joins `booking_drafts.source_inquiry_id` to the original inquiry email;225 amendment drafts have no inquiry. The216 contact list/preview/queue instead requires existing exact-booking `booking.manage` through the cancellation permission helper and explicitly selected same-booking contacts. It decrypts ECP1 contact names with purpose `other` and email with purpose `email`; it does not reuse inquiry payload purposes. The notice source's usable recipient predicate checks encrypted contact shape and SMTP/sender facts. It does not inspect `authorized_actions` or assign contractual authority from `party_role`/`is_primary`. Ordinary confirmation215 inserts its booking contact without specifying `authorized_actions` (the table default is empty);220/224 separately require the explicit cancellation action when issuing request credentials. Thus a usable notice email, primary flag, role label or original requester cannot be silently promoted into amendment agreement authority. Future amendment recipient selection must be explicit and reviewed; do not copy cancellation capability authority or manufacture an inquiry. Keep independently authorized approval readers free of contact/preparation prerequisites.

Public065 is also an ordinary-offer projection, not an amendment projection. It allowlists commercial dates/prices/lines/resources/cancellation text, but has no original booking/source/request/replacement context. Its space display currently joins mutable `venue_spaces.code/name` by the stored space ID, while048 terms capture only space ID, interval and capacity (resource labels are already snapshotted). A genuine synthetic issued offer reproduced this risk using the actual runtime public projection: changing current venue-space metadata changed its displayed labels, and restoring metadata restored the previous display. A first probe assumed the target was the first of two spaces and failed; the corrected probe matched the chosen space and passed. This is isolated reproduction, not a claimed live customer incident. Never infer old space labels from current venue configuration or backfill unknown historical labels as facts.

Next review must settle exact public original/proposed evidence, recipient selection versus agreement authority, ciphertext purposes, language, immutable display labels and source/deadline/current-authority checks at every added wait. Preserve225 guards,052/054/065 exact capability/revision scope and receipts, independent050/229 pinned approvals and original booking/reservation protection. No recipient grant, public credential, notification, head transition, new agreement kind or effective replacement is activated by this owner reconciliation.


## Customer-facing saved preview (schema232; local verification)

ADR0049 extracts the unchanged snapshot-only customer terms allowlist into a private immutable projector and adds an authenticated exact original/proposed amendment preview under230 independent commercial read authority. This fills the saved public-content review foundation, including231 recorded/unknown labels; it creates no public route, capability, recipient or agreement. The ordinary capability/locale/state/projection body and helper were mechanically matched, and actual public SQL/API regressions passed. Twenty observed customer-preview expiry cases include the sixteen inherited owning boundaries and four new-action-only audit waits; the actual initial-confirmation ordering race remains intact.

The read-only commercial inventory now reports22 selected owners,21 literal source matches and the unchanged explicitly unmapped transformed canonical save; default JSON is byte-identical before/after the navigation change. No application rows were read by that inventory. Recipient agreement authority is still a distinct owner decision: contact role/primary/notice routing must not imply it. Reviewed recipient/public credential context, exact customer/pinned approval, supported current/retained source adapters, serialized capacity replacement, rollback/recovery and explicit fulfillment remain open.

## Exact date-only feasibility (schema233; local verification)

ADR0050 applies the unchanged214 target calculation and218 current supported source to a known230-priced proposal. A private UTC-stable plan helper admits only the exact time shift of the original requested/space/resource physical plan; changed plans remain editable/pricable with unknown capacity and an explicit unsupported diagnostic. Commercial context, actual source and target availability bind an actor-specific advisory fingerprint. Source material/current authority/actual deadlines are checked after added reads/audit. No conflicting booking identity or private configuration leaves the new read; no hold, recipient, source head or reservation effect is created.

The read-only commercial inventory includes both new owners and the reused source/target, reporting26 selected routines/25 literal body matches and the unchanged transformed-save exception. Default JSON remains byte-identical. Fresh/native/API/browser receipts include22 authority/deadline waits plus the ordering race, real space/mixed pool/unit/live/expired/half-open cases and canonical equivalent/changed physical plans. The standalone helper preserves UTC semantics across DST under a non-UTC caller. Recipient authorization remains the pending owner question; effective serialization/replacement and recovery remain distinct work.

## Rollback-only reservation mechanics probe

The explicitly opted-in `booking-amendment-reservation-atomicity-probe.mjs --rollback-only` creates its own genuine synthetic canonical initial confirmation under the CI-tenant guard. It accepts no target booking input. Candidate transactions temporarily release the original rows and insert the same shifted booking footprint, then always roll back; no source head, booking status, customer or approval transition is made. A separate forced-RLS READ ONLY connection sees the exact original committed domain while the candidate exists privately. A competing old-slot insert is observed waiting on that transaction and rejects with23P01 after rollback restores the old exclusion. Immediate target exclusion and a uniquely scoped deferred-trigger failure likewise restore original booking/snapshot/head/version/reservation facts. Fixture setup rows are committed; candidate effects never are.

Initial harness rehearsals omitted selected-tenant RLS context for the synthetic guard, masked wait-event visibility by retaining the owner role in the stats observer, or used an unqualified constraint name. Explicit context, an ordinary migrator stats observer with local forced-RLS owner reads, and a schema-qualified uniquely scoped deferred hook fixed those harness issues. Final mechanics and explicit-opt-in rejection passed; no failed invocation is credited. This is not a staff action, source activation, full availability/approval/recipient workflow or production recovery proof.

Lock-order review remains required. Source inspection shows initial conversion213 selecting held reservation rows before invoking pool/unit primitives; reserve_pooled_resource022 locks the pool before expiry cleanup of held rows; reserve_resource_unit006 locks a unit/pool join; the insert capacity trigger022 locks a pool, expires held rows and then locks the approved/requested booking resource line. A future replacement must reconcile these paths and concurrent expiry/cancellation/initial confirmation. The probe's success does not establish a globally deadlock-free order or authorize a commit path.

The rollback-only extension reproduced a specific prospective row/pool cycle: a candidate holds an otherwise valid synthetic hold row through natural expiry; an actual pooled-reservation call takes its pool and is observed waiting on that row; the candidate then requests the pool through the same primitive. PostgreSQL reports40P01 for one participant. Both attempts roll back. A pool-first control is observed blocking the competitor on the pool, completes both calls after the first rollback, and rolls back all cleanup/new holds. The synthetic expired hold retains its pre-attempt status, and the original booking/source/history/protection matches exactly. This demonstrates why a future row-first replacement is unsafe against existing expiry cleanup; it does not reproduce a staff-level initial-confirmation incident or establish a complete ordering across units, lines, spaces, cancellation and multiple pools. No runtime primitive or grant changed.
