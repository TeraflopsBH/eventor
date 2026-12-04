# ADR 0054 — Retained amendment recipient authorization history

- Status: accepted bounded retained-read clarification under #112; PR291 merged after all five exact-head checks and tested/merged tree equality; post-merge verification pending.
- Date:2026-12-04.
- Related: ADR0044/0047/0051; approved immutable commercial/audit history requirements.

## Decision

Expose the existing immutable authorization/withdrawal journal for a known amendment offer to current organization booking managers. This is historical evidence, not a current selection proof or an issued-link revocation command. Preserve the original recorded contact ciphertext and offer revision; never relabel a record with current contact details or infer present authority from an old authorization. Return no contact directory, commercial context hashes or action fingerprints.

Require the unchanged organization `booking.manage` authority before known-offer lookup, after owning waits and after the read audit. Validate tenant-qualified amendment preparation/booking/offer lineage; lock booking before proposal offer. Historical reads do not require future original/proposed dates, current draft state or current contact identity, and add no draft/preparation permission prerequisite. Independent approvers/confirmers receive no new contact access. Use bounded cursor pagination over the immutable journal order, scoped to the exact offer, so concurrent appends do not duplicate older pages.

Expose a staff-only non-cacheable GET and bilingual history controls alongside current recipient controls in the existing editor. Match organization/booking/offer identity, reject mismatched/duplicate pages, clear denied or disposed data and discard late responses. The editor retains its existing access/navigation rules; the server retained read is independently authorized. Show proposal revision and recorded time without implying that a historical selection still authorizes an action. Preserve all existing current-action controls.

## Verification and limits

Verify exact offer/booking/tenant isolation, manager without draft authority, denied approval-only/confirmation-only/public access, immutable contact snapshots after edits, older revisions and expired/stale current contexts, stable bounded pagination with concurrent append, current authority after booking/offer/audit waits and no original-domain mutation. Verify strict API projection/decryption/no-store/input handling and actual bilingual browser refresh/pagination/denial/late-response cleanup. New migration237 is additive; preserve old data/ledger/routines/security on a new236 clone and fresh historical/full migrations.

No credential, customer decision, source-head transition, delivery, current authority assertion or effective amendment/recovery acceptance is activated. Issued-link revocation remains a separate retained-context command gate.

Local evidence: a new236 clone preserved1,295 old data/ledger/routine/security comparison lines. Fresh historical/full migrations/RLS and canonical core conversion/authority passed, followed by the corrected234 current-recipient suite and237 retained-history suite. Native retained reads proved stable pagination across append, immutable contact/revision snapshots after edits/repricing/natural offer/original-source expiry, foreign/ordinary/tenant isolation, manager without draft access and three observed authority waits with no partial audit. Real HTTP projection/decryption/no-store/denial passed. All217 API tests passed without skips; staff tests/build passed. Actual Chromium/Firefox tests passed real reads,20+3 pagination through authenticated records, mismatched/denied/late cleanup and Bosnian revision/date/mobile formatting. Exact-head/post-merge and wider agreement/replacement gates remain separate.
