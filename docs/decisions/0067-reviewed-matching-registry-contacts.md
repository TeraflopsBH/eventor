# ADR0067 — Retaining matching Registry contacts during a reviewed merge

- Status: bounded implementation; verified PR312 exact-head and post-merge integration.
- Date: 2026-12-12.
- Related: #104, ADR0009/0013/0018/0019, CID-13.

## Supported complete journey

Staff may explicitly retain both original email/phone contact records when merging duplicate profiles whose matching contacts have equal current consent. The review must identify this case, and commit requires a distinct acknowledgement in addition to the existing identity and contact-transfer confirmations. Competing primary contacts still require their existing separate correction. Different consent, duplicate values already within the source, unsupported contact kinds and every unrelated merge blocker remain blocked.

There is no contact deletion, deduplication, address replacement, verification inheritance or automatic consent combination. Both IDs, encrypted values, fingerprints, verification evidence and creation attribution remain intact. The existing transfer journal identifies exactly which source records moved. A retained matching destination record is never relabelled as a transferred record. Its revision advances when a merge expands its matching group, invalidating editors opened before that wider withdrawal scope existed. Old clients cannot authorize this new choice through the ordinary contact-transfer resolution.

## Current preferences and withdrawal

Matching records on one current profile represent one contact route within that subject, not independent permission to bypass an opt-out. An explicit withdrawal applies to all current contacts with the same tenant, person, kind and normalized fingerprint. It clears their primary flags, advances changed revisions and records the affected IDs in audit without copying values. Other people and different routes remain untouched. Staff see the affected count before confirming withdrawal.

The first supported matching group permits primary-only edits and withdrawal. Other changes to a matching group's consent require a separate evidence-aware group review and remain unavailable here; the existing single-contact behavior is preserved for groups of one. There is no implicit opt-in, consent ranking or invention of a lawful basis. Matching records with different consent remain a merge blocker. Verification remains a fact of each original record.

## Restoration and concurrency

Unchanged-record restoration returns only the journalled source contacts, with their IDs and retained facts; original destination contacts remain. A later group withdrawal changes the transferred record and therefore requires the existing reviewed current-record restoration. That review may return selected current records without reversing withdrawal, rebuilding old values or resetting journal revisions. Historic event and delivery attribution stays unchanged.

Parent/contact locks, actor-bound review fingerprints, current permission checks after waits, exact request retries and atomic contact/merge/audit rollback are required. Browser merge and preference requests retain the same key for unchanged choices after an uncertain reply, clear keys with their private editor/review context and recover the original receipt without applying a second effect. The new matching-contact choice must be recorded in retained merge history. Only a forward migration may change published routines; SQL1–251 remains frozen. No new permission, table, global suppression scope, public contact projection or live message follows.

Deliver and demonstrate comparison, explicit merge, usable contact display, confirmed group withdrawal, denial of individual re-opt-in, unchanged restoration and reviewed post-withdrawal restoration together. Verify stale reviews/edits, unauthorized and late responses, concurrent edits, rollback, current delivery suppression and independent profiles in SQL, real API and Chromium/Firefox before publication. Preserve the roadmap and owner preview-off state.
