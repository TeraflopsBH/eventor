# Architectural decision status and supersession index

**Date:** 2026-12-30. The 97 decisions record accepted design or bounded implementation direction. This index does not assert every decision is fully implemented. Actual implementation is determined by live code, contracts, migrations and verified tests. See [documentation authority](../DOCUMENTATION_AUTHORITY.md) and [Blueprint v1.3 guide](../blueprint/v1.3/README.md). Original ADR files are intentionally unchanged.

| ADR | Design status | Relationship / implementation caveat |
|---|---|---|
| [0001 — modular monolith](0001-modular-monolith.md) | Accepted | Modular monolith; no replacement recorded. |
| [0002 — self hosted deployment](0002-self-hosted-deployment.md) | Accepted | Self-hosted Linux; both native and Compose release deliverables, Docker not mandatory at runtime. |
| [0003 — human approved allocation](0003-human-approved-allocation.md) | Accepted | Human approval of allocation; no autonomous commit. |
| [0004 — optional event operations scope](0004-optional-event-operations-scope.md) | Accepted | Optional event capabilities; independent provider path. |
| [0005 — separate invitations rsvp attendance](0005-separate-invitations-rsvp-attendance.md) | Accepted | Separate invitation, RSVP and attendance facts. |
| [0006 — cross organization collaboration](0006-cross-organization-collaboration.md) | Accepted | Explicit cross-organization collaboration; see 0021, 0023, 0024. |
| [0007 — internationalization](0007-internationalization.md) | Accepted | Locale and language precedence; preserve approved fallback. |
| [0008 — modular staff frontend](0008-modular-staff-frontend.md) | Accepted | Modular staff frontend; preserve scoped navigation. |
| [0009 — guest registry merge](0009-guest-registry-merge.md) | Accepted | Reviewed Registry merges; see 0013, 0018, 0019. |
| [0010 — organization membership access](0010-organization-membership-access.md) | Accepted | Membership access; see 0015, 0020, 0025 for related boundaries. |
| [0011 — database uuid compatibility](0011-database-uuid-compatibility.md) | Accepted | Database UUID compatibility. |
| [0012 — reference encryption identity](0012-reference-encryption-identity.md) | Accepted | Reference encryption identity. |
| [0013 — reviewed merge restoration](0013-reviewed-merge-restoration.md) | Accepted | Reviewed merge restoration; complementary to 0009. |
| [0014 — registry profile labels](0014-registry-profile-labels.md) | Accepted | Registry profile labels; see 0018. |
| [0015 — email first login and platform administration](0015-email-first-login-and-platform-administration.md) | Accepted; partially superseded in future design | Current implemented platform-managed authority and email-first login. Future blanket non-platform grant provision partially superseded by 0025; other compatible provisions remain. |
| [0016 — event rsvp policy settings](0016-event-rsvp-policy-settings.md) | Accepted | Event RSVP policy settings. |
| [0017 — host staff account bootstrap](0017-host-staff-account-bootstrap.md) | Accepted | Host staff bootstrap; compatible with 0025 protected recovery. |
| [0018 — reviewed registry label merges](0018-reviewed-registry-label-merges.md) | Accepted | Reviewed Registry label merges. |
| [0019 — reviewed registry relationship merges](0019-reviewed-registry-relationship-merges.md) | Accepted | Reviewed Registry relationship merges. |
| [0020 — host existing staff membership](0020-host-existing-staff-membership.md) | Accepted | Host existing staff membership; independent grants retained under 0025. |
| [0021 — booking event association commands](0021-booking-event-association-commands.md) | Accepted | Booking/event association commands; related 0006, 0023, 0024. |
| [0022 — event disruption publication and acknowledgement](0022-event-disruption-publication-and-acknowledgement.md) | Accepted | Event disruption publication and acknowledgement; do not infer resolution from receipt. |
| [0023 — permissioned collaboration grant lifecycle](0023-permissioned-collaboration-grant-lifecycle.md) | Accepted | Permissioned collaboration grant lifecycle; related 0024. |
| [0024 — shared party names and reviewed grant acceptance](0024-shared-party-names-and-reviewed-grant-acceptance.md) | Accepted | Shared party names and reviewed grant acceptance; compatible with 0023. |
| [0025 — platform governance tenant authority](0025-platform-governance-tenant-authority.md) | Accepted successor; activation pending | Accepted future least-privilege governance; exact allowlist, effective-access inventory, owner/recovery policy, migration and activation at PAC M0/M1 remain separately reviewed. |
| [0026 — explicit partner disruption publications](0026-explicit-partner-disruption-publications.md) | Accepted | Explicit source publication, event-owned safe receipt and reviewed staff controls; acknowledgement remains separate from resolution. |

