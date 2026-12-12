# ADR0066 — Existing-account staff membership invitations

- Status: bounded implementation verified in PR311; full new-account enrollment and production acceptance remain open.
- Date: 2026-12-12.
- Related: #104, OAC-08/09, ADR0010/0015/0017/0020/0065.

## Supported complete workflow

An organization manager prepares a private, explicitly expiring invitation for an existing staff account. The recipient signs in through the existing staff login, reviews the intended organization and their own identity, and explicitly accepts one new membership. An administrator then assigns an event role through the existing command, optionally using ADR0065's expiry, and the recipient explicitly selects that workspace for permitted work.

This first workflow requires an existing usable staff sign-in. It does not create a global account, recover credentials, verify a mailbox, create an organization/platform role, or implement the whole OAC-08 onboarding requirement. Global accounts without a usable membership retain the ADR0017/0020 host fallback until their separate enrollment path is implemented. Do not publish an invitation table or preparation-only layer as completion of this journey.

## Identity and authority

Issuance/list/replacement/revocation use the current `organization.manage` boundary and tenant access lock. Recipient resolution and acceptance use the actual current staff session and its user identity, together with the purpose-bound invitation. The immutable target user is captured privately at issuance; an email address or link alone is never authority. Issuance must not disclose whether an address identifies an account or expose other memberships. Unknown/unavailable recipients receive indistinguishable preparation metadata and cannot redeem the invitation.

There is no upsert, account/password/verification update, membership reinstatement or implicit role grant. Every existing membership state is handled through its owning lifecycle rather than replaced by an invitation. Current issuer authority, target organization, recipient/session and relevant expiry are rechecked after owning waits and before a new acceptance commits. An accepted membership remains independent of the invitation and its issuer; later correction uses existing membership/role commands.

## Credential and retained history

Reuse established finite opaque-link, exact nonce, hash-only lookup and recovery patterns with a distinct staff-invitation purpose. Never cache raw links in ordinary command JSON. Keep authored recipient contact data encrypted through existing tenant contact primitives; return no global target identifier to the issuer. A private exact-hash index may locate only its one invitation, never provide a directory.

Pending links may be explicitly replaced with a new link and expiry; replacement revokes the old credential atomically and preserves its captured recipient identity. A replacement must not silently retarget an address to another account. Original issuance nonce replay and key rotation cannot create a different link after command-cache expiry. Accepted-history recovery must never recreate membership or renew authority. Revoking an invitation does not suspend an already accepted member.

## Application and verification

Use the existing authenticated staff API, session/CSRF/origin checks and login/workspace UI. A private per-authenticated-user reservation bounds recipient attempts across workspaces (60 per minute, a technical resource limit); commit it independently before token resolution so failed attempts cannot roll it back. It stores no token, email or IP. Preserve the invitation in memory across that normal sign-in and remove its fragment from browser history. No public password-verification service, global directory, new authentication context or PAC grant activation is introduced. Dedicated bilingual preparation and recipient views must explain membership versus role access and current versus invited organization.

Deliver issuance/recovery/replacement/revocation, authenticated exact-recipient review/acceptance, separate role assignment, explicit workspace selection and actual scoped use together. Verify no account enumeration, target identity changes, every prior membership state, stale/denied/expired contexts, current authority/session after waits, duplicate acceptance, audit rollback, lost replies and retained history. Demonstrate the complete journey in Chromium/Firefox and Bosnian mobile layout before publication, then require exact-head and actual post-merge checks. Numeric institutional invitation lifetimes are not invented; the issuer must choose a finite future expiry.
