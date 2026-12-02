# ADR 0034 — Current commercial confirmation authority after waits

- Status: accepted security implementation clarification under #112.
- Date: 2026-12-02.
- Related: ADR 0032/0033; Booking Commercial Workflow Design v0.3 sections 6–9; confirmed-booking amendment runtime audit.

## Context

The commercial impact audit reproduced `confirm_booking_from_offer` returning an existing booking receipt after its caller's organization-scoped confirmation grant expired behind each of the draft, offer, offer-revision and booking locks. Each observation identified the actual blocking session and rolled back the retry. Reservation conversion's current-authority checks do not protect this existing-booking return path because it does not call conversion. Row share locks prevent grant mutation, but cannot stop wall-clock expiry.

## Decision

Migration 215 replaces only the current confirmation function body from migration 73. Keep its signature, ownership/ACLs, initial organization/actor/membership authorization, exact organization-scoped `booking.confirm` predicate, accepted-source identity, approval/customer evidence, hold quantities, resource conversion, immutable snapshot/contact/history creation, lock order, response and duplicate-confirmation rules.

After acquiring each draft, offer, offer-revision and booking lock, call the same existing commercial permission helper before interpreting the lookup. Preserve `FOUND` in a local Boolean across the intervening authorization query, retaining existing missing/state behavior. Recheck after confirmation effects/audit before the successful fresh return. Both a first confirmation and a replay require current authority at their decision boundary. An expiry failure raises `42501` and aborts the whole transaction; it must not return protected booking facts or retain partial commercial/reservation effects.

No new permission, grant, preset, table, customer/approval policy or PAC activation is introduced. An exact-booking reservation-conversion grant does not become organization commercial-confirmation authority. This correction does not enable amendments, re-confirm cancelled bookings or change accepted-offer retries.

## Alternatives and consequences

Relying on grant locks ignores time expiry. Relying on reservation conversion misses the existing-booking return path. Broadening a generic predicate would change the owning permission or scope. Repeating the existing narrow helper after each lock and before fresh success adds bounded authorization reads while preserving business behavior. Authority after the command returns is outside this guarantee.

## Verification

Observe first confirmation blocked on draft/offer/offer-revision locks and existing-booking replay blocked on those three plus the booking lock. Let the isolated caller's organization grant expire; require denial and unchanged draft, offer, source revision, bookings, snapshots, contacts, status history, lines, reservations and actor audit. Restore authority, verify exact first-confirmation conversion counts or the original booking replay, then roll back rehearsals. Prepare the source using the existing canonical commercial acceptance/approval fixture, with unique synthetic actors/codes, without manufacturing decision evidence. Run the complete ordinary commercial SQL regressions, fresh migrations/RLS/auth, populated upgrade preservation and exact-head CI before integration. Execution receipts belong in project state.