| [0027 — unknown-date event postponement](0027-unknown-date-event-postponement.md) | Accepted | Optional replacement for postponement; reschedule remains explicit. Historical answers/schedules and independent booking authority retained. |

| [0028 — organizer disruption response plans](0028-organizer-disruption-response-plans.md) | Accepted | Reviewed intentions and immutable revisions; acknowledgement and effective event/booking decisions remain separate. |

| [0029 — event-change review foundation](0029-event-change-review-foundation.md) | Accepted | Safe event-owned request/decision history; existing action authority is rechecked after event locks. |
| [0030 — reviewed event-change controls](0030-reviewed-event-change-controls.md) | Accepted | Scoped private explanations, immutable requester/approver withdrawal and fingerprinted execution; legacy commands and separate booking/communications authority retained. |
| [0031 — event disruption completion evidence](0031-event-disruption-completion-evidence.md) | Accepted | Explicit completion links actual same-event executed decisions, preserving prior intentions, first acknowledgement and independent provider/communications obligations. |
| [0032 — booking reservation post-lock authority](0032-booking-reservation-post-lock-authority.md) | Accepted | Existing exact reservation conversion/release permissions are checked after booking locks and before return; expiry rolls back partial effects. |

| [0033 — reviewed booking date-change requests](0033-reviewed-booking-date-change-requests.md) | Accepted bounded implementation | Immutable time-only requests preserve original confirmation/reservations; effective commercial amendment and notification remain separate. |

| [0034 — booking commercial post-lock authority](0034-booking-commercial-post-lock-authority.md) | Accepted | Existing commercial confirmation requires the unchanged organization permission after draft/offer/revision/booking waits and before fresh return; protected retries and business history remain intact. |

| [0035 — reviewed provider notice email delivery](0035-reviewed-provider-notice-email-delivery.md) | Accepted; backend and staff controls integrated | Explicit booking-contact dispatch through existing SMTP, immutable revisions, fenced attempts and audited uncertainty reconciliation; no recipient policy or booking/event authority inferred. |

| [0036 — initial booking commercial source ledger](0036-initial-booking-commercial-source-ledger.md) | Accepted bounded implementation; integrated in PR265 | Initial-snapshot version1 and immutable head only; no effective amendment, current-terms redirection or new managed authority. |

| [0037 — date-request commercial source binding](0037-date-request-commercial-source-binding.md) | Accepted bounded implementation; integrated in PR266 | Preserve original request evidence; separately index exact initial source identity with legacy/new-review provenance. No effective amendment or head transition. |

| [0038 — booking cancellation post-lock authority](0038-booking-cancellation-post-lock-authority.md) | Accepted bounded implementation; integrated in PR267 | Unchanged review/execute authority after waits and before protected replay/fresh returns; preserve business/source rules. |

| [0039 — booking capability current authority](0039-booking-capability-current-authority.md) | Accepted bounded implementation; integrated in PR268 | Existing manager/request/status/target deadlines after waits; retain exact scope, credential lineage and immutable receipts. |

## Explicit transition — ADR 0015 → ADR 0025

Read both decisions. ADR 0025 is accepted and supersedes only the blanket managed non-platform permission provision of ADR 0015 as future design. Email-first authentication, actual actor, selected-tenant RLS, independent memberships, compatible host designation and workspace switching survive. Current deployed behavior is not changed by documentation: inventory effective direct and indirect access, approve exact allowlist and recovery, preserve independent roles, verify populated migration, revoke/re-evaluate affected sessions, and safely activate at PAC M0/M1. Until activation, do not pretend the new model is deployed or expand legacy grants. No other supersession inferred from a cross-reference. The 24 ADRs embedded in the approved Blueprint archive are the original pinned snapshot; ADR 0025 is a separately accepted companion, not an alteration of that snapshot.

