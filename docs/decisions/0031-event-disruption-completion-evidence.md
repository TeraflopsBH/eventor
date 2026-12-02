# ADR 0031 — Explicit event response completion with executed evidence

- Status: accepted implementation clarification under #112.
- Date: 2026-12-02.
- Related: ADR 0006/0022/0028–0030; Cancellation and Event Disruption Design v0.3 sections 9.2–9.4, 10–12; OLA-07/08.

## Context

Copied provider notices, first acknowledgement, intended responses and executed event changes are separate facts. The original `resolve` contract is a proposed command concept, not an implemented permission to cancel an event or treat an intention as completion. Actual organizer decisions already exist and must not be duplicated by an inbox workflow.

## Decision

Migration 212 adds append-only `event_disruption_completion_evidence`. Typed tenant/event/receipt and tenant/event/decision foreign keys require the same owning event. A validating trigger requires that the referenced decision's source request is executed. The record retains the prior response status/kind, optional exact recorded plan revision, selected decision, resulting kind, actor/time and reviewed fingerprint. A nullable plan reference represents no prior plan; no plan row, actor or time is fabricated. Existing historical terminal receipts retain their status/attribution and have no invented evidence.

The result derives from the actual decision: `cancelled` maps to `cancel_event`; `postponed` or `rescheduled` maps to `postpone`. This completes the specifically reviewed organizer response, not every venue, service, readiness or communication obligation. An unknown-date postponement is an actual executed response, not evidence of a replacement venue/date. Relocation and provider amendments require their owning effective evidence and are not inferred from a generic plan or venue JSON.

Current exact `event.manage` authorizes reading event-owned response evidence and recording its completion. It does not grant event-change execution or provider booking authority. Check permission and actor context before receipt lookup, after receipt-then-event locking and on cached HTTP retries. Deliberate historical receipt access remains available after source-link/grant ending under current event authority. No source provider private read or tenant switch is introduced.

Offer at most 50 executed same-event decisions, with safe public facts/schedules and actor-bound fingerprints over the reviewed receipt, current event and selected immutable decision. The private snapshot/hash helper is not executable by runtime roles. A completion command requires that fingerprint and the reviewed plan revision, rechecks current facts under locks and appends one proof/audit before updating the receipt's terminal projection. Stale plans, acknowledgement or event context require a fresh review. Competing commands serialize on the receipt; duplicate new commands cannot create a second proof. Once a proof exists, the corresponding terminal kind, actor/time and reviewed plan revision cannot be rewritten.

An earlier plan may differ from the actual executed outcome. Explicit review shows both and retains the earlier history; it does not overwrite the plan or create a new intention merely to make it match. A prior plan is not a mandatory precursor to recording an already executed response. The responsible operator selects the appropriate historical decision and sees its time, notice receipt time and current event state. No automatic causal relationship or unapproved temporal cutoff is inferred from those timestamps.

First acknowledgement remains independent and may be recorded after completion without changing its proof or progress. Completion never acknowledges implicitly, executes another event change, releases reservations, settles/amends a provider booking, sends messages or changes RSVP/attendance. The old generic `resolve` placeholder remains inactive; new commands are explicitly event/receipt scoped at `completion-evidence`.

The staff control separates selection, review and commit. It escapes public text, captures the exact body/key, freezes uncertain retries, requires re-review after stale context, clears protected parent/child data on denial and ignores late replies after teardown/scope changes. Review heading focus, edit-to-selector focus and mobile/Bosnian formatting apply. History exposes no internal reasons, resolution notes, generic venue JSON, member directory or guest data.

## Alternatives and consequences

Inferring completion from a plan or acknowledgement would claim an unexecuted outcome. Executing the event change inside resolution would duplicate its owning approval/authority boundary. Requiring a matching prior intention would obscure legitimate changes of approach. Instead, explicit reviewed evidence preserves both the earlier intention and actual result, at the cost of a separate confirmation and a fresh review when context changes.

## Migration and verification

Forced tenant RLS, no raw runtime/auth/worker table access, typed references and append-only guards protect evidence. Migration adds no permission/preset/PAC grant and backfills no historical proof. Existing immutable decisions, receipt provenance, plans, acknowledgements and legacy terminal rows remain.

Verify proposed/approved-versus-executed selection, wrong-event/actor/tenant scope, safe projections, no invented plan/acknowledgement, stale review without partial proof, competing completion/plan/acknowledgement, role expiry behind receipt and event locks, cached terminal retry/revocation, fresh and populated migrations and reviewed browser failures. Broader booking amendments, notification delivery, complete #112 lifecycle and Phase 9 production acceptance remain open.
