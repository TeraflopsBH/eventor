# ADR0063 — Complete date-only amendment fulfillment

- Status: implementation design under the owner-approved complete-workflow milestone; not yet verified or activated.
- Date:2026-12-06.
- Related: ADR0036–0043/0050/0052–0062; booking commercial workflow §§5–7; cancellation/disruption §7.2.

## Outcome and supported scope

Complete the existing staff preparation -> exact customer agreement -> independent approval workflow with an explicit staff apply action. Keep the same booking and immutable original confirmation. Commit the supported date-only replacement, a typed current commercial version and one immutable effect/receipt atomically. This slice supports an unchanged, future initial physical source and its exact time shift. Changed physical plans and subsequent amendments from a replacement source remain unsupported; current cancellation and retained history must nevertheless work correctly after the supported change.

The owner-approved0062 rule remains: already accepted agreement survives quote expiry/contact edits. The exact canonical acknowledgement and pinned requirements must be complete; current fulfillment authority, source, proposal, future dates, required holds and serialized final availability remain mandatory. No institutional fee, approval threshold, automatic financial settlement, event reschedule or no-hold exception is introduced.

## Authority and explicit action

Use current organization booking.confirm for fresh commercial fulfillment, consistent with the existing commercial confirmation/read audience. Preparation/approval permissions remain independent. Exact-booking reservation-conversion or historical replay grants do not acquire new fresh commercial authority. Known-offer/issue reads and apply commands use the authenticated principal, not caller-supplied actors or organizations. The API role receives only purpose wrappers; raw effects/source tables and internal engines remain closed.

Deliver the final preview, apply transaction, uncertain retry handling and UI together. A read hint never executes or grants authority. The user explicitly reviews the final proposal and applies it. Preserve the same request/key across uncertain responses, scoped cleanup on denial/logout/organization change, and current replay authority.

## Atomic resource protection

Lock booking, current source, request and proposal before stable ordered unit/pool/catalog/line/reservation locks. Preserve original confirmation retry ordering; do not lock original draft/offer aggregates after booking. Revalidate source material, exact current accepted proposal and physical plan before effects. Reuse actual capacity/exclusion owners, including simultaneous pool/unit demand and half-open intervals.

Self-overlapping moves cannot secure ordinary target holds while the original exclusion is committed. The owning apply transaction must therefore secure real, bounded transaction-local holds under these locks, reconcile only this exact proposal's holds, and convert the required footprint before commit. This is not a no-hold exception: every required target is held and validated by the owning constraints, and expiry is checked at conversion. Old-row release is private to the same transaction; competing readers retain committed original protection until the complete change commits. Any capacity, expiry, deferred constraint, permission or receipt failure restores all original/proposal/source/effect/audit data.

## Current versus original commercial facts

Keep original source_offer_revision_id, initial confirmation snapshot, history and initial retries unchanged. Add a typed amendment source only with its exact acknowledged issue, approval proof and physical effect. A guarded head transition requires the complete same-booking effect. No unknown source kind/version is accepted.

Current terms have an explicit source/version identity. Never fabricate an original booking_confirmed_snapshots row with replacement terms. Current cancellation preview/execution/policy guards and new source observations use the current typed terms; history follows its recorded version. Old requests/links cannot acquire new terms or fresh action authority. Unbound legacy history retains original context; unbound or stale links cannot initiate a fresh action after replacement. Committed customer/staff retries retain their exact receipts under current receipt authority. Status links keep their separate existing scope, expiry and revocation rules.

## Commit, replay and recovery

Reuse canonical staff idempotency storage; do not add a second command receipt system. Check current authority and actual dates after every introduced wait, including the final response storage, and drain new deferred completeness checks before that final check. Applied evidence is immutable; a fresh action cannot undo an executed change. Audit and the transactional outbox commit with the effect. No external message/payment/event mutation is performed by this command.

## Acceptance before activation

Require populated preservation and fresh migrations; unchanged initial behavior; genuine staff/customer/independent-approver/confirmer end-to-end API/browser flow; non-overlap/self-overlap, real target conflicts and required hold expiry; current/retained cancellation and capability behavior; exact once/replay/body conflict; role/source/date drift at observed waits; immediate/deferred failure and backend interruption rollback; lost reply after commit and retained recovery; original-history preservation; safe bilingual/mobile UI and late/scope cleanup. Report remaining limitations. Production installers, cross-host restore, real SMTP and acceptance VM/release remain separately owned Phase9 gates. This document alone activates nothing and grants no verification credit.

## Local implementation receipt —2026-12-06 (unpublished)

The authenticated apply route and bilingual final staff screen now use the canonical command cache, safe receipt projection and a post-response-storage authorization/date callback. Real native HTTP checks pass ordinary/self-overlapping moves, exact acknowledged/independently approved terms, real target holds/conversion, same-key and same-intent recovery, stale cancellation-request denial, version2 cancellation and preserved original history. A genuine late maintenance occupancy prevents apply; natural required-hold expiry behind an observed post-hold wait and natural confirmer expiry behind an observed final response-storage wait restore all original/commercial/cache/audit/outbox facts. Explicit response-storage failure also rolls back fully. Current cancellation approval and effect-source capture were adapted after these real tests exposed remaining original-only calls.

Chromium/Firefox pass customer acknowledgement, independent canonical approvals, explicit unchecked apply, lost-success response recovery, retained reload, Bosnian mobile dates and denied/late logout cleanup. Quick checks, documentation integrity,236 native-connected API tests without skips, and the isolated PostgreSQL18 historical-upgrade/full constraints/RLS/concurrency/auth-role runner pass. Working246 is applied only in disposable databases; published1–245 remain unchanged. Populated245-to246 preservation also passes1,337 old tenant/table digests,779 old routine security contracts, non-owning bodies, old table ACL/RLS/policies/triggers and ledger. Observed backend interruption after real holds and original-source date expiry at final response storage restore all original/commercial/cache/audit/outbox facts. Remaining pool/unit/source/contention, deferred-failure and external capability cases, organization-switch/neighboring browser regressions and exact-head/post-merge integration are still required. This receipt does not declare the full milestone, deployment or Phase9 complete.

Additional local receipt: actual initial-source pending external request/status and unused action link are retained across real replacement. Fresh use of the old action link is rejected; old status remains readable, new action/status observations bind version2, customer request retry stays exact and current cancellation preserves both old rejected and new effective status. Four legacy cancellation source/current/approval/history suites pass after their rollback-only corrupt-source simulations were updated for the new shape constraint and pending deferred checks. The private request-capability helper retains the original purpose/tenant/existence checks; a status credential cannot stand in for a request credential. This was caught by the legacy regression and corrected before publication. The latest disposable candidate also passes populated preservation and canonical isolated historical/full database regression, plus fulfillment, approval and publication in both browsers. Remaining ownership/contention/deferred-failure/lifecycle and final-screen organization-switch gates remain as recorded in project state.
