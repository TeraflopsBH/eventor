# ADR 0045 — Customer offer decision deadline after waits

- Status: accepted bounded correctness correction; local verification passed; exact-head/post-merge integration pending.
- Date: 2026-12-03.
- Related: commercial workflow sections3–4; ADR0039/0044; amendment commercial owner audit.

## Context

The existing ordinary customer-decision command captures its clock before capability, offer and exact-revision locks. A synthetic PostgreSQL rehearsal observed the capability wait, allowed the actual offer deadline to pass, then returned an accepted decision. The attempted decision was rolled back. This is an existing ordinary offer defect, not evidence that amendment delivery is available.

## Bounded decision

Refresh the existing decision clock after all three owning row locks and current revision/state checks, immediately before the existing offer/capability expiry branch. Both acceptance and rejection then use the actual post-wait clock. Preserve the existing committed expired transition, exhausted/revoked credential, immutable history/audit and HTTP410 response; do not replace it with a raised error that would roll expiry back.

Exact committed idempotent receipts remain before the fresh-action deadline branch. They retain their recorded decision/time and do not become another action or extend the capability. Preserve all other validation, supersession, ciphertext, actor, tenant, single-use, locking and replay behavior, function signature/security/ACLs and public shapes. No new permission, table, customer policy or amendment issuance/fulfillment is activated. Published migrations remain frozen;228 is a forward function replacement.

## Verification and limits

Use genuine synthetic canonical intake/draft/pricing/issuance fixtures. Observe independent capability/offer/revision waits for acceptance and rejection crossing the offer deadline and a separately shorter capability deadline. Require the existing expired response and exactly one expired history entry, exhausted/revoked credential, no accepted/rejected history and exact repeated receipt. Verify ordinary unexpired acceptance/rejection and public API410/201, no-store, staff-session bypass and retained committed receipts after deadline.

Compare all old data/ledger/non-owning function bodies and existing routine signatures/security/ACLs across populated227→228. Mechanically compare the replaced body with054, allowing only the actual-clock refresh/comment. Fresh/historical/full/RLS/auth/commercial and appropriate application/browser/integration checks remain required. This correction does not complete the amendment adapters, change commercial policy or claim deployment/SMTP/VM acceptance.


Local verification passed populated227→2281,105-line preservation, exact054 body reconstruction, twelve observed natural waits and real public API expired/fresh/replay cases. Final fresh PostgreSQL18.6 historical/full/RLS/auth/commercial and full application checks passed202 API tests/no skips and65 staff tests/build. An earlier clone-based full invocation hit the existing auth test maintenance database assumption; the correctly matched fresh database passed. Detailed receipts and remaining integration limits are in project state/archive.
