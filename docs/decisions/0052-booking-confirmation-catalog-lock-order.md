# ADR 0052 — Catalog locks before initial reservation conversion

- Status: accepted bounded concurrency correction under #112; PR289 merged after all five exact-head checks and tested/merged tree equality; post-merge verification pending.
- Date: 2026-12-04.
- Related: ADR0006/0032/0034; Blueprint B13-BOOK-01/03; commercial workflow section6; amendment runtime audit.

## Evidence and decision

A controlled synthetic test of actual initial confirmation on schema234 reproduced a deadlock with actual pooled allocation after natural hold expiry. Confirmation retained a held reservation while waiting for its pool; allocation retained that pool while expiring the held row. Both attempted commands were rolled back. This is reproducible scheduling evidence, not a reported live incident.

Migration235 acquires the exact accepted draft's held-resource catalog parents before conversion expires or locks reservation rows: all named units by ID, then all pools by ID, including pools of named units and overdue held rows. The subqueries identify parents without locking their reservation rows. Existing booking/source/snapshot validation still runs first. No original draft/offer aggregate is newly locked after the booking. The named-unit primitive uses explicit unit-then-pool statements instead of relying on a joined lock's executor order. Its validation, idempotency, exclusion and capacity semantics remain intact.

Recheck the existing actor/tenant, active membership and organization-or-exact-booking `booking.confirm` predicate after added catalog waits and before effects. A private helper copies that predicate; it grants no runtime/auth/worker execution or new authority. Preserve the existing final authority check after conversion/audit. Original commercial confirmation retains its existing hold-count comparison: expiry during a catalog wait causes its ordinary conflict and rolls back the booking and all conversions.

Only the conversion and named-unit primitive bodies change. Preserve their signatures, ownership, ACLs, security settings and every unrelated function. Use a new forward migration; never rewrite published1–234 or their ledger checksums. No data backfill or public API change is needed.

## Verification and boundaries

Run the legacy controlled reproduction on234 and the corrected mode on a new populated234 clone and fresh235 database. Observe confirmation waiting on the pool without holding its reservation, cleanup completing, natural expiry producing the existing conflict, and valid holds confirming after an actual wait. Roll back all attempted commands and compare original commercial/reservation/history facts. Test exact-booking authority expiry behind both new unit/pool waits alongside existing booking/reservation waits, current-authority positive conversion, primitive ordering controls, fresh/full migrations and preserved old data/ledger/routine security.

This corrects the observed initial conversion/cleanup cycle. It does not establish a universal lock protocol across every multi-pool/unit/line/space writer, cancellation or catalog editing. Effective amendment replacement, original-slot protection, failure/recovery and explicit fulfillment remain separately gated. No agreement, source-head transition, operational policy, preview or release acceptance is activated.

Local verification: a new234 donor clone preserved1,295 old-data/ledger/unrelated-function/security comparison lines. Both changed bodies mechanically match exactly the three declared transformations; the original high-level confirmation and all other bodies remain unchanged. Fresh historical/full migration/RLS suites passed. Both populated/fresh corrected probes passed actual held-row availability, natural hold-expiry23P01, valid-hold confirmation and organization42501 behind observed unit/pool waits, with original-domain comparisons after rollback. Fresh core fixtures passed four exact-booking conversion authority waits and two release waits, current-authority positives and committed conversion; the private helper ACL assertion passed separately. Existing rollback/exclusion/deferred/expiry and actual unit/pool probes passed on235. Quick application and documentation checks passed. Exact-head/post-merge CI and broader fulfillment/recovery remain separate.
