# ADR 0044 — Booking date-amendment draft preparation

- Status: accepted bounded #112 API/database foundation; local verification passed, integration pending. Staff workflow and effective amendment remain open.
- Date: 2026-12-03.
- Related: ADR0033/0036–0043; commercial workflow sections2–7; cancellation/disruption section7.2.

## Context

Reviewed date-change intake preserves original reservations and source identity. Fulfillment needs a separately reviewed commercial proposal without editing the confirmed draft, issuing another ordinary booking or treating intake as customer acceptance. Existing draft/offer/revision/approval aggregates remain canonical.

## Bounded decision

Create a new ordinary-format commercial draft with an explicit private amendment-preparation binding to the existing booking, immutable date request, matching supported initial source, original draft revision and prepared first revision. One preparation per date request avoids duplicate proposal aggregates; revisions remain the way to refine a proposal. An abandoned preparation is retained, not silently repurposed. New alternatives require new reviewed intake.

Preparation requires both existing booking management and existing organization-scoped draft management. A booking-scoped grant cannot impersonate organization draft authority. Preview and creation check permissions before lookup, after relevant waits and before return; committed retries require the same current action authority without becoming new preparation. No permission definition, platform grant or global directory is added.

Use a fresh source/availability review and actor-bound fingerprint. Only supported initial-source and structured original-draft lineage is admitted. Missing/ambiguous legacy dates, unsupported encrypted answers, changed source material, unsupported line structure or changed capacities require explicit source review, not guessed data. Preserve original form revision, resource identifiers, requested quantities and labels. Shift only the canonical requested window and structured space intervals by the reviewed uniform delta. Copy planned configuration, never approval/delivery facts, prices or settlements. Do not copy the encrypted intake explanation into a different purpose.

The API decrypts supported original draft answers under their existing organization/contact-kind encryption context, updates canonical requested-window fields, validates bounds and re-encrypts a new snapshot. It does not reuse ciphertext with stale embedded dates, expose it in preview or invent answers. SQL independently validates source/review identity and typed planned-line copies. Original inquiries, answers, drafts, offers, decisions, snapshots, reservations and source heads remain unchanged.

The preparation binding is append-only and forces owner tenant RLS with no raw application/authentication/worker access. Its timestamps describe preparation, not original customer review or agreement. Typed foreign keys and guards reject another booking's request/source, an original or already-commercialized draft, and an unrelated prepared revision.

Until the reviewed amendment delivery/acceptance/fulfillment adapters exist, purpose guards reject public offer credentials and ordinary new-booking confirmation for an amendment draft. Internal proposal review/pricing may reuse existing commands; these guards do not claim a customer offer was sent, accepted or made effective. New guard waits must retain current authority in the existing ordinary offer issuer. Existing initial booking and offer behavior stays unchanged for valid authority.

## Remaining activation and verification

No amended commercial kind/head, contractual approval policy, customer acceptance, hold conversion, reservation release/replacement, event change, notification or settlement is activated. Exact customer and pinned approval evidence, amendment public context/delivery, current and retained source adapters for the new kind, overlap/capacity serialization, rollback/recovery and explicit human fulfillment remain required. No GHB fee, contracting authority, recipient or no-hold policy is inferred.

Verify genuine reviewed intake to proposal with exact original preservation and correctly re-encrypted shifted canonical answers; private typed provenance/immutability; source/availability/reason/actor validation; missing or stale legacy handling; no second ordinary booking or public amendment credential; current authority after every added wait and on retries; and unchanged ordinary workflows. Run meaningful SQL/API and staff workflow coverage, populated/fresh/historical migration checks, application/contracts/browser regressions and exact-head/post-merge integration before acceptance. A saved proposal is not an effective amendment.

## Local foundation verification

A genuine confirmed commercial fixture with supported encrypted answers and recorded original dates produces a separate canonical proposal through reviewed intake. Tests compare original booking/draft/revision/snapshot/source/head and space/resource reservation rows; decrypt the prepared answers to verify shifted canonical dates and unchanged other answers; and reject stale review, invalid reason, duplicate preparation and absent independent draft authority. Private table ACLs and append-only provenance remain enforced. Canonical pricing succeeds, while actual public issuer, direct public capability insertion and ordinary new-booking insertion reach the explicit amendment-purpose denial.

Real PostgreSQL-backed API tests verify source-free preview, genuine encrypted intake/proposal, competing commands201/409, retained proposal context, exact idempotent receipt and denied cached receipt after grant revocation. Six observed natural-expiry waits cover context/receipt behind booking/preparation reads and ordinary issuer authority/validity behind the new purpose lookup. Failed issuance rolls back credential/state; restored valid ordinary authority succeeds. An explicit deadline check after the new lookup prevents an expired issued-at constraint from replacing the intended expiry rejection.

Populated224→225 preserves all1,099 snapshot lines (182 prior scoped tables across six tenants, five global tables, prior ledger/non-owning routine bodies and all old signatures/security/ACLs). Fresh PostgreSQL18.6 historical/full migration, RLS, authentication and commercial checks passed; the final deadline-ordering revision passed again in a new clone/fresh database. Existing Chromium/Firefox public cancellation regressions passed. Full application checks passed199 API tests with two optional skips and60 staff tests/build; focused API tests cover authenticated re-encryption, explicit projection, committed replay/current authority and unsupported inputs. Earlier failed probes retained their logs: two source-column assumptions were corrected before publication; a test expiry timestamp violated an existing creation bound; a missing test tenant context read no deadline; globally reused synthetic token hashes collided; and the observed issued-at deadline ordering led to the explicit final SQL correction. None is counted as a pass.

This slice exposes the typed staff API/client foundation. It adds no staff screen or advertised complete amendment workflow. Staff capabilities/navigation, explicit review/retry controls and reuse of the canonical editor/pricing follow next, without inventing inquiry links or another draft aggregate. Customer delivery, pinned approval/acceptance, atomic reservation replacement and final integrated/browser/host acceptance remain separate gates.
