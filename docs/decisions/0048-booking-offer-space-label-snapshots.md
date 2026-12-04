# ADR 0048 — Immutable offer space display labels

- Status: accepted bounded historical-meaning correction; local, exact-head and post-merge verification passed through PR283; see project state for receipts.
- Date: 2026-12-04.
- Related: ADR0005/0044/0047; booking commercial workflow sections2–4; repository historical snapshot invariant.

## Evidence

A genuine isolated issued offer reproduced mutable public space labels.048 saves space identity/interval/capacity but no code/name;065 joins the current venue-space catalogue during each public read. Renaming the catalogue changed the already-issued offer display; restoring it restored the old display. Resource labels and priced line labels already use snapshots. This is synthetic reproduction, not a claimed live customer incident.

## Decision

On each new canonical priced offer revision, capture the same-organization space code and name beside the existing space identity, interval and capacity. Use the canonical offer terms document; add no second aggregate or inferred revision. Preserve existing pricing, tax, policies, reasons, explicit supersession, permissions, source/purpose guards and runtime grants. Refresh current organization booking-management authority and actual offer validity after the added catalogue read wait. Do not introduce aggregate row locks or change reservation ownership.

The customer-safe projection reads only these recorded code/name fields. Existing offer documents remain byte-for-byte unchanged. Missing historical labels return explicit null code/name and the bilingual client explains that the recorded name is unavailable. Never backfill current catalogue labels as historical facts, suppress an existing space line because its label is unknown, or infer a zero amount/capacity. Stable identity stays private unless already allowed by the owning projection.

This corrects ordinary offers before the public projection can be considered for amendment reuse. It does not add amendment public context, recipient/agreement authority, capabilities, issuance, approvals, source transitions, capacity replacement or deployment acceptance.

## Verification requirements

Use a genuine published230 issued offer for legacy upgrade evidence and genuine new canonical preparation/issuance after231. Verify unchanged legacy terms/data/ledger, null legacy labels, current labels captured once, catalogue rename/retirement leaving issued display and snapshot unchanged, exact successor history, cross-tenant exclusion, ordinary public projection privacy and actual API/UI fallback. Observe expiry behind the added venue-catalogue metadata wait with rollback and restored positive behavior. Compare both changed routine bodies mechanically and retain all signatures/security/ACLs and non-owning routines. Run fresh/historical/full/RLS/commercial/application/browser and exact-head/post-merge checks; no failed rehearsal or skipped probe receives pass credit.

Local verification (2026-12-04): populated230→231 preserved1,288 lines of old data/ledger/non-owning routines and all routine signatures/security/ACLs. Live reconstruction confirmed the canonical save differs only by the snapshot fragment/current-authority-validity guard and public projection only by recorded fields/current-catalogue join removal. Fresh combined historical upgrades include genuine230 issuance, unchanged old offer/revision/ledger and actual runtime null-label projection. Fresh migrations/RLS/auth/commercial, native expiry/successor checks and230 bound-review regression passed. Full application passed205 API/no skips and68 staff/build. Chromium/Firefox passed the public presentation fixture and actual amendment pricing/context regression, including bilingual mobile/denial/late cleanup. An initial historical fixture grant used the wrong current role; initial API/presentation rehearsals used the wrong public path/same-document navigation. They were corrected and rerun; only final passes receive credit. No release or amendment activation is claimed.
