# ADR0103 — Reviewed finite event series

Status: accepted bounded engineering direction under the owner's authorization to choose recommended approaches; complete local workflow acceptance passed; exact-head and actual post-merge integration pending. Date:2027-01-01.

## First complete EPW-12/M5 journey

After verified362, deliver finite reviewed creation of independent event drafts from manually entered generic configuration. EPW-12 owns recurrence and occurrence identity; AES owns explicit review/application and canonical event administration remains the only event writer. No historical event, template actuals, guest module, booking, people, evidence, reservation, approval, credential or delivery is copied or activated.

Use current actual selected-session organization-scoped event.manage, matching canonical event creation and existing personal setup. Event-scoped authority alone cannot create unrelated events. No new permission code, managed grant, worker privilege or PAC activation. Server and database independently validate configuration and current authority, including final/deferred/completed-cache checks after waits.

## Calendar and review contract

The first grammar is ISO-calendar daily or weekly recurrence with explicit interval1–52 and count1–100. Count includes excluded occurrences. This is an engineering cap, not a tenant schedule. Start local minute and named IANA timezone are explicit; no browser timezone inference. Supported local years1970–2100 and elapsed duration1–604800seconds are explicit technical bounds. A count that would exceed the supported range is rejected. Month/year rules, unlimited jobs and calendar-duration semantics remain unsupported.

Occurrence ordinal1–count is its stable key within a caller-generated series UUID. Configuration includes explicit ordinal exclusions and optional per-occurrence local start/title/duration overrides. Preview retains excluded and nonexistent local times visibly, reports overlapping selected intervals and shows exact local/UTC endpoints and offsets. Spring gaps cannot be shifted silently; exclude or explicitly override them. Autumn overlaps require selecting one exact candidate instant; there is no implicit earlier/later choice. Each selected occurrence is reviewed separately. A duration is elapsed time, so local end clocks may cross a transition.

Use the pinned ISC-licensed @js-temporal/polyfill0.5.1 for calendar preview on Node22, with its locked jsbi dependency. Temporal earlier/later conversion followed by exact local round-trip distinguishes gaps, unique times and repeated times without guessing an offset. [Temporal's normative disambiguation contract](https://tc39.es/proposal-temporal/docs/zoneddatetime.html) and the [maintainer source](https://github.com/js-temporal/temporal-polyfill) govern library usage. PostgreSQL independently checks every selected UTC instant maps to the declared local occurrence in its current named timezone. A runtime/database timezone-data disagreement blocks application; the browser never chooses server facts.

## Atomic independent drafts and later work

Review binds the exact generic configuration, explicit chosen instants, current series head and previously created occurrence identities. Explicit acknowledgement/reason creates only selected not-yet-created occurrences through create_organizer_event. Generated event codes are shown during review; guests and all optional modules stay disabled. Two immutable private forced-RLS journals retain applications and unique series/ordinal→event provenance, canonical creation receipts and safe audit/outbox seals. Same command retries recover their original receipts; concurrent submissions cannot create duplicate occurrences. All children and wrapper/cache effects commit or roll back together.

An initial subset may be created, and later explicit review may create remaining non-excluded occurrences of the same immutable configuration. This adapter never replaces that configuration or silently updates existing events. Each created draft uses its existing canonical event editor for explicit independent changes; old creation evidence remains historical. Bulk edits of future drafts, advanced recurrence/end-date syntax, booking series, template/session adapters and series-wide cancellation remain owning follow-ups. No past/live/approved event can be rewritten by this adapter, and no cancellation or send is implied.

Require full populated285 preservation, calendar/DST/date-line/partial-selection tests, exact bounds and strict normalization, actual-session/authority expiry, observed contention, nested canonical changes and initial/deferred/cache rollback, real-cookie HTTP and complete EN/BS Chromium/Firefox review→creation→independent event/history journeys. Preserve all existing CI commands and gates, actual exact/post identity, expected-head/full-tree/empty-diff/schema/frozen checks and fresh durable receipt before advancement. Published1–285 is frozen; candidate286 is unpublished. Preview, PAC, deployment and real SMTP remain off.


[Observed verification and retained corrections](../development/EVENT_SERIES_VERIFICATION_2027-01-01.md) distinguish complete local acceptance from pending remote integration.
