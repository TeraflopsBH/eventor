# ADR 0056 — Immutable amendment offer issue bindings

- Status: accepted engineering direction under #112; local private implementation and verification passed; merged293 after all five exact-head checks and tested/merged tree equality; all five post-merge checks passed, no public activation.
- Date: 2026-12-04.
- Related: ADR0044/0047/0049–0055; Blueprint B13-BOOK-02–04.

## Decision

Reuse the canonical offer revision and `offer_accept` action. Preserve the existing capability shape: offer capabilities retain an offer revision and null booking/contact columns. Store amendment booking/contact authority in an immutable, tenant-qualified companion binding instead. This avoids broadening the shared capability scope or accidentally presenting an amendment link as a cancellation link. A deferred exact organization/revision/token-hash foreign key permits recording the binding before canonical issuance, while preventing a committed orphan or a binding to a different offer credential.

Bind the exact original commercial source, proposal revision, latest explicit recipient event and encrypted identity, issuer, customer-visible original/proposed snapshot, locale and deadline. Revalidate ADR0055's current private issue proof before canonical issuance and current source, identity, selection and deadlines after new waits and the canonical issue audit. Only supported time-only physical plans qualify. Capacity remains advisory; recording an agreement creates no reservation or promise of availability. Original confirmation and independent approval/replacement gates remain unchanged.

Keep binding data append-only and private. Bound credentials cannot be reassigned, extended, reset or unrevoked. Retained revocation requires current organization booking management, including after waits and audit, but does not require a still-future or unchanged source/contact. Revocation preserves all issue and customer history.

The first implementation is private issuance and retained revocation only. Ordinary issuance without the exact binding remains rejected. Existing public offer readers and decision commands must fail closed for amendment bindings. Amendment-aware public projection and explicit decision acknowledgement of the exact original/proposed snapshot, API authorization/idempotency, bilingual UI and independent approval/replacement/recovery remain subsequent gates. No runtime execution grant or public link delivery is activated by private issuance. No institutional hold policy is inferred.

## Verification required

Review all capability lookup, cancellation and offer consumers; preserve ordinary behavior and tenant-qualified constraints. Exercise exact context/recipient/identity/source/locale binding, append-only and deferred-orphan protection, ordinary and legacy-public rejection, current authority/deadlines after new waits, retained revocation after stale context, monotonic credential lifecycle, concurrent issuance and full rollback of canonical issue/capability/audit on rejection. Compare populated upgrade data, ledger, routine bodies and security, run fresh historical/full migrations and relevant current native regressions. Private owner-execution evidence is not staff/public API authorization or fulfillment acceptance.

Local verification: a new238 donor clone preserved1,480 old-data/ledger/unrelated-routine/security comparison lines, including the three changed routines' signatures/security separately. Both ordinary public bodies mechanically match only the declared fail-closed insertion. Populated and fresh suites passed exact binding/deferred orphan/wrong-revision protection, unchanged capability shape, one-issue concurrency, unsupported canonical target, twelve independently observed issue/revocation expiry waits, natural-expiry retained revocation and all six private ACLs. Fresh historical/full migrations, core authority/conversion, ordinary customer deadline/replay/public projection, quick application and documentation checks passed. These are private owner-execution and unchanged ordinary API tests, not amendment staff/public API or fulfillment acceptance.
