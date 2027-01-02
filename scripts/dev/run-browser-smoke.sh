#!/usr/bin/env bash
# Run the CI browser smoke tests using the pinned browsers and OS libraries.
set -Eeuo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
playwright_image='mcr.microsoft.com/playwright:v1.56.1-noble@sha256:f1e7e01021efd65dd1a2c56064be399f3e4de00fd021ac561325f2bfbb2b837a'

case "${1:-}" in
  email-studio)
    script='email-studio-browser-smoke.mjs'
    base_url_env='EVENTOR_EMAIL_STUDIO_BROWSER_BASE_URL'
    ;;
  event-series)
    script='event-series-browser-smoke.mjs'
    base_url_env='EVENTOR_EVENT_SERIES_BROWSER_BASE_URL'
    ;;
  checklist-templates)
    script='checklist-template-browser-smoke.mjs'
    base_url_env='EVENTOR_CHECKLIST_TEMPLATE_BROWSER_BASE_URL'
    ;;
  event-handover)
    script='event-handover-browser-smoke.mjs'
    base_url_env='EVENTOR_HANDOVER_BROWSER_BASE_URL'
    ;;
  conditional-production-approvals)
    script='conditional-production-approval-browser-smoke.mjs'
    base_url_env='EVENTOR_CONDITIONAL_APPROVAL_BROWSER_BASE_URL'
    ;;
  staged-production-approvals)
    script='staged-production-approval-browser-smoke.mjs'
    base_url_env='EVENTOR_STAGED_APPROVAL_BROWSER_BASE_URL'
    ;;
  operational-issues)
    script='operational-issue-browser-smoke.mjs'
    base_url_env='EVENTOR_ISSUE_BROWSER_BASE_URL'
    ;;
  production-approvals)
    script='production-approval-browser-smoke.mjs'
    base_url_env='EVENTOR_PRODUCTION_APPROVAL_BROWSER_BASE_URL'
    ;;
  external-prerequisites)
    script='external-prerequisite-browser-smoke.mjs'
    base_url_env='EVENTOR_EXTERNAL_BROWSER_BASE_URL'
    ;;
  readiness)
    script='readiness-browser-smoke.mjs'
    base_url_env='EVENTOR_READINESS_BROWSER_BASE_URL'
    ;;
  production-resources)
    script='production-resources-browser-smoke.mjs'
    base_url_env='EVENTOR_RESOURCE_BROWSER_BASE_URL'
    ;;
  internal-staffing)
    script='internal-staffing-browser-smoke.mjs'
    base_url_env='EVENTOR_STAFFING_BROWSER_BASE_URL'
    ;;
  production-cues)
    script='production-cues-browser-smoke.mjs'
    base_url_env='EVENTOR_CUE_BROWSER_BASE_URL'
    ;;
  production-dependencies)
    script='production-dependencies-browser-smoke.mjs'
    base_url_env='EVENTOR_DEPENDENCY_BROWSER_BASE_URL'
    ;;
  production-timetable)
    script='production-timetable-browser-smoke.mjs'
    base_url_env='EVENTOR_TIMETABLE_BROWSER_BASE_URL'
    ;;
  task-access)
    script='task-access-browser-smoke.mjs'
    base_url_env='EVENTOR_TASK_ACCESS_BROWSER_BASE_URL'
    ;;
  event-checklist)
    script='event-checklist-browser-smoke.mjs'
    base_url_env='EVENTOR_CHECKLIST_BROWSER_BASE_URL'
    ;;
  admission-monitor)
    script='admission-monitor-browser-smoke.mjs'
    base_url_env='EVENTOR_MONITOR_BROWSER_BASE_URL'
    ;;
  online-admission)
    script='admission-browser-smoke.mjs'
    base_url_env='EVENTOR_ADMISSION_BROWSER_BASE_URL'
    ;;
  manual-allocation)
    script='manual-allocation-browser-smoke.mjs'
    base_url_env='EVENTOR_MANUAL_BROWSER_BASE_URL'
    ;;
  event-plan)
    script='event-plan-browser-smoke.mjs'
    base_url_env='EVENTOR_EVENT_PLAN_BROWSER_BASE_URL'
    ;;
  venue-capacity)
    script='venue-capacity-browser-smoke.mjs'
    base_url_env='EVENTOR_VENUE_CAPACITY_BROWSER_BASE_URL'
    ;;
  venue-layout)
    script='venue-layout-browser-smoke.mjs'
    base_url_env='EVENTOR_VENUE_LAYOUT_BROWSER_BASE_URL'
    ;;
  event-setup)
    script='event-setup-browser-smoke.mjs'
    base_url_env='EVENTOR_EVENT_SETUP_BROWSER_BASE_URL'
    ;;
  operational-event-registry-overlap)
    script='operational-event-registry-overlap-browser-smoke.mjs'
    base_url_env='EVENTOR_CLOSED_OVERLAP_BASE_URL'
    ;;
  closed-event-registry-overlap)
    script='closed-event-registry-overlap-browser-smoke.mjs'
    base_url_env='EVENTOR_CLOSED_OVERLAP_BASE_URL'
    ;;
  bulk-guest-fields)
    script='bulk-guest-fields-browser-smoke.mjs'
    base_url_env='EVENTOR_BULK_FIELDS_BASE_URL'
    ;;
  organization-contact-profile)
    script='organization-contact-profile-browser-smoke.mjs'
    base_url_env='EVENTOR_ORG_CONTACT_BASE_URL'
    ;;
  ongoing-registry-merge)
    script='ongoing-registry-merge-browser-smoke.mjs'
    base_url_env='EVENTOR_ONGOING_REGISTRY_BASE_URL'
    ;;
  tenant-access-inspection)
    script='tenant-access-inspection-browser-smoke.mjs'
    base_url_env='EVENTOR_TENANT_ACCESS_BASE_URL'
    ;;
  email-enrollment)
    script='email-proven-enrollment-browser-smoke.mjs'
    base_url_env='EVENTOR_EMAIL_ENROLLMENT_BASE_URL'
    ;;
  current-relationship-restoration)
    script='current-relationship-restoration-browser-smoke.mjs'
    base_url_env='EVENTOR_CURRENT_RELATIONSHIP_BASE_URL'
    ;;
  current-label-restoration)
    script='current-label-restoration-browser-smoke.mjs'
    base_url_env='EVENTOR_CURRENT_LABEL_BASE_URL'
    ;;
  guest-import-categories)
    script='guest-import-categories-browser-smoke.mjs'
    base_url_env='EVENTOR_CATEGORY_IMPORT_BASE_URL'
    ;;
  operational-roles)
    script='organization-operational-roles-browser-smoke.mjs'
    base_url_env='EVENTOR_OPERATIONAL_ROLES_BROWSER_BASE_URL'
    ;;
  event-portfolio)
    script='event-portfolio-browser-smoke.mjs'
    base_url_env='EVENTOR_EVENT_PORTFOLIO_BROWSER_BASE_URL'
    ;;
  event-draft-copy)
    script='event-draft-copy-browser-smoke.mjs'
    base_url_env='EVENTOR_EVENT_COPY_BROWSER_BASE_URL'
    ;;
  event-local-time)
    script='event-local-time-browser-smoke.mjs'
    base_url_env='EVENTOR_EVENT_TIME_BROWSER_BASE_URL'
    ;;
  event-draft-recovery)
    script='event-draft-recovery-browser-smoke.mjs'
    base_url_env='EVENTOR_EVENT_DRAFT_BROWSER_BASE_URL'
    ;;
  registry-matching-contacts)
    script='registry-matching-contacts-browser-smoke.mjs'
    base_url_env='EVENTOR_MATCHING_CONTACT_BROWSER_BASE_URL'
    ;;
  staff-invitation)
    script='staff-invitation-browser-smoke.mjs'
    base_url_env='EVENTOR_STAFF_INVITATION_BROWSER_BASE_URL'
    ;;
  booking-amendment-fulfillment)
    script='booking-amendment-fulfillment-browser-smoke.mjs'
    base_url_env='EVENTOR_AMENDMENT_BROWSER_BASE_URL'
    ;;
  booking-amendment-approval)
    script='booking-amendment-approval-review-browser-smoke.mjs'
    base_url_env='EVENTOR_AMENDMENT_BROWSER_BASE_URL'
    ;;
  booking-amendment-publication)
    script='booking-amendment-publication-browser-smoke.mjs'
    base_url_env='EVENTOR_AMENDMENT_BROWSER_BASE_URL'
    ;;
  booking-offer-labels)
    script='booking-offer-space-label-browser-smoke.mjs'
    base_url_env='EVENTOR_OFFER_LABEL_BROWSER_BASE_URL'
    ;;
  booking-amendment)
    script='booking-amendment-staff-browser-smoke.mjs'
    base_url_env='EVENTOR_AMENDMENT_BROWSER_BASE_URL'
    ;;
  booking-notice-email)
    script='booking-notice-email-browser-smoke.mjs'
    base_url_env='EVENTOR_NOTICE_EMAIL_BROWSER_BASE_URL'
    ;;
  booking-date-change)
    script='booking-date-change-browser-smoke.mjs'
    base_url_env='EVENTOR_BOOKING_DATE_BROWSER_BASE_URL'
    ;;
  disruption-completion)
    script='disruption-completion-browser-smoke.mjs'
    base_url_env='EVENTOR_COMPLETION_BROWSER_BASE_URL'
    ;;
  reviewed-event-change)
    script='reviewed-event-change-browser-smoke.mjs'
    base_url_env='EVENTOR_REVIEWED_CHANGE_BROWSER_BASE_URL'
    ;;
  partner-notice-transfer)
    script='partner-notice-transfer-browser-smoke.mjs'
    base_url_env='EVENTOR_NOTICE_TRANSFER_BROWSER_BASE_URL'
    ;;
  event-partner-booking)
    script='event-partner-booking-browser-smoke.mjs'
    base_url_env='EVENTOR_PARTNER_BOOKING_BROWSER_BASE_URL'
    ;;
  collaboration-grants)
    script='collaboration-grant-browser-smoke.mjs'
    base_url_env='EVENTOR_COLLABORATION_BROWSER_BASE_URL'
    ;;
  disruption-response-plan)
    script='disruption-response-plan-browser-smoke.mjs'
    base_url_env='EVENTOR_RESPONSE_PLAN_BROWSER_BASE_URL'
    ;;
  event-disruption-inbox)
    script='event-disruption-inbox-browser-smoke.mjs'
    base_url_env='EVENTOR_EVENT_INBOX_BROWSER_BASE_URL'
    ;;
  event-booking-links)
    script='event-booking-links-browser-smoke.mjs'
    base_url_env='EVENTOR_BOOKING_LINK_BROWSER_BASE_URL'
    ;;
  registry-relationship-merge)
    script='registry-relationship-merge-browser-smoke.mjs'
    base_url_env='EVENTOR_RELATIONSHIP_MERGE_BROWSER_BASE_URL'
    ;;
  registry-label-filter)
    script='registry-label-filter-browser-smoke.mjs'
    base_url_env='EVENTOR_LABEL_FILTER_BROWSER_BASE_URL'
    ;;
  registry-label-merge)
    script='registry-label-merge-browser-smoke.mjs'
    base_url_env='EVENTOR_LABEL_MERGE_BROWSER_BASE_URL'
    ;;
  event-guest-bulk-name-reset)
    script='event-guest-bulk-name-reset-browser-smoke.mjs'
    base_url_env='EVENTOR_BULK_NAME_RESET_BROWSER_BASE_URL'
    ;;
  event-rsvp-settings)
    script='event-rsvp-settings-browser-smoke.mjs'
    base_url_env='EVENTOR_RSVP_SETTINGS_BROWSER_BASE_URL'
    ;;
  workspace-access)
    script='workspace-access-browser-smoke.mjs'
    base_url_env='EVENTOR_WORKSPACE_BROWSER_BASE_URL'
    ;;
  registry-labels)
    script='registry-labels-browser-smoke.mjs'
    base_url_env='EVENTOR_REGISTRY_LABELS_BROWSER_BASE_URL'
    ;;
  staff-shell)
    script='staff-shell-browser-smoke.mjs'
    base_url_env='EVENTOR_STAFF_SHELL_BROWSER_BASE_URL'
    ;;
  session)
    script='session-browser-smoke.mjs'
    base_url_env='EVENTOR_BROWSER_BASE_URL'
    ;;
  guest-invitation)
    script='guest-invitation-browser-smoke.mjs'
    base_url_env='EVENTOR_GUEST_BROWSER_BASE_URL'
    ;;
  organization-access)
    script='organization-access-browser-smoke.mjs'
    base_url_env='EVENTOR_ACCESS_BROWSER_BASE_URL'
    ;;
  booking-disruption)
    script='booking-disruption-browser-smoke.mjs'
    base_url_env='EVENTOR_DISRUPTION_BROWSER_BASE_URL'
    ;;
  public-booking-cancellation)
    script='public-booking-cancellation-browser-smoke.mjs'
    base_url_env='EVENTOR_CANCELLATION_BROWSER_BASE_URL'
    ;;
  registry-contact-merge)
    script='registry-contact-merge-browser-smoke.mjs'
    base_url_env='EVENTOR_CONTACT_MERGE_BROWSER_BASE_URL'
    ;;
  registry-reference-merge)
    script='registry-reference-merge-browser-smoke.mjs'
    base_url_env='EVENTOR_REFERENCE_MERGE_BROWSER_BASE_URL'
    ;;
  event-guest-bulk-groups)
    script='event-guest-bulk-groups-browser-smoke.mjs'
    base_url_env='EVENTOR_BULK_GROUPS_BROWSER_BASE_URL'
    ;;
  registry-restoration)
    script='registry-restoration-browser-smoke.mjs'
    base_url_env='EVENTOR_RESTORATION_BROWSER_BASE_URL'
    ;;
  *)
    printf 'Usage: bash scripts/dev/run-browser-smoke.sh {email-studio|event-series|checklist-templates|event-handover|conditional-production-approvals|staged-production-approvals|operational-issues|production-approvals|external-prerequisites|readiness|production-resources|internal-staffing|production-cues|production-dependencies|production-timetable|task-access|event-checklist|admission-monitor|online-admission|manual-allocation|event-plan|venue-capacity|venue-layout|event-setup|operational-event-registry-overlap|closed-event-registry-overlap|bulk-guest-fields|organization-contact-profile|ongoing-registry-merge|tenant-access-inspection|email-enrollment|current-relationship-restoration|current-label-restoration|guest-import-categories|operational-roles|event-portfolio|event-draft-copy|event-local-time|event-draft-recovery|registry-matching-contacts|staff-invitation|booking-amendment-fulfillment|booking-amendment-approval|booking-amendment-publication|booking-amendment|booking-notice-email|booking-date-change|disruption-completion|reviewed-event-change|disruption-response-plan|partner-notice-transfer|event-partner-booking|collaboration-grants|event-disruption-inbox|event-booking-links|registry-label-filter|registry-relationship-merge|registry-label-merge|event-guest-bulk-name-reset|event-rsvp-settings|workspace-access|registry-labels|staff-shell|session|guest-invitation|organization-access|booking-disruption|public-booking-cancellation|registry-contact-merge|registry-reference-merge|registry-restoration|event-guest-bulk-groups}\n' >&2
    exit 2
    ;;
