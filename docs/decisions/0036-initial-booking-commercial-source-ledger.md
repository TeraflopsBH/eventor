# ADR 0036 — Initial booking commercial source ledger

- Status: accepted bounded implementation clarification under #112; locally verified, integration checks pending.
- Date: 2026-12-02.
- Related: ADR 0032–0035; Blueprint v1.3 B13-BOOK-02–04; commercial workflow sections2–7; cancellation/disruption sections7.2 and10–12; amendment runtime audit.

## Context

The first booking confirmation has one immutable confirmed snapshot and an accepted-offer identity. Initial confirmation/retries, cancellation and reviewed date intake currently consume that original source. An effective amendment needs versioned current commercial evidence while preserving the exact initial agreement and historical request/decision meaning. Overwriting the original snapshot, repurposing its accepted-offer identity or producing another ordinary booking would lose those distinctions.

The schema216 inventory identifies ten original-snapshot consumers plus wider reservation, contact and capability use. Adding a generic current-source alias does not adapt historical cancellation requests, effect-policy triggers or old capabilities. Those changes require their own explicit version binding and verification before an effective amendment may run.

## Bounded decision

Introduce an immutable tenant/booking-qualified commercial-source version ledger and a separate typed current-source head. This first implementation admits only version1 with the exact kind initial_snapshot. It references an existing original confirmed snapshot and matching booking/source-offer identity; it does not copy or recalculate customer, price, tax or cancellation documents. Unknown kinds or later versions are rejected. The head is immutable in this bounded implementation. A future amendment kind, mutable head transition or current-terms adapter requires an explicit successor migration and owning verification.

Backfill only compatible recorded initial sources into the two new tables. Enumerate the existing private organization index from187, then establish each tenant context; the forced-RLS organization table cannot enumerate all tenants without context. No RLS bypass or additional directory/grant is introduced. Preserve every pre-existing application row, original source identifier and stored timestamp. A ledger registration time is distinct from the original confirmation-record time. Legacy missing or mismatched sources do not receive invented commercial evidence and remain unavailable to this reader; original history and existing commands retain their current behavior.

A purpose-scoped AFTER INSERT hook initializes this same evidence for future genuine initial confirmations, in the original transaction. Initialization may not create an agreement, acceptance, approval or reservation; it only indexes the already recorded compatible snapshot. A private idempotent initializer verifies exact source binding. No application role receives its execution or raw ledger/head access. Any initialization failure rolls back the owning transaction. Current confirmation's final authority check must continue catching newly introduced waits.

Expose a bounded audited read of the recorded current source identity and optional usable price summary, under the unchanged organization commercial-read predicate used by existing offer inspection (booking.manage, booking.approve or booking.confirm). Exact-booking management does not acquire organization commercial authority. Read authorization precedes lookup, follows relevant locks and is checked after audit before return. API responses explicitly allowlist metadata and exact decimal strings; no contacts, customer identity, private explanation, arbitrary stored JSON or SMTP settings are projected.

This read reports recorded evidence, not amendment eligibility, legal contracting authority, approval or full agreement review. Missing/unusable legacy summary values stay absent, never zero-filled. The original snapshot remains the owning historical document. Staff controls and effective amendment preparation can consume this version identity only with their own exact review and policy/source checks.

## Explicit non-activation boundaries

Do not redirect the ten existing snapshot consumers or alter initial confirmation, date-request, cancellation or external-capability semantics in this foundation. Do not issue an amendment offer, accept new terms, approve a change, reserve/release/replace resources, mutate a booking/event, notify a contact or settle money. No new managed permission, role preset, PAC grant, mandatory service or deployment is introduced.

Before permitting any later version or head transition, bind exact accepted customer and pinned approval evidence, preserve original confirmation retries, adapt current versus historical cancellation/date/capability consumers, prove atomic source protection and recovery, and verify authorization/concurrency/populated upgrades. GHB-specific approval, recipient and financial policy remains unconfirmed. Existing #104/#112 sequencing and Phase9 acceptance remain unchanged.

## Alternatives and consequences

Keeping only the original singleton cannot identify a later agreed source safely. Replacing its contents destroys historical meaning. Duplicating ordinary bookings changes reservation ownership and conflicts with accepted-source uniqueness. A separate initial-only ledger preserves original data and makes future source identity explicit, at the cost of two additional private tables and a transactional initialization hook. It intentionally provides no current amendment execution path.

## Required verification

Verify forced tenant-owner RLS, typed same-booking source/head foreign keys, private helper/table ACLs, immutable history/head and rejection of unknown kinds/versions or mismatched source. Prove populated preservation of all original rows and existing routine definitions/security/ACLs, correct backfill and future initialization, and rollback of new ledger/head records with failed or authority-expired confirmation. Test purpose-read tenant/actor/organization scope, explicit metadata/decimal projections and legacy absence, current authority after observed waits, and real API error/privacy behavior. Run fresh/full migrations, existing commercial/date/cancellation regressions and required integration checks. Local verification satisfies this bounded foundation; exact-head and post-merge integration checks remain required. This decision grants no effective-amendment or production acceptance.