| [0040 — cancellation source-record registration](0040-cancellation-source-record-registration.md) | Accepted bounded implementation; integrated in PR269 | Private observations and exact legacy-effect indexing only; no invented old request/credential facts, current-terms redirection or mutable head. |

| [0041 — supported current cancellation source](0041-supported-current-cancellation-source.md) | Accepted bounded implementation; integrated in PR270 | Initial-only current adapter for preview/execution/request policy/effect guard; original history and all amendment activation gates retained. |

| [0042 — cancellation approval source](0042-cancellation-approval-source.md) | Accepted bounded implementation; integrated in PR271 | Fresh approval checks supported source compatibility; legacy facts, rejection/return and historical receipts remain distinct. |

| [0043 — cancellation history and request-link source](0043-cancellation-history-and-request-link-source.md) | Accepted bounded implementation; verified integration in PR272 | Retained policy context, compatible fresh links and unchanged status/contact history scope; no mutable head or amended agreement. |

| [0044 — date-amendment draft preparation](0044-booking-date-amendment-draft-preparation.md) | Accepted bounded foundation verified in PR273; staff226 verified in PR274 | Separate canonical encrypted proposal and private preparation provenance; original booking/reservations retained, public issuance and ordinary confirmation blocked; staff workflow/effective amendment remain open. |

| [0045 — customer offer post-wait deadline](0045-booking-offer-customer-deadline.md) | Accepted bounded correction; verified integration in PR278 | Refresh the fresh-action clock after owning locks; preserve exact committed receipts and ordinary expired410 transition. No amendment activation. |

| [0046 — offer review and approval current authority](0046-booking-offer-approval-authority.md) | Accepted bounded correction; verified integration in PR279 | Preserve existing independent commercial audiences and pinned approval behavior; current authority after owning waits and exact cached-receipt checks. No amendment activation. |

| [0047 — exact amendment commercial review context](0047-booking-amendment-commercial-review.md) | Accepted bounded read foundation; verified integration in PR281 | Bind exact current source/request/draft/offer context for independent commercial readers; no issuance/customer/approval/fulfillment activation. |

| [0048 — immutable offer space display labels](0048-booking-offer-space-label-snapshots.md) | Accepted bounded correction; verified294 exact-head and post-merge integration | Snapshot new priced space labels and preserve unknown historical evidence; no amendment activation. |

| [0049 — exact amendment customer-facing preview](0049-booking-amendment-customer-preview.md) | Accepted bounded read foundation; verified294 exact-head and post-merge integration | Shared snapshot-only customer terms and exact original/proposal context; no recipient, issuance or fulfillment activation. |

| [0050 — current date-only amendment capacity review](0050-booking-amendment-capacity-review.md) | Accepted bounded advisory foundation; verified294 exact-head and post-merge integration | Reuse current source/target capacity owners for an exact physical time shift; no hold, action, recipient or effective replacement. |
| [0051 — explicit amendment recipient authorization](0051-booking-amendment-recipient-authorization.md) | Accepted owner policy; verified integration in PR287 | Explicit per-amendment staff attestation, exact contact/proposal binding and retained withdrawal history; no public agreement or fulfillment activation. |

| [0052 — booking confirmation catalog lock order](0052-booking-confirmation-catalog-lock-order.md) | Accepted bounded correction; verified294 exact-head and post-merge integration | Acquire held-resource units then pools before initial conversion rows; preserve exact authority and expiry rollback. |

| [0053 — draft reservation parent order](0053-booking-draft-reservation-parent-order.md) | Accepted bounded clarification; verified290 exact-head and post-merge integration | Draft-target resource primitives serialize on the draft before catalog locks; preserve book/maintenance targets and existing eligibility. |

| [0054 — retained amendment recipient history](0054-booking-amendment-recipient-history.md) | Accepted bounded retained read; verified291 exact-head and post-merge integration | Known-offer immutable contact/revision history under current management, distinct from present action authority and future issued-link revocation. |

| [0055 — exact amendment agreement issue context](0055-booking-amendment-agreement-issue-context.md) | Accepted bounded private composition; verified292 exact-head and post-merge integration | Exact actor/source/customer/recipient context for a future reviewed issuer; no runtime grant, credential or no-hold policy. |

| [0056 — immutable amendment issue bindings](0056-booking-amendment-issue-bindings.md) | Accepted private issuance direction; verified293 exact-head and post-merge integration | Canonical offer scope remains unchanged; exact immutable companion and retained revocation. No runtime/public activation or effective replacement. |

