# ADR 0055 — Exact amendment agreement issue context

- Status: accepted bounded private context clarification under #112; local implementation and verification passed; merged PR292 after all five exact-head checks and whole-tree equality; all five post-merge checks passed.
- Date:2026-12-04.
- Related: ADR0047/0049–0051/0054; commercial workflow sections3–6.

## Decision

Compose the existing exact commercial/customer preview, advisory capacity review and latest explicit recipient authorization into one private issuer-context helper. Require current organization booking management before lookup and after waits. Bind the actor's current commercial context, exact original/proposed customer preview, latest authorization event and unchanged recorded/current contact identity. Serialize the journal after existing booking/proposal locks, then share-lock the selected contact. Revalidate current source/context and authority after the helper's read audit. A stale, withdrawn or absent selection cannot supply an issue context.

Return only the selected recorded encrypted contact snapshot and exact review evidence; expose no contact directory or raw credential. Keep capacity explicitly advisory and outside the issue proof: a capacity read creates no hold and cannot establish capacity at a future commit. Current source/proposal deadlines still apply. The private proof binds source/terms/recipient/actor, not a promise of reservation availability or a no-hold policy.

This additive helper is not executable by runtime/auth/worker/PUBLIC and has no public route or staff action. It prepares a shared owning boundary for the later reviewed issuer rather than duplicating the existing commercial rules. Existing independently authorized commercial readers, current recipient commands, retained history and225 ordinary capability/booking purpose guards remain intact. No public credential, agreement kind, decision, delivery, source-head transition or effective replacement is activated.

## Follow-on review

Ordinary issuance derives a deterministic domain-separated token outside the stored idempotency receipt. Reuse that hash-only/retry model when the exact amendment capability context, public projection/decision, retained revocation, independent approvals and replacement/recovery boundaries are implemented and verified. Reusing canonical offers and `offer_accept` with a strict immutable amendment context is a candidate requiring its own constraint/consumer review; this record does not activate that shape or choose an institutional hold policy.

## Verification

Prove absent/withdrawn/stale contact/source/revision/journal/actor isolation, stable exact private proofs and no original-domain mutation. Observe management and original/proposal/offer deadline expiry behind each added journal/contact/audit wait; no partial audit may survive rejection. Preserve old data/ledger/all routine bodies/security on a new237 donor clone and fresh migrations. The helper's deliberately private execution boundary is separate from future staff API authorization and public capability acceptance.

Local verification: a new237 clone preserved1,479 old data/ledger/ALL existing routine/security comparison lines. Populated and fresh native suites each passed12 independently observed management/source/proposal/offer expiry cases behind journal/contact/audit waits, with no partial nested read audit or protected-domain effect. Stable/actor/selection/identity/revision proofs, manager-only predicate without draft authority, deliberately private runtime/auth/worker/PUBLIC execution, and unchanged ordinary amendment-purpose guard passed. Fresh historical/full migrations/RLS and ordered core authority/conversion passed; quick application checks passed. These are controlled owner-execution tests of a private helper with explicit actor context, not public/staff API authorization or fulfillment acceptance.
