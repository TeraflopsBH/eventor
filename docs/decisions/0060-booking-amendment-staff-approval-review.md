# ADR 0060 — Authenticated amendment approval review

- Status: bounded integration direction under #112; local populated/fresh/API/browser verification passed; integration pending, no effective replacement or release credit.
- Date:2026-12-05.
- Related: ADR0046/0047/0058/0059; commercial workflow sections5–6.

## Decision

Expose a narrow authenticated review adapter for an exact known amendment offer and optional retained published issue. Reuse private242's pinned canonical evidence and the existing organization commercial read audience (booking management, approval or confirmation), without requiring draft permissions or adding a directory. Keep the private engine/table boundaries intact; grant only the reviewed wrapper to the API role. Strictly allowlist the staff projection and exclude contact/credential/raw-answer data.

Provide an authenticated internal review link with stable offer/issue IDs, distinct from the public customer link. The existing staff session, email login and explicit membership switching govern access. Session restore, scope changes, permission denial and late responses must clear protected view state. Organization changes retain this canonical internal link through the existing full reload; ordinary workspace switching keeps its default destination. An internal link grants no authority by itself.

Use the existing canonical approval command and idempotency receipt authorizer. Server-derived per-rule availability reflects current approval authority, exact latest issued/accepted revision, existing actor decision, counts, blocking decisions and creator separation; the command independently rechecks all owning rules. Later canonical approval changes must review action-hint and DTO parity. Preserve complete pending request/key across an uncertain reply and prevent a conflicting new action until resolved. Show original/proposed terms, the pinned policy requirements and canonical decisions in English/Bosnian. Explicitly distinguish approval from effective replacement.

Retained evidence remains readable after successor/source/contact/deadline changes, with actions unavailable for a historical revision. Do not invent a new approval ledger, rule, fee, managed permission, source/head transition, reservation operation or post-agreement fulfillment policy. Private issues remain closed. Customer agreement, current/retained source eligibility, physical replacement/rollback/recovery and explicit human fulfillment remain separate gates.

## Verification required

Preserve all existing data/ledger/routines/security on populated and fresh upgrades. Verify exact wrapper ACLs, strict safe DTO/OpenAPI types, current authority after added waits/audit and no new private-engine/table grants. Exercise actual authenticated approval-only access without draft requests, creator separation, manager read-only view, pinned rules/counts, all canonical decisions and exact lost-reply retries. Cover private/foreign/unknown issues, stale/mismatched revision, role loss, organization switch, late cleanup, bilingual/mobile dates and ordinary approval regression. Record actual results before claiming activation or acceptance; no owner preview or release acceptance follows.


Local evidence: populated242 preservation matches1,313 comparison lines, including old data/ledger/function bodies/security plus table ACL/RLS/policies/triggers. Fresh historical/full/core/review/authority/runtime conversion and actual runtime/HTTP tests pass. Two observed added-audit cases deny sole-role expiry with both audits rolled back or retain manager read with expired approval actions removed; an observed booking wait followed by a committed canonical successor rejects stale default review and rolls back both audits. All230 API tests pass without skips; DTO tests cover all four existing conditions, unknown authority, privacy/count/action consistency and an explicit zero-requirement policy. Chromium/Firefox pass independent approval-only no-draft access, read-only manager/creator separation, session and real organization switching/full-reload cleanup, reason reset, exact lost-reply requests/keys, canonical decisions, unchanged source, Bosnian mobile dates and denied/late logout cleanup. Earlier customer/staff publication browser workflows also pass. Private242/table grants remain unchanged; no effective amendment or release acceptance is implied.
