# ADR 0028 — Reviewed organizer disruption response plans

- Status: accepted implementation clarification under #112.
- Date: 2026-12-01.
- Related: Blueprint B13-BOOK-04; Cancellation and Event Disruption Design v0.3 sections 5.4, 9.2–9.3 and 10; ADR 0004/0006/0022/0026/0027.

## Context

An organizer may acknowledge a provider notice, consider a response and separately execute an approved event or booking change. The existing event-owned receipt already has progress and resolution-kind fields, but no command to record an intended response. Treating the old `resolve` contract placeholder as an automatic cancellation/postponement or as evidence of completion would violate those boundaries. First acknowledgement must remain an independently attributed fact even when planning starts first.

## Decision

Reuse the receipt aggregate and its existing response kinds. Add an integer response-plan revision and append-only `event_disruption_response_plans` history recording the exact kind, revision, actor and time, plus the observed previous status/kind. A first new plan preserves a legacy projection without inventing a legacy action, actor or time. A reviewed command requires the expected revision, appends one record/audit and sets progress to `in_progress`. Selecting `unresolved` records that the response remains undecided; it never clears history or marks the disruption complete. Terminal receipts cannot be reopened by this command. Each deliberate new command creates a revision, including a repeated kind; a retry of the same HTTP command retains its original response/body/key.

Use explicitly event-scoped `/events/{eventId}/disruption-notices/{noticeId}/response-plans` commands/history. Check existing current exact `event.manage` and actor context before receipt lookup and on cached retries. Lock the receipt and recheck event authority after waiting, including role expiry, before writing or returning history. History is bounded to 50 entries, newest revision first, and contains the current safe receipt projection plus kinds/revisions/times. Actor attribution remains in the private history/audit records; no member directory is added. Forced owner-tenant RLS, tenant/event-qualified FKs, no raw runtime/auth/worker table privileges and an append-only owner-level mutation guard preserve isolation.

Recording a plan never acknowledges, resolves, approves or executes an event change, provider booking amendment, reservation release, notification, RSVP or attendance action. Current source grant/association authority is unnecessary for intentionally copied historical event-owned facts; losing current event authority denies history, planning and cached replies. Source private data and existing encrypted resolution notes remain absent from safe projections. This slice records the intended kind; explanatory notes and terminal evidence are not inferred or silently migrated.

Explicit acknowledgement fills the first actor/time if absent, including after planning starts, and preserves any advanced progress/kind and plan revision. Repeated acknowledgement never replaces the original attribution. Permission is checked again after the receipt lock. This extends ADR 0022's advanced-state retry behavior without treating acknowledgement as resolution.

The staff control loads authorized history explicitly, captures the event, public notice, intended kind, reviewed revision and stable request key, and requires confirmation. Reviewing creates no plan or acknowledgement. Uncertain replies retain that exact review/body/key and prevent editing until the result is known. Stale reviews require reload; authority denial clears protected parent data. Ignore late replies after teardown. English/Bosnian text, review focus, escaped public text and mobile containment apply.

## Migration and verification

Forward migration 209 preserves existing receipt rows/history, initializing only the new revision to zero. It does not manufacture legacy plans, alter first acknowledgements, change existing source scopes or activate PAC permissions. Existing function ACLs remain on replacements; new functions have narrow runtime execution only.

Verify exact event/actor/tenant authorization, stale revisions without partial history/audit, immutable history and first acknowledgement, bounded pagination, source withdrawal/link-ending retention, unchanged event/booking facts, stable HTTP retries with current authorization, competing plans, acknowledgement/plan lock order and post-lock role expiry. Test the reviewed staff flow and failures in Chromium/Firefox. Actual terminal resolution must reference reviewed owning evidence; relocation/confirmed-booking amendment, organizer event-change review controls and broader workflow/production acceptance remain subsequent #112 work. The historical `resolve` placeholder is not activated by this ADR.