| [0057 — exact amendment customer agreement context](0057-booking-amendment-customer-agreement-context.md) | Accepted private customer-context engine; verified294 exact-head and post-merge integration | Canonical decisions and immutable displayed context; legacy public/HTTP routes unchanged, explicit publication and client activation still gated. |

| [0058 — explicit amendment customer publication](0058-booking-amendment-customer-publication.md) | Accepted bounded publication direction;verified295 exact-head/post-merge integration | Version-aware original/proposed review, explicit publication, current original-issuer link retrieval and retained status/revocation; no effective replacement. |

| [0059 — retained amendment approval evidence](0059-booking-amendment-approval-evidence.md) | Bounded private read direction;verified296 exact-head/post-merge integration | Reuse canonical approval history and pinned requirements; no second ledger, writer, runtime grant or fulfillment authority. |

| [0060 — authenticated amendment approval review](0060-booking-amendment-staff-approval-review.md) | Bounded authenticated integration direction;verified297 exact-head/post-merge integration | Exact known published review and canonical approvals without draft permissions; no new ledger or fulfillment authority. |

| [0061 — recorded amendment commercial evidence](0061-booking-amendment-commercial-evidence.md) | Bounded private composition; verified298 exact-head/post-merge integration | Exact source/request/proposal lineage, acknowledged canonical customer decision and pinned approvals; historical completeness never grants fulfillment authority. |

| [0062 — retained amendment agreement and current source review](0062-booking-amendment-retained-agreement-source-review.md) | Owner-approved retained-agreement policy; verified298 exact-head/post-merge integration | Accepted agreement survives quote expiry/contact edits; exact current source/proposal review stays private/advisory, with final holds/capacity/recovery and explicit fulfillment still gated. |

| [0063 — date-only amendment fulfillment](0063-booking-amendment-fulfillment.md) | Bounded implementation; verified305 exact-head/post-merge integration | Complete supported first date-only apply with real holds, exact agreement/approvals, typed current terms, closed proposal, recovery and preserved history; Phase9 remains separate. |

| [0064 — private partner introductions](0064-private-partner-introductions.md) | Bounded implementation; verified307+308 corrective integration | Private identity handoff replaces UUID entry while retaining the existing grant aggregate, exact review/acceptance and current authority; no directory or source-data grant. |

| [0065 — explicit event-role expiry](0065-explicit-event-role-expiry.md) | Bounded implementation; verified310 exact-head/post-merge integration | Existing event assignment with explicit optional lifetime, exact retry and retained history; no enrollment, managed permission or PAC activation change. |

| [0066 — existing-account staff invitations](0066-existing-staff-membership-invitations.md) | Bounded implementation; verified311 exact-head/post-merge integration | Normal staff sign-in, exact recipient acceptance and separate scoped roles; no account creation/recovery, no-membership sign-in or PAC activation. |

| [0067 — reviewed matching Registry contacts](0067-reviewed-matching-registry-contacts.md) | Bounded implementation; verified312 exact-head/post-merge integration | Explicit equal-consent matching retention, scoped withdrawal and existing strict/current restoration; no deletion, consent combination or implicit verification. |

