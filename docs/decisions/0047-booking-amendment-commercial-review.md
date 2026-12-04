# ADR 0047 — Exact amendment commercial review context

- Status: accepted bounded #112 read foundation; implemented locally; exact-head/post-merge verification pending.
- Date: 2026-12-04.
- Related: ADR0033/0036–0037/0044–0046; commercial workflow sections2–7.

## Context

The staff comparison deliberately reads recorded prices and saved proposal facts separately. A later command must distinguish the exact original source, immutable date request, current prepared draft and exact priced offer revision reviewed by its actor. Neither a display comparison nor an insertion observation proves customer agreement, approval or replacement availability.

## Bounded decision

Add an authenticated, non-command commercial review read for a known amendment offer. Preserve the existing organization commercial read audience: any of `booking.manage`, `booking.approve` or `booking.confirm`, as in217 and229. Preparation's separate draft-management prerequisite does not apply to commercial reviewers. This exposes bounded commercial identity/date/price metadata already owned by those reads, never request explanations, raw answers, contacts, credentials or another organization's records. No directory, new permission definition or managed grant is added.

Derive the private preparation binding after authorization, then lock the original booking before its request, prepared new draft, proposal offer and latest offer revision. Recheck the unchanged current commercial predicate after owning waits and audit. Preserve FOUND across added permission calls. Do not lock the original draft/offer aggregate after taking the booking lock: initial confirmation retries use original draft/offer before booking. Original immutable evidence is read without those row locks, following225; the existing218 source adapter retains its head/version locks.

Require matching supported current initial source, preparation/request source-version/snapshot/booking-revision/material fingerprint and exact prepared draft lineage. Fresh review requires the current internally prepared offer aggregate (`prepared`) and its draft-state revision to pin the current draft revision, supported future requested dates and an unexpired offer. Stale, cancelled, unsupported, unpriced or expired contexts require a fresh owning review/revision. The original date intake remains time-only; this read does not authorize fulfillment of arbitrary later plan refinements.

The stable fingerprint binds purpose/version, organization, actor, booking/request/source identity and material fingerprint, current draft/offer revisions, immutable terms/requirements digests, exact price/date facts, pinned policy identities and validity. Do not include transient read times. Return explicit bounded metadata and decimal strings with `advisoryOnly=true` and `effectiveAmendment=false`; record a safe metadata-read audit. Check actual source/proposal/offer deadlines again after all added waits. Unchanged repeated reviews retain their fingerprint; a later material revision invalidates it. This does not persist an approval or consume a capability.

## Remaining gates

This is a commercial context fingerprint, not an issuance/availability/recipient/customer/approval/fulfillment authorization. Do not bypass225 purpose guards or050/229 issued/accepted approval requirements. Canonical issuance must still independently validate current published policies, exact recipient/public amendment context and validity. Delivery, exact customer and pinned approval evidence, current/retained source adapters, atomic reservation replacement, rollback/recovery and human commit remain separate work. No new agreement kind, mutable source head, hold, event change, settlement, GHB policy, platform activation or deployment follows from this read.

## Verification

Use genuinely prepared/priced proposals and exact original preservation. Verify all three independent commercial audiences without draft authority, denied actor/tenant/non-commercial access, precise projection, no-store and unsupported input, deterministic unchanged fingerprint and changed revision/actor fingerprints, stale source/draft/price/expiry rejection and no private data. Observe current authority and actual deadlines behind newly added metadata/row/audit waits, with rollback/restored positive behavior and no initial-confirmation lock inversion. Preserve populated old data/ledger/non-owning routines and old signatures/security/ACLs. Run fresh/historical/full/RLS/auth/commercial/application and exact-head/post-merge checks before acceptance.

Local verification (2026-12-04): populated229→230 preserved1,105 comparison lines including old data, ledger, routines and ACLs. Fresh historical/full migrations, RLS/auth/commercial checks passed. The native fixture passed16 actual permission/deadline expiry cases with unchanged original facts and a separately coordinated real initial-confirmation/review ordering race. Full application passed205 API tests without skips and68 staff tests/build; precise decimal/microsecond projection and documentation checks passed. Private prototype/fixture failures were corrected and rerun; no failed invocation is credited. No new staff workflow/browser or effective-amendment acceptance follows.

## Staff context consumption (follow-up)

The existing proposal editor reads this context only for a saved current priced revision and its recorded source. Before showing the checked status it verifies organization-local booking/request/draft/offer lineage, original source IDs, exact revision and policy identities, existing current commercial reference and preparation binding. Unsaved edits remain outside the saved-proposal label. Source/draft/offer/context changes clear prior proof synchronously; read generations and unmount fences discard late replies. Stale/mismatched results require a fresh check; denied commercial authority clears pricing while independently permitted draft editing can recover. The bilingual status reports the inspected saved revisions, never delivery/customer/approval/availability/fulfillment authorization. Independent API commercial audiences remain unchanged.