esac

browser_env=()
if [[ "${1:-}" == closed-event-registry-overlap || "${1:-}" == operational-event-registry-overlap ]]; then
  browser_env+=(--env "EVENTOR_CLOSED_OVERLAP_FIXTURE=${EVENTOR_CLOSED_OVERLAP_FIXTURE:?Prepare owned synthetic closed-overlap fixture}")
fi
if [[ "${1:-}" == bulk-guest-fields ]]; then
  browser_env+=(--env "EVENTOR_BULK_FIELDS_FIXTURE=${EVENTOR_BULK_FIELDS_FIXTURE:?Prepare owned synthetic bulk field fixture}")
fi
if [[ "${1:-}" == organization-contact-profile ]]; then
  browser_env+=(--env "EVENTOR_ORG_CONTACT_FIXTURE=${EVENTOR_ORG_CONTACT_FIXTURE:?Prepare owned synthetic organization contact fixture}")
fi
if [[ "${1:-}" == ongoing-registry-merge ]]; then
  browser_env+=(--env "EVENTOR_ONGOING_REGISTRY_FIXTURE=${EVENTOR_ONGOING_REGISTRY_FIXTURE:?Prepare owned synthetic ongoing Registry fixture}")
fi
if [[ "${1:-}" == tenant-access-inspection ]]; then
  browser_env+=(--env "EVENTOR_TENANT_ACCESS_FIXTURE=${EVENTOR_TENANT_ACCESS_FIXTURE:?Prepare synthetic operator and colleagues}")
