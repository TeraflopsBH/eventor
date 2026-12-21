# ADR0083 — Explicit published-plan capacity confirmation

- Status: owner-approved bounded authority and evidence policy,2026-12-21; implementation pending.
- Sources: owner-selected recommendation in this development chat, #105/#106, Blueprint v1.3 B13-SPA-01/02 and original Implementation Design v0.2§5.4, OAC-10, engineering registers ER-01/02 and ADR0004/0006/0082. SQL1–265 is published/frozen.

Staff with current scoped venue.manage may separately confirm explicit capacity for the exact published plan. Record the actual reviewer, confirmation time, source evidence and how overlapping areas are counted. This is an explicit venue judgment supported by recorded evidence; the software must not invent physical measurements, legal/safety facts or capacities.

Geometry publication, drawn numbers, object labels and visual area confer no capacity. A changed plan requires fresh confirmation; a copied geometry revision does not silently inherit approval. Keep historical plan, evidence and decision meaning intact. Existing venue.read remains read-only, and this policy adds no managed permission or PAC activation.

Implementation must reuse provider-owned geometry/resources and existing event-owned snapshot/allocation aggregates. Capacity confirmation alone does not reserve resources, release or resize booking protection, adopt a plan into an event, assign guests or publish guest-safe maps. Those owning actions require explicit current authority, source/capability checks and their own reviewed effects. Preserve RSVP/admission separation and manual allocation before advisory optimization.

Deliver a usable capacity-confirmation journey with explicit validation, audit, optimistic concurrency, current actual-session authority after waits, durable recovery and final-effect rollback. Reconcile exact resource binding and same-organization snapshot provenance before activation; do not fabricate a cross-organization self-grant or bypass existing source/subset/immutability guards. Record schema/contract/implementation decisions and acceptance with the actual change. This policy is approved; it grants no implementation, deployment, preview or Phase9 test credit.
