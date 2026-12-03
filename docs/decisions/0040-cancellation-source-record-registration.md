# ADR 0040 — Cancellation source-record registration

- Status: accepted bounded #112 implementation clarification; local verification passed, integration pending.
- Date: 2026-12-03.
- Related: ADR0036–0039; amendment runtime audit; Blueprint B13-BOOK-03/04.

## Context

Date intake now records its exact reviewed initial commercial-source identity. Cancellation requests, effective consequences and cancellation credentials still lack a typed version reference. Their current singleton readers remain correct only while the commercial head is immutable version1. A future amendment must distinguish current actions from retained historical requests, effects and status authority without relabelling the original evidence.

Legacy requests and credentials did not store a source-version fact. Neither a current snapshot nor an approximate timestamp proves which terms a historical requester reviewed. Existing immutable cancellation effects do record their policy and, for the complete workflow, the exact confirmed price snapshot; only that matching evidence can support bounded historical indexing.

## Bounded decision

Add three separate private append-only source records for cancellation requests, cancellation effects and cancellation request/status credentials. Typed tenant/booking/object and commercial-version foreign keys prevent borrowing an object or source from another scope. Add only the missing typed effect-scope uniqueness needed for its FK; existing object data stays unchanged. Runtime/auth/worker receive no raw table or private-helper execution privileges; force owner tenant RLS.

A private parent AFTER INSERT hook registers the supported current initial source at the same transaction's database insertion point. `insert_observed` means a server observation at registration, not customer review, acceptance, approval or original import time. Keep registration time separate from the parent record's historical timestamps. The guard requires genuine parent-trigger context for new observed registrations; direct invocation cannot fabricate that provenance. Private idempotent verification retains existing registration/basis.

Do not backfill old request or credential source facts that were never recorded. Their source metadata stays unavailable, and their original rows/read behavior remain intact. Backfill only an existing effect whose recorded policy and complete serialized confirmed-price evidence exactly match its compatible immutable initial source, using `legacy_effect_match` provenance. Missing/inconsistent evidence is skipped without manufacturing an agreement or changing the effect.

Registration supports only a matching initial_snapshot version1/head. Existing unsupported/missing legacy initial evidence remains unregistered without changing its current owning workflow; an unknown future non-initial head requires an explicit successor adapter. Current heads remain immutable. The new records expose no public fields or commercial documents, and do not redirect current/historical readers or change any cancellation decision, reservation, token lifetime, notification or settlement.

The new waits occur before the final owning checks added in ADR0038/0039. Prove staff permission and external request/target deadlines still deny and roll back both domain and source records if expiry occurs behind head/version or registration-table locks.

## Future activation gates

A source observation is not proof of customer consent or approval. Before a mutable head or amendment kind is enabled, review exact customer/approval evidence, current versus historical policy/price readers, old unbound and superseded request credentials, separately retained status authority and stale pending requests, original confirmation retries, atomic replacement reservations and recovery. Old requests must never be silently approved against new terms. Existing request/status history must retain its original meaning. No GHB role, fee, recipient or contracting policy is inferred.

## Required verification

Verify private ACLs/forced tenant isolation, all typed parent/version FKs, unknown-source/provenance rejection, immutability/idempotency and no invented legacy request/credential records. Prove exact legacy-effect indexing, unavailable legacy preservation and unchanged original data/routine definitions/security/ACLs in populated upgrades. Exercise genuine staff/external/capability/effect commands and expiry during the new waits, with complete rollback and restored-authority success. Run fresh/full migrations, owning API/browser regressions and exact-head/post-merge integration before acceptance. This proposal enables no effective amendment or new implementation track.


## Local verification receipt

Rollback compilation and the actual populated220-to221 migration preserved all old data, ledger and complete old routine definitions/security/ACLs (1,081 comparison rows across six tenants). Fresh PostgreSQL18.6 combined historical/full migration, broad tenant/authentication checks, canonical commercial/cancellation/date SQL and the real source-record fixture passed. The public cancellation browser passed in Chromium and Firefox. Full application and documentation checks passed.

The existing forty observed natural-deadline cases remain, with sixteen additional head/version/source-table waits: six staff submission/effect-execution and ten issuance/target/external-submission cases. All fifty-six passed with domain/source rollback snapshots and restored-authority or renewed-deadline success. The actual staff/public API assertions remain intact. The dedicated two-tenant legacy upgrade and all-indexed-tenant coverage retain exact original rows, indexes only matching effects, leaves old requests/credentials unbound and rejects incomplete effect evidence. Missing-head and unknown-kind simulations are rollback-only; raw application access and invented insertion provenance are denied. Exact-head and post-merge checks remain required. This receipt is not effective-amendment or release acceptance.
