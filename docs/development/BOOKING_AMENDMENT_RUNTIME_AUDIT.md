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

The following nine current direct SQL consumers reference the original confirmed snapshot (observed from the active PostgreSQL function definitions):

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

## Next bounded implementation

Start with a reviewed provider-owned date-change request against the unchanged original confirmation and actual reserved intervals. Capture immutable source/target facts, labels and an internal explanation; current booking management is required before lookup, after waits and on retries. Checking availability creates no hold, offer, acceptance, approval, effective amendment, notification or settlement. Existing commercial history and reservations remain unchanged. A source change requires a new review.

The initial time-only flow must explicitly preserve interval duration/relative offset and explain its supported data limits. It must not infer a new venue, quantity, capacity, past-service correction or hierarchy rule. Requests and future fulfillment remain separate facts; the broader amendment placeholder and financial policy are not activated by request recording.

Effective fulfillment follows only after the impact inventory, versioned source binding, exact offer/customer/approval evidence, replacement/capacity locking, original-before-replacement rollback, stale cancellation/capability handling and recovery tests are complete. No cancellation, refund or money movement is implied by a request.

The first bounded intake is specified in [ADR 0033](../decisions/0033-reviewed-booking-date-change-requests.md): immutable date-change requests under existing booking management. Its new source reader also references original confirmed snapshots. Treat it as an additional consumer before effective amendment activation; the nine-row inventory above describes the pre-intake audit point, not an assertion that no later consumers exist. No current-terms consumer has been redirected or original source anchor repurposed.

## Commercial confirmation retry follow-up

The continuing inventory reproduced an expired organization confirmation grant still returning an existing booking receipt after each draft/offer/offer-revision/booking wait. Reservation conversion cannot guard that replay because it is not invoked. [ADR 0034](../decisions/0034-booking-commercial-post-lock-authority.md) retains the existing commercial permission/scope and source rules while adding current-authority checks around those waits and fresh completion. This is separate from the earlier exact-booking reservation correction and does not activate commercial amendments.