fi
if [[ "${1:-}" == current-relationship-restoration ]]; then
  browser_env+=(--env "EVENTOR_CURRENT_RELATIONSHIP_FIXTURE=${EVENTOR_CURRENT_RELATIONSHIP_FIXTURE:?Prepare synthetic operator}")
fi
if [[ "${1:-}" == email-enrollment ]]; then
  browser_env+=(--env "EVENTOR_EMAIL_ENROLLMENT_FIXTURE=${EVENTOR_EMAIL_ENROLLMENT_FIXTURE:?Prepare isolated email fixture}")
fi
if [[ "${1:-}" == booking-amendment-fulfillment ]]; then
  browser_env+=(--env "EVENTOR_FULFILLMENT_FIXTURE=${EVENTOR_FULFILLMENT_FIXTURE:?Prepare synthetic fulfillment fixtures}")
fi
browser_mounts=()
if [[ "${1:-}" == email-studio ]]; then
  for studio_variable in EVENTOR_EMAIL_STUDIO_BROWSER_FIXTURES EVENTOR_EMAIL_STUDIO_WORKER_URL EVENTOR_EMAIL_STUDIO_OWNED_DATABASE EVENTOR_EMAIL_STUDIO_CONTACT_KEY EVENTOR_EMAIL_STUDIO_DELIVERY_KEY; do
    [[ -n "${!studio_variable:-}" ]] || { printf 'Missing owned Studio browser configuration: %s\n' "$studio_variable" >&2; exit 2; }
    browser_env+=(--env "$studio_variable=${!studio_variable}")
  done
  studio_ca="$(realpath "${NODE_EXTRA_CA_CERTS:?Owned fixture CA required}")"
  [[ -f "$studio_ca" ]] || exit 2
  browser_mounts+=(--mount "type=bind,source=$repo/apps/api/dist,target=/work/dist,readonly")
  browser_mounts+=(--mount "type=bind,source=$studio_ca,target=/work/studio-ca.pem,readonly")
  browser_env+=(--env NODE_EXTRA_CA_CERTS=/work/studio-ca.pem)
