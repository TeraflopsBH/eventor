# Reviewed email authoring — synthetic acceptance captures

Captured2027-01-02 in the owned four-way Chromium/Firefox EN/BS workflow. Every name, address, source and SMTP endpoint is synthetic. The temporary TLS receiver was local and its public CA was scoped to the acceptance child; no external SMTP, preview, production or deployment was activated.

- [English desktop](desktop-en.png)
- [Bosnian390px mobile](mobile-bs.png)

The English UI intentionally authors Bosnian email content. UI language and authored email language are distinct. The recorded original queued action is preserved while current test history separately reports SMTP acceptance with unconfirmed delivery. Neither is mailbox-delivery evidence. Publication and own content tests leave delivery_enabled=false. Source history, current versus viewed version, explicitly configured review and plain-text alternatives remain visible.

These are dated workflow review captures, not whole Studio/EPW or release acceptance. See [verification and limits](../../EMAIL_AUTHORING_VERIFICATION_2027-01-02.md) and [ADR0104](../../../decisions/0104-reviewed-rich-email-authoring.md).
