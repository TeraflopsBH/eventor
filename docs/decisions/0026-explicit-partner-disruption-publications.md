# ADR 0026 — Explicit source-owned partner disruption publications

- Status: accepted implementation boundary under #112; staged command/API extensions below, with staff controls and full cross-party acceptance remaining.
- Date: 2026-12-01.
- Related: ADR 0006/0022/0023/0024/0025, Blueprint B13-BOOK-04, OAC-17, CID-18 and OLA-08/10.

## Decision

Recording a provider notice is distinct from deliberately sharing it. Keep the private `booking_disruption_notices` table and its operational fields behind the existing tenant boundary. Do not widen its RLS for partners. Add immutable source-owned `booking_disruption_publications` containing only the allowlisted version-1 public snapshot and necessary source/booking/recipient/grant identifiers. Actual publisher attribution stays in private source audit, rather than a partner projection.

An independent exact-booking grant with the stable action `booking.disruption.read` and empty configuration authorizes future consumption of deliberately published public snapshots only. It does not authorize private source rows, event linking, commercial/guest data, email or event decisions. Migration 201's linking-only contract is unchanged. The new action is not a new global role permission, and no managed roles are expanded. Proposal requires both current organization collaboration management and organization/exact-booking management, with explicit recipient, purpose and finite validity or deliberate nullable expiry. Existing reviewed recipient acceptance, shared names and grant lifecycle remain authoritative.

Source publication also requires both authorities and an accepted/current exact grant with exactly this action/configuration. Lock the grant before finding/creating the publication, and derive the snapshot from the specified owned booking notice, never caller-provided JSON. One grant/source-notice tuple produces one immutable publication and audit. Replay rechecks source authorities and current grant validity; revocation blocks reuse without deleting historical publication. No event, reservation, RSVP, attendance or delivery effect follows.

## Staged implementation and verification

Migration 202 supplies source proposal/publication commands and a source-only forced-RLS table. Runtime receives only command execution, no raw SELECT or writes. Recipient access is deliberately absent from migration 202; the narrow command/policy extension is described under migrations 205–206 below. That work must require current recipient event authority and an active exact booking association, consume only explicitly published safe records under the separate accepted notice scope, and reuse the existing event-owned receipt. Historical copied receipts remain under event authority after source revocation. Acknowledgement remains receipt, not resolution. Do not broaden linking-only grants or couple independent scopes silently.

SQL regression covers dual authority, scope/party/validity, unaccepted and linking-only denial, safe snapshot canary, immutable history, retry identity and revocation. Independent runtime connections must produce one publication/audit under concurrency and deny raw recipient access. Full HTTP/UI, cross-party receipt copying, publication/revocation race matrix and external delivery are not completed by this foundation. No production acceptance claim.

## Source API extension — migrations 203–204

Dedicated commands propose `booking.disruption.read` at `POST /bookings/{bookingId}/disruption-sharing-grants` and deliberately publish an owned notice at `POST /bookings/{bookingId}/disruption-publications`. Linking proposals remain unchanged. Requests accept only fixed-scope identifiers, purpose and explicit validity; no caller snapshot/action/configuration is used. Shared generated OpenAPI types describe both requests and the safe immutable receipt.

Migration 203 extracts the existing source/notice/current-grant authorization into a runtime-executable guard, retaining the same grant lock and pinned security-definer boundary. Both publication and cached HTTP replies use it. Canonical UUIDs, trimmed purpose and UTC validity keep equivalent retries stable. Idempotency key conflicts reject changed meaning; even a different key returns the original publication, without another audit. Private no-store responses do not imply event receipt delivery or guest communications. Recipient consumption, staff UI and the cross-party copy/revocation matrix remain subsequent work.

Migration 204 corrects the inherited statement-start time comparison: after acquiring a contended grant row lock, publication/replay authorization checks wall-clock validity. A grant that expires while the command waits no longer permits publication. Published migrations 202/203 remain unchanged. A real runtime API regression holds the grant lock in an independent connection, observes the waiting command, lets the grant expire, then verifies denial and zero publication rows after release. This is source-side expiry coverage; it does not complete the recipient-copy race matrix.

