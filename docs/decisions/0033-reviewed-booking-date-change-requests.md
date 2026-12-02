# ADR 0033 — Reviewed booking date-change requests

- Status: accepted bounded implementation clarification under #112; effective amendments remain unimplemented.
- Date: 2026-12-02.
- Related: ADR 0006/0029/0032; Cancellation and Event Disruption Design v0.3 sections 7.2, 9.3, 10–12 and 16; Booking Commercial Workflow Design v0.3 sections 2–6; [runtime impact audit](../development/BOOKING_AMENDMENT_RUNTIME_AUDIT.md).

## Context

Confirmed bookings pin immutable accepted commercial evidence and protect actual space/resource intervals. Ordinary draft editing, a second booking from the same accepted offer, or cancellation-only reservation release cannot implement an amendment. Effective changes require versioned commercial evidence, exact customer/approval decisions, replacement reservation locking and current-terms consumer reconciliation. Organization-specific approval, financial and notice policy remains unconfirmed.

A provider can nevertheless record a reviewed time-only request without activating those consequences. This is preparation within the existing #112 sequence, not a new implementation track or complete amendment acceptance.

## Decision

Migration 214 adds append-only, forced tenant-RLS request and interval tables. Typed tenant/booking foreign keys retain the original confirmed snapshot and exact source reservation identities. Capture booking revision/code, source and review fingerprints, frozen original/proposed intervals, current source labels/time zones/quantities, encrypted required internal explanation and actor/time. Deferred owner-scoped validation preserves tenant RLS at commit and enforces interval count, earliest reference and one uniform shift with unchanged duration. Runtime receives guarded commands only, without raw table access or private helper execution.

A dedicated Booking changes navigation entry exposes existing permitted-booking notice search and date-request controls under organization or exact-booking management, without opening organization commercial-policy administration. Navigation is a hint; every command retains server authorization.

Use existing organization or exact-booking `booking.manage`; no new permission, preset or PAC grant. Check actor, membership and current grant before lookup, after booking waits and before returning effects. A narrow permission-only wrapper supports API encryption authorization and cached retry checks; the older generic cancellation predicate remains private. Historical request replies remain replayable under current booking authority even if the source later changes. An immutable creation receipt does not describe current booking status.

The user explicitly chooses the proposed start of the first currently confirmed reserved interval. Shift all source intervals by the same UTC duration, preserving their lengths and relative offsets; display every interval in its venue time zone. Repeated/nonexistent local wall times require another choice rather than an inferred daylight-saving offset. A request does not choose a new venue, quantity or service. Initial preparation requires a confirmed booking, original accepted-source binding, future intervals, finite years 1–9999, usable time zones, at most 50 space/100 resource intervals and independent flat spaces. Unsupported legacy, past/started, hierarchical or missing-provenance cases require their owning review. These are implementation limits, not invented commercial policy.

Availability is advisory and creates no hold. Exclude only the trusted source booking while reviewing its hypothetical replacement. Consider other confirmed/blocked reservations and currently live holds over half-open service intervals; conservatively count a live hold throughout its service interval rather than assuming its future expiry frees capacity. Resolve named units into their pool, include all simultaneous proposed demand and check both pool peak and exact-unit overlap. Project no conflicting booking IDs, private reasons, serial references or other-tenant records. This does not alter the existing draft-preview or actual reservation contracts. Review hashes bind actor, material source, proposed intervals and feasibility; omit transient check timestamps. Recording requires a current supported available review and rechecks source/fingerprint and authority after inserts. No availability guarantee follows from recording.

Expose bounded metadata history separately from audited private detail. Encrypt explanations with the existing authenticated EV1 private-field envelope. Use explicit API allowlists and no-store responses; store neither explanation nor ciphertext in command responses, audit metadata or browser persistence. Capture one body/key for uncertain retries, require renewed review after stale context, clear protected data on denial, fence late replies and preserve keyboard focus with bilingual feedback.

Recording never changes booking revision/status, accepted offer/snapshot, reservation protection, event, approval, customer acceptance, communication or settlement. Multiple historical requests are allowed; no exclusive hold or inferred approval/execution state is created. The generic amendment placeholder remains inactive. Future effective amendment activation must adapt intake source binding to versioned current commercial evidence; it must not silently treat the original snapshot as current amended terms.

## Alternatives and consequences

Editing confirmed terms destroys provenance. Cloning a booking conflicts with accepted-source uniqueness and creates misleading reservation ownership. Releasing original protection while reviewing a replacement violates continuous protection. Implementing all commercial policy now would invent unresolved requirements. Bounded immutable request preparation provides useful review history while preserving these boundaries, at the cost of deliberately limited eligibility and a separate future fulfillment workflow.

## Verification

Require SQL regressions for unchanged original records, source/target integrity, immutability, private projections, exact-booking authorization, stale reviews, supported-date limits, half-open boundaries and mixed pool/unit capacity. Observe permission expiry behind booking and later source-snapshot waits, proving rollback and restored-authority success. Verify real API encryption, exact cached retries and denial after revocation; Chromium/Firefox review, uncertainty, stale context, privacy cleanup, focus, bilingual dates/mobile and late replies. Fresh migrations, populated upgrade preservation and exact-head CI are required before integration; current execution receipts belong in project state, not inferred from this decision.