| [0068 — reviewed separate event draft duplication](0068-reviewed-event-draft-duplication.md) | Verified bounded PR317 workflow | Explicit new dates and safe copy choices, separate unscheduled sessions, exact retained receipt and current organization creation authority; no guests, bookings, credentials or capability activation copied. |
| [0069 — ordinary organization operational roles](0069-ordinary-organization-operational-roles.md) | Owner-approved bounded policy | Verified PR318 invited-colleague/use/revoke journey with three-code allowlist, independent tenant issuer authority and bounded expiry. No managed/platform role activation. |
| [0070 — reviewed guest import categories](0070-reviewed-guest-import-categories.md) | Verified bounded PR319 implementation under #104 | Complete category mapping → exact preview → atomic commit → export; legacy imports/identities preserved. |
| [0071 — current Registry label restoration](0071-current-registry-label-restoration.md) | Owner-approved current-state policy; complete PR321 workflow verified | Explicit selected current-label ownership, removed acknowledgement, preserved attribution/history and exact recovery; strict paths unchanged. |
| [0072 — email-proven staff enrollment](0072-email-proven-staff-enrollment.md) | Owner-approved proof policy; complete PR322 workflow verified | Complete new-recipient enrollment with email-control proof and independent roles; host fallback and legacy identities preserved. |
| [0073 — current Registry relationship restoration](0073-current-registry-relationship-restoration.md) | Owner-approved preservation policy; complete PR323 workflow verified | Ended/missing links preserved; explicitly return/keep unchanged active journalled links; new-ID re-additions stay current. |
| [0074 — tenant access inspection](0074-tenant-access-inspection.md) | Verified bounded OAC-09 workflow, PR324 | Current selected-tenant role/scope/issuer/expiry/provenance inspection and existing explicit corrections; no grant or managed-authority expansion. |
| [0075 — ongoing Registry event references](0075-ongoing-registry-event-references.md) | Owner-approved rule; bounded workflow verified in PR325 | Explicit non-overlapping ongoing links, canonical duplicate prevention, preserved participation/recipient evidence and restoration; legacy destination/alias routes require explicit ongoing review. |
| [0076 — organization contact profile](0076-organization-contact-profile.md) | Bounded #104/OAC-04 workflow verified in PR326; all five exact/actual post gates passed | Optional general business contact edit/read/clear in existing settings; actual-session authority, current revision, ordinary24-hour recovery; no PAC or public projection. |
| [0077 — recoverable RSVP policy editing](0077-recoverable-rsvp-policy-editing.md) | Bounded #104 workflow verified in PR327; all five exact/actual post gates passed | Exact local deadline selection, open-form recovery and scope/denial cleanup reuse canonical immutable RSVP publication; no server authority or schema change. |
| [0078 — atomic bulk guest custom fields](0078-atomic-bulk-guest-fields.md) | Bounded #104 workflow verified in PR328; all five exact/actual post gates passed | Existing scalar field writer/encryption/selection with one atomic transaction, actual-session authority, exact recovery and scope cleanup; no new aggregate or permission. |
| [0079 — preserved closed-event Registry overlaps](0079-preserved-closed-event-registry-overlaps.md) | Owner-approved policy; bounded #104 workflow verified in PR329 | Explicitly preserve both historical event records, keep ongoing overlaps blocked, retain current-state restoration and exact recovery. |
| [0080 — reviewed ongoing-event duplicate correction](0080-reviewed-ongoing-event-duplicate-correction.md) | Owner-approved bounded policy; verified in PR330 | Explicit operational record, separate revocation/withdrawal, original history preserved; attendance/credentials require dedicated correction. All five exact and actual post-merge checks pass. |
| [0081 — private resumable event setup](0081-private-resumable-event-setup.md) | Owner-approved privacy/expiry policy; bounded workflow verified in PR335 | Creator-private30-day explicit saves, current workspace authority, canonical reviewed creation and durable recovery; modes change presentation only. |
| [0082 — reviewed native venue layouts](0082-reviewed-native-venue-layouts.md) | Owner-approved existing-permission publication rule; bounded workflow verified in PR336 | Reuse provider-owned venue/spatial revisions; explicit geometry publication does not approve capacity or change event-pinned plans. |
| [0083 — explicit published-plan capacity confirmation](0083-explicit-published-plan-capacity-confirmation.md) | Owner-approved bounded capacity authority; bounded workflow verified in PR337 exact-head and post-merge checks | Separate scoped venue.manage confirmation of exact published plan, reviewer/time/source evidence and overlap treatment; no capacity from geometry and fresh confirmation after plan changes. |
| [0084 — reviewed internal event-plan adoption](0084-reviewed-internal-event-plan-adoption.md) | Owner-approved bounded dual-scope policy; verified in PR338 exact-head and post-merge checks | Canonical event-owned copies with explicit layers/capacity, retained history and no replacement during active allocation. |
| [0085 — reviewed manual event allocation](0085-reviewed-manual-event-allocation.md) | Three owner-approved bounded policies; verified PR339 exact-head and post-merge | allocation.manage+guest.read, explicit unassigned acknowledgement and capacity-inclusion counting; separate seating enablement, canonical revisions/locks and current-source checks. First bounded workflow verified; broader106 remains open. |
| [0086 — scoped online admission and explicit purposes](0086-scoped-online-admission-and-purpose-assignments.md) | Owner-approved policy; bounded online workflow verified in PR340 | Explicit purposes, reviewed station/device leases, pass lifecycle and human-confirmed initial arrival under existing permissions. No automatic grants; broader107 and hardware/offline/print acceptance remain open. |
| [0087 — live supervisory admission monitor](0087-live-supervisory-admission-monitor.md) | Accepted bounded engineering direction under owner autonomy; verified PR341 | Existing supervisor permissions, committed scope-local outbox delivery, SSE/snapshot reconnect and safe canonical aggregates; no new permission codes or full Cockpit acceptance. |
| [0088 — internal event checklist and assigned work](0088-internal-event-checklist-and-assigned-work.md) | Accepted bounded engineering direction under owner autonomy; verified PR342, published271 | Existing task.assign and explicitly assigned task.perform, canonical responsibilities and attributed history; no automatic grants, external conversion or advanced plan/readiness approval. |
| [0089 — explicit task-scoped staff access](0089-explicit-task-scoped-staff-access.md) | Bounded engineering direction under owner autonomy; verified PR344, published272 | Separate reviewed exact-task delegation within independent issuer coverage; responsibility stays a separate command, no org-role allowlist or managed grant expansion. |
| [0090 — reviewed production timetables](0090-reviewed-production-timetables.md) | Bounded engineering direction under owner autonomy; verified PR345, published273 | Existing event.manage plus task.assign, canonical task windows and current assigned projection, explicit review/publication and retained baselines; no resource reservation, automatic task progress or independent approval. |
| [0091 — reviewed production dependencies](0091-reviewed-production-dependencies.md) | Bounded engineering direction under owner autonomy; verified PR346, published274 | Same canonical revision head, bounded typed dependency diagnostics/advisory preview and explicit graph-aware save/review/publication; legacy receipts preserved, no automatic ripple or resource reservation. |
| [0092 — internal production cues and actuals](0092-internal-production-cues-and-actuals.md) | Bounded engineering direction under owner autonomy; verified PR347, published275 | Private reviewed run sheet over published canonical task windows; separate attributed coordination facts, no task/lifecycle execution or public programme. |
| [0093 — internal staffing plans and own-shift responses](0093-internal-staffing-plans-and-own-shift-responses.md) | Bounded engineering direction under owner autonomy; verified PR348, published276 | Exact canonical task/assignee shifts and breaks, reviewed publication and separate epoch-private staff response; no consent carry, task actual mutation, role grant or payroll. |
| [0094 — reviewed production resource coordination](0094-reviewed-production-resource-coordination.md) | Bounded engineering direction under owner autonomy; verified PR349, published277 | One confirmed linked booking and exact canonical timetable, independent booking authority, explicit quantity/time review/publication/withdrawal; no new reservations or grants. |
| [0095 — explicit internal task readiness verification](0095-explicit-internal-task-readiness-verification.md) | Bounded engineering direction under owner autonomy; verified PR350, published278 | Canonical completed task evidence, explicit named qualification/independence, attributed verification and validity; no task mutation, external clearance or automatic owning-action approval. |
| [0096 — recorded external prerequisite coordination](0096-recorded-external-prerequisite-coordination.md) | Bounded direction under owner autonomy; verified PR352, published279 | Explicit optional module review and staff-recorded request/schedule/minimal completion/correction/history; no external clearance, ordinary task progress, grant or owning approval. |

| [0097 — reviewed production publication approvals](0097-reviewed-production-publication-approvals.md) | Bounded engineering direction under owner autonomy; complete bounded workflow verified PR353, published280 | Optional reviewed per-event policy, exact canonical graph/source pins, independent current quorum and explicit owning publication; no new permission or whole EPW-M4 acceptance. |
| [0098 — internal ordinary operational issues](0098-internal-operational-issue-workflow.md) | Accepted bounded direction; complete workflow verified in PR358 | Current coordination/explicit assigned-task authority, author-only encrypted context, tenant-defined event-local severity and retained resolution/reopening; no new managed permission or owning-domain mutation. |
| [0099 — ordered production-publication review](0099-ordered-production-publication-review.md) | Bounded engineering direction under owner autonomy; implementation pending | Explicit ordered stage policies and stage-bound current independent review through the existing production-publication workflow; legacy behavior/canonical cores preserved. |
