# ADR 0046 — Current offer review and approval authority

- Status: accepted bounded correction; local verification passed; integration pending.
- Date: 2026-12-03.
- Related: ADR0044–0045; commercial workflow sections5–7; commercial owner audit.

## Context

Synthetic PostgreSQL rehearsals observed offer-lock and metadata waits crossing the approver's actual grant deadline. The existing approval command still returned approved, and the offer/approval readers returned protected results. The attempted approval was rolled back. These existing ordinary commercial boundaries must remain current before amendment workflows reuse them.

## Bounded decision

Retain the existing091 actor, tenant, active membership, organization scope and exact commercial permission predicates. A private helper invokes the unchanged owning helper, then checks that same grant/permission predicate against the actual clock after its locks. It adds no permission definition or managed grant and cannot be called by application/authentication/worker roles.

The existing offer and approval readers retain their projections and any-of management/approval/confirmation authority; check current authority before lookup and after metadata reads before returning. The approval command retains approval-only authority, issued/accepted/latest revision state, pinned rule, separation of duties, counts, history and audit. Recheck after owning offer/revision waits, before decision insertion and before return so expiry during later audit waits rolls the entire command back. Preserve FOUND before added checks; do not replace not-found or state handling accidentally.

A runtime-only receipt authorizer requires the same current approval action authority and exact organization/offer/revision binding before a cached HTTP receipt returns. It checks authority after owning waits without requiring the revision to remain current or issued. A committed historical decision remains its original receipt after later successors; it never approves a replacement. The API uses this authorizer only for approval replay. Fresh commands and replay callbacks remain separate.

No original draft, customer decision, customer capability, source/head, reservation, catalogue policy, public shape, new staff permission, platform grant or amendment activation is introduced. Approval-only staff do not acquire a new draft-management prerequisite. Other command owners keep their existing behavior; this is not a claim that every commercial boundary has been audited.

## Required verification

Observe actual grant expiry behind membership/grant/permission and offer/revision/metadata/count/audit waits as applicable. Cover all three decisions, both readers, protected cached receipts, rollback of attempted writes and restored-authority success. Keep explicit approval-only positive, creator separation, actor/tenant/foreign-revision denial, exact retained receipts after a successor and actual API ordering. Compare all old data/ledger/non-owning functions and old signatures/security/ACLs in a new populated clone. Mechanically reconstruct the three old bodies with only the documented authority/FOUND additions. Run fresh historical/full/RLS/auth/commercial checks, appropriate application regressions and exact-head/post-merge integration before acceptance. Published migrations stay frozen;229 is private until publication.


Local evidence passed populated1,105-line preservation, mechanical048/050 body reconstruction and matching live229 source,38 observed SQL/API expiry waits with rollback/restoration, independent approval-only audience, exact retained receipt after successor and helper ACLs. Final fresh PostgreSQL18.6 historical/full/RLS/auth/commercial/customer/approval suites and full application passed202 API/no skips and65 staff/build. Detailed receipts and remaining integration limits are in project state/archive.
