# Ordinary internal operational issue workflow — verified PR358

This workflow completes one internal Tasks → Issues journey under [ADR0098](../decisions/0098-internal-operational-issue-workflow.md), within the remaining #110/EPW-M3 work. PR358 is integrated at `8e86f275d050fe31335a8e908129cdf07c18ea1d` (schema281). It does not close whole EPW-M3, vendor delegation or the broader cockpit.

## Usable journey

A currently qualified coordinator selects a permitted event, optionally defines an event-local severity label, reviews an event or canonical internal-task source and records an ordinary issue. Original protected context is optional and separate from the explicitly safe summary. Triage reviews a configured current severity or explicitly acknowledges leaving it unclassified. Assignment selects a currently qualified coordinator or that exact task's current internal assignee; assignment creates no authority.

The selected owner proposes a resolution. A coordinator explicitly reviews it, may return it for another proposal, then separately records a resolution and closure. Those actions change only issue coordination history. Attributed reopening starts a new cycle, clearing current owner/proposal/review/resolution while retaining earlier facts. The same qualified coordinator can be selected as owner and perform these distinct reviewed actions; owning-domain independent approvals are unaffected.

A changed canonical source pauses source-dependent actions until a coordinator explicitly refreshes and the proposal is reviewed again. A related-task button opens the existing authorized checklist without executing a task command. Closed/cancelled/archived event semantics remain those documented in ADR0098; closing an issue does not certify current source facts or perform an event/booking/task/resource action.

The EN/BS UI supports original-command retry after an uncertain reply, explicit abandonment of retry without undoing a recorded command, unsaved-answer refusal, retained history, accessible input names, narrow screens and persisted locale/local calendar formatting. Protected reads require a separate deliberate action; fetched context hides after30 seconds or loss of window focus. Typed answers are retained until explicit form/context disposal. Logout, permission denial, scope change and unmount clear private views and ignore late successful replies; no claim of instantaneous server-driven erasure while disconnected is made.

## Verification commands and evidence

Run from the repository with dependencies built and explicitly configured disposable-capable database connections:

```sh
node apps/api/scripts/operational-issues-isolated.mjs --synthetic-only --browser
python3 scripts/dev/ci_inventory.py
python3 -m unittest discover -s tests/development -p 'test_ci_*.py'
npm --prefix apps/api test
npm --prefix apps/staff-web test
npm --prefix apps/staff-web run build
python3 scripts/validate_openapi.py
```

The isolated runner rewrites every connection to a nonce-owned `eventor_manual_*` database, uses the administrative maintenance database only for create/drop, applies1–280, seeds actual canonical published/independently approved production and external-coordination records, captures every old row and database definition, then applies candidate281. It verifies no changes to old rows, routine OIDs/bodies/owners/ACLs, tables/columns/constraints/policies/triggers, permissions or provisioning. The precise additions are three forced-RLS journals, nine indexes, seven triggers and22 functions with ten scoped runtime entry points; raw table/column access and private helpers remain closed.

Domain verification uses real commands: linked performer and event-only coordinator journeys, explicit ownership versus helper qualification, forged-session/cross-tenant denial, configurable versioned/retired labels, explicit unclassified review, returned proposals, exact current source after an owning task correction, stale-version refusal,55-entry history pagination and the50-active-label bound. Resolution/closure preserve all non-issue owning rows. Original receipts survive subsequent history, changed source, archived read-only events and retained-outbox removal.

Contention verification observes actual PostgreSQL blockers for same-command recovery and competing expected versions. Actual stored two-second session, both coordinator grants and selected-owner grant deadlines pass during initial and deferred waits. Failures leave every tenant journal/audit/outbox/cache/owning row unchanged. Forced audit/outbox failures also roll back completely. Deadlines are compared against PostgreSQL's clock and exact stored values, avoiding JavaScript timestamp truncation.

Actual-cookie HTTP verification covers current selected login sessions, CSRF, strict noncoercing inputs, encryption/private projections, other coordinators and genuine legacy managed-role private denial, malformed cached-reply rejection, new-login/original-receipt recovery and unchanged event/tasks. Completed and deferred200-cache triggers observe actual waits and prove final expiry/source changes roll back issue, audit, outbox, cache and owning effects. No real data, external messages or production service is used.

Chromium and Firefox exercise the complete staff journey with independent fixtures and real login sessions: explicit labels/report, lost successful reply with identical retry key/body, own-assignee proposal, return/reproposal/review/resolution/closure/reopening/history, author-only context and real30-second hiding, related task navigation, explicit stale-source refresh, keyboard/draft refusal, late real successful list/detail/private responses after committed logout and persisted Bosnian390px/local date formatting. Private fixture sessions are never used by the browser commands.

The final current-byte owned preservation/domain/contention/HTTP/Chromium/Firefox run passed. API tests report349 passes, two explicitly skipped unconfigured external integration cases and zero failures; the owned workflow uses actual PostgreSQL and selected sessions separately. All110 staff tests, staff production build, repository/semantic/Redocly OpenAPI validators, actionlint and18 CI inventory/watcher/aggregate tests passed. All required remote exact-head/actual-post integration checks passed, with a fresh fsynced receipt before advancement. Earlier failed local attempts are retained in ignored owning logs: missing pinned browser client and locale callback, implicit select naming, a forged-session test's untyped unused parameter, and Fastify ignoring GET-body parsing. The last case produced a runtime correction: reject GET payload framing as well as parsed payloads before SQL. These failed attempts are not test credit.

## Integration and remaining boundaries

All252 pre-existing PostgreSQL commands and their ordering remain frozen in the original inventory. One explicitly inventoried full issue suite is appended to independent acceptance group4. The same ten concrete jobs, five top-level required checks, both browsers, fail-closed aggregate, exact-head/actual-push identities, expected-head/full-tree/schema/frozen guards and durable receipts remain required. No CI skip, softened failure, changed natural authority expiry or preview/deployment activation is introduced.

Follow-ups remain explicit: cross-party/vendor issue delegation, protected correction/sharing and tenant-defined protected-reader purposes, organization-wide catalogues, broader source/action adapters and impact preview, attachments/retention policy, handover and advanced policy/series/template/output capabilities. No new sensitive permission code or managed allowlist/PAC activation is included. Published migrations1–281 are frozen after guarded PR358 integration.


## Durable integration receipt

Tested head `2525274c16f7d41887ffcc83b35b5f4e1d5c0148`; merged `8e86f275d050fe31335a8e908129cdf07c18ea1d`; equal full tree `52337344b6c28497155c99c0440b38aad8f709ec` and empty full diff. All ten current exact jobs passed in [contracts52933066691](https://github.com/TeraflopsBH/eventor/actions/runs/52933066691) and [secrets52933066703](https://github.com/TeraflopsBH/eventor/actions/runs/52933066703). Fresh ready-CLEAN/expected-head/base/live-main/frozen1–280/candidate281/allowed-path guards preceded expected-head squash in the same execution. All ten actual PUSH post jobs passed in [contracts52939283475](https://github.com/TeraflopsBH/eventor/actions/runs/52939283475) and [secrets52939283437](https://github.com/TeraflopsBH/eventor/actions/runs/52939283437). The owning `ci.py post` exited0 and fsynced `.eventor-dev/operational-issue-verified-receipt.json` at epoch1798711812.534906 before branch/baseline advancement. Notifications were not substituted for these checks. No preview, PAC, deployment, real SMTP or whole EPW acceptance.
