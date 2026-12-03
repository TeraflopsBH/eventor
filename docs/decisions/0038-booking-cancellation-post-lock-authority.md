# ADR 0038 — Booking cancellation current authority after waits

- Status: accepted bounded security correction under #112; locally verified and integrated in PR267.
- Date: 2026-12-03.
- Related: ADR0032/0034; amendment source-transition audit; cancellation/disruption design.

## Reproduced issue

The continuing amendment audit reproduced preview returning protected policy/price facts, fresh cancellation with no future eligible reservations changing booking/request/effect facts, and existing-effect replay returning a receipt after the exact-booking grant expired behind an observed booking lock. Each used the actual production SQL predicate, a separate synthetic actor and natural wall-clock expiry in an isolated database; attempted runtime effects were rolled back. The ordinary reservation-release check cannot protect replay or cancellation without eligible future releases. Follow-through reproduced the same expiry behind request locks for approve/reject/return-for-changes and the request authorization helper, plus staff request submission behind a booking lock. Those isolated attempted writes also rolled back; the helper result is an authorization result, not evidence of an HTTP receipt disclosure.

## Bounded decision

Keep the unchanged organization/exact-booking cancellation.review and cancellation.execute predicates. Recheck preview authority after booking/snapshot/policy locks and before returning protected facts. Recheck execution authority after booking/request/snapshot/policy locks, after existing-effect lookup before replay, and after fresh effects/audit before return. Preserve every lookup's FOUND result before calling authorization, so missing data and business-state checks keep their existing meaning.

Do not change permission membership/scope, active-grant rules, actor/tenant binding, signatures/ACLs, pinned policy, request approval, resource eligibility, initial source identity, existing-effect idempotency, financial manual follow-up, timestamps or response shapes. Late effect/follow-up/status/audit waits must not leave partial cancellation when authority expires. Also recheck the request authorization helper after its request lock, the decision command after its request lock and final audit, and staff submission after booking/policy waits and final audit. Each retains its exact existing dynamic or request-specific predicate. A successor forward migration replaces these five routine bodies only.

This correction precedes further source adapters; it does not activate an effective amendment, mutable commercial head, automatic fee/refund, new grant/PAC authority or production acceptance.

## Required verification

Observe naturally expired grants behind every relevant owning lock and late effect insertion, with complete rollback/no protected receipt and restored-authority success. Include preview, fresh execution with no future eligible releases and existing-effect replay; preserve actual normal cancellation and exact pinned evidence. Verify all original rows and routine signatures/security/ACLs in populated218→219, unchanged non-owning bodies, fresh/full migrations and owning commercial/cancellation/API/browser regressions. Exact-head and post-merge checks remain required before integration.
