# Independent work during CI waits

Owner-approved development workflow, 2026-12-29. Use otherwise idle CI time for a small independent task in a separate Git worktree. Preserve the established roadmap and the active PR's exact-commit verification. This is development authorization; owner preview, deployment, PAC activation and real SMTP retain their existing separate boundaries.

## Select one bounded task

Select only an existing roadmap/backlog item or a demonstrated issue that genuinely aids Eventor development. Do not invent tasks to fill a wait; if no useful independent task is viable, leave the watcher running without model activity. Suitable existing work may include a documentation/navigation correction, development-tool improvement or isolated accessibility/localization fix. Check the actual files and dependencies before calling a task independent. Unless explicitly requested as a separate maintenance task, avoid the active feature's files, shared contracts, migration chain, CI configuration and verification helpers. Even explicitly requested maintenance must leave the active tested commit and shared execution resources unchanged. A task that needs its unpublished behavior belongs after that feature's integration.

Keep one small side task active at a time. Complete and checkpoint it rather than opening another product track or accumulating speculative changes. The active integration and any terminal failure take priority. Do not use the wait to expand Registry or change roadmap order.

## Preserve the active verification context

Before creating a worktree, record the active PR number, exact tested SHA/tree, branch, verified base and owning checkpoint. Inspect current status, worktrees, stashes and live GitHub. Keep the tested checkout, its index, artifacts, logs and recovery materials unchanged. Never add a side-task commit to that branch during exact-head or post-merge verification.

Create a uniquely named branch and sibling worktree from the last fully verified base recorded in the owning checkpoint and durable receipt. Do not assume the latest origin/main has completed post-merge verification. A new worktree's PROJECT_STATE may describe an older handoff because integration receipts were written later: the reconciled active checkpoint still owns the current mission. Do not replay that worktree's historical next-task instructions.

Git worktrees have separate checkouts and indexes but share objects, refs, configuration and stashes. Avoid repository-wide configuration changes, destructive cleanup, stash manipulation, branch deletion or rewriting any branch used by another worktree. Use an explicit working directory for every command.

## Isolate local execution

- Install/build in the side worktree's own dependency and output directories. Do not symlink writable node_modules, dist, generated contracts or caches into the active checkout.
- Keep separate ignored logs and a short side-task checkpoint. Record the base, changed files, actual checks, remaining limits and the active integration that must finish first.
- For a task needing PostgreSQL, use an owned disposable database and rewrite every connection URL before migration or fixture execution. An inherited environment can still point at the retained donor. Worktree isolation alone provides no database isolation.
- Use distinct ports, sockets, temporary directories and service names. Existing browser runners that require4173 must run sequentially or be explicitly adapted and verified; a different checkout does not isolate network ports.
- Avoid competing heavy database/browser suites while investigating a timing-sensitive failure. Prefer documentation or lightweight checks during that investigation.

Never migrate the retained donor, modify the private recovery package, remove historical stashes or edit published migrations. A side task grants no test credit to the active PR.

## Hand back to integration

Continue using one bounded terminal-event CI watcher and its supported app-tools wake. Do not add recurring model heartbeats or assistant status polling while doing side work. When a terminal event arrives, checkpoint the side task and reconcile the active checkout/live GitHub before addressing it. A notification is not an integration receipt; failures, timeouts and monitor errors require investigation, with original evidence retained.

Keep completed side work as a reviewable local commit on its own branch. Do not publish an extra PR merely to fill the wait or create avoidable full-CI churn. After the active PR passes all exact-head, expected-head merge, tested/merged full-tree and empty-full-diff, actual post-merge and fsynced durable-receipt gates, bring the prepared change onto the newly verified baseline. Reconcile any changed assumptions or conflicts; never copy stale project-state claims from the old base.

Run checks appropriate to the resulting change and all required integration checks for its eventual PR. Earlier side-work checks do not certify a rebased commit. Keep full verification for each exact resulting head; overlapping development time does not waive any gate. Preserve the side work if the active integration fails or another interruption occurs.

Report only important completed outcomes, failures or blockers. See [local development](LOCAL_DEVELOPMENT.md), [resume](RESUME.md) and [current project state](../PROJECT_STATE.md) for the owning environment, roadmap and verification requirements.