fi
if [[ "${1:-}" == event-series ]]; then
  browser_env+=(--env "EVENTOR_EVENT_SERIES_BROWSER_FIXTURES=${EVENTOR_EVENT_SERIES_BROWSER_FIXTURES:?Prepare owned finite series fixtures}")
fi
if [[ "${1:-}" == checklist-templates ]]; then
  browser_env+=(--env "EVENTOR_CHECKLIST_TEMPLATE_BROWSER_FIXTURES=${EVENTOR_CHECKLIST_TEMPLATE_BROWSER_FIXTURES:?Prepare owned checklist template fixtures}")
fi
if [[ "${1:-}" == event-handover ]]; then
  browser_env+=(--env "EVENTOR_HANDOVER_BROWSER_FIXTURES=${EVENTOR_HANDOVER_BROWSER_FIXTURES:?Prepare owned handover fixtures}")
fi
if [[ "${1:-}" == conditional-production-approvals ]]; then
  browser_env+=(--env "EVENTOR_CONDITIONAL_APPROVAL_BROWSER_FIXTURES=${EVENTOR_CONDITIONAL_APPROVAL_BROWSER_FIXTURES:?Prepare owned conditional approval fixtures}")
fi
if [[ "${1:-}" == staged-production-approvals ]]; then
  browser_env+=(--env "EVENTOR_STAGED_APPROVAL_BROWSER_FIXTURES=${EVENTOR_STAGED_APPROVAL_BROWSER_FIXTURES:?Prepare owned ordered approval fixtures}")
