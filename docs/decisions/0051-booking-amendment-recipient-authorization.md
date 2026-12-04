# ADR 0051 — Explicit authorization of an amendment recipient

- Status: accepted owner-approved bounded foundation; local and exact-head verification passed; PR287 merged with tested/merged tree equality; post-merge verification pending.
- Date: 2026-12-04.
- Related: ADR0033/0044/0047–0050; commercial workflow sections2–7; Blueprint B13-BOOK-02–04 and B13-CID.

## Owner decision

The owner accepted the recommended rule on2026-12-04: staff must explicitly select a contact from the original booking and record authorization for that exact amendment. A party role, primary flag, email address, notice routing or cancellation capability never supplies this authority automatically. This resolves the previously pending recipient-selection policy; it is a staff attestation, not a claim that Eventor independently verified legal authority.

## Bounded implementation

Use the existing organization booking-management action authority and known current commercial context. Keep independently authorized commercial approvers/confirmers unchanged; contact access and recipient recording are not prerequisites for their existing reads. Offer no organization contact directory. Contact choices are restricted to the exact original booking and retain their existing encrypted-contact purposes. Do not choose a primary or original requester automatically.

An explicit unchecked attestation accompanies selection. Bind the record to the immutable current proposal/offer revision, source/request and commercial context, and an exact encrypted contact identity snapshot. A later proposal revision or contact identity change requires a fresh selection and attestation. Email usability is separate from the authority record and future delivery eligibility.

Keep selection, replacement and withdrawal as an immutable journal under forced tenant RLS and command-only access. Serialize competing changes for the same offer; bind actor-specific review proofs to the current journal event and selected contact snapshot. Preserve previous records and allow a current booking manager to withdraw the latest recorded selection within the current-proposal workflow. Unsupported or expired proposal context cannot supply current authorization; retained-history revocation of future issued links remains a separate capability gate. A historical receipt never asserts that its selection is still current. Idempotent HTTP retries retain their exact receipt under current management authority.

Fresh recording must recheck current authority, source/proposal context and actual deadlines after added waits and audit. Preserve booking-before-request/proposal ordering and avoid locking original commercial aggregates after the booking. Strict server validation, safe projections, CSRF/idempotency, bilingual explicit controls and stale/denied/late cleanup are required.

## Remaining gates

This foundation records a staff assertion for a named contact; it issues no credential and sends no message. Public exact original/proposed context, amendment-specific purpose and ciphertext handling, customer decision, pinned independent approvals, current/retained source adapters, serialized physical replacement and recovery, and explicit human fulfillment remain separate gates. Retain225 ordinary-offer capability and booking guards. Add no managed permission, agreement kind, source-head transition or deployment acceptance.

## Verification

Prove same-booking/tenant isolation, management-only contact/write access and unchanged independent commercial reads. Exercise explicit attestation, actor/contact/source/revision/journal proof changes, concurrent selections/withdrawals, current authority and actual expiry behind every added wait, exact cached receipts, encrypted snapshots and append-only history. Preserve original booking/commercial/customer/approval/reservation facts, populated data/ledger/routines/ACLs, fresh migrations/RLS, API/privacy/CSRF/idempotency, and actual bilingual browser controls. Exact-head/post-merge verification remains required. No implementation test pass is claimed by this decision record.

Local verification (2026-12-04): the final private234 upgrade on a new233 donor clone preserved1,288 old-data/ledger/routine/security comparison lines. A new fresh historical/full migration/RLS/auth run passed. Populated and fresh native suites each passed21 independently observed expiry cases: five management waits, fifteen original/proposal/offer deadline waits and one real HTTP cached-receipt authority wait, with no partial journal or original-domain mutation. Explicit selection/withdrawal, immutable contact snapshots, stale/material/actor/tenant/foreign-booking proofs, one-commit/one-conflict selections, private helpers/sequence/table and exact/append guards, management without draft authority, unchanged independent commercial reads and real HTTP encryption/idempotency/conflicting/retained receipts passed. Full214 API/no skips and68 staff tests passed; final UI build and Chromium/Firefox actual selection, unchecked attestation/no default, lost-reply retry, withdrawal, mismatch/403/editor recovery/late disposal, later-revision invalidation and Bosnian mobile dates passed. Read-only navigation found34 owners/33 literal matches, retaining the transformed-save exception; expanding its commercial list did not change default output on the same database. Failed harness and browser rehearsals are recorded in the archive and receive no credit. Exact-head/post-merge and final release acceptance remain separate.
