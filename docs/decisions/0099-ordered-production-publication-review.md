# ADR0099 — Ordered production-publication review

Status: accepted bounded engineering direction under the owner's authorization to choose recommended approaches; complete bounded implementation verified in PR359, including exact-head/actual-post checks and a fresh durable receipt before advancement. Published1–282 is frozen. Date:2026-12-31.

## Scope and compatibility

EPW-08/09 and ADR0097 explicitly retain sequential/parallel stage review as an owning EPW-M4 requirement. Extend the existing `production_plan.publish` workflow into one complete ordered-stage journey. Reuse current immutable policy/request JSON journals, canonical reviewed subject, actual sessions, current authority and explicit publication command. No second approval engine, new action template, arbitrary conditions/scripts, permission code, managed grant or PAC activation. Existing mandatory commercial/domain reviews remain authoritative; this policy never executes an issue/task/booking/event/resource mutation.

Legacy policy/decision JSON and one-group quorum behavior remain unchanged, including original receipts after later facts. A new explicit staged format adds ordered stable stage IDs, staff-entered names, named reviewer sets and positive quorum. Maintain the existing technical budget of20 reviewer entries in total across stages. Reviewers must be distinct within a stage; the same currently qualified member may deliberately review multiple stages separately. Do not invent a different-person rule between stages. Existing mandatory exclusion of proposer and executing publisher applies to every stage.

Configuration requires current organization.manage and actual-session event.manage/task.assign as before. Review the exact configured document and qualified names before explicit versioned policy publication. Stage addition/reordering/removal/renaming creates a new policy version and preserves old stage IDs/names/votes in pinned history. No automatic enabled policy, invented labels, quorum or deadline. Disabling remains available through the existing explicit empty-roster policy command.

## Ordered decisions and preserved history

A new stage decision must explicitly select the current eligible stage and bind its exact reviewed preceding recorded-decision basis, as well as the request version, pinned policy and canonical source. A subsequent stage cannot act before all preceding stages currently satisfy their own distinct qualified quorum. A surplus in one stage never replaces another stage's missing quorum.

A reviewer may explicitly withdraw their own earlier approval before execution. Earlier recorded vote changes invalidate later votes whose reviewed preceding basis no longer matches; retain those later facts in history and require explicit fresh review, with clear UI diagnostics. Do not silently resurrect them after an earlier vote is replaced. The reviewed basis records preceding immutable vote facts, separate from current eligibility; natural qualification loss blocks current quorum without rewriting votes. If authority alone is later valid again and recorded facts did not change, existing decisions follow ADR0097's current-eligibility semantics.

A new approve/reject/return acts only on the current eligible stage. Reject/return are terminal for the request as before; a new reviewed request is required. Own prior approval withdrawal remains a separate supported reducing decision, including when another stage is active. Request withdrawal remains available to the current proposer or policy administrator under existing stale/expired rules. No decision undoes an executed publication.

A named member appearing in several stages must make separate explicit stage decisions; votes are latest-per-stage-and-member, never implicitly copied between stages. Stage-specific reviewer/current-source/preceding-basis checks occur before and after waits/effects/cache. Historical seals derive recorded meaning from the pinned document and earlier immutable revision; they never reinterpret history using current role eligibility.

## Execution and authority

Publication remains an explicit existing canonical command after all stages satisfy current independent quorum, excluding both proposer and actual publisher in every stage. Acquire reviewer qualification locks in deterministic global membership order, then evaluate all stage counts against one fresh authorization clock after all target waits. An earlier stage's grant expiry during a later target wait cannot retain approval. Preserve exact policy/head/source/deadline, actual session, idempotency, deferred/complete-effect, completed HTTP-cache and final owning-publication guards. Original canonical cores and public publication OIDs/ACLs remain unchanged.

Expose explicit stage progress, current eligibility and stale preceding-basis diagnostics in the existing Plan approvals workspace. Policy stages support accessible add/remove/move controls and list alternatives; no drag-only action. Review and decision controls retain unsaved/uncertain original-command recovery and context-loss/late-response erasure. A global summary count must not conceal unmet stage requirements.

## Required complete verification and remaining scope

Require owned populated281→282 preservation of every old row and object except an exact reviewed function-body replacement allowlist, retaining original OIDs/ACLs and exact canonical cores. Prove legacy approval behavior, malformed/unknown input rejection, stage ordering/basis/withdrawal/review, same-member separate stages, per-stage current quorum and publisher exclusion, exact source/policy/deadline, observed current authority/session expiry across waits, same-command/concurrent execution, real HTTP/canonical cache and atomic rollback. Demonstrate the complete EN/BS Chromium/Firefox policy→subject→ordered review→explicit publication/history journey, mobile/keyboard and late-response cleanup. All existing CI commands/browsers/concrete checks, exact-head/actual-post/full-tree/frozen/schema and durable-receipt gates remain.

Typed policy conditions/thresholds, other actions, escalation/reminders/delegation, cross-party review, templates/series/handover/output and whole EPW-M4/Phase9 acceptance remain owning follow-ups. Published migrations1–282 are frozen; complete local and remote integration evidence is retained in the [verification report](../development/ORDERED_PRODUCTION_APPROVAL_VERIFICATION_2026-12-31.md). This ADR confers no preview, deployment, real SMTP or PAC activation.