fi
if [[ "${1:-}" == operational-issues ]]; then
  browser_env+=(--env "EVENTOR_ISSUE_BROWSER_FIXTURES=${EVENTOR_ISSUE_BROWSER_FIXTURES:?Prepare owned issue fixtures}")
fi
if [[ "${1:-}" == production-approvals ]]; then
  browser_env+=(--env "EVENTOR_PRODUCTION_APPROVAL_BROWSER_FIXTURES=${EVENTOR_PRODUCTION_APPROVAL_BROWSER_FIXTURES:?Prepare owned approval fixtures}")
fi
if [[ "${1:-}" == external-prerequisites ]]; then
  browser_env+=(--env "EVENTOR_EXTERNAL_BROWSER_FIXTURES=${EVENTOR_EXTERNAL_BROWSER_FIXTURES:?Prepare owned external coordination fixtures}")
fi
if [[ "${1:-}" == readiness ]]; then
  browser_env+=(--env "EVENTOR_READINESS_BROWSER_FIXTURES=${EVENTOR_READINESS_BROWSER_FIXTURES:?Prepare owned readiness fixtures}")
fi
if [[ "${1:-}" == production-resources ]]; then
  browser_env+=(--env "EVENTOR_RESOURCE_BROWSER_FIXTURES=${EVENTOR_RESOURCE_BROWSER_FIXTURES:?Prepare owned production resource fixtures}")
