# ADR 0049 — Exact amendment customer-facing preview

- Status: accepted bounded #112 review foundation; local and exact-head verification passed; PR284 merged with tested/merged tree equality; post-merge verification pending.
- Date: 2026-12-04.
- Related: ADR0033/0036/0044/0047–0048; Blueprint B13-BOOK-03/04 and B13-CID.

## Context and decision

The current commercial context binds the saved original/request/proposal, but the ordinary customer projection describes an initial offer only. Staff must inspect the actual recorded original and proposed customer-visible terms before any amendment communication is enabled. Reusing the ordinary issuer or showing arbitrary internal terms would bypass remaining purpose/privacy gates.

Extract the existing snapshot-only customer terms allowlist into one private immutable SQL projector, shared by the ordinary public reader and the new authenticated preview. Preserve the ordinary capability/revision/locale/status/expiry projection and its values exactly. The projector reads only the supplied immutable terms, including231 recorded space labels; it never joins current catalogues or exposes answers, private resource configuration, approval rules, contact data, internal reasons or identifiers omitted by the existing customer projection.

For a known prepared amendment offer, reuse230 exact current commercial context and its independent organization manage/approve/confirm audiences. Read the exact immutable accepted original and priced proposed revisions without taking original aggregate row locks after the booking. Return separately labeled original and proposal customer-visible terms and exact decimal-string price summaries, the current commercial context and a purpose/version/actor-bound preview fingerprint. Preserve explicit unknown historical labels. Recheck current commercial authority and actual source/proposal/offer deadlines after all added metadata and audit waits. Stale or unsupported context requires fresh owning review.

Expose this only as an authenticated no-store staff read with an explicit allowlisted API projection and bilingual read-only presentation. It is a saved proposal preview, not a public credential or authorization to issue, send, accept, approve or fulfill it. Unsaved input is not relabeled as reviewed terms; context changes/denials/late replies clear prior proof and preview.

## Remaining gates

No recipient is selected or authorized here. Keep current notice routing, contact role/primary flags, independent approval action authority and eventual customer agreement authority separate. Explicit reviewed recipient/public capability context, exact customer and pinned approval evidence, current/retained source adapters, capacity/reservation replacement, rollback/recovery and human fulfillment remain required. No225 purpose guard, managed permission, agreement kind, source head, reservation, mail queue or deployment is activated.

## Verification requirements

Compare ordinary public projections before/after extraction mechanically and against genuine immutable snapshots, including null historical labels and privacy canaries. Verify all independent commercial readers, exact original/proposed lineage and stable/material/actor preview fingerprints, no-store/input/projection boundaries, denied/stale/late cleanup and unchanged original domain facts. Observe newly added metadata/audit authority/deadline waits and retain initial-confirmation lock ordering. Preserve populated data/ledger/non-owning routines and existing signatures/security/ACLs. Run fresh/historical/full/RLS/commercial/application/browser and exact-head/post-merge verification separately.

Local verification (2026-12-04): populated231→232 preserved1,288 comparison lines of old data/ledger/non-owning routines and existing signatures/security/ACLs. Live reconstruction matched the ordinary public body exactly except its helper call, and the private helper exactly matched the previous snapshot-only terms allowlist. Fresh historical/full migrations/RLS/auth/commercial, default230 regression,20 customer-preview expiry cases (16 inherited plus four new-action-only audit waits), actual initial-confirmation ordering, stable/material/actor fingerprints, original-domain preservation and private helper ACLs passed. Full application passed208 API/no skips and68 staff/build; Chromium/Firefox passed actual original/proposed preview, price/history/context denial/stale/mismatch/late cleanup and Bosnian mobile checks. Native ordinary public/label regression passed. Read-only commercial navigation found22 owners/21 literal matches with unchanged default JSON; transformed save remains explicitly unmapped. Initial contract-marker/test typing rehearsals were corrected; no failed invocation is credited. Recipient/agreement authority remains a separate owner decision and no public amendment action is enabled.
