# ADR0073 — Reviewed restoration with current Registry relationships

- Status: owner-approved preservation policy, 2026-12-14; complete bounded workflow implemented and locally verified under #104; exact-head and post-merge integration pending.
- Related: ADR0009/0013/0018/0019/0067/0071. Published SQL1–256 is frozen.

## Approved policy and usable workflow

When restoring a merged profile after transferred relationships were ended, preserve ended or missing links as they are. Let staff explicitly return selected remaining unchanged active journalled links to the restored source or keep them at the destination. Relationships re-added with new IDs stay with their current profile and require separate correction. Never reopen an ended link, reconstruct a missing row, infer identity from matching tuples, overwrite creation/end attribution or silently include unrelated destination links. Active journalled rows changed outside the supported runtime lifecycle remain guarded.

Deliver merge history → current relationship/contact/reference/label review → explicit choices and acknowledgement → one atomic source restoration → usable profiles and retained history/exact recovery. Current label choices retain ADR0071's approved policy; contacts/references retain ADR0013/0067. Do not add a partial review-only layer or new identity aggregate. Existing strict restoration and current-label-only routes retain their owning guards and published bodies.

## Implementation constraints

Reuse the merge, profiles, relationship transfer journal, existing current-record review/correction record and append-only audit. Only unchanged active journalled IDs may return with their original endpoints, kind, direction, creation time and author. Unselected links and ended historical rows remain on their current profile with exact current facts. Missing rows remain absent. Explicitly acknowledge preserve-only records; selections start unchecked. Handle zero label transfers and compatible current label/contact/reference choices in the same review.

Require current actual session, active account/member/organization, merge/manage and every independent field permission required by original journals, even when keeping records. Scope before private projection; no relationship names/counts on denial. Lock source/merge/ordered parents, journalled rows and relevant current records before canonical state/revision/source/digest checks. Reject stale, foreign/duplicate/ended selections, unsupported active edits, self/duplicate return conflicts, changed source identity and unsupported open-history conditions. Every effect, retained receipt and final audit must commit or roll back together; recheck authority/expiry after owning waits and final audit.

Bind actor, merge, exact review/current canonical epoch state and exact choices to one recoverable action. Preserve original journals and original event/commercial meaning. Exact retries after ordinary cache expiry return the historical receipt without reapplying later relationship, label or contact edits; different meaning/actor cannot claim it. History records returned/kept/ended/missing IDs and counts without copying private contact values or reconstructing past profile facts.

## Required acceptance

Verify actual staff review/restoration/profile/history/recovery in Chromium/Firefox, Bosnian390px and keyboard use; denial, explicit cancellation/scope exit and fully delivered late responses. Verify ended/missing/new-ID re-additions, preserved row attribution/journals, selected return/keep, unchanged strict paths, invalid/stale/foreign/conflicting subsets and unrelated links. Include observed contention/current-session/permission expiry, final audit rollback, concurrent one effect, actual HTTP retained recovery, populated256 preservation and fresh forward/legacy/RLS/auth checks. Require all five exact-head/CLEAN/expected-head/tree-equality and all five actual post checks. No broader open/overlap merge acceptance, PAC activation, real messaging, owner preview or production/VM acceptance follows.