fi
if [[ "${1:-}" == internal-staffing ]]; then
  browser_env+=(--env "EVENTOR_STAFFING_BROWSER_FIXTURES=${EVENTOR_STAFFING_BROWSER_FIXTURES:?Prepare owned internal staffing fixtures}")
fi
if [[ "${1:-}" == production-cues ]]; then
  browser_env+=(--env "EVENTOR_CUE_BROWSER_FIXTURES=${EVENTOR_CUE_BROWSER_FIXTURES:?Prepare owned production cue fixtures}")
fi
if [[ "${1:-}" == production-dependencies ]]; then
  browser_env+=(--env "EVENTOR_DEPENDENCY_BROWSER_FIXTURES=${EVENTOR_DEPENDENCY_BROWSER_FIXTURES:?Prepare owned production dependency fixtures}")
fi
if [[ "${1:-}" == production-timetable ]]; then
  browser_env+=(--env "EVENTOR_TIMETABLE_BROWSER_FIXTURES=${EVENTOR_TIMETABLE_BROWSER_FIXTURES:?Prepare owned timetable fixtures}")
fi
if [[ "${1:-}" == task-access ]]; then
  browser_env+=(--env "EVENTOR_TASK_ACCESS_BROWSER_FIXTURES=${EVENTOR_TASK_ACCESS_BROWSER_FIXTURES:?Prepare owned task access fixtures}")
fi
if [[ "${1:-}" == event-checklist ]]; then
  browser_env+=(--env "EVENTOR_CHECKLIST_BROWSER_FIXTURES=${EVENTOR_CHECKLIST_BROWSER_FIXTURES:?Prepare owned checklist fixtures}")
fi
if [[ "${1:-}" == admission-monitor ]]; then
  browser_env+=(--env "EVENTOR_MONITOR_BROWSER_FIXTURES=${EVENTOR_MONITOR_BROWSER_FIXTURES:?Prepare owned monitor fixtures}")
fi
if [[ "${1:-}" == online-admission ]]; then
  browser_env+=(--env "EVENTOR_ADMISSION_BROWSER_FIXTURES=${EVENTOR_ADMISSION_BROWSER_FIXTURES:?Prepare owned admission fixtures}")
  browser_mounts+=(--mount "type=bind,source=$repo/apps/staff-web/node_modules/@zxing/browser,target=/work/zxing-browser,readonly")
  browser_mounts+=(--mount "type=bind,source=$repo/apps/staff-web/node_modules/jsqr,target=/work/jsqr,readonly")
  browser_mounts+=(--mount "type=bind,source=$repo/apps/staff-web/dist/assets,target=/work/admission-assets,readonly")
  browser_env+=(--env EVENTOR_ADMISSION_QR_BUILT_DIR=/work/admission-assets)
fi
if [[ "${1:-}" == manual-allocation ]]; then
  browser_env+=(--env "EVENTOR_MANUAL_BROWSER_FIXTURES=${EVENTOR_MANUAL_BROWSER_FIXTURES:?Prepare owned manual allocation fixtures}")
fi
if [[ "${1:-}" == event-plan ]]; then
  browser_env+=(--env "EVENTOR_EVENT_PLAN_FIXTURE=${EVENTOR_EVENT_PLAN_FIXTURE:?Prepare the owned event-plan fixture}")
fi
if [[ "${1:-}" == event-setup ]]; then
  browser_env+=(--env "EVENTOR_EVENT_SETUP_FIXTURE=${EVENTOR_EVENT_SETUP_FIXTURE:?Prepare the owned synthetic setup fixture}")
