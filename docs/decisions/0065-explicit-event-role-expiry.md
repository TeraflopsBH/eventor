# ADR0065 — Explicit expiry for ordinary event-role assignments

- Status: bounded implementation; verified PR310 exact-head and post-merge integration.
- Date: 2026-12-12.
- Related: #104, ADR0010/0015, OAC-09 and existing migration174/175 commands.

## Problem and decision

Event-role grants already have an optional expiry, current permission checks evaluate it, and the access directory displays it. Staff cannot currently choose that expiry through the assignment form/API. Complete that ordinary assignment workflow without introducing another identity, enrollment or grant aggregate.

An organization manager selects an active member, an existing nonretired event role and an open event, and may explicitly choose a finite future end time. Omitted/null expiry keeps the existing no-automatic-expiry option. The form names the browser's IANA timezone, rejects nonexistent/ambiguous local times, and explains that membership and independent grants remain separate. No institutional shift duration or automatic event-end policy is invented.

The new `grant_member_event_role` command uses the existing tenant access lock and actor/organization permission boundary. It locks current membership, role and event, then rechecks current issuer authority and expiry after those waits. Equal current role/event/member/expiry recovers the existing grant; a different current expiry is refused. Staff must explicitly revoke and create a new assignment rather than silently extending or rewriting history. Expired/revoked rows are retained. A new row and the existing actual-actor audit commit atomically, including the selected expiry.

At expiry, existing server permission checks stop using this assignment. There is no expiry worker, membership suspension, session revocation or modification of another grant. Current directory reload filters expired grants; an already-open screen is not authority. Existing revocation remains independently available and preserves the original expiry.

## Compatibility and boundaries

Forward249 adds one runtime command, without changing tables, policies, existing functions, published migrations or permission catalogue entries. The six-argument historical grant/revoke SQL command remains unchanged. HTTP issuance uses the new exact-expiry command; revocation keeps the old command. The optional request and issuance response include `expiresAt`; old cached command fingerprints remain unchanged when the property was omitted. Idempotent receipt replay requires current issuer authority and never renews expired access.

This narrows the lifetime of an ordinary currently supported event grant. It does not change delegation ceilings, legacy managed grants, platform administration, global identity, MFA, staff invitations, organization role assignment or the pending ADR0025 activation review. No new/unknown managed permission is inferred safe. Retired roles and closed events still refuse new assignments.

## Verification required

Exercise finite and indefinite assignment, exact concurrent retry, changed-expiry refusal, past/nonfinite input, tenant/actor/target boundaries, natural expiry with retained history and independent access, current issuer authority and target expiry after lock waits, and audit failure rollback. Extend the existing organization-access Chromium/Firefox suite with explicit local-time selection, actual server expiry, receipt replay, denied/late cleanup and Bosnian mobile rendering. Run migration/preservation, contract/type/build/regression checks and all exact-head/merge/post-merge gates before claiming integration.

Local verification: fresh PostgreSQL18 migration/RLS/concurrency/auth-role suites passed, together with populated248→249 preservation of every existing routine body/owner/ACL, table ACL/RLS/policy and prior ledger row. New command/native lock tests passed current issuer expiry after target waits, payload expiry after the tenant lock, exact concurrent issuance and audit rollback. API regressions passed (234 passed, two existing PostgreSQL-configured cases skipped locally); staff71 tests/type/build and docs checks passed. Both browser engines demonstrated finite and indefinite assignment, current input and malformed-date rejection, changed-expiry refusal, actual expiry preserving independent event access/session, receipt replay without renewal, explicit revocation, denied/late cleanup and Bosnian mobile output. Integration and production acceptance remain separate.

[PR310](https://github.com/TeraflopsBH/eventor/pull/310) is verified on main `4d4df7c9a544b9cc62c91a2c9cfb44d3d870b4b4`: all five exact-head and actual merged-main checks passed, with full tested/merged tree equality. Detailed receipts remain in project state/archive. SQL1–249 is published and frozen; broader enrollment, governance activation and release acceptance retain separate gates.
