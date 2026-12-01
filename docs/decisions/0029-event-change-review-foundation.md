# ADR 0029 — Safe event-change review and authority after locking

- Status: accepted implementation clarification under #112.
- Date: 2026-12-01.
- Related: Blueprint B13-BOOK-04; Cancellation and Event Disruption Design v0.3 sections 9.3, 10 and 11; ADR 0004/0006/0027/0028.

## Context

Existing commands separately submit, approve/reject and execute organizer event changes. Staff review controls and disruption resolution need a bounded read side for those existing aggregates rather than a duplicate change system. Public review/evidence must remain separate from encrypted internal reasons, approval explanations, guest data and arbitrary venue/schedule JSON.

An observed real PostgreSQL regression also demonstrated that an exact-event permission could expire while submission waited for an event row lock, after its initial authorization check. The synthetic submission succeeded after expiry and was rolled back. Approval and execution use the same permission-before-event-lock pattern.

## Decision

Migration 210 replaces only the existing submit/decide/execute functions to recheck their unchanged owning permission after the event lock. Existing actor binding, action-specific permissions, request status, approval, expected event revision, original/effective schedule, guest lifecycle, notification and transaction rules remain. Public signatures and existing execution ACLs remain unchanged. Unknown-date postponement and effective original-schedule handling from 208 are retained. Current authority must hold after waiting, not merely before it.

Add private staff GETs for `/events/{eventId}/change-requests` and `/events/{eventId}/change-decisions`. Both require current exact `event.manage` before event lookup and again after an event share lock. Return at most 50 records with bounded offset, deterministic time/ID order and an audited read. This is organizer-owned review context, not a public guest projection or cross-organization grant.

Requests expose kind/status, pinned event revision, public reason code/message, submitted/resolved times and allowlisted replacement schedule facts. Permission/state hints indicate whether a current user may submit, approve or execute using the existing commands; hints never authorize mutation. Pending/approved/rejected replacement schedules are still proposals. Executed decision history exposes only immutable decision/request references, kind, public code/message, effective time and allowlisted original/replacement schedule references, UTC times and timezone. No internal ciphertext/plaintext, approval explanation, generic venue/schedule JSON, staff/member projection or guest data is returned. Private projection/hint helpers have no runtime execution grant.

Reading history or viewing action hints does not submit, approve, execute, send messages, resolve a disruption, alter a provider booking or activate a PAC permission. Event management does not grant cancellation/postponement action authority. Existing lower-level command permissions and API compatibility remain; the Events workspace's existing `event.manage` entry boundary is unchanged.

## Verification and remaining work

Cover exact event/actor/context scope, read-versus-action permission separation, private canaries, proposal-versus-executed distinction, current action hints, bounded history and unchanged effective event facts. Observe submission/approval/execution expiry behind a held event lock for both cancellation and postponement, and request/decision read expiry. Each denial must leave no partial request/approval/decision/effect; restored current authority must still succeed. Test real PostgreSQL API reads and revocation, existing command behavior and populated upgrade preservation.

This is the read/security foundation. Staff change review/confirmation, effect preview, evidence-linked terminal disruption resolution, stale/abandoned request recovery policy, confirmed-booking amendment and complete workflow/production acceptance remain owning follow-up work. No withdrawal or new rejection policy is invented here. No original migration or historical decision is rewritten.
