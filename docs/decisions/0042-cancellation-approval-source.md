# ADR 0042 — Cancellation approval source compatibility

- Status: accepted bounded #112 implementation clarification; local verification passed, integration pending.
- Date: 2026-12-03.
- Related: ADR0038–0041; amendment runtime audit; B13-BOOK-04.

## Context

Current cancellation terms reject unsupported commercial sources, while pending-request approval still follows its original request-only path. Before any future mutable head, a new approval must not silently adopt replacement terms or relabel an insertion observation as customer consent.

## Bounded decision

Only the `approved` decision path acquires the supported booking/head/version/snapshot share locks before taking the existing request update lock. This matches execution's booking-before-request order and avoids a request/booking lock cycle. Recheck the unchanged kind-specific permission after source waits. Once the existing request/status checks pass, a private source assertion verifies any recorded observation against the supported current initial source and exact original booking/snapshot/offer lineage. A mismatch requires fresh review and does not create a decision.

Unknown or inconsistent recorded current sources are rejected by ADR0041. Missing historical request-source facts retain the existing initial-only legacy approval behavior without manufacturing source identity, review or consent. A recorded observation with missing or mismatched original evidence is not accepted. Missing head metadata may retain a compatible recorded initial observation, but cannot admit another source kind/version.

Reject and return-for-changes keep their original path. Committed historical decision/idempotency receipts remain subject to their existing current-authority checks, independently of new approval eligibility. Preserve signatures, permissions, lifecycle, original timestamps, audit/result shapes and all remaining business code. No table, grant, head mutation, amendment or notification is introduced.

## Remaining gates and verification

This guard is not proof of customer approval or support for an amended agreement. Historical projections, old credentials, exact new customer/approval evidence, date adapters and atomic replacement/recovery still require their owning work before source/head activation.

Prove normal observed and legacy unbound initial approvals retain their behavior and provenance; incompatible observed/current sources deny without decisions; rejection/return and historical receipts remain independent. Exercise unknown source and missing legacy cases, private tenant scope, actual API/cache/revocation, natural expiry after every new wait and concurrent approval/execution ordering. Preserve populated old data/ledger/non-owning bodies and all routine security/ACLs; mechanically restrict the existing decision-body changes to the approval guard/order and unchanged authority rechecks. Run fresh/historical/application/browser checks and exact-head/post-merge integration before acceptance.


## Local verification receipt

Rollback compilation and actual populated222-to223 migration preserved all original data, ledger, non-owning routine bodies and old routine signatures/security/ACLs (1,099 comparison lines across182 scoped tables/six tenants and five global tables). Mechanical comparison leaves the original decision body exact after removing only approval source/order checks and unchanged permission rechecks.

Owning SQL and real API tests passed observed/unbound/missing-head initial behavior without metadata invention, stale/unknown denial before decisions, independent rejection/return/receipt authority, private tenant/helper scope, approval/execution lock ordering, exact cached retry/revocation and two competing approvals producing one decision. The API replay callback is not a precheck for fresh commands; its code and SQL authorizer remain unchanged. The initial lock-order concern was resolved by inspecting that orchestration and passing the actual race, not by changing unrelated authorization behavior.

All63 observed natural-deadline cases passed when the shared-database suites ran sequentially, as CI already does. An earlier parallel local run failed to observe one capability blocker while suites shared a table-wide test lock; its isolated rerun passed without changing assertions or deadlines. Fresh PostgreSQL18.6 historical/full/RLS/auth/review/runtime confirmation/commercial/date/approval/adapter checks, full application/OpenAPI/docs and Chromium/Firefox public cancellation passed. Exact-head/post-merge integration remains required. No amendment/head/grant or production acceptance is enabled.
