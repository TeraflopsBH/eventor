# ADR 0043 — Cancellation history and request-link source

- Status: accepted bounded #112 implementation clarification; local verification passed, integration pending.
- Date: 2026-12-03.
- Related: ADR0036–0042; amendment runtime audit; B13-BOOK-04.

## Context

Current cancellation and fresh approval now have explicit supported-source gates. Queue/detail history and link context still read the original snapshot directly, and a fresh external request does not compare its link's recorded source observation. Future amended terms must not replace retained history or silently enlarge an older link's action authority.

## Bounded decision

A private retained-policy reader resolves a recorded compatible initial version against its exact original snapshot/offer/booking lineage. It never follows the current head. Unknown or inconsistent recorded evidence remains unavailable rather than substituting current terms. A missing historical observation retains the legacy original-confirmation context, without inventing a request/link version, customer review or consent.

Queue/detail policy references and external link public terms use this retained reader. Preserve nullable fields, all existing public/private projections, filters and original history. Recheck the queue/detail readers' unchanged permissions after their reads and before returning; source reads grant no new access.

Only request-purpose resolution and fresh submission require a private compatible-current-link assertion. A recorded source must match the supported current initial source and exact booking/snapshot/offer lineage. Legacy unbound initial links retain their existing behavior without acquiring metadata. A mismatch requires an explicitly replaced link. Current unknown kinds remain unsupported. Fresh submission performs this check before its existing actual-clock deadline check and mutations.

Committed external retries keep their original live separate-status authority and lineage checks before this new fresh-action guard. Status-purpose context and specific status reads retain their existing booking/contact/action scope and deadline/revocation rules; do not invent a single-original-request restriction. Status links expose only their permitted non-sensitive contact history. Their terms are retained source/original-confirmation context, never authority to initiate another action or accept replacement terms. GET/context remains non-consuming.

## Remaining gates and verification

No mutable head, amended source kind, commercial offer, customer consent, approval policy, reservation replacement, notification, grant, table or public shape is enabled. Future amended evidence and unbound-link dispositions still need explicit adapters and recovery/acceptance before activation.

Verify exact current initial and legacy projections, retained history under a different simulated current head, unknown recorded policy absence, allowed same-contact versus denied other-contact status scope, non-consuming context, source mismatch denial before fresh mutations and preserved committed retries under live status authority. Exercise new waits and actual deadline/current-permission checks, including complete rollback/restored-authority cases. Preserve old data/ledger/non-owning bodies and all old signatures/security/ACLs. Run genuine staff/public API, fresh/historical/application/browser and exact-head/post-merge checks before acceptance. Run shared-database lock suites sequentially.


## Local verification receipt

Rollback compilation left no helpers. Actual populated223-to224 migration preserved1,099 old-data/ledger/non-owning routine/signature/security/ACL comparison lines across182 scoped tables/six tenants and five global tables. Mechanical reconstruction verifies exactly four old-body transformations; all other business code remains intact.

Genuine SQL and actual API tests passed retained original/legacy history, independent head simulation, unknown terms absence, stale/unknown fresh-link denial, exact committed retry after later rejection, existing same-contact history versus other-contact denial, non-consuming/hash-only context, bounded projections/private tenant ACLs and public session bypass. Two history permission-expiry,36 capability and33 cancellation cases passed sequentially (71 observed natural waits), with domain snapshots and restored-authority/renewed-target success. Fresh PostgreSQL18.6 combined historical/full/RLS/auth/review/runtime confirmation/commercial/date/history/approval/current-adapter checks, full application/OpenAPI/docs and Chromium/Firefox public cancellation passed. Exact-head/post-merge integration remains required. No activation gate is waived.
