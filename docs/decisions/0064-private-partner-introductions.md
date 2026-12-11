# ADR0064 — Private partner introductions for booking collaboration

- Status: bounded engineering implementation, local verification in progress; integration pending. This record alone activates no operation, schema or grant.
- Date:2026-12-06.
- Related: #104/#112, ADR0006/0023/0024, OAC-17, UX navigation and OLA07/08/10.

## Problem and complete workflow

The existing booking-link and disruption-sharing proposal commands and bilingual staff controls require the recipient's organization UUID. They already enforce independent recipient acceptance of the exact scope/actions/projection. Replacing those aggregates or introducing a global organization directory would weaken existing boundaries.

An authorized recipient explicitly shares a private introduction link for its organization. A provider opens that link while signed in, selects its managed booking, reviews the captured recipient identity and intended grant, and explicitly creates the existing canonical proposal. The recipient separately reviews and accepts that grant before any booking link or disruption projection becomes available. The introduction supplies identity only: it is neither a grant nor acceptance, membership, booking/event change or source-data authority.

Deliver issuance/recovery/revocation, provider preparation/proposal, both staff experiences and a genuine synthetic journey together. Do not integrate another partial review foundation or a parallel grant implementation. Keep the old programmatic UUID-based proposal contracts compatible.

## Authority and minimal sharing

Issuance, own-organization listing and revocation use current organization-scoped `collaboration.manage`, the existing authority that deliberately shares the organization's name during grant creation. Recovering a link also requires its original issuing actor and current authority. Ordinary membership, organization administration and Registry/event access do not imply this permission. Provider resolution/proposal additionally requires the existing `assert_booking_collaboration_proposal_permission` boundary: current collaboration management and `booking.manage` for that exact booking.

Capture only the issuing organization's deliberately shared name, stable identity, issuing actor and introduction validity/provenance. Mark the name as captured at issuance, not an unverified live directory result. Exclude contacts, members, source bookings/prices, Registry, event guests and operational notes. A reference may prepare either already-supported booking-link or disruption-sharing proposal; the existing exact grant review/acceptance supplies authority for each purpose independently.

The issuer selects an explicit finite expiry; no institutional expiry policy or indefinite credential is invented. An explicit revocation preserves its first recorded time. Expiry/revocation blocks new identity resolution and proposals, while historical proposal evidence remains. Ending an introduction does not revoke a separately proposed/accepted grant; use its existing lifecycle command. Later name edits do not rewrite captured introduction or grant names.

## Credential and lookup boundary

Use a purpose-separated opaque credential derived with the existing configured capability key and private immutable issuance nonce/context. Persist only its SHA-256 hash and non-secret derivation material; never persist raw links in stored idempotency responses, audit, logs or history. Reuse the existing issuance/recovery pattern, with current issuer authorization before re-derivation and expected-hash verification. No additional mandatory service or secret configuration is introduced.

Own-organization records and proposal provenance require forced tenant RLS, private tables and narrowly scoped commands. A private exact-hash lookup may contain only the explicitly shared immutable identity projection and validity/revocation, following the existing private capability-index pattern. Revoke all direct application/auth/worker/PUBLIC access. A provider resolver authorizes its own actor/booking first and reads only the one presented introduction; it must never switch into the recipient's tenant context or query recipient source records. No search, prefix lookup, organization directory, new platform inheritance, managed permission provisioning or PAC activation is authorized.

The resolver's exact context fingerprint binds the introduction meaning, provider/actor, booking, grant kind, purpose and validity selected for the proposal. It is concurrency evidence, never a credential or authority. Submission rechecks both credential and fingerprint and delegates to the unchanged owning grant command. Preserve a private introduction/proposal provenance reference without copying credentials or source data. Do not store a second business approval or grant ledger.

## Transactions and recovery

Serialize proposal use against introduction revocation; revoke-first refuses fresh use and proposal-first retains its authentic proposal. Recheck current actor authority and introduction expiry after relevant waits and final response storage. Failure restores grant/provenance/audit/outbox/cache data atomically. Keep the existing command idempotency key and exact body across uncertain responses. Retained committed proposal receipts require current receipt authority; later introduction expiry/revocation must not turn recovery into a new proposal or undo the grant.

Link issuance recovery returns the same credential under current original-issuer authority and current link validity. The retained organization/issuer/command nonce is unique independently of cache retention or the signing key; changed expiry or hash context fails closed instead of creating another introduction. History remains available under current organization collaboration management without returning credentials. Key rotation must fail closed on expected-hash mismatch rather than return a different link for a retained record.

## Staff flow, failure and accessibility

Use a copyable private link, avoiding typed UUIDs or codes. Capture and clear the credential fragment before other requests; require the normal staff session and CSRF-protected operations. Keep credentials only in the active flow, with no persistent browser preference/storage. Preserve the intended flow across explicit workspace switching through the existing reload/navigation boundary, clear old scoped data and re-review in the new context. Logout, denial and late replies cannot restore prior private data or start old follow-up reads.

Show captured recipient name/time, selected booking, fixed allowed actions, purpose, grant validity and the separate acceptance requirement before explicit proposal. Keep retry input/key frozen; a stale review requires fresh review. Issuance/revocation have explicit confirmation and announced results. Provide keyboard/focus handling, safe expired/revoked errors, Bosnian dates and mobile containment. Introduction alone never sends email, grants access or changes a booking/event.

## Required verification and limits

Before activation, verify fresh/populated forward migration and unchanged old security/contract facts; private table/index ACLs and forced tenant isolation; exact token purpose and wrong/expired/revoked/self/cross-context inputs; current issuer/provider rights after waits; preserved captured names; atomic revocation/proposal ordering, response-storage/deferred rollback and idempotent recovery. Exercise real HTTP and Chromium/Firefox issuance/recovery, opening a private introduction, both canonical proposal kinds, exact recipient acceptance, scoped event link/notice use, revocation and retained history, lost replies, workspace/logout/denied/late cleanup and Bosnian mobile rendering. Use existing suites/fixtures rather than a competing acceptance framework.

Local SQL/API and bilingual staff implementation is present in the working branch. Fresh PostgreSQL18/historical upgrades, populated246 preservation, semantic ACL/RLS checks, native runtime final-storage expiry/rollback/serialization/recovery, and initial Chromium/Firefox cookie/CSRF issuance/proposal/acceptance flows passed. Both engines also passed genuine workspace switching, late preview/recovery response cleanup, missing CSRF rejection and explicit introduction revocation preserving accepted grants. Native API exercised both grant kinds through independent acceptance, event linking, public publication and event receipt. The existing workspace regression also passed after searching fixture members rather than assuming their page. [PR307](https://github.com/TeraflopsBH/eventor/pull/307) awaits final exact-head/post-merge integration. SQL1–247 is published and frozen. Forward248 binds issuance to its retained actor/nonce independently of hash/cache retention, after a regression reproduced rotated-key issuance returning a new link after cache expiry on247. Native regression now rejects rotated/changed-expiry replay and recovers the original exact context. API/schema/types/tests remain aligned. This remains the existing #104/#112 roadmap, not a new track. PAC migration/activation, actual SMTP, installers, complete OLA and Phase9 acceptance retain their separate gates.
