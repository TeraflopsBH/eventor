# Ordinary operational issue source inventory — 2026-12-30

Read-only preparation for the existing #110/EPW-M3 gap during354 post-merge verification. This worktree starts from fully verified353bcd0b86cd467ef2313e0d70c3aff14e62b6fb80d, published280. It does not change354's tested checkout/artifacts, runtime, contracts, SQL, permissions or roadmap. No environment activation, test credit or final implementation decision follows.

Reconciled2026-12-31 onto fully verified357f48f8ada88f910aa48d029466e4fe82cd857a6fd after both CI/watch improvements and necessary corrections. The353 preparation context above is historical. Only this source inventory was carried forward; runtime authority/product decisions still require current evidence. Existing1–280 SQL remains frozen.

## Approved scope and ordering

The [coordinated approval](../implementation-design/v0.3/README.md#approved-coordinated-aes-epw-frs-hpg-and-rai-scope-and-source-integrity--2026-11-27) governs the original draft-status wording. [EPW-10](../implementation-design/v0.3/EVENT_PLANNING_PRODUCTION_AND_OPERATIONAL_WORKFLOWS_DESIGN_v1.0.md) calls for a lightweight ordinary issue with scoped severity, owner/status, safe summary, protected reason, action links, decisions and resolution receipt: triage → assign → propose → review → resolve/close, with attributed reopening. Closing an issue must never cancel a booking/event or alter allocation, resources, task actuals or customer agreement. This is not a safety/emergency or law-enforcement system.

EPW-M3 explicitly groups readiness with the issue board; verified278/279 readiness/external coordination and bounded280 publication approvals do not close that remaining obligation. EPW-M5 templates/series and M6 outputs retain their order and owning follow-ups. EPW-13 handover additionally references resource return/status, outstanding tasks, issue resolutions and pinned TDS exports; this is a reason to reconcile the ordinary issue gap, not to invent a new parallel handover/print engine or require unfinished TDS for a simple internal issue journey.

## Existing owning sources to reconcile

| Source actually inspected | Meaning to preserve |
|---|---|
| [Checklist271](../../database/migrations/000271_internal_event_checklist.sql) | Canonical event_responsibility_assignments, actual selected staff sessions, scoped task management and separately assigned performance. An issue owner/status must not silently grant task access or complete/reassign canonical work. |
| [Production cues275](../../database/migrations/000275_internal_production_cues.sql), [resources277](../../database/migrations/000277_reviewed_production_resources.sql) | Published plans and separate actuals/resource requirements remain owning facts. An issue may reference an authorized exact source; it cannot silently run those commands or hold/return equipment. |
| [Event disruption196](../../database/migrations/000196_event_disruption_inbox_commands.sql), [change review210](../../database/migrations/000210_event_change_review_foundation.sql), [completion212](../../database/migrations/000212_event_disruption_completion_evidence.sql) | Existing provider-notice receipts, event-change review and completion evidence already have canonical ownership. Ordinary issue resolution must not impersonate those decisions or infer provider acknowledgement/commercial settlement. Reuse supported authorized references rather than a duplicate disruption system. |
| [Approval280](../../database/migrations/000280_reviewed_production_publication_approvals.sql), [ADR0097](../decisions/0097-reviewed-production-publication-approvals.md) | Exact reviewed subject/policy/quorum and explicit owning publication are separate. An issue proposal/decision is not a production approval vote or execution receipt. |

A bounded literal search found no operational_issue, production_issue, event_issue or issue_resolution identifiers in current migrations/API/contracts. That does not prove general absence, effective ACLs or a safe new permission. Reconcile canonical responsibilities, disruption/change handlers and actual owned current280 authority before introducing new records or closing raw access. Preserve ADR0015 runtime and future ADR0025/R1–R9 activation boundaries.

## Candidate complete journey and remaining reconciliation

- Complete one internal ordinary issue journey with source review, explicit triage/ownership/proposal/review, resolution/reopening and retained original receipts/history. Preserve missing owning-action decisions as unresolved obligations; no automatic external mutation or approval.
- Resolve actual current actor/owner eligibility, selected-session/event scope, safe versus protected fields and distinct decision needs. Assignment confers no grant; proposed permission names are not runtime authority. Tenant severity labels, evidence/retention rules and real operational facts must not be invented from the example.
- Bind supported references to exact canonical revisions/digests with current authorization and clear changed-source handling. Refuse unsupported cross-party/private-data links; no arbitrary URL or opaque restricted-note exposure. Show minimal authorized impact and preserve historical meaning.
- Determine required migration/API/UI changes only after that inventory; published1–280 remains frozen. Require actual owned predecessor preservation, strict real HTTP, append-only audit/outbox and original recovery, scope/expiry/contention/final-cache rollback, realistic EN/BS browsers and all exact/post/durable-receipt gates.

Only source reading, this inventory and documentation integrity are performed here. No database, application test, service, PR, CI, new permission or product code is introduced. After354 is fully verified, reconcile this preparation with current source and choose the next complete workflow in the established roadmap; do not count this document as a delivered product capability.

## Current280 authority reconciliation —2026-12-31

An owned fresh280 synthetic fixture audit confirms coordinator qualification requires current scoped event.manage AND task.assign. task.perform alone qualifies several synthetic members but grants none of them access to the actual unassigned readiness workspace; explicit current source assignment remains necessary. Private qualification functions correctly reject direct runtime calls. The successful audit separately evaluated private qualification as owner and actual public workspace calls as runtime; its first denied-helper attempt is retained, not credited. The owned database was removed.

Current event.read/issue.* codes are absent. Legacy platform refresh selects every non-platform permission, so new issue codes would expand managed access. [ADR0098](../decisions/0098-internal-operational-issue-workflow.md) records the bounded existing-code/explicit-assignment approach, author-only encrypted context and configured event-local severity without invented labels. This resolves implementation direction, not delivered capability or full EPW-AC-20/vendor acceptance. No permission/provisioning change, PAC activation or retrospective test credit.
