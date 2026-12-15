# ADR0074 — Tenant member access inspection and correction

- Status: implementation direction from approved OAC-09 under #104; complete bounded workflow implemented and locally verified; exact-head and post-merge integration pending.
- Related: ADR0010/0015/0017/0020/0025/0069; OAC-09/19/20. SQL1–257 is published/frozen.

## Complete usable workflow

An administrator searches a member in the selected tenant, inspects current role sources at organization or exact event scope, then uses existing explicit event-role, bounded operational-role or membership controls to correct access. Demonstrate ordinary colleague use, independent sources, revocation/expiry and retained source history together. Reuse existing identity, grants, catalogue and controls; no new role/grant authority, global directory or parallel management context.

The existing organization.manage directory boundary already exposes member/grant/role/catalogue metadata. Enrich it with issuer, current grant state, expiry and exact managed provenance. Current organization-wide and exact-event role-permission summaries must use owning scope/validity predicates and distinguish stored grants from usable membership. State the observation time. Individual commands still enforce their own field permissions, lifecycle, approvals and current session; this is not universal simulation of booking/venue/task actions or delegation. Never impersonate the target by replacing actor GUCs. Role retirement retains existing grant semantics; missing issuer evidence stays unknown. A system preset or platform-flagged member alone does not classify every grant as managed. Exact tracked managed role/grant references remain informational, with ADR0015 runtime unchanged and ADR0025 activation still separately gated.

## Boundary and evidence

Require actual authenticated session, selected tenant, active caller account/member/organization and current organization.manage before disclosure, after owning waits and after safe read audit and after the completed projection. Event labels come from the existing assignment directory or the inspected member’s recorded event scopes; unrelated closed events and other-scope domain details are not projected. Query only the selected tenant member, scope and source metadata; no email, credentials, session IDs, guest values, other memberships or global account details. Role labels and permission lists describe current definitions; do not reconstruct original permission snapshots. Retain revoked/expired sources as history; pagination cannot turn a partial source page into an incomplete permission summary. No-store, reload and scope/denial/unmount cleanup prevent old private results from repopulating the view.

Existing corrections remain separate confirmed commands with their owning current authority, issuer ceilings, revisions, idempotency and managed protections. A readable role/permission never creates a write entitlement. Show independent sources so removing one assignment is not presented as removing all access.

## Required acceptance

SQL/current-session and independent source/expiry/managed/scope/history cases, real HTTP and actual colleague operations, both browsers with explicit correction/revocation and unchanged independent access, Bosnian390px/keyboard, denial and delivered late responses. Observe authorization expiry behind locks and final-audit rollback. Preserve populated257 rows/routines/ACL/RLS/ledger and fresh forward/legacy/auth checks. Require all five exact-head/CLEAN/expected-head/tree and all five actual post checks before advancing baseline. Wider PAC, universal action evaluation and production/VM acceptance remain separate.
