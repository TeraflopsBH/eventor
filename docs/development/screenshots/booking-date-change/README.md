# Booking date-change requests — synthetic acceptance evidence

Captured 2026-12-02 with Chromium by [the browser regression](../../../../apps/api/scripts/booking-date-change-browser-smoke.mjs); the same workflow also passed in Firefox. All booking, resource, actor and explanation data is synthetic. These are dated review receipts, not production or effective-amendment acceptance.

- [English desktop review](desktop-en.png)
- [Bosnian mobile preparation/history](mobile-bs.png)

The first reserved reference shifts all reviewed intervals by the same UTC duration. Source protection remains intact; advisory availability creates no hold. Private explanations require a separate authorized detail read. See [ADR 0033](../../../decisions/0033-reviewed-booking-date-change-requests.md).
