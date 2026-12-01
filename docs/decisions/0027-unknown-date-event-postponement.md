# ADR 0027 — Event postponement with replacement date unknown

- Status: accepted implementation clarification of approved Cancellation and Event Disruption Design v0.3 section 7 and Blueprint B13-BOOK-04.
- Date: 2026-12-01.
- Related: #112, ADR 0004/0005/0006/0022/0026.

## Context

The approved design supports postponement while the replacement date is unknown. Migration 030 and the API required a replacement for both postponement and rescheduling, excluding that workflow. The existing change request, approval, execution and immutable decision aggregates already own organizer schedule decisions. Choosing a disruption response is not execution of those decisions.

## Decision

Allow `postpone` with or without a complete replacement schedule. `reschedule` still requires a replacement; `cancel` forbids one. A null replacement records uncertainty explicitly and creates no invented schedule revision. Existing exact `event.postponement.manage`, authenticated actor binding, event revision checks, separate approval and serialized execution remain authoritative. API encryption and idempotent replay checks remain unchanged.

Migration 208 relaxes the request constraint and replaces the existing submit/execute and guest lifecycle/retirement functions, retaining their execution ACLs. It updates no historical rows, permissions or source migrations. Existing known-date requests and decisions stay valid. Execution records the effective original schedule through the existing helper, excluding rejected/unexecuted future proposals. A fresh install still passes historical migration 030; upgrading an already inconsistent pre-030 installation still requires that migration's reconciliation, not fabricated dates.

On execution, retain all schedule revisions, invitation issuance/delivery history and RSVP answers. Revoke earlier schedule credentials and suppress queued/failed ordinary invitation sends. Select the latest executed schedule decision including a null replacement: an older known replacement must not reopen RSVP or reminder sending after a later indefinite postponement. Block new invitation activity and ordinary sends until a separately reviewed reschedule establishes a replacement. Permit terminal delivery outcomes and suppression/revocation updates, preserving late delivery evidence. Do not manufacture guest responses or attendance.

The last concrete schedule remains historical context in existing projections; event status and the latest decision identify postponement. No provider booking, confirmed reservation, commercial term or settlement is changed. Organizer guest notification intent remains an explicit execution option and uses the existing campaign/outbox path; no successful delivery is inferred. Source grant withdrawal cannot erase event-owned receipt history.

## Verification and remaining work

SQL regression covers known-date postponement followed by indefinite postponement, no write on submission, immutable null-replacement decision, unchanged answer/schedule digests, exclusion of a rejected future proposal from the original schedule, old replacement credential revocation/send suppression, denied RSVP/resend, retained late delivery outcome and a separate later reschedule. Existing command scope, actor/revision, cancellation and known-date regression coverage remains. API regression verifies null replacement reaches the owning command; missing reschedule and unexpected cancellation replacements remain invalid.

This command foundation does not provide the future organizer change-review UI, disruption resolution evidence, provider booking amendment, general communications integration or production acceptance. These remain in their owning #112/roadmap work.
