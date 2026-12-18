# ADR0077 — Recoverable RSVP policy editing

- Status: bounded #104 event-settings workflow verified in PR327; all five exact-head and actual post-merge checks and full-tree/live-head gates passed.
- Sources: ADR0016, OAC-13/14, AES-02/06/07 and the existing exact event/session time input.

## Workflow

Staff review and explicitly publish allowed answers, optional exact deadline and answer-change policy through the existing canonical RSVP command. Reuse the shared local-time control: a newly entered repeated time requires an explicit occurrence, skipped/invalid local times cannot publish, and localized local/UTC previews identify the chosen instant. An untouched recorded deadline retains its original occurrence and sub-minute precision when other choices change. Clearing the deadline sends explicit null. Do not constrain it to an invented venue/event rule.

Keep an unchanged open-form publication and request key together for ordinary24-hour command-receipt recovery. Changed choices receive a new key; explicit refresh discards local retry state and loads the current policy. A cached original reply never republishes or overwrites a later policy. Current revision/timezone checks remain on the server. A cancelled confirmation sends no command; closing the view discards local state without undoing an already committed publication. Scope disposal/event changes fence old reads, writes and failures; current401/403 clears private policy/form/retry values.

The existing event.manage boundary, API wire fields, idempotent publication, immutable revisions, audit and runtime table protections remain unchanged. No new permission, schema, managed grant, capability activation, reissue, guest response, reminder or message is added. Issued invitations keep their existing pinned policy; RSVP stays separate from attendance. This UI/recovery change supplies no new broad session/authority-expiry guarantee for unchanged server commands.

## Verification

Exercise actual HTTP and Chromium/Firefox through edit/publication, ordinary and repeated deadlines, skipped times, recorded precision, explicit clearing, cancelled confirmation, lost-response recovery after a later independent publication, stale refresh, denial cleanup, delivered late-read isolation, bilingual390px layout and keyboard use. Keep existing SQL pinned-invitation/immutable-policy and server permission/CSRF/revision checks. Unit checks cover state isolation, current/obsolete failures and duplicate submission. Require normal exact-head, expected-head/full-tree and actual post-merge gates. Preview remains off; no production/VM/release acceptance.

## Local evidence — 2026-12-18

Seven state regression cases and all102 staff tests/types/build pass. Actual HTTP with Chromium/Firefox exercises the complete workflow above, including same-key/same-body recovery of revision4 after an independent revision5 remains current, and refresh after a rejected stale edit. Both engines pass Bosnian390px/24-hour preview and keyboard confirmation cancellation. Real server CSRF/permission refusals and SQL immutable policy/pinned invitation/closed-state checks pass. Quick/OpenAPI/API types and documentation integrity pass. No schema/authority change or new server expiry guarantee is claimed; exact and actual post-merge integration passed; current PROJECT_STATE owns the verified baseline.

Initial native probe receipts are retained: the stopped cluster was restarted without reinitializing its retained251 donor; the first clone lacked the existing demo workspace fixture and received401 before that unrelated-account permission case; adding the existing fixture allowed the unchanged assertion to pass. A Bosnian preview selector initially matched two occurrence options plus the preview; it now targets the preview paragraph, retaining the same date/24-hour/width assertions. No runtime defect was established by those harness failures. Temporary services were trap-stopped and owned clones removed.
