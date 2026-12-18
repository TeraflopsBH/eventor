# ADR0076 — Organization contact profile

- Status: bounded #104/OAC-04 workflow verified in PR326; all five exact-head and actual post-merge checks and full-tree gates passed.
- Sources: Blueprint B13-GOV-03 and OAC-04; existing organization profile/settings commands, ADR0010/0015 and ADR0074 authority protocol. SQL1–260 is published/frozen.

## Complete workflow

An authorized administrator edits optional general organization contact email, telephone, website and postal address together with the existing name/operating-profile/timezone fields, saves once, reopens the stored profile and recovers an uncertain save with the same request. Active members can read these business details under the existing organization-profile visibility boundary. They are shared organization information, not guest contacts, private account recovery addresses or administrative credentials. No legal/institutional values are required or inferred.

Reuse the organization row and settings revision. A nullable contact-details object stores only the four typed fields; historical rows remain NULL. Missing patch fields preserve current values; explicit NULL or blank clears a field. Old six-argument writers cannot erase contact details. Validate bounded plain text, email and HTTP(S) website input on the server; never fetch a submitted URL. Display values as escaped text/form fields. No message, SMTP configuration, public/partner projection or historical booking/event snapshot is changed by saving profile metadata.

Write, cached recovery and final authorization require the actual session and current organization.manage, including expiry after observed waits. Use the existing organization-access lock protocol, acquiring the organization no-key-update lock without an intermediate share-lock upgrade, compatible with the receipt FK key-share locks. The owning transaction updates the settings revision once and audits changed field names/flags, never raw contact values. Read-only members retain read-only behavior; stale revisions cannot overwrite newer edits. Keep private editor/retry state scoped to the selected organization and discard it on exit or denial.

## Verification required

Demonstrate real staff edit/read/reopen/clear and lost-response recovery in HTTP and Chromium/Firefox, read-only/cross-tenant denial, stale concurrent edits, legacy omitted-field preservation, natural session/grant expiry, final-audit/response-cache rollback, later independent edits on retries, private-state cleanup and Bosnian390px/keyboard use. Preserve populated259 data/routines/ACL/RLS/history except the explicit owning changes and nullable column; run legacy/auth regressions. All five exact and actual post-merge checks and whole-tree guards remain required. Owner preview stays off; no PAC activation, global identity/recovery or release acceptance follows.

## Local evidence and limits — 2026-12-17

Real HTTP and Chromium/Firefox demonstrate combined edit/reopen/clear, unchanged-form uncertain-response recovery, stale-edit refusal/reload, read-only members, current denial cleanup, delivered late-read isolation, keyboard save and Bosnian390px containment. Observed concurrent writers exposed a receipt-FK/organization-update deadlock: the new writer now uses no-key-update locks, compatible with receipt FK key-share locks. The unchanged competing-editor expectation now yields one save and one stale-revision response. Observed natural session/grant expiry behind organization locks and final audit/response-cache-write barriers deny and roll back the organization row, audit, outbox and command receipt together.

The active profile save refreshes the staff session; a workspace-level status message now preserves successful-save feedback across that refresh. No hidden second write or automatic retry is introduced. Ordinary24-hour receipts recover the original result after later independent edits; reloading obtains current values. Expired authority cannot recover a private cached response.

Retained251-clone upgrades and populated259 preservation pass (existing rows, routine identities/owners/ACL and table RLS/policies unchanged except the declared read body and additive contracts). Fresh260 core/RLS/auth and the same HTTP/browser workflow pass locally. API281 pass with two optional probes skipped; staff95/types/build, OpenAPI and docs pass. The final no-op/expired-replay probes and fresh-predecessor preservation also pass. Historical populated-upgrade rehearsals passed in CI. All five exact-head and actual post-merge checks passed, with full tested/merged tree equality and fresh live-head guards; [project state](../PROJECT_STATE.md) owns the current verified baseline. The initial local fixture-placement failure and the unrelated exact-head amendment browser timeout are preserved in the state archive with their validation limits.

No production SMTP/HTTPS, PAC activation, owner preview, VM or final release acceptance is claimed. This completes only general business contacts within OAC-04; legal/localized names, approved support/administrative distinctions, identifier/routing changes, branding and policy metadata remain separate.
