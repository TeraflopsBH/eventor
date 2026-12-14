# ADR0069 — Ordinary organization operational roles

- Status: accepted bounded policy; verified bounded implementation through PR318.
- Date: 2026-12-14.
- Related: #104, OAC-08/09, ADR0010/0015/0025/0065/0066.

## Approved policy

The owner approved this exact candidate in the development conversation: ordinary organization operational presets may contain only `event.manage`, `guest.registry.read` and `guest.registry.manage`. Assignment is explicit to another existing active member by an administrator who currently holds independent organization-wide management and every selected permission. A grant may not outlast that issuer's management/delegated permission coverage; indefinite grants require indefinite coverage for every required permission. No self-assignment. These permissions remain sensitive; this is an explicit delegation boundary, not a declaration that they are generally safe.

`event.manage` at organization scope controls all current event/session/settings/lifecycle operations across that workspace, including event creation/copy. Registry permissions cover core profile access/management. Contacts, references, relationships, merge, export, event guest roles, sends, financial, administrator and platform authority remain separately authorized; they are not added to this set. No dependency grants are inferred. All choices default unselected.

Only independent ordinary tenant grants qualify as issuer authority. Exact tracked platform-managed grant and role references are excluded, without equating all system presets with managed provenance. A platform flag/managed baseline alone cannot use this new workflow; independent ordinary grants can qualify a dual-role person. Current ADR0015 provisioning, existing role commands, managed roles and permission catalogue remain unchanged. This is not PAC M0/M1 activation or compensation for managed-access changes.

## Complete supported journey

An administrator authors a new immutable operational preset, reviews an existing member, exact permissions, organization-wide scope and expiry, then explicitly assigns it. An invited colleague can use the corresponding Events and/or core Registry workflows. Expiry/revocation removes this assignment's future authority while retaining unrelated grants, memberships and history. Definition retirement blocks new assignment without rewriting existing grants. Existing canonical roles, role_permissions and user_role_grants remain authoritative; creation audit provenance identifies only new operational definitions. Legacy/system/admin roles cannot be adopted, edited, retired or revoked through these commands, and no new last-administrator transition is introduced.

For each required permission, choose the longest currently valid independent organization-grant coverage; the overall ceiling is the earliest of those per-code horizons. NULL means indefinite. Target expiry must be finite/future and within that ceiling, or NULL only when all required coverage is indefinite. Recheck actual staff session, account, organization, membership, ordinary provenance and permission lifetime after relevant waits and before final commit/replay. After issuance, assignments retain independent attribution; issuer revocation does not silently rewrite them.

A stable review binds the target membership/account, current definition and grant evidence. Immutable definition hashes detect drift; unknown/new permissions fail closed. Retained actor/organization/action/hashed-nonce receipts bind exact choices and recover original IDs after uncertain replies/cache expiry without recreating an expired/revoked assignment. Changed choices require another review/request. UI private state is in memory and cleared on scope/denial/exit; late replies cannot repopulate it.

## Verification gate

Deliver authoring → reviewed assignment → actual ordinary colleague use → expiry/revocation and recovery as one slice. Verify self/foreign/inactive/managed-only/missing/over-ceiling/stale/drifted/unknown cases, post-lock/session/grant expiry and late-audit rollback, exact concurrent/cache-expired retries and historical preservation. Real API and Chromium/Firefox must demonstrate the workflow, field boundaries and Bosnian/mobile/keyboard behavior. Forward253 remains unpublished/editable until push; SQL1–252 is frozen. No preview, production or Phase9 acceptance follows.

## Local verification receipt — 2026-12-14

The sequential disposable environment passed SQL/auth, observed issuer/session contention and final-session rollback, existing administration and invitation regressions, and the complete invited-colleague operational journey in Chromium/Firefox. It verifies exact review and lost successful reply recovery, indefinite-to-finite preset transition, actual event/core profile use, separately denied contacts/references/admin access, independent event-reader preservation after revocation and Bosnian390px dates/layout. Real HTTP verifies finite expiry and cache-deleted exact recovery after expiry/revoke/retire without reactivation, original expiry, one assignment/audit and revoked-session refusal.

Full API249 has247 passes and two optional integration skips; staff94/build, OpenAPI/docs, fresh253 core/legacy upgrade/RLS/concurrency/auth and populated252 preservation passed. Preservation compares every existing routine definition/ACL/owner, table/RLS/policy, row digest and prior ledger. Initial audit timestamp/test-variable/fixture/selector corrections retain their original failures; overlapping local probes were invalid due shared ports and were superseded by the successful sequential environment. These local receipts do not substitute for all five exact-head and actual post-merge checks; project state owns integration status. Owner preview remains off.

All five exact-head and actual post-merge checks for PR318 passed; current main was revalidated at `d5091dbae04529d5ae9637b65e31c62d1ac697d9`. See project state for receipts. SQL1–253 is frozen.
