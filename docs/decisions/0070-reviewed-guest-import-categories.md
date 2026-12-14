# ADR0070 — Reviewed existing categories in guest imports

- Status: bounded implementation under #104; verified PR319 with all five exact-head and actual post-merge checks passed.
- Date: 2026-12-14.
- Related: existing roster categories/import contracts, ADR0004/0005/0009, #104.

## Complete workflow

Extend the existing mapped CSV/XLSX name/reference import with an optional category-code column. Preview resolves exact codes against active categories of that organization/event and shows the recorded label. Unknown, malformed or retired codes are row diagnostics; import never creates, guesses, normalizes or repurposes catalogue options. Blank cells leave new participations unassigned. Existing duplicate/new-profile/reference choices and their independent authority remain unchanged. Category assignment applies to newly linked roster records; a profile update already on that roster cannot also recategorize it through this import. Use the existing explicit roster editor for that separate change.

Staff review the same existing import preview and commit. Valid selected rows create/reuse Registry identities and create independent event participations, then use the canonical category setter in the same transaction. Existing participation IDs, categories and history are retained. Categorized roster export uses the current permissioned export path. No contact/restricted-tag/custom-field import, automatic option creation, RSVP, invitation or attendance effect.

## Data and command boundary

Reuse guest_import_batches, guest_import_rows, encrypted source/normalized values and the existing mapping snapshot. A versioned category snapshot binds row numbers to exact category IDs/codes/labels; invalid source text stays in encrypted source/normalized values. New optional mapping does not change the interpretation of legacy unmapped files. Exact current catalogue and selected-row checks precede commit; retirement/drift requires a new preview. Lock event before categories, retaining current category-command ordering. All identity/roster/category/audit changes roll back together on any failure.

Keep existing public import function identities so cached compatibility calls cannot bypass the new category guard. An unchanged private copy of the preceding implementation preserves legacy behavior. Legacy batches remain valid. Category batches additionally require the actual authenticated staff session, current membership/account/organization and existing Registry/event import permissions after waits, after final audit and on cached/recovered responses. No new permission or managed/platform access change. Retained committed receipts describe the original action and never reapply categories edited later.

## Verification gate

Deliver CSV and XLSX column selection → exact name/category/duplicate preview → reviewed commit → categorized roster/export as one slice. Verify new and reused identities, separate events, blank/unknown/retired/foreign categories, invalid mappings/cells, existing-roster refusal, source/catalogue/authority/session drift, late-audit rollback, concurrent exact retries and preserved legacy paths. Require actual HTTP and Chromium/Firefox, Bosnian/mobile/keyboard, populated253 upgrade preservation and exact-head/post-merge CI. SQL1–254 is published/frozen; new changes require a forward migration. No preview/production/PAC activation or final acceptance follows.

## Local acceptance evidence — 2026-12-14

SQL tests verify exact/blank/unknown/retired codes, active catalogue binding, current session, source-field separation, scoped event guest authority combined with organization Registry authority, preserved existing roster categories, unchanged legacy shapes/entry points, private helper ACLs and full late-audit rollback. Observed-blocker concurrency verifies category retirement and permission revocation after waits, natural session/grant expiry, identical concurrent commit with one effect/audit and final-audit expiry rollback.

Real HTTP verifies CSV/XLSX, duplicate reuse, categorized export, ordinary-cache deletion after manual category edits/retirement without reclassification, separate reference read/manage authority, catalogue drift, final audit failure/recovery and logout. Chromium/Firefox cover actual file/column selection, category/duplicate preview, same Registry identity across two events with independent category IDs, lost successful reply recovery, CSV download, Bosnian390px keyboard scrolling, current-denial cleanup and fully delivered delayed responses after scope exit. The client clears previews, mapped headers and private file selection on denial/exit, ignores inactive callbacks, and refuses a mapped-category preview when the backend does not confirm category support.

Full API253 has251 passes/two optional integration skips; staff94/types/build, OpenAPI and fresh254 core/legacy upgrade/RLS/concurrency/auth pass. Populated253 preservation compares prior data, table/RLS/policy, routine identity/ACL/owner and all unchanged bodies. All five exact-head and actual post-merge checks passed; receipts and the retained initial post-merge timeout are in PROJECT_STATE/archive. Known earlier harness failures (original parameter name, timestamp fixture/JSON operator precedence, missing encryption-key fixture, hidden import panel and exact composed-label selector) were corrected without weakening business assertions. No preview, production or Phase9 acceptance.
