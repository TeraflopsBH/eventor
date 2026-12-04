# ADR 0053 — Draft parent before resource reservation catalog locks

- Status: accepted bounded concurrency clarification under #112; PR290 merged after all five exact-head checks and tested/merged tree equality; post-merge verification pending.
- Date:2026-12-04.
- Related: ADR0032/0034/0052; Blueprint B13-BOOK-01/03; commercial workflow section6.

## Evidence and decision

On235, a controlled same-draft reservation write reproduced a cycle against actual initial confirmation for both pooled and named-unit resources. Confirmation retains its draft/line locks and waits for the catalog row; the raw reservation primitive retains that catalog row and waits during insertion against the same draft's protected references. Reciprocal waits and40P01 were observed; both attempted commands rolled back. A draft-first control completed both commands. Populated and fresh tests preserved the exact original draft/offer/reservation/history facts. This is core scheduling evidence, not a live incident or an API authorization result.

Forward236 adds one private helper to lock the known revision's tenant-qualified draft root before a draft-target reservation primitive acquires its idempotency/catalog locks. Only `reserve_pooled_resource` and `reserve_resource_unit` gain this conditional call. Their original expiry checks follow the added wait. Preserve existing tenant binding, signatures/ACLs/security, state eligibility, input/FK/idempotency checks and capacity/exclusion calculations. The helper does not infer new draft-state or actor permission policy; it grants no app/auth/worker/PUBLIC execution. Absent targets retain the primitive's existing failure path.

Booking/maintenance-target branches are unchanged and do not acquire an original draft after the booking. Initial conversion, customer/approval facts, historical commercial meaning and reservation protection remain intact. Published1–235 are frozen; no data backfill or API change is needed.

## Verification and limits

Require the235 controlled reproduction and draft-first control for each resource kind. On236, gate an actual runtime confirmation on its existing offer lock after it holds the draft; observe an actual runtime draft reservation writer waiting on that draft while both unit and pool rows remain available. Release the gate, complete confirmation, roll it back, then complete and roll back the writer. Check exact original-domain facts. Expire a requested hold during the added draft wait and require the existing validation failure without partial effects. Preserve old data/ledger/unrelated functions/all existing routine security on a new235 clone, verify both changed bodies mechanically, and run fresh historical/full migration/RLS and the existing235 conversion/expiry/authority/rollback regressions.

This addresses the reproduced same-draft primitive/confirmation ordering. It is not a universal protocol for every catalog/line/space writer or conflicting idempotency payload, and does not activate effective amendments, public agreement, recovery or final acceptance.

Local evidence: populated235→236 preserved1,295 old data/ledger/unrelated-body/existing-security comparison lines. Both primitive bodies matched exactly the conditional helper insertion into235. Fresh historical/full migrations/RLS passed. Both populated/fresh actual-runtime parent waits, catalog availability, successful serialized completion, natural requested-hold expiry and exact-domain rollback passed, as did the private helper boundary. The ordered fresh core suite passed all four conversion authority waits, two release waits, current-authority positives and committed conversion, followed by existing235 actual initial-confirmation/expiry/organization-authority cases and independent-parent rollback/exclusion/deferred/expiry/unit/pool controls. Quick application/documentation checks passed. Exact-head/post-merge and broader replacement/recovery acceptance remain separate.
