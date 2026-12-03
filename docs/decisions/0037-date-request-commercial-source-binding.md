# ADR 0037 — Date-request commercial source binding

- Status: accepted bounded #112 implementation clarification; locally verified and integrated in PR266.
- Date: 2026-12-03.
- Related: ADR0033/0036; cancellation/disruption section7.2; amendment runtime audit.

## Context

Date requests preserve their original confirmed snapshot and physical reservation review. The initial commercial-source ledger now gives that evidence an explicit version identity. Before an effective amendment can exist, intake must pin the reviewed commercial identity instead of silently treating the original snapshot as current after a future head transition.

## Bounded decision

Add a separate append-only private request-to-source binding, with typed same-tenant/booking request and source foreign keys and an exact snapshot guard. Preserve every original request/block byte and original source fingerprint. Registration time describes indexing, not customer acceptance, approval or the original review time. Compatible old requests receive `legacy_index` provenance; a new genuine request receives `reviewed_request` provenance in its owning transaction. Missing or inconsistent legacy evidence remains unbound, without invented review history.

Require a matching supported initial source/head when preparing new requests. Include its version identity in the opaque actor-bound review hash so a pre-upgrade or changed-source review requires renewed review. Preserve historical source fingerprints and creation receipts. History may compare an indexed version with the current supported identity, without relabelling old user review. No private commercial document, price summary or additional authority is exposed through booking-scoped date endpoints. Existing organization/exact-booking booking.manage remains the sole intake predicate.

Use forced owner tenant RLS and private trigger/helper/table ACLs. Source/head waits and new request-binding insertion happen before existing post-effect authority checks; test actual natural grant expiry and complete rollback. Initialization or binding failure aborts the entire request transaction. Backfill enumerates the existing owner-only organization index and restores context.

This successor adapts only date-intake binding. The head remains immutable version1, original confirmation retries and all cancellation/customer/capability consumers remain unchanged. No effective amendment, new offer, acceptance, approval, resource replacement, policy, notification or settlement is enabled. Future source kinds and head activation still require their own reviewed adapters and complete evidence/atomic protection/recovery tests.

## Alternatives and consequences

Changing old request fingerprints or adding inferred approval facts would misstate historical review. A nullable column updated on old requests would obscure when source indexing occurred. A separate provenance-bearing binding preserves original rows and distinguishes later indexing from new reviewed requests, at the cost of one private table and transactional hook.

## Required verification

Prove typed source/request binding, exact snapshot match, private ACLs/forced tenant isolation, append-only history and no invented legacy provenance. Preserve all original request/block data and current source fingerprints, reject old opaque reviews and preserve authorized cached receipts. Observe new source/head/binding waits with natural grant expiry, complete rollback and restored-authority success. Run owning date SQL/API/browser regressions, fresh migrations, nonempty populated217→218 coverage/preservation and exact-head/post-merge CI before integration. No production or complete amendment acceptance follows from this proposal.
