# ADR0068 — Reviewed duplication into a separate event draft

- Status: bounded implementation direction; local verification, integration pending.
- Date: 2026-12-13.
- Related: #104, OAC-13, AES-02/05/06, ADR0004/0007/0008.

## Complete supported journey

An authorized organizer chooses a source event, reviews its current identity and available session outlines, supplies the new title/code, dates and timezone, and explicitly confirms the copy choices. The result is a separate draft with new event/schedule/capability/session IDs. Staff can immediately open its sessions/settings and continue planning through existing commands. The source is unchanged, irrespective of its lifecycle.

The first supported choices are an explicit copy of the internal description and individually selected session titles/codes. Both default to off. Selected outlines become **unscheduled planned sessions** in the new timezone; no original timing or lifecycle is inherited. There is no implicit rescheduling. Unsupported legacy session code/title shapes remain unavailable for selection and require separate correction; they are never silently normalized. The new dates are mandatory and use the existing explicit local-time interpretation. This is a bounded safe-copy workflow, not a full template/preset designer or recurrence engine.

Guests, Registry links, invitation/RSVP/admission credentials, approvals, ownership/grants, booking/provider links, reservations, venue/source geometry, allocations, tasks, notes, custom fields, delivery jobs, published RSVP policies, capability enablement and operational history are not copied. The canonical new-event defaults remain empty/draft. No publish, send, booking or source update follows. These exclusions are shown before commit.

## Authority, consistency and recovery

Use the authenticated current staff session and an existing organization-scoped `event.manage` grant: event-only source authority cannot create a new event. Scope/actor checks precede private lookup. Recheck actual session, organization/account/membership and current grants after waits and before commit, including natural expiry. Navigation hints confer no authority and fail closed.

A versioned actor-bound fingerprint covers the current source details/schedule and session outlines. Parent-first locking and session locks keep review/commit coherent; changed source evidence requires a new review before any destination is created. The command reuses canonical event/session creation routines in one transaction with an audit receipt. Any validation, duplicate code, authority or late audit failure rolls back every new event/session/capability/audit row.

A tenant/actor-scoped creation nonce and canonical request hash retain a receipt in append-only audit evidence, protected by a unique partial index. Exact retries reauthorize and return the original new IDs, including after ordinary command-cache expiry while the receipt remains. A changed request cannot reuse that nonce. Receipt recovery never recreates sessions or modifies the source/destination. The receipt records the original created-as-draft fact, not the destination's current lifecycle.

The UI holds pending choices/key in memory for exact lost-reply recovery; it clears private state on cancellation, scope exit, denial or unmount and ignores late replies. It does not persist protected source data in browser storage. Valid long source codes and titles must wrap within the mobile review/session panels without widening the document. Source deletion/purge and retention policy remain separate owning work.

## Implementation and verification boundaries

Forward252 adds bounded command/read/receipt routines and a scoped audit index; no new permission, identity aggregate or original routine rewrite. Published SQL1–251 remains frozen. Source reviews support at most200 session outlines and a copy selects at most100: technical request bounds, not venue capacities or institutional policy. Oversized inputs are refused explicitly, never silently truncated.

Deliver the whole review → explicit copy → exact receipt → new draft/session editing journey in one reviewable slice. Verify tenant/event-only/session isolation, stale source and selected IDs, both copy choices, all exclusions, unchanged source history, duplicate/reused nonce, uncertain reply and command-cache expiry, observed lock/expiry races, complete rollback, populated251 preservation, real API and Chromium/Firefox including Bosnian mobile and denied/late cleanup. Exact-head and actual post-merge CI remain integration gates. No PAC activation, owner preview, production or complete AES acceptance follows.
