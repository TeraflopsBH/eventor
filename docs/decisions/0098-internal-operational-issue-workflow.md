# ADR0098 — Internal ordinary operational issues

- Status: accepted bounded engineering direction under the owner's authorization to choose recommended approaches; complete internal workflow verified in PR358 with exact-head/actual post checks and a fresh durable receipt. Published SQL1–281 is frozen.
- Date:2026-12-31.
- Sources: approved EPW-10, EPW-M3, EPW-AC-20/21, #110 and its remaining #112/#106 owning links; ADR0003/0015/0025/0088/0095/0097. This does not activate PAC or close whole EPW-M3/#110.

## A complete bounded journey

Within Tasks → Issues, a coordinator records an ordinary issue, explicitly triages severity, assigns a currently qualified internal owner, receives a proposed resolution, separately reviews it, records the resolution, closes it and can reopen it through a new attributed cycle. Retain every immutable revision and exact original command receipt. A simple event needs no guest, seating, admission, timetable, booking or external service. A source may be the event itself or one existing canonical internal checklist task.

This is coordination history, not an owning approval or execution mechanism. No issue action completes/reassigns a task, changes an event/booking/reservation/allocation/plan, sends a message, purchases anything or records external acknowledgement/certification. Display the actual source and supported link; unsupported resource/booking/seating/provider commands remain separate. No arbitrary URL or generic automation/action adapter.

## Current authority, without new managed permission codes

An owned fresh280 inventory confirms existing `event.manage`, `task.assign` and `task.perform`; proposed `event.read`/`issue.*` are absent. Legacy ADR0015's provisioning adds every non-platform permission to tracked platform roles. Adding proposed sensitive issue codes would therefore expand managed access; do not add codes, change provisioning or infer ADR0025 activation.

Use the existing readiness/timetable coordination qualification: current actual selected session and active membership/user/organization, exact event-scoped `event.manage` AND `task.assign` (or existing organization scope). These coordinators create, configure event-local severity labels, triage, assign, refresh source, review, resolve, close and reopen. Organization management alone is insufficient. Current event authority does not confer access to other organizations or unrelated events.

An internal task performer can receive one task-linked issue only when explicitly selected as its owner, currently qualified for that exact canonical task under `task.perform`, and still the canonical task's internal performing member. This grants no role, event directory, other task/issue access or task command. They may read that safe issue/history and propose its resolution; only a coordinator reviews/resolves/closes. Helper qualification alone is insufficient: the inventory's unrelated performer qualifies for task.perform but cannot read the actual unassigned readiness workspace. Recheck identity, explicit issue ownership and canonical assignment together. Unlinked issues require a coordinator owner. Cross-party/vendor access is unsupported initially and blocked; EPW-AC-20 vendor delegation remains a follow-up, with the same safe/protected separation tested for internal assignees.

Coordinator ownership uses a dedicated qualification query for another member, not actor-context impersonation. Assignment grants no authority; expired/revoked/suspended or no-longer-assigned owners cannot read/propose merely because their name remains in history. A coordinator can explicitly reassign, preserving earlier attribution. Current resource-bound authority is checked before lookup, after waits/final effects and on receipt recovery; private helpers/tables remain unavailable directly to runtime/auth/worker roles.

## Safe and protected fields

Titles, summaries, proposals, review/transition reasons and resolution summaries are explicitly safe internal coordination text. Do not enter guest directories, tactical material, credentials, legal findings or restricted explanations there. They are never public guest fields, metrics or outbox payloads.

An optional protected context recorded on creation is encrypted at rest using the existing private-field mechanism and is immutable in this first workflow. Only its original author, still a currently qualified coordinator in the same selected workspace/event, may deliberately retrieve it. Role breadth, managed/platform status, assignment and review alone confer no access. Safe list/detail/history/receipts never include plaintext/ciphertext or a presence flag. Retrieval is separately audited and no-store; client context loss erases it, including late successful replies. Private correction/sharing, multiple authors and tenant-defined protected-reader purposes remain explicit follow-ups. Do not silently reuse guest-note permissions or broaden managed grants for this field.

## Severity and review

Do not seed fictional tenant severity labels, response deadlines or emergency procedures. Authorized coordinators may explicitly configure bounded event-local severity options with stable IDs, immutable versions and retirement. Issues pin exact reviewed ID/version/label; later correction/retirement does not rewrite history. Triage must explicitly review a selected current option or acknowledge remaining unclassified. Labels have no implied safety/legal certification, SLA, priority number or domain approval. Reusable organization-wide catalogues remain a follow-up.

Propose → review → resolve are distinct explicit commands. The first ordinary workflow does not invent mandatory independent approvers: a small team may use the same qualified coordinator in separately attributed steps. This never supplies or weakens independent review required by any owning booking/plan/change domain. Returning a proposal preserves its earlier version. A reviewed coordination conclusion is not permission to perform a referenced external change.

## Exact source and history

Pin an allowlisted safe source projection and fingerprint: event metadata/status/schedule revision, optionally the canonical task revision/assignment epoch/status/label/due time and current owner label. Exclude task evidence notes and unrelated sensitive facts. Changed source must be explicitly refreshed and the proposal reviewed again before resolution. Missing/unsupported source remains blocked for new decisions; no reconstruction of unavailable facts.

Every write requires the expected issue version and exact current authority. Reopening creates a new cycle, clears current assignment/proposal/review/resolution, and preserves old snapshots and receipts. Closing a recorded resolution does not retroactively revalidate or execute it; show changed-source status and its recorded baseline. Cancelled/archived events are read-only. Closed ordinary events can retain post-event coordination without reopening the event. Severity retirement leaves pinned historical selections intact.

## Verification and remaining scope

Require owned populated280→281 preservation, precise table/function/ACL inventory, direct-write denial, actor forgery/cross-tenant/event/assignment/managed-role isolation, safe/protected field separation, exact idempotency and stale-source refusal. Exercise actual-session HTTP/schema/cache and final-grant/session/source expiry, observed contention, audit/outbox/cache rollback and complete EN/BS Chromium/Firefox journeys, mobile/keyboard/form recovery and late-response erasure. Compare non-issue owning state before/after resolution/closure. Keep all existing252 CI steps, both browsers, current concrete-job inventory, exact-head and actual post-merge/tree/schema/frozen/durable-receipt gates.

Cross-party sharing, broader source/action adapters and impact previews, protected correction/sharing, organization-wide severity catalogues, evidence attachments/retention policy and related resource-return/handover/output workflows remain owning obligations. This bounded internal workflow must be usable end to end before another abstraction or partial review layer is added. Published SQL1–280 remains frozen; no preview, PAC, deployment, real SMTP or release acceptance.
