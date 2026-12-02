# ADR 0035 — Reviewed provider booking-notice email delivery

- Status: accepted bounded implementation clarification under #112; backend verified locally, integration under verification.
- Date: 2026-12-02.
- Related: ADR 0006/0026/0033/0034; Cancellation and Event Disruption Design v0.3 sections 3.3–3.4, 5.4, 8, 11 and 16; existing SMTP delivery/reconciliation contracts.

## Context

Recording a provider notice, publishing a safe partner snapshot, copying an event receipt and acknowledging it are already separate facts. Providers also need explicit correspondence to booking contacts, including organizers outside this deployment. The issued-offer email queue is bound to an active `offer_accept` capability and cannot truthfully represent a disruption notice. Receiving an informational notice does not grant cancellation, amendment, event or guest authority.

GHB-specific mandatory recipients, notification obligations, approved identities and commercial decisions remain unconfirmed. This slice must not silently select recipients, enable SMTP, infer contracting authority or turn a notice into a booking/event decision.

## Decision

Use the existing worker process, SMTP transport, encrypted contacts and tenant-owned versioned SMTP configuration. Add a distinct durable booking-notice delivery purpose, without new managed permissions, mandatory services, public action links or PAC activation. The worker needs no public guest/application URL for this plain informational message.

A currently authorized organization or exact-booking `booking.manage` member explicitly chooses one existing contact of that booking and a message language, reviews the exact destination, configured public sender identity and rendered public notice, then confirms queueing. Do not accept arbitrary email addresses, message bodies, SMTP settings or authoritative facts from the browser. This is an explicit selected-contact dispatch, not an automatic or mandatory recipient policy. Existing contact `authorized_actions` for external cancellation capabilities is not notice-recipient selection and must not be used to confer unrelated rights.

Authorize before lookup, after every relevant wait and before returning effects. A cohort advisory lock includes tenant, **booking**, notice and contact before source locks; contact/book/sender share locks stay compatible with worker claim. Capture an actor-bound material review fingerprint and preserve one body/key across uncertain HTTP replies. Cached creation replies require current booking authority and retain the original receipt; history describes current transport state separately. A stale review requires renewed review.

Capture immutable public source facts, booking/notice references, selected contact role/name/email ciphertext, locale, renderer version, exact SMTP revision, actor and time. Never copy operational summaries, organizer guest information or private resolution notes into the message. Preview and dispatch share a versioned plain-text renderer. Preserve renderer 1 rather than silently changing old reviewed messages; template changes require a successor version. Notice times use explicit UTC because a notice does not identify one canonical venue time zone; Bosnian text uses `DD.MM.YYYY HH:mm`, 24-hour time. Unknown affected dates remain unknown. SMTP hosts, authentication settings and credentials remain outside staff notice projections; only the configured public sender/reply identity is shown.

## Delivery, uncertainty and recovery

A delivery cohort is one booking notice and one named booking contact. Immutable numbered revisions retain explicit replacements of definitely failed predecessors. A partial unique constraint permits at most one queued, sending, uncertain or submitted cohort member; changing a command key must not create a second dispatch. A prior failure permits a newly reviewed revision, including an explicitly reviewed changed contact address or SMTP revision. It never rewrites the old destination, content or attempts.

Serialize each tenant-index refresh through commit before computing its pending minimum, so a concurrent completion cannot remove a new queue wake-up. The worker claims a durable job in a short tenant-scoped transaction and performs SMTP outside that transaction. A random attempt identifier is a typed active lease reference; completion requires the exact current attempt and an unexpired lease. Preserve append-only attempt/result history. Expired leases become uncertain and cannot cause an automatic resend. A late completion from an older attempt cannot complete another attempt or replacement.

Before dispatch, stop a queued job if SMTP is disabled, the configured head differs from its reviewed revision or the contact email ciphertext changed. Do not silently reroute or substitute credentials/content. Definite transient failures use the existing bounded transport convention of at most five attempts with backoff. A missing or post-submission SMTP phase cannot prove non-acceptance: retain uncertainty rather than automatically retrying a possible message. An explicit negative `DATA` response or known pre-submission failure can establish rejection. SMTP acceptance records submission; it does not prove inbox delivery, reading, acknowledgement or event resolution.

An operator resolves uncertainty only after a fresh review, with an explicit verified sent/not-sent outcome and required encrypted explanation. Append that reconciliation without replacing the worker's original uncertain evidence. Confirmed not-sent permits a separate newly reviewed replacement; confirmed sent prevents duplicate dispatch. Recording evidence does not itself send mail, acknowledge a notice, change a booking/event, accept commercial terms or settle money. Report the time submission was **recorded**, including an operator recording, without inventing an unknown actual receipt time.

## Privacy and history

Use forced tenant-owner RLS and typed booking/notice/contact/configuration/actor/attempt/replacement foreign keys. Runtime and worker have purpose-scoped commands, not raw table access. Worker discovery exposes only pending tenant IDs to the actual worker database role. Keep metadata history bounded separately from audited private contact/message/attempt/reconciliation detail. Contact and reconciliation explanations use existing authenticated encryption protocols; ordinary audit/idempotency responses contain no addresses, ciphertext, private explanation or SMTP settings. Protect immutable snapshots and append-only history even from owner-level mutation through normal table operations.

## Alternatives and limits

Reusing an invitation or offer-acceptance email would manufacture the wrong purpose and authority. Sending directly in the API transaction would couple booking history to SMTP failures and lose durable retry evidence. Automatic retries after unknown acceptance risk duplicates. Updating an old job's destination/configuration would erase the operator's original review. Separate purpose, immutable revisions and fenced attempts retain the existing modular monolith and delivery transport while making those distinctions explicit.

This enables no automatic GHB policy, SMS integration, guest campaign, external capability or effective commercial amendment. Those remain their owning work. Broader #112 and Phase 9 acceptance are not implied by this slice.

## Verification

Require scoped contact/notice/tenant isolation, private-field and SMTP projection tests, shared exact bilingual rendering, no write on preview, actor-bound stale reviews, exact uncertain HTTP retries and current-authority rejection after observed waits. Prove immutable failed/reconciled/replacement history, concurrent cohort serialization, exact attempt fencing, bounded definite retry, no automatic resend after unknown acceptance/lease expiry, disabled/changed sender and recipient blocking, and private audited reconciliation. Use fake SMTP transports only for local acceptance. Verify API, worker shutdown/metrics, fresh/full migrations and populated preservation before backend integration. Successive staff-control integration additionally requires keyboard/focus, Bosnian/mobile and late-reply/denial cleanup verification; those remain required before workflow acceptance. Real SMTP/production acceptance remains separate.
