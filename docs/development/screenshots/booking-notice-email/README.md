# Reviewed booking notice email — synthetic acceptance evidence

Captured 2026-12-02 with Chromium by [the browser regression](../../../../apps/api/scripts/booking-notice-email-browser-smoke.mjs); the same workflow passed in Firefox. All contacts, addresses, notice content and verification explanations are synthetic. No SMTP connection was opened. These are dated staff-review receipts, not production delivery or complete disruption acceptance.

- [English desktop review](desktop-en.png)
- [Bosnian mobile replacement review](mobile-bs.png)

The destination, configured public sender, selected message language and exact versioned plain-text message are reviewed before queueing. Bosnian message times use `DD.MM.YYYY HH:mm` with explicit UTC. The English-interface capture intentionally reviews a selected Bosnian message. Interface-language changes preserve the captured message. Uncertain HTTP replies retain the same command/key; uncertain SMTP submission requires separate verified evidence. An explicit replacement retains its failed predecessor. See [ADR 0035](../../../decisions/0035-reviewed-provider-notice-email-delivery.md).
