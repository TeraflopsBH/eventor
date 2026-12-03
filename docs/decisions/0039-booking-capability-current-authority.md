# ADR 0039 — Booking capability current authority and validity

- Status: accepted bounded #112 security correction; locally verified, integration pending.
- Date: 2026-12-03.
- Related: ADR0038; external booking cancellation and status contracts; amendment source audit.

## Reproduced issue

Isolated actual-SQL rehearsals observed natural two-second deadlines behind owning locks. Existing capability issuance and revocation returned after the exact-booking manager grant expired; issuance could return a newly expired credential as active; fresh external submission could consume a request credential that expired during its capability-row wait; and an external cached reply could return after its separate status authority expired. Runtime effects rolled back and the reproduction database was removed. Resolve/status-read already recheck expiry in their final query and are not changed by this correction.

## Bounded decision

Replace three existing bodies only. Keep the exact organization/exact-booking booking.manage predicate for issuance/revocation and repeat it after cohort/contact/booking/capability waits and before return. Preserve lookup results, original revocation/idempotent semantics, supported action allowlist, contact scope, maximum uses, 180-day issue limit and existing timestamps. A fresh issuance must still be unexpired before inserting and returning; failed late validity rolls back predecessor revocation, new lookup/capability and audit effects.

Fresh external submission checks actual clock_timestamp after capability and later contact/booking/policy/request/status-index/audit/idempotency waits and before returning, preserving the frozen timestamps used for original records. The locked original request row supplies the original deadline even after this transaction consumes it. Expiry must roll back request, status credential, token use/revocation, lookup, audit and idempotency effects.

A previously committed request may retain its exact cached receipt after its original one-use credential was consumed or expired only while the exact separately issued status credential remains unrevoked and unexpired. Share-lock that status row and recheck its deadline after the wait before returning. Keep existing payload/key/status-hash binding and replay flag; do not mint a successor credential or extend the original 30-day status lifetime. Preserve existing staff API input validation and cached-receipt behavior; its expiresAt validation still precedes cache lookup. This correction does not grant access to expired-target staff receipts.

No new managed permission, public action, schema table, policy mode, fee, settlement, source/head transition or effective amendment is introduced. This closes existing lifetime boundaries before adding future source-index waits.

## Required verification

Observe natural manager/request/status/target deadlines at every relevant owning phase, proving rollback/no protected success and restored-authority success. Retain normal issuance/revocation, genuine external submission and safe consumed-request cached retry under live status authority; reject expired/revoked/mismatched status authority without mutation. Verify real API public/staff separation, raw-token privacy, scoped status, payload conflict and idempotency; preserve all old data and unchanged routines/security/ACLs in populated219→220. Run fresh/full migration, canonical commercial/cancellation, browser and exact-head/post-merge checks before integration.