fi
if [[ "${1:-}" == venue-layout || "${1:-}" == venue-capacity ]]; then
  browser_env+=(--env "EVENTOR_VENUE_LAYOUT_FIXTURE=${EVENTOR_VENUE_LAYOUT_FIXTURE:?Prepare the owned native layout fixture}")
fi
if [[ "${1:-}" == booking-amendment-approval ]]; then
  browser_env+=(--env "EVENTOR_AMENDMENT_APPROVAL_FIXTURE=${EVENTOR_AMENDMENT_APPROVAL_FIXTURE:?Prepare synthetic staff approval fixtures}")
fi
if [[ "${1:-}" == booking-amendment-publication ]]; then
  browser_env+=(--env "EVENTOR_AMENDMENT_PUBLIC_FIXTURE=${EVENTOR_AMENDMENT_PUBLIC_FIXTURE:?Prepare synthetic customer fixtures}")
fi
if [[ "${1:-}" == booking-amendment ]]; then
  browser_env+=(--env "EVENTOR_AMENDMENT_BROWSER_FIXTURE=${EVENTOR_AMENDMENT_BROWSER_FIXTURE:?Prepare the synthetic amendment fixture}")
fi
if [[ "${1:-}" == email-studio || "${1:-}" == event-series || "${1:-}" == checklist-templates || "${1:-}" == event-handover || "${1:-}" == conditional-production-approvals || "${1:-}" == staged-production-approvals || "${1:-}" == operational-issues || "${1:-}" == production-approvals || "${1:-}" == external-prerequisites || "${1:-}" == readiness || "${1:-}" == production-resources || "${1:-}" == internal-staffing || "${1:-}" == production-cues || "${1:-}" == production-dependencies || "${1:-}" == production-timetable || "${1:-}" == task-access || "${1:-}" == event-checklist || "${1:-}" == manual-allocation || "${1:-}" == event-plan || "${1:-}" == venue-capacity || "${1:-}" == venue-layout || "${1:-}" == operational-roles || "${1:-}" == event-portfolio || "${1:-}" == event-draft-copy || "${1:-}" == event-local-time || "${1:-}" == event-draft-recovery || "${1:-}" == booking-amendment || "${1:-}" == organization-access || "${1:-}" == staff-invitation || "${1:-}" == registry-matching-contacts ]]; then
  if [[ -n "${EVENTOR_REVIEW_CAPTURE_DIR:-}" ]]; then
    capture_dir="$(realpath "$EVENTOR_REVIEW_CAPTURE_DIR")"
    [[ "$capture_dir" == "$repo/.eventor-dev/captures/"* && -d "$capture_dir" ]] || {
      printf 'Use an existing ignored .eventor-dev/captures subdirectory for synthetic review captures.\n' >&2
      exit 2
    }
    chmod g+rwx "$capture_dir"
    browser_env+=(--env EVENTOR_REVIEW_CAPTURE_DIR=/captures)
    browser_mounts+=(--group-add "$(stat -c '%g' "$capture_dir")")
    browser_mounts+=(--mount "type=bind,source=$capture_dir,target=/captures")
  fi
fi
if [[ "${1:-}" == current-label-restoration ]]; then
  browser_env+=(--env "EVENTOR_CURRENT_LABEL_FIXTURE=${EVENTOR_CURRENT_LABEL_FIXTURE:?Prepare synthetic operator}")
fi
if [[ -v "$base_url_env" ]]; then
  browser_env+=(--env "$base_url_env=${!base_url_env}")
fi

if [[ "${1:-}" == email-studio && "${EVENTOR_EMAIL_STUDIO_BROWSER_NATIVE:-0}" == 1 ]]; then
  # Explicit socket-only native acceptance after the same fixture/capture validation.
  exec node "$repo/apps/api/scripts/$script"
fi

docker run --rm --init --network host --shm-size=256m \
  --user pwuser --cap-drop ALL --security-opt no-new-privileges \
  --mount "type=bind,source=$repo/apps/api/scripts,target=/work/scripts,readonly" \
  --mount "type=bind,source=$repo/apps/api/node_modules,target=/work/node_modules,readonly" \
  --workdir /work --env HOME=/home/pwuser "${browser_env[@]}" "${browser_mounts[@]}" \
  "$playwright_image" node "scripts/$script"