## Recipient command foundation — migration 205

A narrow SELECT policy over the intentionally safe publication table permits schema-owner command execution for the accepted/effective exact notice scope and an active recipient-owned association. Application roles still cannot select or write this table directly; private source-notice RLS is unchanged. Scoped commands check the authenticated actor and current exact `event.manage` before selecting a publication, then lock the event, notice grant and exact active event/booking association. Grant validity is checked against the clock after its lock. No tenant-context switching, bypass privilege or source-record read is introduced.

`receive_partner_disruption` copies the immutable public snapshot into the existing event-owned receipt. The event/provider/source-notice uniqueness key, original grant provenance and existing receipt projection/acknowledgement are reused. An additional accepted grant for the same original notice cannot replace an existing receipt's provenance. Event locking serializes duplicate copies and association ending; grant locking serializes withdrawal. The link and notice permissions remain independent: a previously established association must remain active, but a linking-only grant never authorizes notice consumption. Existing link-grant withdrawal does not silently end the retained association or rewrite its history.

Every new copy and cached-copy guard requires current event authority, an active association and current notice authority. Already copied history remains readable/acknowledgeable with event authority after source withdrawal or association ending; acknowledgement remains unresolved receipt. No event/booking/RSVP/attendance decision or external delivery follows. The runtime connection regression covers exact event authority, actor mismatch, missing association, ten concurrent copies/one audit, private canary omission, original notice-grant provenance, withdrawal denial, historical read/ack retention and event-role removal. At the migration 205 command boundary, HTTP/UI and source-publication selection were subsequent work; migration 206 below adds HTTP/selection. Staff controls and the complete contended copy/revocation/expiry/link-ending matrix remain open.

## Recipient selection and API — migration 206

`list_event_partner_disruption_publications` requires current exact event management and returns only eligible safe snapshots for that event's active booking associations, with deliberately captured provider names (nullable for uncaptured legacy names). It reads neither private source records nor a directory. Independent publications of one source notice are deduplicated, and notices already copied into the selected event are excluded before pagination. Access is audited. Selection is advisory; copying rechecks current permissions, association and grant independently.

`GET /events/{eventId}/partner-disruption-publications` exposes this bounded private selection. `POST /events/{eventId}/partner-disruption-receipts` explicitly consumes one publication through the existing command/guard. UUID canonicalization and idempotency preserve stable replies; cached replies still require current event/association/notice authority. Cached creation retains its original response; event inbox reads supply current acknowledgement/resolution state. Responses are private/no-store. No acknowledgement, resolution, notification or event/booking decision is inferred. Staff preview/confirmation controls and the complete cross-party contention matrix remain subsequent work.

## Staff proposal scope choice

Settings Partner access distinguishes booking linking from public-notice sharing through two fixed proposal routes. The selected kind is captured with the immutable review/body/key and cannot change during a pending retry. Review text states what the partner may receive and that acceptance, deliberate source publication and event receipt creation are separate. Shared action labels are bilingual. This introduces no new authority or directory, and does not yet provide source-publication or recipient-copy staff controls.

## Core contention regression

Independent runtime transactions hold actual grant/event locks while a second command is observed waiting. Publication/withdrawal, receipt-copy/withdrawal and receipt-copy/association-ending are tested in both orders. Success preserves one immutable safe publication/receipt/audit; withdrawal or association ending first prevents partial receipt effects. A blocked copy rechecks wall-clock grant expiry after acquiring its lock. An uncommitted source publication is unavailable, and becomes consumable only after deliberate commit. Historical safe provenance survives subsequent withdrawal/ending. Test observers clear cached PostgreSQL activity snapshots before polling new backend connections; this instrumentation does not weaken application guards.

These are core lifecycle concurrency regressions, not completion of staff publication/copy controls, external delivery, all cross-module lifecycle scenarios or production acceptance.
