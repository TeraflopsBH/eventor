# ADR0071 — Reviewed restoration with current Registry labels

- Status: owner-approved current-state policy, 2026-12-14; bounded local implementation under #104, integration pending.
- Related: ADR0009/0013/0014/0018/0019. Forward255 remains unpublished/editable; SQL1–254 is frozen.

## Owner decision and complete journey

The owner approved explicit return of selected current transferred Registry label assignments to the restored source, or keeping them on the destination. Removed assignments stay removed and require acknowledgement. A removed-and-re-added assignment is changed current evidence, preserving its newer author and assignment time. No original assignment is reconstructed, no classification priority or automatic union is inferred, and original transfer journals remain immutable.

From merge history, staff explicitly choose **Review current labels and records**. The same current-record restoration panel shows source/destination, all journalled labels with changed/removed/retired indicators and current assignment times, selectable current contacts/references and read-only unchanged relationships. Label choices start unchecked. Unselected and unrelated destination labels stay there; removed labels cannot be selected. Review acknowledgement and count-based confirmation precede one atomic restoration. History retains returned/kept/removed label IDs and renders their counts. Ordinary strict restoration and the existing current-contact/reference path keep their previous guards and behavior.

## Owning implementation and evidence

Reuse the existing merge, profiles, assignments, journals, append-only audit and ADR0013 restoration record. Add five routines and a unique audit-effect index, no aggregate or permission. The explicit new review composes the private current-contact/reference preview with unchanged relationship validation and an actor-bound current-label fingerprint. The original current-record review remains required at commit, independently of the label fingerprint. Current assignment metadata, current labels/retirement and canonical epoch-based fingerprints bind review; SQL display time zone cannot change its meaning.

The command requires the actual authenticated session and current account/organization/member, Registry manage/merge and all journal-required contact/reference/relationship management permissions. The request cannot provide a session ID or coerced acknowledgement. Organization-access locking, ordered parents, current assignments/definitions and unchanged relationships stabilize evidence; current checks run after waits and after final audit. Cached replies also recheck current authority. Any stale state, missing acknowledgement, conflict, expired authority or failure rolls back profile/label/contact/reference/relationship changes, correction record and audit together.

Only selected existing label rows change owner, retaining current attribution/time even for a retired definition. The original source reactivation and selected current contacts/references use the private predecessor of ADR0013; its immutable correction evidence and withdrawal/reference encryption semantics remain intact. Unchanged journalled relationships return through their existing canonical helper. Unexpected source labels, changed/ended relationships, changed identity, unrelated open-history conflicts and unsupported identifiers retain their guards.

One append-only applied audit binds the original actor, merge, hashed request key, exact choices and safe receipt. Exact retries can recover after the ordinary cache expires; later classification edits are never reapplied or reversed. A different actor/key/meaning cannot claim that recorded operation. History describes the recorded action, not a claim about current assignment state. No contact values, label-name copies, ciphertext or raw request keys are stored in correction evidence.

## Acceptance and limits

Deliver review → explicit current ownership choices → usable restored profiles → retained history/recovery together. Verify changed/re-added/removed/retired labels, current contacts/references, preserved attribution/journals, unchanged legacy paths, cross-zone review, stale/invalid/foreign selections, current authority including cached replies, observed contention/expiry, final-audit rollback and concurrent exact one-effect retries. Verify actual HTTP, Chromium/Firefox, locale/mobile/keyboard, denial and fully delivered late responses after exit, populated254 preservation, fresh255 legacy/core/RLS/auth and all exact-head/post-merge checks.

This does not add changed-relationship restoration, reopen ended links, restore deleted values, support open/overlapping event merges, or relax a published guard. No PAC/runtime managed-grant activation, real messaging, owner preview, production/VM or Phase9 acceptance follows.
