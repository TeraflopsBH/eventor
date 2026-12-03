# ADR 0041 — Supported current cancellation source

- Status: accepted bounded #112 implementation clarification; local verification passed, integration pending.
- Date: 2026-12-03.
- Related: ADR0036–0040; amendment runtime audit; B13-BOOK-03/04.

## Context

Source observations preserve cancellation history, but current preview, fresh execution, request-policy validation and the effect-policy guard still directly read the original singleton. A future commercial source cannot safely be enabled by changing only one of them. Existing historical effect retries and initial confirmation must retain their original evidence.

## Bounded decision

Introduce one private invoker adapter for supported current cancellation terms. It locks the booking, recorded head/version and original snapshot in that order. A recorded head must be the matching initial_snapshot version1 with the exact original snapshot and accepted-offer lineage. Unknown kinds or inconsistent recorded sources fail closed; no successor source is enabled.

If no head was recorded, retain the existing legacy original-snapshot behavior without manufacturing a version, provenance, customer consent or amendment eligibility. A missing original snapshot retains each caller's existing domain error. The adapter returns the original row under its original share lock. It grants no new access and writes no data.

Route current preview, fresh execution, request-mode validation and the pinned effect-policy trigger through this adapter. Preserve all other business bodies, permissions, API shapes, timestamps, signatures and security/ACL metadata. Existing-effect execution retries return their original receipt before current-source resolution; initial confirmation/reservation conversion and historical queue/detail/status readers are unchanged.

Current head/version waits in preview and fresh execution occur before their existing post-snapshot permission check; staff/external request paths retain their final authority/deadline checks. New waits must deny expired authority and roll back without partial effects. A source observation remains distinct from customer review or approval.

## Remaining activation gates

This is a partial adapter, not permission to change the commercial head. Pending-request approval/staleness, exact customer and pinned approval evidence, historical request/effect projections, old request/status credentials, date-source adapters and atomic replacement/recovery still require their owning successor. Original unbound history must never acquire replacement consent. No policy, fee, recipient, GHB authority, new managed grant or effective amendment is inferred.

## Verification required

Verify genuine commands return exactly the original policy/price and execution/retry results; legacy missing heads retain their existing path and missing snapshots keep their original errors. Verify unknown/inconsistent recorded heads are rejected, private ACLs and tenant scope remain enforced, and initial confirmation/history routines stay byte-identical. Prove populated preservation of all old data/ledger and routine security/ACL metadata, mechanically restrict four body changes to source selection, and exercise natural expiry behind new current-head/version waits with full rollback/restored-authority success. Run fresh/historical migrations, owning application/API/browser checks and exact-head/post-merge integration before acceptance.


## Local verification receipt

Rollback compilation and populated221-to222 application through the real runner passed. All182 old scoped tables across six fixture tenants, five global tables, old ledger, non-owning routine bodies and every old routine signature/security/ACL remained exact (1,099 comparison lines). Mechanical comparison restricts the four body changes to the adapter call and removal of their now-redundant snapshot lock clauses; the adapter retains that share lock itself.

All58 observed natural-deadline cases and actual staff/public API regressions passed with complete domain/source rollback snapshots and restored-authority/renewed-target success. Dedicated adapter tests passed exact source/legacy preview and effective execution without an invented head/version, unknown kind/version and inconsistent lineage denial, the real pinned-effect trigger, tenant/private-helper scope and historical receipt preservation. Committed221-to222 cancellation receipt/evidence rehearsal and the updated combined historical/full upgrade driver passed. Fresh PostgreSQL18.6 RLS/auth/review/commercial/date/source regressions, full application, OpenAPI/docs and Chromium/Firefox public cancellation passed. Exact-head/post-merge integration remains required. No remaining activation gate is waived.
