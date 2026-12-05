# ADR 0059 — Retained amendment approval evidence

- Status: bounded private read direction under #112; local populated/fresh verification passed, all five296 exact-head/post-merge checks and tested/merged tree equality passed; no runtime activation or fulfillment credit.
- Date:2026-12-05.
- Related: ADR0046/0047/0056–0058; commercial workflow sections5–6.

## Decision

Reuse canonical `booking_offer_approval_decisions` and the immutable offer revision's pinned policy/requirements. The existing approval owner already enforces organization approval authority, latest issued/accepted revision, policy rule counts, unique actor/rule decisions, separation of duties and post-wait current authority. A published amendment issue is unique for its exact offer revision, immutable and committed with issuance. Do not create a second approval ledger or infer approval authority from contact role/customer agreement.

Add a deliberately private retained-evidence reader for an exact published issue. Preserve the existing commercial read audience: current organization booking management, approval or confirmation, without draft permissions. Resolve the private binding after authorization, lock original booking before request/proposal draft/offer/revision and check current authority after waits and the read audit. Return exact original/proposed customer-safe terms, immutable source/request/revision identity, pinned policy/requirements, canonical approval decision IDs and bounded existing staff approval history. No contacts, credentials, mutable draft answers or unrelated issue directory.

The result is explicitly historical evidence, including an exact stable evidence fingerprint, current-revision indication and evaluated counts against the pinned requirements. Readability survives source/contact/deadline changes and successors. A satisfied pinned requirement is not permission to confirm an amendment: customer agreement, current/retained source eligibility, replacement reservations, rollback/recovery and explicit human fulfillment remain separate owning gates. No claim about post-agreement contact changes or quote-expiry fulfillment policy is introduced by reading history.

Older private issues remain closed to this customer-publication evidence adapter. No automatic backfill, approval decision, policy change, source-head transition, reservation, SMTP, permission definition or execution grant is introduced. Existing canonical writers/readers and published1–241 stay unchanged.

## Verification required

Compare all old data, ledger, functions and security on a new241 donor clone; run fresh migration checks. Prove pinned identity/requirements/counts/history and creator separation through the existing canonical command, independent approval-only read without draft authority, changed policy publication not rewriting evidence, changed source/contact/deadline and successor retained reads, private issue/unknown/foreign denial and exact private ACLs. Observe actual reader-authority expiry after owning/audit waits with no partial audit. Verify no public/contact/raw-draft fields and no original booking, customer or reservation mutation. Record actual receipts separately; no future fulfillment or release acceptance follows.


Local verification: populated241 clone preserved1,310 old-data/ledger/function/security comparison lines. Fresh historical/full/core/review/authority/runtime-conversion and private-reader suites passed. Six observed booking/request/draft/offer/revision/audit authority waits reject natural grant expiry without partial audit. Actual canonical approvals preserve creator separation and exact counts, while approval-only readers need no draft authority. Changed policy publication, customer agreement, source/contact metadata, a permitted successor and natural source/capability expiry preserve the exact historical fingerprint. Private issues with canonical decisions remain closed; unknown/foreign scope and runtime/auth/worker/PUBLIC execution are denied. Quick/docs checks and63-owner inventory pass. These are controlled private-reader checks, not active API/browser or fulfillment acceptance.
