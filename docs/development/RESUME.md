# Development resume — 2026-12-01

Read [current project state](../PROJECT_STATE.md), [authority register](../DOCUMENTATION_AUTHORITY.md), [roadmap](../ROADMAP.md), then inspect the actual checkout and live PR/CI. Historical receipts are in the [state archive](../PROJECT_STATE_HISTORY_2026-11-23.md) and ignored `.eventor-dev/STOP_CHECKPOINT.json`. Never replay merged work or rebase published history.

Application #231/migration 201 merged and passed post-merge contracts `45686861923` and secrets `45686861645` at `e69d1c9cf86e8c4e55c4ee03f7c291830383bb2c`. #230 post-merge checks also passed. Documentation #232–240 is verified at `fbd8dfe7a40e701953ec9e36203473539e6d19b6` with contracts `46073827305` and secrets `46073827382`. Old pending-check and weekly-budget wording is superseded.

Continue #104/#112 staff booking proposal controls using the existing migration 201 API, exact dual authority and explicitly shared recipient reference; no global directory. Recipient acceptance is separate. Then scoped partner disruption publication, remaining Registry/admin work and #105–107 → #110/#111/#108. OAC defines a delegable ceiling; exact policy and migration decisions remain scheduled. ADR 0025/R1–R9 resolve OD-01/02 design direction; current managed grants remain until reviewed activation. Do not expand legacy access or duplicate aggregates.

Use `./scripts/dev/check.sh docs` for inexpensive archive/navigation checks, `python3 scripts/dev/docs-context.py topic booking` for relevant paths, focused application checks while editing, full checks before application PRs and all five exact-head/CLEAN checks before squash merge. Verify post-merge main. No release/SMTP/HTTPS/device acceptance is implied by CI.

The owner preview on 15173/18080 remains **off**. A future preview needs persistent named storage and a verified backup; its former disposable database and exploratory edits were removed on shutdown. Acceptance stays isolated on 15174/18081 with synthetic data. The acceptance VM is reserved for Phase 9 after the product and both installers are ready. Existing authorization for development, tests, PRs and verified squash merges persists.
