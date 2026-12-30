# Awaiting actual browser response conditions

Prepared independently from fully verified PR191 during PR350 CI; reconciled on2026-12-30 onto fully verified PR350 at `9f066fe22ce2e68db4293c7bd45214573a2350aa`, after its fresh exact/post/expected-head/full-tree/empty-diff and fsynced receipt gates. This maintenance changes no product behavior, permissions, migrations, contracts or CI configuration. Its own resulting-head integration checks remain required.

The pinned Playwright1.56.1 Chromium and Firefox both resolve `waitForFunction(async () => false)` immediately with the value `false`. A synchronous `() => false` instead times out as expected. In an isolated blank-page probe with a300ms budget, synchronous false timed out after304ms in each engine; asynchronous false resolved after5ms/6ms. The probe used the existing pinned browser image without host networking, application services or a database. This is a test-wait defect, not evidence of a runtime authorization failure.

Nine literal asynchronous predicates in seven existing `apps/api/scripts/*browser-smoke.mjs` files wait for actual response conditions:

| Journey | Conditions |
|---|---|
| Task access | Current issuer loses management authority |
| Production timetable | Current coordinator loses management authority |
| Staffing | Current staff loses own-response access; coordinator loses management authority |
| Ordinary checklist | Current actor loses access |
| Dependencies | Current coordinator loses management authority |
| Resources | Current source pool label changes; independent booking authority is revoked |
| Production cues | Current coordinator loses management authority |

`browser-response-wait.mjs` now awaits real GET responses through the page's cookie-sharing request context, awaits the response predicate and disposes each response. Its15-second total budget matches the existing page timeout; each request is bounded by the remaining budget. Polling pauses25ms between unsuccessful responses. Existing synchronous DOM predicates, expected response conditions and private-control cleanup assertions remain unchanged. No timeout is increased and an unobserved condition fails the journey.

The task-access journey first requires an actual authenticated200 response with current management authority, under the normal15-second transport budget. Its retained status is then supplied through an in-memory adapter to an asynchronous predicate that always returns false. Only predicate polling is measured by the300ms negative-control budget: the predicate must run and the condition-budget error must occur. A transport timeout is never accepted as the expected result. The actual positive revocation wait still polls fresh authenticated GET responses within its unchanged15-second budget. This detects accidentally treating a Promise as successful without conflating the control with network latency.

All seven focused populated-preservation/browser suites pass locally on both the original preparation base and the reconciled350 baseline, in Chromium and Firefox, including the real asynchronous-false negative control and subsequent positive issuer revocation. Own API/staff dependency directories and builds are used in the side worktree. Focused owned populated-preservation/browser runs are the appropriate local checks for these test-only edits; backend/contention/HTTP suites skipped by that mode are not claimed as passes. The side checkpoint records actual results and original failures. The first351 exact job exposed the original control's coupled transport budget: it expired before any predicate invocation. After separating the phases, fresh task-access journeys pass in both engines; isolated predicate/disposal and unchanged transport-error propagation checks also pass. Other six journeys are unchanged. Current exact-head/actual post-merge gates remain required; earlier side-work results alone certify no new head.

The previously retained Registry matching-contact failure remains unproven. Its inspected browser file contains none of these nine asynchronous wait sites; this finding does not establish its cause. PR350's readiness waits already await observed server responses and are unchanged here. This is a bounded test-reliability correction, not a new product milestone or permission grant.
