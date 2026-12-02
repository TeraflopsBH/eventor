# ADR 0032 — Current booking reservation authority after lock waits

- Status: accepted security implementation clarification under #112.
- Date: 2026-12-02.
- Related: ADR 0006/0029; migrations 109/110; Cancellation and Event Disruption Design v0.3 sections 7.2 and 11.

## Context

The confirmed-booking amendment audit must preserve existing commercial snapshots and continuous reservation protection. It also reproduced two existing permission-expiry failures: reservation release and confirmation/conversion could succeed after their exact-booking role grant expired while waiting on a booking lock. Synthetic effects were rolled back. Grant/permission share locks prevent concurrent revocation changes, but do not stop wall-clock expiry.

## Decision

Migration 213 replaces only the existing `confirm_booking_reservations` and `release_booking_reservations` bodies. Preserve their signatures, ownership/ACLs, actor/tenant binding, initial authorization-before-lookup, current membership checks, exact owning permissions and organization/exact-booking scope rules. Confirmation still requires `booking.confirm`; release still requires `booking.cancellation.execute` and an already cancelled booking. No role, preset, managed permission or PAC grant is added.

Recheck the unchanged grant predicate after the booking lock, before inspecting protected business state. Preserve the booking lookup's `FOUND` value explicitly, since the intervening authorization query changes it. Recheck once more after reservation effects/audit and before returning, so expiry while waiting on later reservation rows raises `42501` and rolls back the entire command, including earlier conversions/releases and audit. This is current authority at the command's decision boundary, not a claim about expiry after return.

Accepted-offer/snapshot binding, active hold conversion, expiry handling, resource/space ordering, eligible selected release, historical records, return values and idempotency remain unchanged. The cancellation command is not an amendment-release shortcut: original reservations remain until a separately approved replacement/change workflow commits.

## Alternatives and consequences

Grant locks alone cannot prevent time-based expiry. Checking only after the booking lock would miss expiry behind later resource/space locks. Reusing a broader generic booking helper could change the existing permission or scope rules. Repeating the exact existing predicate at both boundaries keeps the correction narrow, with two additional authorization reads per command and explicit rollback on expired authority.

## Verification and remaining work

Observe release and conversion blocked behind both booking and reservation row locks; let the exact-booking grant expire, then prove denial and no partial reservation/audit changes. Restore current authority, prove the same command still works and roll back that rehearsal so canonical fixtures remain available. Run existing committed confirmation and selected-release runtime regressions, fresh/full PostgreSQL migrations/RLS/auth and populated-upgrade data plus function signature/security/ACL preservation.

This corrects existing reservation security. It does not activate the proposed booking-amendment API, permit editing confirmed drafts/offers, invent commercial approval/fee policy or complete #112/Phase 9 acceptance.
