import {createEmailStudioApi} from './email-studio-api.ts';
import {createOperationalIssuesApi} from './operational-issues-api.ts';
import {createEventHandoverApi} from './event-handover-api.ts';
import {createChecklistTemplateApi} from './checklist-template-api.ts';
import {createEventSeriesApi} from './event-series-api.ts';
import {createProductionApprovalsApi} from './production-approvals-api.ts';
import {createReadinessApi} from './readiness-api.ts';
import {createExternalPrerequisitesApi} from './external-prerequisites-api.ts';
import {createProductionResourcesApi} from './production-resources-api.ts';
import {createInternalStaffingApi} from './internal-staffing-api.ts';
import {createProductionCueApi} from './production-cues-api.ts';
import {createProductionDependencyApi} from './production-dependencies-api.ts';
import {createProductionTimetableApi} from './production-timetable-api.ts';
import {createOnlineAdmissionApi} from './online-admission-api.ts';
import {createEventChecklistApi} from './event-checklist-api.ts';
import {createTaskAccessApi} from './task-access-api.ts';
import {createEventPlanApi} from './event-plan-api.ts';
import {createManualAllocationApi} from './manual-allocation-api.ts';
export type * from '../../../packages/contracts/manual-allocation.js';
export type {EventPlanWorkspace,EventPlanReview,EventPlanChoices,EventPlanAdoptBody,EventPlanReceipt,EventPlanWithdrawal,EventPlanWithdrawBody,EventPlanSourceUses} from '../../../packages/contracts/event-plan.js';
import type {VenueCapacityWorkspace,VenueCapacityReviewBody,VenueCapacityReview,VenueCapacityConfirmBody,VenueCapacityReceipt} from '../../../packages/contracts/venue-capacity.js';
export type {VenueCapacityDocument,VenueCapacityLimit,VenueCapacityWorkspace,VenueCapacityReview,VenueCapacityConfirmBody,VenueCapacityReceipt} from '../../../packages/contracts/venue-capacity.js';
import type {EventSetupWorkspace,EventSetupDraft,EventSetupSaveBody,EventSetupSaveReceipt,EventSetupMode,EventSetupReview,EventSetupApplyBody,EventSetupApplyReceipt,EventSetupDiscardReceipt} from '../../../packages/contracts/event-setup.js';
import type {VenueEditorWorkspace,VenueEditorSpacePage,VenueLayoutPage,VenueLayoutDraft,VenueCreateBody,VenueCreateReceipt,VenueSpaceCreateBody,VenueSpaceCreateReceipt,VenueLayoutStartBody,VenueLayoutSaveBody,VenueLayoutSaveReceipt,VenueLayoutReview,VenueLayoutPublishBody,VenueLayoutPublishReceipt} from '../../../packages/contracts/venue-layout.js';
export type {LayoutPoint,LayoutGeometry,LayoutObjectKind,LayoutFeatureKind,LayoutLayer,LayoutObject,VenueLayoutDocument,VenueSummary,VenueSpaceSummary,VenueLayoutSummary,VenueEditorWorkspace,VenueEditorSpacePage,VenueLayoutPage,VenueLayoutDraft,VenueCreateBody,VenueCreateReceipt,VenueSpaceCreateBody,VenueSpaceCreateReceipt,VenueLayoutStartBody,VenueLayoutSaveBody,VenueLayoutSaveReceipt,VenueLayoutReview,VenueLayoutPublishBody,VenueLayoutPublishReceipt} from '../../../packages/contracts/venue-layout.js';
export type {EventSetupWorkspace,EventSetupDraft,EventSetupSaveBody,EventSetupSaveReceipt,EventSetupMode,EventSetupStep,EventSetupInput,EventSetupReview,EventSetupApplyBody,EventSetupApplyReceipt} from '../../../packages/contracts/event-setup.js';

export interface ApiProblem {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly requestId?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(message: string, status: number, code: string, requestId?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

const apiBase = (import.meta.env?.VITE_API_BASE_URL || "/api").replace(/\/$/, "");
const csrfCookieName = "__Host-eventor_csrf";

function readCookie(name: string): string | null {
  const prefix = `${name}=`;
  const item = document.cookie.split(";").map((value) => value.trim()).find((value) => value.startsWith(prefix));
  if (!item) return null;
  try {
    return decodeURIComponent(item.slice(prefix.length));
  } catch {
    return null;
  }
}

function idempotencyKey(): string {
  if (!globalThis.crypto?.randomUUID) {
    throw new Error("This browser does not support secure request identifiers.");
  }
  return globalThis.crypto.randomUUID();
}

async function request<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    body?: unknown;
    idempotent?: boolean;
    idempotencyKey?: string;
    extraHeaders?: Record<string, string>;
    credentials?: RequestCredentials;
    skipCsrf?: boolean;
    keepalive?: boolean;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const headers = new Headers({ Accept: "application/json" });
  if (options.body !== undefined) headers.set("Content-Type", "application/json");

  for (const [name, value] of Object.entries(options.extraHeaders ?? {})) headers.set(name, value);
  if (method !== "GET") {
    const csrf = readCookie(csrfCookieName);
    if (path !== "/auth/session" && !options.skipCsrf && !csrf) {
      throw new Error("The CSRF cookie is missing. Sign in again before continuing.");
    }
    if (csrf && !options.skipCsrf) headers.set("X-CSRF-Token", csrf);
    if (options.idempotent) headers.set("Idempotency-Key", options.idempotencyKey ?? idempotencyKey());
  }

  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers,
    credentials: options.credentials ?? "include",
    cache: "no-store",
    keepalive: options.keepalive,
    ...(options.signal ? {signal:options.signal} : {}),
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  if (response.status === 204) return undefined as T;
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const problem = payload && typeof payload === "object" ? payload as Partial<ApiProblem> : {};
    const message = typeof problem.title === "string"
      ? problem.title
      : `Request failed (HTTP ${response.status}).`;
    throw new ApiError(message, response.status, problem.code ?? "REQUEST_FAILED", problem.requestId);
  }
  return payload as T;
}

export interface Envelope<T> {
  data: T;
}

export interface Principal {
  userId: string;
  platformAdmin?: boolean;
  organizationId: string;
  membershipId: string;
  userLocale: "bs-BA" | "en" | null;
  organizationDefaultLocale: "bs-BA" | "en";
  memberships?: Array<{
    membershipId: string;
    organizationId: string;
    organizationSlug: string;
    organizationName: string;
    selected: boolean;
  }>;
}

export type OrganizationAccessScope = "organization" | "venue" | "space" | "booking" | "event" | "task";

export interface DisruptionBooking {
  bookingId: string;
  bookingCode: string;
  status: string;
}

export interface BookingDisruptionNotice {
  noticeId: string;
  noticeCode: string;
  reasonCategory: string;
  publicSummary: string;
  affectedFrom: string | null;
  affectedUntil: string | null;
  issuedAt: string;
}

export interface OrganizationContactDetails {
  email: string | null; phone: string | null; website: string | null; address: string | null;
}

export interface OrganizationProfile {
  contactDetails: OrganizationContactDetails;
  name: string;
  operatingProfile: "venue_provider" | "event_organizer" | "hybrid";
  defaultTimezone: string;
  revision: number;
  canManage: boolean;
}

export type OperationalPermissionCode = "event.manage" | "guest.registry.read" | "guest.registry.manage";
export interface OperationalRoleDefinition {
  roleId: string; code: string; name: string; description: string | null;
  permissionCodes: OperationalPermissionCode[]; definitionHash: string; retiredAt: string | null;
}
export type OperationalRoleContext = { available: false; reasonCode: "INDEPENDENT_TENANT_AUTHORITY_REQUIRED" } | {
  available: true; actorMembershipId: string;
  permissions: { code: OperationalPermissionCode; canDelegate: boolean; ceilingExpiresAt: string | null }[];
  roles: (OperationalRoleDefinition & { validDefinition: boolean; canAssign: boolean; ceilingExpiresAt: string | null })[];
  nextRoleOffset: number | null;
  member: { membershipId: string; displayName: string; status: string } | null;
  assignments: { grantId: string; roleId: string; roleName: string; createdAt: string; expiresAt: string | null; revokedAt: string | null; validDefinition: boolean; canRevoke: boolean }[];
  nextAssignmentOffset: number | null;
};
export interface OperationalRoleAssignmentChoice { membershipId: string; roleId: string; expiresAt: string | null }
export interface OperationalRoleReview {
  role: OperationalRoleDefinition; member: { membershipId: string; displayName: string; status: string };
  expiresAt: string | null; ceilingExpiresAt: string | null; reviewFingerprint: string; alreadyAssigned: boolean;
}
export type OperationalRoleCommand =
  | { action: "create"; choices: { name: string; description: string | null; permissionCodes: OperationalPermissionCode[]; reviewed: true; resolution: "create_ordinary_operational_role" } }
  | { action: "grant"; choices: OperationalRoleAssignmentChoice & { reviewFingerprint: string; reviewed: true; resolution: "assign_ordinary_organization_role" } }
  | { action: "revoke"; choices: { membershipId: string; grantId: string; reviewed: true; resolution: "revoke_only_this_operational_assignment" } }
  | { action: "retire"; choices: { roleId: string; reviewed: true; resolution: "retire_operational_definition_only" } };
export interface OperationalRoleReceipt {
  recordedAction: "create" | "grant" | "revoke" | "retire"; roleId: string;
  membershipId?: string; grantId?: string; originalExpiresAt?: string | null; revokedAt?: string; retiredAt?: string;
}

export interface OrganizationAccessRole {
  roleId: string;
  code: string;
  name: string;
  description: string | null;
  scope: OrganizationAccessScope;
  systemPreset: boolean;
  retiredAt: string | null;
  permissionCodes: string[];
}

export interface OrganizationAccessGrant {
  grantId: string;
  roleId: string;
  roleName: string;
  scope: OrganizationAccessScope;
  scopeId: string | null;
  scopeName: string | null;
  eventId: string | null;
  expiresAt: string | null;
}

export interface OrganizationAccessMember {
  hostManaged: boolean;
  membershipId: string;
  revision: number;
  displayName: string;
  status: "invited" | "active" | "suspended" | "revoked";
  grants: OrganizationAccessGrant[];
}

export interface TenantAccessInspection {
  checkedAt:string;
  member:{membershipId:string;displayName:string;status:OrganizationAccessMember["status"];hostManaged:boolean;usable:boolean};
  selectedEvent:{eventId:string;eventCode:string;title:string}|null;
  organizationPermissions:(OrganizationPermission & {sourceCount:number})[];
  eventPermissions:(OrganizationPermission & {sourceCount:number})[];
  sources:{grantId:string;roleId:string;roleName:string;roleRetiredAt:string|null;scope:OrganizationAccessScope;
    scopeId:string|null;eventId:string|null;eventTitle:string|null;issuer:{membershipId:string;displayName:string}|null;
    createdAt:string;expiresAt:string|null;revokedAt:string|null;state:"active"|"expired"|"revoked";
    provenance:"ordinary"|"managed_grant"|"managed_role";currentForSelection:boolean;permissionCodes:string[]}[];
  nextOffset:number|null;
}

export interface StaffEnrollment extends StaffMembershipInvitation {
 locale: "en" | "bs-BA";
 deliveryStatus: "queued" | "sending" | "submitted" | "failed" | "uncertain" | "cancelled";
 attemptCount: number;
 lastFailureCode: string | null;
}
export interface StaffEnrollmentList {
 organizationId: string; deliveryEnabled: boolean; deliveryConfigRevisionId: string | null; publicAddressConfigured: boolean;
 invitations: (StaffEnrollment & {recipientEmail:string})[]; nextOffset:number|null;
}
export interface StaffEnrollmentReview extends StaffMembershipInvitationReview {locale:"en"|"bs-BA"}
export interface StaffEnrollmentAcceptance extends StaffMembershipInvitationAcceptance {createdAccount:boolean}
export interface StaffEnrollmentIssue {recipientEmail:string;expiresAt:string;locale:"en"|"bs-BA";deliveryConfigRevisionId:string;replacesInvitationId?:string|null;emailDeliveryConfirmed:true}
export interface StaffEnrollmentAccept {enrollmentToken:string;reviewFingerprint:string;acceptanceConfirmed:true}
export interface StaffEnrollmentRegister extends StaffEnrollmentAccept {displayName:string;password:string}
export interface StaffMembershipInvitation {
  invitationId: string;
  organizationId: string;
  issuedAt: string;
  expiresAt: string;
  revokedAt: string | null;
  acceptedAt: string | null;
  acceptedMembershipId: string | null;
  canRecover: boolean;
  canRevoke: boolean;
  canReplace: boolean;
}
export interface StaffMembershipInvitationListEntry extends StaffMembershipInvitation { recipientEmail: string }
export interface StaffMembershipInvitationLink extends StaffMembershipInvitationListEntry { invitationToken: string }
export interface StaffMembershipInvitationReview {
  invitationId: string;
  organizationId: string;
  organizationName: string;
  recipientEmail: string;
  expiresAt: string;
  reviewFingerprint: string;
}
export interface StaffMembershipInvitationAcceptance {
  invitationId: string;
  organizationId: string;
  organizationName: string;
  membershipId: string;
  acceptedAt: string;
}

export interface OrganizationPermission {
  code: string;
  description: string;
  scope: OrganizationAccessScope;
  sensitive: boolean;
}

export interface EmailSettings {
  host: string;
  port: number;
  transportSecurity: "starttls" | "implicit_tls";
  authMode: "none" | "password";
  senderEmail: string;
  senderName?: string;
  replyTo?: string;
  connectionTimeoutMs?: number;
}

export interface EmailConfiguration {
  channel: "email";
  provider?: string;
  revision?: number;
  settings?: EmailSettings;
  credentialsConfigured: boolean;
  deliveryEnabled: boolean;
  configured?: boolean;
  updatedAt?: string;
}

export interface CampaignReview {
  campaignId: string;
  eventId: string;
  eventDecisionId: string;
  purpose: string;
  audienceKind: string;
  status: string;
  recipientCount: number;
  actualRecipientCount: number;
  recipientsByChannel: Record<string, number>;
  exclusionCount: number;
  exclusionsByReason: Record<string, number>;
  recipients: Array<{
    participationId: string;
    invitationId: string;
    channel: string;
    qualificationReason: string;
  }>;
  template: {
    revisionId: string;
    revisionNumber: number;
    locale: string;
    subjectTemplate: string;
    bodyTemplate: string;
    state: string;
    publishedAt: string | null;
  };
  audienceRulesSnapshot: unknown;
  createdAt: string;
  confirmedAt: string | null;
}

export interface CampaignListItem {
  campaignId: string;
  eventId: string;
  purpose: string;
  audienceKind: string;
  status: string;
  recipientCount: number | null;
  actualRecipientCount: number;
  createdAt: string;
  confirmedAt: string | null;
  queuedAt: string | null;
  deliveryStartedAt: string | null;
  deliveryCompletedAt: string | null;
}

export interface CampaignProgress {
  campaignId: string;
  eventId: string;
  status: string;
  purpose: string;
  recipientCount: number;
  attemptCount: number;
  deliveryCounts: {
    queued: number;
    sending: number;
    sent: number;
    failed: number;
    uncertain: number;
    suppressed: number;
  };
  createdAt: string;
  confirmedAt: string | null;
  queuedAt: string | null;
  deliveryStartedAt: string | null;
  deliveryCompletedAt: string | null;
}

export interface DeliveryAttempt {
  attemptId: string;
  recipientReference: string;
  channel: string;
  attemptNumber: number;
  status: string;
  failureCode: string | null;
  provider: string | null;
  queuedForAt: string;
  sendingAt: string | null;
  completedAt: string | null;
  retryScheduled: boolean;
}

export interface GuestInvitationDeliveryAttempt {
  attemptId: string;
  deliveryId: string;
  attemptNumber: number;
  status: "sending" | "sent" | "failed" | "uncertain";
  failureCode: string | null;
  providerMessageReference: string | null;
  startedAt: string;
  completedAt: string | null;
  retryScheduled: boolean;
}

export interface GuestInvitationEvent {
  eventId: string;
  eventCode: string;
  title: string;
  status: string;
  startsAt: string | null;
  endsAt: string | null;
  timezone: string;
  scheduleRevisionId: string | null;
  rsvpPolicyRevisionId: string | null;
  eligibleParticipationCount: number;
  invitationCount: number;
}

export interface GuestInvitationParticipation {
  participationId: string;
  displayName: string;
  participationCode: string | null;
  categoryCode: string | null;
  status: string;
  emailReady: boolean;
  invitationId: string | null;
  invitationStatus: string | null;
  invitationRevisionNumber: number | null;
  deliveryStatus: string | null;
  currentResponseId: string | null;
  currentResponse: "accepted" | "declined" | "tentative" | null;
  responseReceivedAt: string | null;
}

export interface GuestInvitationRsvpHistoryEntry {
  responseId: string; sequenceNumber: number; response: "accepted" | "declined" | "tentative";
  sourceChannel: string; respondentKind: string; receivedAt: string; recordedAt: string;
  actorMembershipId: string | null; correctionOfResponseId: string | null; correctionReason: string | null;
  invitationId: string | null; scheduleRevisionId: string | null;
}

export interface GuestInvitation {
  invitationId: string;
  invitationRevisionId: string;
  eventId: string;
  eventTitle: string;
  eventStatus: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  locale: "bs-BA" | "en";
  allowedResponses: Array<"accepted" | "declined" | "tentative">;
  responseDeadline: string | null;
  responseChangeAllowed: boolean;
  currentResponse: "accepted" | "declined" | "tentative" | null;
  presentationSnapshot: {
    greeting?: string;
    venueName?: string;
    venueAddress?: string;
    directions?: string;
    additionalInfo?: string;
    accessibility?: string;
    scheduleLabel?: string;
    hostDisplayName?: string;
  };
}

export interface ResendWebhookConfiguration {
  endpointId: string | null;
  configured: boolean;
  callbackUrl: string | null;
  updatedAt?: string | null;
}

export type BookingInquiryStatus =
  | "received"
  | "under_review"
  | "converted"
  | "declined"
  | "withdrawn"
  | "spam";

export interface BookingInquiryListItem {
  inquiryId: string;
  publicReference: string;
  status: BookingInquiryStatus;
  formRevisionId: string;
  requesterName: string;
  requestedStart: string | null;
  requestedEnd: string | null;
  requestedTimezone: string | null;
  assignedToMembershipId: string | null;
  submittedAt: string;
  updatedAt: string;
}

export interface BookingInquiryAnnotation {
  annotationId: string;
  annotation: string;
  visibility: "internal";
  actorMembershipId: string;
  createdAt: string;
}

export interface BookingInquiryStatusHistoryItem {
  previousStatus: string | null;
  newStatus: string;
  reason: string | null;
  actorKind: "public" | "membership" | "system";
  actorMembershipId: string | null;
  occurredAt: string;
}

export interface BookingInquiryAssignmentHistoryItem {
  previousAssigneeMembershipId: string | null;
  newAssigneeMembershipId: string | null;
  actorMembershipId: string;
  occurredAt: string;
}

export interface BookingInquiryDetail extends BookingInquiryListItem {
  fieldSchema: {
    schemaVersion?: number;
    fields: PublicBookingFormField[];
  };
  requesterEmail: string | null;
  requesterPhone: string | null;
  submittedValues: {
    requested?: {
      startAt: string | null;
      endAt: string | null;
      timezone: string;
      spaceCodes: string[];
    };
    answers: Record<string, unknown>;
  };
  annotations: BookingInquiryAnnotation[];
  statusHistory: BookingInquiryStatusHistoryItem[];
  assignmentHistory: BookingInquiryAssignmentHistoryItem[];
  bookingDraft: {
    draftId: string;
    status: "draft" | "offered" | "confirmed" | "abandoned";
    currentRevisionNumber: number;
  } | null;
}

export interface BookingInquiryCapabilities {
  canAssign: boolean;
  canManage: boolean;
  canAnnotate: boolean;
  canConvert: boolean;
  canReadDraft: boolean;
  canManageDraft: boolean;
}

export interface BookingDraftSpaceLine {
  spaceLineId: string;
  venueSpaceId: string;
  blockKind: "setup" | "rehearsal" | "event_use" | "teardown" | "buffer";
  startsAt: string;
  endsAt: string;
  requestedCapacity: number | null;
}

export interface BookingDraftResourceLine {
  resourceLineId: string;
  resourceTypeId: string;
  lineCode: string;
  label: string;
  requestedQuantity: number;
  values: Record<string, unknown>;
}

export interface BookingDraftAllocationSpaceOption {
  venueSpaceId: string;
  venueId: string;
  venueName: string;
  code: string;
  name: string;
  spaceKind: "building_area" | "level_area" | "room" | "zone" | "other";
  capacity: number | null;
}

export interface BookingDraftAllocationResourceOption {
  resourceTypeId: string;
  code: string;
  name: string;
  unitLabel: string;
  capacity: number;
}

export interface BookingDraftAllocationOptions {
  spaces: BookingDraftAllocationSpaceOption[];
  resources: BookingDraftAllocationResourceOption[];
}

export interface BookingDraftAllocationSpaceConflict {
  kind: "maintenance" | "confirmed_booking" | "active_hold";
  status: "held" | "confirmed" | "blocked";
  startsAt: string;
  endsAt: string;
}

export interface BookingDraftSpaceAvailabilityResult {
  index: number;
  venueSpaceId: string;
  available: boolean;
  reason: "space_unavailable" | "space_conflict" | null;
  conflicts: BookingDraftAllocationSpaceConflict[];
}

export interface BookingDraftSpaceAlternative {
  venueSpaceId: string;
  venueId: string;
  venueName: string;
  code: string;
  name: string;
  capacity: number | null;
}

export interface BookingDraftResourcePoolAvailability {
  resourcePoolId: string;
  code: string;
  name: string;
  venueName: string;
  capacity: number;
  availableQuantity: number;
}

export interface BookingDraftResourceAvailabilityResult {
  index: number;
  resourceTypeId: string;
  requestedQuantity: number;
  totalRequestedQuantity: number;
  availableQuantity: number | null;
  checked: boolean;
  available: boolean | null;
  reason: "resource_interval_missing" | "resource_interval_invalid" | "resource_unavailable" | "no_active_resource_pools" | "resource_capacity_conflict" | null;
}

export interface BookingDraftAllocationAvailabilityPreview {
  spaces: BookingDraftSpaceAvailabilityResult[];
  resources: BookingDraftResourceAvailabilityResult[];
  resourceIntervalChecked: boolean;
  spaceAlternatives: Array<{ index: number; alternatives: BookingDraftSpaceAlternative[] }>;
  resourcePools: Array<{ index: number; pools: BookingDraftResourcePoolAvailability[] }>;
  advisoryOnly: true;
  checkedAt: string;
}

export interface BookingDraftRevisionHistoryItem {
  revisionId: string;
  revisionNumber: number;
  changeReason: string | null;
  createdAt: string;
  createdByMembershipId: string;
  createdByDisplayName: string;
}

export interface BookingDraftDetail {
  draftId: string;
  sourceInquiryId: string | null;
  status: "draft" | "offered" | "confirmed" | "abandoned";
  currentRevisionNumber: number;
  createdAt: string;
  updatedAt: string;
  currentRevision: {
    revisionId: string;
    revisionNumber: number;
    sourceFormRevisionId: string | null;
    fieldSchema: BookingInquiryDetail["fieldSchema"] | null;
    values: Record<string, unknown>;
    requestedStart: string | null;
    requestedEnd: string | null;
    timezone: string;
    changeReason: string | null;
    createdAt: string;
    createdByMembershipId: string;
    spaceLines: BookingDraftSpaceLine[];
    resourceLines: BookingDraftResourceLine[];
  } | null;
  revisionHistory: BookingDraftRevisionHistoryItem[];
}

export interface BookingDraftRevisionResult {
  draftId: string;
  revisionId: string;
  revisionNumber: number;
  previousRevisionNumber: number;
  status: "draft" | "offered" | "confirmed" | "abandoned";
  changed: boolean;
}

export interface BookingInquiryConversion {
  inquiryId: string;
  draftId: string;
  revisionId: string;
  revisionNumber: number;
  status: "converted";
  changed: boolean;
}

export interface BookingInquiryAssignee {
  membershipId: string;
  displayName: string;
}


export interface BookingCancellationDecisionItem {
  decision: "approved" | "rejected" | "returned_for_changes";
  reason: string;
  decidedAt: string;
}
export interface BookingCancellationRequestQueueItem {
  requestId: string;
  bookingId: string;
  bookingCode: string;
  bookingStatus: string;
  requesterKind: string;
  status: string;
  reasonCode: string;
  requestedAt: string;
  resolvedAt: string | null;
  /** Retained source or legacy original-confirmation context; unknown recorded terms stay null. */
  policyRevisionId: string | null;
  decisions: BookingCancellationDecisionItem[];
}
export interface BookingCancellationRequestDetail {
  requestId: string;
  bookingId: string;
  bookingRevision: number;
  requesterKind: string;
  status: string;
  reasonCode: string;
  explanation: string | null;
  requestedAt: string;
  resolvedAt: string | null;
  /** Retained source or legacy original-confirmation context; not proof of customer consent. */
  policyRevisionId: string | null;
  decisions: BookingCancellationDecisionItem[];
}
export interface BookingCancellationRequestQueue {
  items: BookingCancellationRequestQueueItem[];
  total: number;
  limit: number;
  offset: number;
}
export interface BookingCancellationPreview {
  bookingId: string;
  bookingCode: string;
  bookingStatus: string;
  bookingRevision: number;
  cancellationRequestId: string | null;
  requestStatus: string | null;
  policyRevisionId: string;
  customerMode: "request_only" | "approval_required" | "self_service";
  publicTerms: string;
  approvalRules: Record<string, unknown>;
  commercialRules: Record<string, unknown>;
  noticeRules: Record<string, unknown>;
  priceSnapshot: Record<string, unknown>;
  reservationRelease: {
    resourceReservationIds: string[];
    spaceReservationIds: string[];
    resourceReservationCount: number;
    spaceReservationCount: number;
    totalReservationCount: number;
  };
  commercialEvaluation: {
    state: "manual_review_required";
    automaticFeeCalculation: false;
    calculatedFee: null;
    moneyMovementExecuted: false;
    note: string;
  };
  selfServiceExecutionAvailable: false;
}
export interface ExternalBookingActionCapability {
  capabilityId: string;
  bookingId: string;
  bookingContactId: string;
  action: "booking_cancellation_request" | "booking_cancellation_status";
  expiresAt: string;
  maxUses: number;
  state: string;
  token: string;
}
export interface ExternalBookingActionContext {
  bookingCode: string;
  bookingStatus: string;
  action: "booking_cancellation_request" | "booking_cancellation_status";
  expiresAt: string;
  cancellationTerms: string | null;
  latestCancellationRequest: {
    requestId: string;
    status: string;
    requestedAt: string;
    resolvedAt: string | null;
  } | null;
}
export interface ExternalBookingCancellationSubmission {
  requestId: string;
  bookingCode: string;
  status: string;
  requestedAt: string;
  replayed: boolean;
  statusToken: string;
}
export interface ExternalBookingCancellationStatus {
  requestId: string;
  bookingCode: string;
  status: string;
  requestedAt: string;
  resolvedAt: string | null;
}

export interface BookingCancellationExecutionResult {
  bookingId: string;
  cancellationRequestId: string;
  effectId: string;
  followupId: string;
  status: "cancelled";
  effectiveAt: string;
  reservationsReleased: number;
  commercialEvaluationState: "manual_review_required";
  moneyMovementExecuted: false;
  replayed: boolean;
}

export interface BookingCancellationPolicyRevision {
  revisionId: string;
  revisionNumber: number;
  customerMode: "request_only" | "approval_required" | "self_service";
  publicTerms: string;
  approvalRules: Record<string, unknown>;
  commercialRules: Record<string, unknown>;
  noticeRules: Record<string, unknown>;
  state: "draft" | "published" | "retired";
  publishedAt: string | null;
  createdAt: string;
}
export interface BookingCancellationPolicy {
  policyId: string;
  code: string;
  name: string;
  status: "active" | "retired";
  latestRevisionId: string | null;
  revisions: BookingCancellationPolicyRevision[];
}
export interface BookingCancellationPolicyMutationResult {
  policyId: string;
  revisionId?: string;
  revisionNumber?: number;
  state: "active" | "draft" | "published";
  publishedAt?: string;
}
export interface BookingCancellationPolicyRevisionInput {
  customerMode: "request_only" | "approval_required" | "self_service";
  publicTerms: string;
  approvalRules: Record<string, unknown>;
  commercialRules: Record<string, unknown>;
  noticeRules: Record<string, unknown>;
}

export interface BookingOfferLineItemInput {
  itemCode: string;
  quantity: number;
}

export interface BookingOfferAdjustmentInput {
  code: string;
  label: string;
  kind: "fee" | "discount" | "credit";
  amount: number;
  /** Required when the selected price list pins a tax profile. */
  allocationMethod?: "tax_code" | "proportional_to_lines" | "not_applicable";
  /** Required for tax_code allocation; omitted for proportional/not_applicable. */
  taxCode?: string | null;
}

export interface BookingOfferWriteRequest {
  priceListRevisionId: string;
  cancellationPolicyRevisionId: string;
  approvalPolicyRevisionId: string;
  currency: string;
  taxBasis: "inclusive" | "exclusive" | "not_applicable" | "to_be_confirmed";
  validUntil: string;
  lineItems: BookingOfferLineItemInput[];
  adjustments?: BookingOfferAdjustmentInput[];
  taxAmount: number;
  internalReason?: string;
}

export interface BookingOfferRevision {
  offerRevisionId: string;
  revisionNumber: number;
  draftRevisionId: string;
  priceListRevisionId: string;
  cancellationPolicyRevisionId: string;
  approvalPolicyRevisionId: string;
  approvalRequirements: Array<Record<string, unknown>>;
  currency: string;
  subtotal: string | number;
  taxAmount: string | number;
  totalAmount: string | number;
  validUntil: string;
  state: string;
  issuedAt: string | null;
  acceptedAt: string | null;
  terms: Record<string, unknown>;
}

export interface BookingOfferRecord {
  offerId: string;
  draftId: string;
  status: string;
  createdAt: string;
  currentRevision: BookingOfferRevision;
  revisionHistory: Array<{
    offerRevisionId: string;
    revisionNumber: number;
    draftRevisionId: string;
    state: string;
    createdAt: string;
    issuedAt: string | null;
    acceptedAt: string | null;
  }>;
  decisionHistory: Array<{
    decision: string;
    actorKind: string;
    actorMembershipId: string | null;
    reasonCode: string | null;
    occurredAt: string;
  }>;
}

export interface BookingOfferApprovalRequirement {
  ruleCode: string;
  condition: unknown;
  requiredApprovals: number;
  separationOfDuties: boolean;
  approvedCount: number;
  blocked: boolean;
  decisions: Array<{
    membershipId: string;
    decision: "approved" | "rejected" | "returned_for_changes";
    reason: string;
    decidedAt: string;
  }>;
}

export interface BookingOfferApprovalStatus {
  offerId: string;
  offerRevisionId: string;
  requirements: BookingOfferApprovalRequirement[];
}

export interface BookingOfferCreateResult {
  offerId: string;
  offerRevisionId: string;
  draftRevisionId: string;
  revisionNumber: number;
  state: string;
  currency: string;
  taxBasis: string;
  subtotal: string | number;
  taxAmount: string | number;
  totalAmount: string | number;
  validUntil: string;
}

export interface BookingOfferIssueResult extends Record<string, unknown> {
  acceptanceToken: string;
  offerId: string;
  offerRevisionId: string;
}
export interface BookingOfferEmailDelivery {
  deliveryId: string;
  offerRevisionId: string;
  status: "queued" | "sending" | "sent" | "failed" | "uncertain";
  attemptCount: number;
  manualRetryCount: number;
  nextAttemptAt: string;
  createdAt: string;
  updatedAt: string;
  sentAt: string | null;
  lastFailureCode: string | null;
  lastOperatorResolution: "confirmed_sent" | "confirmed_not_sent" | null;
  lastOperatorReason: string | null;
  lastOperatorAt: string | null;
  canReconcile: boolean;
  canRetry: boolean;
}
export interface BookingOfferEmailDeliveryPage {
  readonly data: BookingOfferEmailDelivery[];
  readonly meta: PageMeta & { counts: Record<string, number> };
}

export interface BookingConfirmationResult {
  bookingId: string;
  bookingCode: string;
  status: "confirmed";
  offerId: string;
  offerRevisionId: string;
  draftRevisionId: string;
  confirmedAt?: string;
  replayed: boolean;
}


export type BookingTaxTreatment = "percentage" | "zero_rated" | "exempt" | "out_of_scope" | "manual";
export interface BookingTaxCode {
  taxCode: string;
  label: string;
  treatment: BookingTaxTreatment;
  rate: number | null;
}
export interface BookingTaxProfileRevision {
  revisionId: string;
  revisionNumber: number;
  jurisdictionCode: string | null;
  registrationIdentifier: string | null;
  currency: string;
  taxBasis: "inclusive" | "exclusive" | "not_applicable";
  roundingMethod: "per_line" | "per_tax_code" | "invoice_total";
  roundingScale: number;
  taxCodes: BookingTaxCode[];
  effectiveFrom: string | null;
  effectiveUntil: string | null;
  state: "draft" | "published" | "retired";
  publishedAt: string | null;
  createdAt: string;
}
export interface BookingTaxProfile {
  taxProfileId: string;
  code: string;
  name: string;
  status: "active" | "retired";
  createdAt: string;
  latestRevisionId: string | null;
  revisions: BookingTaxProfileRevision[];
}
export interface BookingTaxProfileMutationResult {
  taxProfileId: string;
  revisionId?: string;
  revisionNumber?: number;
  state: "draft" | "published";
  publishedAt?: string;
  taxCodeCount?: number;
}
export interface BookingTaxProfileRevisionInput {
  jurisdictionCode: string | null;
  registrationIdentifier: string | null;
  currency: string;
  taxBasis: "inclusive" | "exclusive" | "not_applicable";
  roundingMethod: "per_line" | "per_tax_code" | "invoice_total";
  roundingScale: number;
  effectiveFrom: string | null;
  effectiveUntil: string | null;
  taxCodes: BookingTaxCode[];
}

export interface BookingPriceListItem {
  itemCode: string;
  label: string;
  unit: string;
  unitAmount: number;
  taxCode: string | null;
  quantityMin: number;
  quantityMax: number | null;
}
export interface BookingPriceListRevision {
  revisionId: string;
  revisionNumber: number;
  currency: string;
  taxBasis: "inclusive" | "exclusive" | "not_applicable" | "to_be_confirmed";
  taxProfileRevisionId?: string | null;
  state: "draft" | "published" | "retired";
  effectiveFrom: string | null;
  effectiveUntil: string | null;
  publishedAt: string | null;
  createdAt: string;
  items: BookingPriceListItem[];
}
export interface BookingPriceList {
  priceListId: string;
  code: string;
  name: string;
  scopeKind: "organization" | "venue" | "space";
  scopeVenueId: string | null;
  scopeSpaceId: string | null;
  status: "active" | "retired";
  createdAt: string | null;
  latestRevisionId: string | null;
  revisions: BookingPriceListRevision[];
}
export interface BookingPriceListMutationResult {
  priceListId: string;
  revisionId?: string;
  revisionNumber?: number;
  state: "draft" | "published";
  publishedAt?: string;
  itemCount?: number;
}

export interface BookingApprovalRule {
  code: string;
  condition:
    | { kind: "always" }
    | { kind: "total_at_least"; amount: number; currency: string }
    | { kind: "discount_at_least"; amount: number }
    | { kind: "adjustment_present"; adjustmentKind?: "fee" | "discount" | "credit" };
  requiredApprovals: number;
  permission: "booking.approve";
  separationOfDuties: boolean;
}

export interface BookingApprovalPolicyRevision {
  revisionId: string;
  revisionNumber: number;
  state: "draft" | "published" | "retired";
  rules: BookingApprovalRule[];
  publishedAt: string | null;
  createdAt: string;
}

export interface BookingApprovalPolicy {
  policyId: string;
  code: string;
  name: string;
  status: "active" | "retired";
  createdAt: string;
  latestRevisionId: string | null;
  revisions: BookingApprovalPolicyRevision[];
}

export interface BookingApprovalPolicyMutationResult {
  policyId: string;
  revisionId?: string;
  revisionNumber?: number;
  state: "draft" | "published" | "active";
  publishedAt?: string;
}


export interface BookingAmendmentAgreementAcknowledgement {fingerprint:string;locale:'en'|'bs-BA';reviewedOriginalAndProposed:true}
export interface BookingAmendmentPublicContext {purpose:'booking_amendment';fingerprint:string;bookingCode:string|null;original:BookingAmendmentCustomerPreview['customerPreview']['original'];proposal:BookingAmendmentCustomerPreview['customerPreview']['proposal'];effectiveAmendment:false}
export interface PublicBookingOffer {
  offerId: string;
  customerLocale: "bs-BA" | "en";
  status: "issued" | "expired";
  amendmentContext?:BookingAmendmentPublicContext;
  revisionNumber: number;
  currency: string;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  validUntil: string;
  terms: {
    requestedStart: string | null;
    requestedEnd: string | null;
    timezone: string | null;
    taxBasis: string;
    lineItems: Array<{ label: string; unit: string; quantity: number; unitAmount: number; lineTotal: number }>;
    adjustments: Array<{ label: string; kind: string; amount: number }>;
    spaces: Array<{ code: string|null; name: string|null; blockKind: string; startsAt: string; endsAt: string; requestedCapacity: number | null }>;
    resources: Array<{ label: string; requestedQuantity: number }>;
    cancellationTerms: string | null;
  };
}
export type BookingFormFieldType = PublicBookingFormField["type"];
export interface BookingFormField extends Omit<PublicBookingFormField, "type"> { type: BookingFormFieldType; }
export interface BookingFormTranslation {
  formName: string;
  fields: Record<string, {
    label?: string; description?: string; helpText?: string; placeholder?: string;
    options?: Record<string, string>;
  }>;
}
export interface BookingFormSchema {
  schemaVersion?: 1;
  fields: BookingFormField[];
  contentTranslations?: Partial<Record<"bs-BA" | "en", BookingFormTranslation>>;
}
export interface BookingFormRevision {
  revisionId: string; revisionNumber: number; locale: "bs-BA" | "en";
  fieldSchema: BookingFormSchema; state: "draft" | "published"; publishedAt: string | null; createdAt: string;
}
export interface BookingForm {
  formId: string; formCode: string; name: string; scopeKind: string;
  scopeVenueId: string | null; scopeSpaceId: string | null; status: string;
  revisions: BookingFormRevision[];
}
export interface BookingFormMutationResult {
  formId: string; revisionId: string; revisionNumber: number; state: "draft" | "published"; publishedAt?: string;
}

export interface PublicBookingFormField {
  code: string;
  type: "text" | "textarea" | "email" | "phone" | "number" | "date" | "datetime" | "time" | "select" | "multiselect" | "checkbox";
  label?: string;
  description?: string;
  helpText?: string;
  placeholder?: string;
  required?: boolean;
  options?: Array<{ value: string; label: string }>;
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  integer?: boolean;
  minItems?: number;
  maxItems?: number;
}
export interface PublicBookingForm {
  organizationId: string;
  organizationSlug: string;
  organizationName: string;
  defaultLocale: "bs-BA" | "en";
  defaultTimezone: string;
  formCode: string;
  formName: string;
  formRevisionId: string;
  revisionNumber: number;
  /** Language of vendor-authored labels/options in this immutable form revision. */
  locale: "bs-BA" | "en";
  fieldSchema: {
    schemaVersion?: number;
    fields: PublicBookingFormField[];
    contentTranslations?: Partial<Record<"bs-BA" | "en", {
      formName: string;
      fields: Record<string, {
        label?: string;
        description?: string;
        helpText?: string;
        placeholder?: string;
        options?: Record<string, string>;
      }>;
    }>>;
  };
  publishedAt: string;
}
export interface PublicBookingInquirySubmission {
  formCode: string;
  formRevisionId: string;
  customerLocale: "bs-BA" | "en";
  requester: { displayName: string; email?: string; phone?: string };
  requested: { startAt?: string; endAt?: string; timezone?: string; spaceCodes?: string[] };
  answers: Record<string, unknown>;
}
export interface PublicBookingInquirySubmissionResult {
  inquiryId: string;
  publicReference: string;
  status: string;
  replayed: boolean;
}

export interface PageMeta {
  limit: number;
  offset: number;
  totalCount: number;
  counts?: Record<string, number>;
}

export type RsvpAnswer = "accepted" | "declined" | "tentative";
export interface EventRsvpSettings {
  eventId: string;
  timezoneName: string;
  policy: null | { revisionId: string; revisionNumber: number; allowedResponses: RsvpAnswer[]; responseDeadline: string | null; responseChangeAllowed: boolean };
}
export interface PublishEventRsvpSettingsInput {
  expectedTimezoneName: string;
  expectedRevisionId: string | null;
  allowedResponses: RsvpAnswer[];
  responseDeadline: string | null;
  responseChangeAllowed: boolean;
}

export interface OrganizerEvent {
  eventId: string;
  eventCode: string;
  guestRegistryEnabled?: boolean;
  title: string;
  descriptionInternal?: string | null;
  status: "draft" | "planned" | "ready_for_approval" | "approved" | "scheduled" | "active" | "completed" | "cancelled" | "postponed" | "archived";
  currentRevision: number;
  detailsRevision: number;
  timezoneName?: string;
  createdAt?: string;
  updatedAt?: string;
  scheduleRevisionId?: string | null;
  scheduleRevisionNumber?: number | null;
  startsAt?: string | null;
  endsAt?: string | null;
  scheduleTimezoneName?: string | null;
  venueSummary?: Record<string, unknown>;
}

export interface EventDraftCopyContext {
  sourceEventId: string; eventCode: string; title: string; descriptionInternal: string | null; status: string;
  detailsRevision: number; currentRevision: number; timezoneName: string;
  startsAt: string | null; endsAt: string | null; scheduleTimezoneName: string | null;
  reviewFingerprint: string; maximumSelectedSessions: number;
  sessions: Array<{ sessionId: string; code: string; title: string; status: string; detailsRevision: number; copyable: boolean }>;
}
export interface EventDraftCopyInput {
  reviewFingerprint: string; eventCode: string; title: string; startsAt: string; endsAt: string; timezoneName: string;
  copyDescription: boolean; sessionIds: string[]; reviewed: true; resolution: "copy_selected_into_separate_draft";
}
export interface EventDraftCopyReceipt {
  sourceEventId: string; eventId: string; createdAs: "draft"; descriptionCopied: boolean;
  copiedSessions: Array<{ sourceSessionId: string; sessionId: string }>;
}

export type OrganizerEventAction = "plan" | "submit" | "approve" | "return_to_planning" | "publish" | "start" | "complete";

export interface OrganizerEventTransitionInput {
  action: OrganizerEventAction;
  expectedDetailsRevision: number;
  expectedScheduleRevision: number;
}

export interface CreateOrganizerEventInput {
  eventCode: string;
  title: string;
  descriptionInternal?: string | null;
  startsAt: string;
  endsAt: string;
  timezoneName: string;
  venueSummary?: Record<string, unknown>;
  scheduleSnapshot?: Record<string, unknown>;
}

export interface UpdateOrganizerEventDetailsInput {
  expectedDetailsRevision: number;
  title: string;
  descriptionInternal?: string | null;
}

export interface OrganizerEventSession {
  sessionId: string;
  code: string;
  title: string;
  status: "planned" | "scheduled" | "active" | "completed" | "cancelled";
  startsAt: string | null;
  endsAt: string | null;
  timezoneName: string;
}

export interface OrganizerEventSessionDetails extends OrganizerEventSession {
  detailsRevision: number;
}

export type OrganizerEventSessionAction = "schedule" | "start" | "complete" | "cancel";

export interface OrganizerEventSessionTransitionInput {
  action: OrganizerEventSessionAction;
  expectedDetailsRevision: number;
  expectedScheduleRevision: number;
}

export interface UpdateOrganizerEventSessionInput {
  expectedDetailsRevision: number;
  title: string;
  startsAt: string | null;
  endsAt: string | null;
}

export interface CreateOrganizerEventSessionInput {
  code: string;
  title: string;
  startsAt?: string;
  endsAt?: string;
}

function organizerEventSessionsPath(organizationId: string, eventId: string): string {
  return `/organizations/${encodeURIComponent(organizationId)}/events/${encodeURIComponent(eventId)}/sessions`;
}

export interface OrganizerEventArchiveResult {
  eventId: string;
  status: "archived";
  detailsRevision: number;
  alreadyArchived: boolean;
}

export interface GuestRegistryNames {
  firstName: string;
  lastName: string;
  displayName: string | null;
  preferredName: string | null;
}

export interface GuestRegistryMutation {
  personId: string;
  revision: number;
  status: "active" | "archived" | "merged";
}

export interface GuestRegistryProfile extends GuestRegistryMutation, GuestRegistryNames { labels?: RegistryLabel[] }

export interface GuestRegistryDirectory {
  people: GuestRegistryProfile[];
  canManage: boolean;
  canExport: boolean;
  canMerge: boolean;
  nextOffset: number | null;
}

export interface StaffCollaborationGrant {
  grantId:string;grantorOrganizationId:string;granteeOrganizationId:string;grantorDisplayName?:string|null;granteeDisplayName?:string|null;canAccept?:boolean;canRevoke?:boolean;canPublishBookingNotice?:boolean;scopeKind:"venue"|"space"|"booking";
  venueId:string|null;spaceId:string|null;bookingId:string|null;purpose:string;allowedActions:string[];
  status:"proposed"|"active"|"expired"|"revoked"|"declined";validFrom:string;validUntil:string|null;effective:boolean;
  acceptedAt:string|null;revokedAt:string|null;createdAt:string;projection?:Record<string,unknown>;
  granteeIntroduction?:{displayName:string;sharedAt:string}|null;
}
export interface PartnerIntroduction {
  introductionId:string;organizationId:string;capturedName:string;issuedAt:string;expiresAt:string;revokedAt:string|null;canRecover:boolean;canRevoke:boolean;
}
export interface PartnerIntroductionLink extends PartnerIntroduction { introductionToken:string }
export interface PartnerIntroductionIntent {
  introductionToken:string;proposalKind:"booking_link"|"disruption_notice";purpose:string;validFrom:string;validUntil:string|null;
}
export interface BookingPartnerIntroductionReview {
  introductionId:string;recipientOrganizationId:string;recipientDisplayName:string;sharedAt:string;expiresAt:string;bookingId:string;bookingCode:string;
  proposalKind:PartnerIntroductionIntent["proposalKind"];purpose:string;validFrom:string;validUntil:string|null;allowedActions:("booking.event.link"|"booking.disruption.read")[];reviewFingerprint:string;
}
export type EventChangeKind="cancel"|"postpone"|"reschedule";
export type EventChangeReconfirmation="none"|"accepted_tentative"|"all_active_invitees"|"all_invited";
export interface CreateEventChangeInput {changeKind:EventChangeKind;expectedEventRevision:number;reasonCode:string;reasonInternal?:string;publicMessage?:string;replacementSchedule?:{startsAt:string;endsAt:string;timezone:string;venueSummary?:Record<string,unknown>;materialChange?:boolean;reconfirmationPolicy?:EventChangeReconfirmation}}
export interface EventChangeWithdrawalDetails {withdrawalId:string;changeRequestId:string;previousStatus:"submitted"|"under_review"|"approved";withdrawnAt:string;recordedByDisplayName:string|null;reason:string}
export interface EventChangeExecutionReview {eventId:string;eventTitle:string;eventRevision:number;eventDetailsRevision:number;changeRequestId:string;changeKind:EventChangeKind;reasonCode:string;publicMessage:string|null;requestStatus:"approved";resultStatus:"cancelled"|"postponed"|"scheduled"|"active";futureSessionsToCancel:number;originalSchedule:EventChangeSchedule|null;replacementSchedule:(EventChangeSchedule&{materialChange:boolean;reconfirmationPolicy:EventChangeReconfirmation})|null;notificationAudience:"all_active_invitees"|"accepted_tentative";reviewFingerprint:string;canExecute:boolean;requiresScheduleRecovery:boolean;venueInformationRetained:boolean}
export interface EventChangeExecutionResult {eventId:string;changeRequestId:string;eventDecisionId:string;decisionKind:"cancelled"|"postponed"|"rescheduled";status:"cancelled"|"postponed"|"scheduled"|"active";currentRevision:number;notificationRequested:boolean;notificationAudience:"all_active_invitees"|"accepted_tentative"|null;notificationState:"queued_for_dispatch"|"not_requested"}
export interface EventChangeSchedule {scheduleRevisionId:string;revisionNumber:number;startsAt:string;endsAt:string;timezoneName:string;materialChange:boolean;reconfirmationPolicy:EventChangeReconfirmation}
export interface EventChangeReviewRequest {changeRequestId:string;changeKind:"cancel"|"postpone"|"reschedule";expectedEventRevision:number;reasonCode:string;publicMessage:string|null;status:"submitted"|"under_review"|"approved"|"rejected"|"withdrawn"|"executed";submittedAt:string;resolvedAt:string|null;replacementSchedule:EventChangeSchedule|null;canApprove:boolean;canExecute:boolean;canWithdraw:boolean;canReadWithdrawal:boolean;canReadInternalReason:boolean;canPreviewExecution:boolean}
export interface EventChangeReview {eventId:string;eventRevision:number;eventStatus:OrganizerEvent["status"];canSubmitCancellation:boolean;canSubmitPostponement:boolean;requests:EventChangeReviewRequest[];nextOffset:number|null}
export interface ExecutedEventChangeDecision {decisionId:string;changeRequestId:string;decisionKind:"cancelled"|"postponed"|"rescheduled";reasonCode:string;publicMessage:string|null;effectiveAt:string;originalSchedule:EventChangeSchedule|null;replacementSchedule:EventChangeSchedule|null}
export interface EventDisruptionNotice {
  noticeId:string;eventId:string;sourceProviderOrganizationId:string;sourceBookingNoticeId:string;
  status:"received"|"acknowledged"|"in_progress"|"resolved"|"dismissed";
  resolutionKind:"relocate"|"amend_booking"|"postpone"|"cancel_event"|"unresolved";
  responsePlanRevision:number;createdAt:string;acknowledgedAt:string|null;sourceNotice:Omit<BookingDisruptionNotice,"noticeId">|null;
}
export interface DisruptionResponsePlan {revision:number;resolutionKind:EventDisruptionNotice["resolutionKind"];previousStatus:EventDisruptionNotice["status"];previousResolutionKind:EventDisruptionNotice["resolutionKind"];createdAt:string}
export interface DisruptionResponseHistory {receipt:EventDisruptionNotice;plans:DisruptionResponsePlan[];nextOffset:number|null}
export interface DisruptionCompletionCandidate {decision:ExecutedEventChangeDecision;resolutionKind:"postpone"|"cancel_event";reviewFingerprint:string}
export interface DisruptionCompletionEvidence {completionId:string;recordedAt:string;reviewedPlanRevision:number;previousStatus:"received"|"acknowledged"|"in_progress";previousResolutionKind:EventDisruptionNotice["resolutionKind"];resolutionKind:"postpone"|"cancel_event";decision:ExecutedEventChangeDecision}
export interface BookingCommercialPriceSummary {currency:string;subtotal:string;taxAmount:string;totalAmount:string}
export interface BookingRecordedCommercialSource {versionId:string;versionNumber:1|2;sourceKind:"initial_snapshot"|"amendment_offer";initialSnapshotId:string;offerId:string;offerRevisionId:string;draftRevisionId:string;cancellationPolicyRevisionId:string|null;snapshotSha256:string;ledgerRegisteredAt:string;confirmationRecordedAt:string|null;priceSummary:BookingCommercialPriceSummary|null}
export interface BookingCommercialSource {bookingId:string;bookingCode:string|null;bookingStatus:"confirmed"|"completed"|"cancelled"|"closed";bookingRevision:number;currentSource:BookingRecordedCommercialSource|null}
export interface BookingAmendmentCommercialReview {
 bookingId:string;bookingCode:string|null;bookingRevision:number;requestId:string;preparationId:string;
 sourceVersionId:string;sourceSnapshotId:string;sourceOfferRevisionId:string;sourceDraftRevisionId:string;
 draftId:string;draftRevisionId:string;draftRevisionNumber:number;offerId:string;offerRevisionId:string;offerRevisionNumber:number;
 priceListRevisionId:string;cancellationPolicyRevisionId:string;approvalPolicyRevisionId:string;priceSummary:BookingCommercialPriceSummary;
 requestedStart:string;requestedEnd:string;timezone:string;validUntil:string;reviewFingerprint:string;advisoryOnly:true;effectiveAmendment:false;
}
export interface BookingAmendmentRecipientChoice {contactId:string;partyRole:string;isPrimary:boolean;displayName:string|null;email:string|null;selectionFingerprint:string}
export interface BookingAmendmentRecipientReceipt {eventId:string;action:"authorize"|"withdraw";contactId:string;offerId:string;offerRevisionId:string;recordedAt:string;linkIssued:false;effectiveAmendment:false}
export interface BookingAmendmentRecipientHistory {offerId:string;bookingId:string;historicalOnly:true;entries:{eventId:string;action:"authorize"|"withdraw";contactId:string;offerRevisionId:string;offerRevisionNumber:number;recordedByMembershipId:string;recordedAt:string;displayName:string|null;email:string|null}[];nextBeforeEventId:string|null}
export interface BookingAmendmentRecipientReview {reviewContext:BookingAmendmentCommercialReview;contacts:BookingAmendmentRecipientChoice[];nextOffset:number|null;latestSelection:{eventId:string;action:"authorize"|"withdraw";contactId:string;offerRevisionId:string;recordedAt:string;displayName:string|null;email:string|null;isCurrent:boolean}|null;withdrawalFingerprint:string|null;requiresExplicitAuthorization:true;linkIssued:false;effectiveAmendment:false}
export interface BookingAmendmentCapacityReview {reviewContext:BookingAmendmentCommercialReview;supported:boolean;available:boolean|null;reasonCodes:Array<"proposal_plan_changed">;reviewFingerprint:string;advisoryOnly:true;createsHold:false}
export interface BookingAmendmentCustomerPreview {
 reviewContext:BookingAmendmentCommercialReview;reviewFingerprint:string;
 customerPreview:{purpose:"booking_amendment";bookingCode:string|null;proposalOnly:true;
 original:{priceSummary:BookingCommercialPriceSummary;terms:PublicBookingOffer["terms"]};
 proposal:{priceSummary:BookingCommercialPriceSummary;terms:PublicBookingOffer["terms"]}};
}
export interface BookingAmendmentIssueReview {reviewContext:BookingAmendmentCommercialReview;customerPreview:BookingAmendmentCustomerPreview['customerPreview'];capacityReview:BookingAmendmentCapacityReview;recipient:{eventId:string;contactId:string;displayName:string|null;email:string|null;recordedByMembershipId:string;recordedAt:string};issueFingerprint:string;capabilityIssued:false;effectiveAmendment:false}
export interface BookingAmendmentIssueReceipt {offerId:string;offerRevisionId:string;revisionNumber:number;state:'issued';validUntil:string;capabilityId:string;issueId:string;bookingId:string;expiresAt:string;customerLocale:'en'|'bs-BA';publicFingerprint:string;effectiveAmendment:false;publicAccessEnabled:true;acceptanceToken:string}
export interface BookingAmendmentApprovalReview {issueId:string;bookingId:string;requestId:string;sourceVersionId:string;offerId:string;offerRevisionId:string;draftRevisionId:string;approvalPolicyRevisionId:string;reviewingMembershipId:string;offerRevisionNumber:number;evidenceFingerprint:string;publicFingerprint:string;customerPreview:BookingAmendmentCustomerPreview['customerPreview'];approvalRequirements:BookingApprovalRule[];requirements:Array<{requirement:BookingApprovalRule;approvedCount:number;blocked:boolean;satisfied:boolean;canDecide:boolean}>;decisions:Array<{decisionId:string;ruleCode:string;actorMembershipId:string;decision:'approved'|'rejected'|'returned_for_changes';reason:string;decidedAt:string}>;requirementsSatisfied:boolean;blocked:boolean;historicalOnly:true;effectiveAmendment:false;offerRevisionState:'draft'|'issued'|'accepted'|'rejected'|'expired'|'withdrawn';isLatestOfferRevision:boolean;canApprove:boolean;isOfferCreator:boolean;canFulfill?:boolean}
export interface BookingAmendmentFulfillmentReceipt {bookingId:string;issueId:string;effectId:string;sourceVersionId:string;sourceVersionNumber:2;bookingRevision:number;appliedAt:string;effectiveAmendment:true}
export interface BookingAmendmentFulfillmentRequest {issueId:string;expectedBookingRevision:number;reviewFingerprint:string;reviewedTerms:true}
export interface BookingAmendmentFulfillmentReview {bookingId:string;offerId:string;issueId:string;offerRevisionId:string;customerPreview:BookingAmendmentCustomerPreview['customerPreview'];bookingRevision:number;canApply:boolean;available:boolean;reasonCodes:Array<'commercial_evidence_incomplete'|'current_source_requires_review'|'future_dates_required'|'proposal_plan_changed'|'accepted_current_proposal_required'|'replacement_unavailable'>;reviewFingerprint:string|null;appliedReceipt:BookingAmendmentFulfillmentReceipt|null;reviewedAt:string;createsHold:false}
export interface BookingAmendmentIssueReference {bookingId:string;requestId:string;canManageIssues:boolean;offer:{offerId:string;offerRevisionId:string;offerState:'prepared'|'issued'|'accepted'|'rejected'|'expired'|'withdrawn'}|null}
export interface BookingAmendmentOfferIssue {issueId:string;offerRevisionId:string;offerRevisionNumber:number;offerState:'draft'|'issued'|'accepted'|'rejected'|'expired'|'withdrawn';publicAccessEnabled:boolean;canRequestLink:boolean;issuedAt:string;expiresAt:string;revokedAt:string|null;useCount:number;customerLocale:'en'|'bs-BA';recipient:{eventId:string;contactId:string;displayName:string|null;email:string|null};customerDecision:{decisionHistoryId:string;decision:'accepted'|'rejected'|'expired';decidedAt:string;displayedLocale:'en'|'bs-BA'}|null}
export interface BookingAmendmentOfferIssues {offerId:string;bookingId:string;historicalOnly:true;entries:BookingAmendmentOfferIssue[];nextBeforeIssueId:string|null}
export interface BookingAmendmentIssueRevocation {issueId:string;offerId:string;bookingId:string;revokedAt:string;effectiveAmendment:false}
export type BookingNoticeEmailStatus="queued"|"sending"|"sent"|"failed"|"uncertain";
export type BookingContactRole="requester"|"organizer"|"contracting_party"|"payer"|"billing_contact"|"authorized_booking_contact";
export interface BookingNoticeEmailContact {contactId:string;partyRole:BookingContactRole;displayName:string|null;email:string|null;isPrimary:boolean;usable:boolean}
export interface BookingNoticeEmailMessage {subject:string;text:string}
export interface BookingNoticeEmailReceipt {deliveryId:string;noticeId:string;contactId:string;status:BookingNoticeEmailStatus;attemptCount:number;deliveryRevision:number;createdAt:string;updatedAt:string;submissionRecordedAt:string|null;failureCode:string|null;supersedesDeliveryId:string|null}
export interface BookingNoticeEmailPreview {bookingId:string;bookingCode:string;contactId:string;partyRole:BookingContactRole;contactName:string|null;recipientEmail:string|null;locale:"en"|"bs-BA";sender:{name:string|null;email:string|null;replyTo:string|null};supported:boolean;canQueue:boolean;message:BookingNoticeEmailMessage|null;existingDelivery:BookingNoticeEmailReceipt|null;reviewFingerprint:string}
export interface QueueBookingNoticeEmailInput {contactId:string;locale:"en"|"bs-BA";reviewFingerprint:string}
export interface BookingNoticeEmailAttempt {attemptId:string;attemptNumber:number;claimedAt:string;leaseExpiresAt:string;outcome:"sent"|"failed"|"uncertain"|null;failureCode:string|null;providerMessageReference:string|null;recordedAt:string|null}
export interface BookingNoticeEmailReconciliation {reconciliationId:string;outcome:"confirmed_sent"|"confirmed_not_sent";recordedAt:string;recordedByMembershipId:string;reason:string;providerMessageReference:string|null}
export interface BookingNoticeEmailDetail {delivery:BookingNoticeEmailReceipt;partyRole:BookingContactRole;contactName:string|null;recipientEmail:string|null;requestedByMembershipId:string;providerMessageReference:string|null;message:BookingNoticeEmailMessage|null;attempts:BookingNoticeEmailAttempt[];reconciliation:BookingNoticeEmailReconciliation|null;canReconcile:boolean;reviewFingerprint:string}
export interface ReconcileBookingNoticeEmailInput {outcome:"confirmed_sent"|"confirmed_not_sent";reviewFingerprint:string;reason:string;providerMessageReference:string|null}
export interface BookingDateBlock {sourceKind:"space"|"resource";label:string;timezoneName:string;quantity:number|null;originalStartsAt:string;originalEndsAt:string;proposedStartsAt?:string|null;proposedEndsAt?:string|null;available?:boolean|null}
export interface BookingDateResult {requestId:string;bookingId:string;status:"recorded";recordedAt:string;sourceReferenceStartsAt:string;proposedReferenceStartsAt:string;blockCount:number}
export interface BookingDateHistory extends Omit<BookingDateResult,"bookingId"> {sourceBookingRevision:number;sourceChanged:boolean}
export interface BookingDateContext {bookingId:string;bookingCode:string;bookingStatus:string;bookingRevision:number;canPrepare:boolean;canPrepareAmendment:boolean;referenceStartsAt:string|null;referenceTimezone:string|null;blocks:BookingDateBlock[];requests:BookingDateHistory[];nextOffset:number|null}
export interface BookingDatePreview {bookingId:string;bookingCode:string;bookingRevision:number;sourceReferenceStartsAt:string;proposedReferenceStartsAt:string;available:boolean;blocks:BookingDateBlock[];reviewFingerprint:string}
/** Keep the opaque source-version review and complete body/key fixed across uncertain replies. */
export interface BookingDateInput {proposedReferenceStartsAt:string;reviewFingerprint:string;reason:string}
export interface BookingAmendmentPreparationContext {
  bookingId:string;bookingCode:string;requestId:string;canPrepare:boolean;advisoryOnly:true;
  existingDraft:{preparationId:string;draftId:string;preparedRevisionId:string;draftStatus:"draft"|"offered"|"confirmed"|"abandoned";currentRevisionNumber:number;preparedAt:string}|null;
  requestedStart?:string;requestedEnd?:string;timezone?:string;spaceLineCount?:number;resourceLineCount?:number;blocks?:BookingDateBlock[];reviewFingerprint?:string;
}
export interface BookingAmendmentPreparationInput {reviewFingerprint:string;reason:string}
export interface BookingAmendmentPreparationResult {preparationId:string;bookingId:string;bookingCode:string;requestId:string;draftId:string;draftRevisionId:string;draftRevisionNumber:1;status:"draft";effectiveAmendment:false}
export interface BookingDateDetail extends Omit<BookingDateResult,"blockCount"> {bookingCode:string;recordedByMembershipId:string;sourceBookingRevision:number;blocks:BookingDateBlock[];reason:string}
export interface DisruptionCompletionReview {receipt:EventDisruptionNotice;eventTitle:string;eventRevision:number;eventStatus:OrganizerEvent["status"];canRecordCompletion:boolean;resolvedAt:string|null;completion:DisruptionCompletionEvidence|null;decisions:DisruptionCompletionCandidate[];nextOffset:number|null}
export interface RecordDisruptionCompletionInput {expectedPlanRevision:number;decisionId:string;reviewFingerprint:string}
export interface DisruptionCompletionResult {completionId:string;noticeId:string;eventId:string;eventDecisionId:string;status:"resolved";resolutionKind:"postpone"|"cancel_event";resolvedAt:string}
export type PublicDisruptionSnapshot = Omit<BookingDisruptionNotice,"noticeId"> & {snapshotVersion:1};
export interface PartnerNoticePublication {publicationId:string;bookingId:string;sourceNoticeId:string;granteeOrganizationId:string;grantId:string;sourceNotice:PublicDisruptionSnapshot;createdAt:string}
export interface PartnerNoticeChoice {publicationId:string;providerName:string|null;sourceNotice:PublicDisruptionSnapshot;createdAt:string}
export interface PartnerBookingOption {grantId:string;bookingOwnerOrganizationId:string;bookingId:string;providerName:string|null;purpose:string}
export interface EventBookingLink {
  bookingCode?:string|null;
  linkId:string;eventId:string;bookingOwnerOrganizationId:string;bookingId:string;collaborationGrantId:string|null;
  relationshipKind:"venue_for_event"|"service_for_event"|"other";status:"active"|"ended"|"revoked";createdAt:string;
}

export interface GuestRegistryMergePreview {
  reviewId: string;
  source: GuestRegistryProfile;
  destination: GuestRegistryProfile;
  blocker: "inactive_profile" | "source_has_linked_records" | "ongoing_event_review_required" | "event_history_access_required" | "event_history_overlap" | "contact_access_required" | "contact_conflict" | "reference_access_required" | "label_conflict" | "label_limit" | "relationship_access_required" | "relationship_self_link" | "relationship_conflict" | null;
  contactCount: number;
  matchingContactsPresent: boolean;
  referenceCount: number;
  relationshipCount: number;
  sourceRelationships: GuestRegistryRelationship[];
  destinationRelationships: GuestRegistryRelationship[];
  labelCount: number;
  sourceLabels: RegistryLabel[];
  destinationLabels: RegistryLabel[];
  historicalCount: number;
  historicalEvents: {
    eventId: string;
    eventCode: string;
    eventTitle: string;
    eventStatus: "completed" | "cancelled" | "archived";
    status: ManagedParticipationStatus | "cancelled";
  }[];
}

export interface OngoingGuestRegistryMergePreview extends Omit<GuestRegistryMergePreview,"historicalEvents"> {
  ongoingReferenceReview: true;
  ongoingEventCount: number;
  ongoingEvents: { eventId:string;eventCode:string;title:string;status:OrganizerEvent["status"] }[];
  historicalEvents: (Omit<GuestRegistryMergePreview["historicalEvents"][number],"eventStatus"> & {eventStatus:OrganizerEvent["status"]})[];
}

export interface ClosedOverlapGuestRegistryMergePreview extends Omit<OngoingGuestRegistryMergePreview,"ongoingReferenceReview"> {
 closedOverlapReview:true;
 closedOverlapEventCount:number;
 closedOverlapEvents:{eventId:string;eventCode:string;eventTitle:string;status:"completed"|"cancelled"|"archived";
  sourceParticipation:{participationId:string;displayName:string|null;status:string};
  destinationParticipations:{participationId:string;displayName:string|null;status:string}[]}[];
}

export interface GuestRegistryMergeHistory {
  merges: { operationalRecordsPreserved?:true;operationalOverlapEventCount?:number;operationalSelections?:{eventId:string;eventTitle:string;eventCode:string;participationId:string;participationCode:string;displayName:string|null;status:string}[];closedOverlapRecordsPreserved?:true;closedOverlapEventCount?:number;ongoingReferencesPreserved?:true;relationshipRestoration?:RegistryRelationshipRestorationEvidence; labelRestoration?:RegistryLabelRestorationEvidence; mergeId: string; sourceName: string; destinationName: string; mergedAt: string; restoredAt: string | null; restorationMode: "unchanged" | "reviewed_current_state" | null }[];
  nextOffset: number | null;
}

export interface OperationalRegistryChoice { eventId:string;participationId:string; }
export interface OperationalOverlapGuestRegistryMergePreview extends Omit<ClosedOverlapGuestRegistryMergePreview,"closedOverlapReview"> {
 operationalOverlapReview:true;
 operationalChoices:OperationalRegistryChoice[];
 operationalOverlapEventCount:number;
 operationalOverlapEvents:{eventId:string;eventCode:string;eventTitle:string;status:OrganizerEvent["status"];activeOperationalResolution:boolean;
  participations:{participationId:string;personId:string;participationCode:string;displayName:string|null;status:ManagedParticipationStatus|"cancelled";revision:number;
   outstandingInvitations:{invitationId:string;status:"active"|"draft";currentRevision:number}[];attendanceCount:number;credentialCount:number}[]}[];
}

export interface RegistryLabelRestorationEvidence {returnedLabelIds:string[];keptLabelIds:string[];removedLabelIds:string[];}
export interface RegistryRelationshipRestorationEvidence {
  returnedRelationshipIds:string[];keptRelationshipIds:string[];endedRelationshipIds:string[];missingRelationshipIds:string[];
}
export interface CurrentRegistryRelationshipRestorationReview extends CurrentRegistryLabelRestorationReview {
  currentRelationshipReview:true;endedRelationshipCount:number;missingRelationshipCount:number;
  currentRelationships:{relationshipId:string;state:"active"|"ended"|"missing";kind:GuestRegistryRelationship["kind"]|null;
    direction:GuestRegistryRelationship["direction"]|null;relatedPersonId:string|null;relatedDisplayName:string|null;
    createdAt:string|null;endedAt:string|null}[];
}
export interface CurrentRegistryRelationshipRestorationChoice extends CurrentRegistryLabelRestorationChoice {
  returnRelationshipIds:string[];preserveEndedOrMissingRelationships:boolean;
}
export interface CurrentRegistryLabelRestorationReview extends GuestRegistryRestorationReview {
  currentLabelReview:true; missingLabelCount:number;
  labels:(RegistryLabel & {changed:boolean;missing:boolean;assignedAt:string|null})[];
}
export interface CurrentRegistryLabelRestorationChoice {
  reviewId:string;returnContactIds:string[];returnReferenceIds:string[];keepRemovedReferences:boolean;
  returnLabelIds:string[];keepRemovedLabels:boolean;
}
export interface GuestRegistryRestorationReview {
  relationships:GuestRegistryRelationship[];
  labels:RegistryLabel[];
  reviewId:string;
  source:GuestRegistryProfile;
  destination:GuestRegistryProfile;
  contacts:{contactId:string;revision:number;changed:boolean}[];
  references:{referenceId:string;changed:boolean;missing:boolean}[];
  missingReferenceCount:number;
}
export interface GuestRegistryRestorationChoice {
  reviewId:string;
  returnContactIds:string[];
  returnReferenceIds:string[];
  keepRemovedReferences:boolean;
  resolution:"return_selected_current_records";
}

interface GuestRegistryMergeChange {
  mergeId: string;
  sourcePersonId: string;
  destinationPersonId: string;
  sourceRevision: number;
  status: "merged" | "restored";
}

export type ManagedParticipationStatus = "eligible" | "waitlisted" | "withdrawn" | "ineligible";

export interface GuestRegistryHistory {
  changes: {
    auditId: string;
    action: "guest.registry.create" | "guest.registry.update" | "guest.registry.archive";
    at: string;
    revision: number;
  }[];
  participations: {
    participationId: string;
    eventId: string;
    eventTitle: string;
    eventCode: string;
    eventStatus: OrganizerEvent["status"];
    status: ManagedParticipationStatus | "cancelled";
    canManage: boolean;
    revision: number;
    fromMergedProfile: boolean;
    eventStartsAt: string | null;
    addedAt: string;
  }[];
  nextOffset: number | null;
}

export interface RegistryLinkableEvent {
  eventId: string;
  eventCode: string;
  title: string;
}

export type RegistryContactConsent = "unknown" | "permitted" | "restricted" | "withdrawn";

export interface RegistryContactPreferences {
  consent: RegistryContactConsent;
  primary: boolean;
}

export type RegistryContactVerification = "in_person" | "callback";

export interface RegistryContact extends RegistryContactPreferences {
  matchingCount: number;
  contactId: string;
  revision: number;
  kind: "email" | "phone";
  value: string;
  verified: boolean;
  verification: { method: RegistryContactVerification; at: string } | null;
}

export interface RegistryContactDirectory {
  contacts: RegistryContact[];
  canManage: boolean;
  canVerify: boolean;
}

function registryContactPath(personId: string): string {
  return `/persons/${encodeURIComponent(personId)}/contacts`;
}

export const guestRegistryRelationshipKinds = ["household", "family", "assistant", "delegate", "colleague", "partner", "other"] as const;
export type GuestRegistryRelationshipKind = typeof guestRegistryRelationshipKinds[number];
export interface GuestRegistryRelationship {
  relationshipId: string;
  relatedPersonId: string;
  relatedDisplayName: string;
  relatedStatus: GuestRegistryProfile["status"];
  kind: GuestRegistryRelationshipKind;
  direction: "mutual" | "incoming" | "outgoing";
  endedAt: string | null;
}
export interface GuestRegistryRelationships {
  relationships: GuestRegistryRelationship[];
  canManage: boolean;
}
type GuestRegistryRelationshipInput = {
  relatedPersonId: string;
  kind: GuestRegistryRelationshipKind;
  directionality: "mutual" | "directed";
};
function registryRelationshipsPath(personId: string): string {
  return `/persons/${encodeURIComponent(personId)}/relationships`;
}

export interface GuestRegistryReference {
  referenceId: string;
  source: string;
  value: string;
}

export interface GuestRegistryReferences {
  references: GuestRegistryReference[];
  profileRevision: number;
  canManage: boolean;
}

type GuestRegistryReferenceWrite = Pick<GuestRegistryReference, "source" | "value"> & { expectedRevision: number };
type GuestRegistryReferenceChange = Pick<GuestRegistryReference, "referenceId"> & { profileRevision: number };
function registryReferencesPath(personId: string, referenceId?: string): string {
  const base = `/persons/${encodeURIComponent(personId)}/references`;
  return referenceId ? `${base}/${encodeURIComponent(referenceId)}` : base;
}

export interface EventGuestWorkspace extends RegistryLinkableEvent {
  status: OrganizerEvent["status"];
}

export const guestGroupRoles = ["member", "lead", "assistant", "partner", "security_liaison"] as const;
export type GuestGroupRole = typeof guestGroupRoles[number];

export interface EventGuestRow {
  participationId: string;
  displayName: string;
  recordedDisplayName: string;
  displayNameOverride: string | null;
  status: ManagedParticipationStatus | "cancelled";
  revision: number;
  categoryCode: string | null;
  categoryId: string | null;
  tagIds: string[];
  groupIds: string[];
  groupRoles: Record<string, string>;
  participationCode: string;
}

export interface GuestListOption {
  id: string;
  code: string;
  label: string;
  retired: boolean;
}

export type EventGuestCategory = Omit<GuestListOption, "id"> & { categoryId: string };
export type EventGuestTag = Omit<GuestListOption, "id"> & { tagId: string };
export interface RestrictedEventGuestTags {
  tags: EventGuestTag[];
  assignedTagIds: string[];
  revision: number | null;
  canManage: boolean;
}
function restrictedEventGuestTagsPath(eventId: string): string {
  return `/events/${encodeURIComponent(eventId)}/restricted-guest-tags`;
}
export interface GuestGroupPlacementRuleInput {
  firstGroupId: string;
  secondGroupId: string;
  scope: "table" | "zone" | "room";
  condition: "together" | "apart";
  priority: "required" | "preferred";
}
export interface GuestGroupPlacementRule extends GuestGroupPlacementRuleInput {
  ruleId: string;
  applicable: boolean;
  retiredAt: string | null;
}
export interface GuestGroupPlacementRules {
  rules: GuestGroupPlacementRule[];
  canManage: boolean;
}
function guestGroupPlacementRulesPath(eventId: string): string {
  return `/events/${encodeURIComponent(eventId)}/guest-group-placement-rules`;
}
export const guestGroupKinds = ["custom", "family", "couple", "delegation", "official_party", "team", "organization"] as const;
export type GuestGroupKind = typeof guestGroupKinds[number];
export const guestGroupPlacementPreferences = ["same_table", "same_zone", "nearby", "separate"] as const;
export type GuestGroupPlacementPreference = typeof guestGroupPlacementPreferences[number];
export type EventGuestGroup = Omit<GuestListOption, "id"> & {
  groupId: string;
  kind: string;
  parentGroupId: string | null;
  placementPreference: GuestGroupPlacementPreference | null;
  expectedSize: number | null;
  revision: number;
};
interface GuestGroupDetails {
  label: string;
  kind?: GuestGroupKind;
  parentGroupId: string | null;
  placementPreference?: GuestGroupPlacementPreference | null;
  expectedSize?: number | null;
}
function eventGuestGroupPath(eventId: string, groupId: string): string {
  return `/events/${encodeURIComponent(eventId)}/guest-groups/${encodeURIComponent(groupId)}`;
}

export interface EventGuestNote {
  noteId: string;
  text: string | null;
  createdAt: string;
  withdrawnAt: string | null;
}
export interface EventGuestNotes {
  notes: EventGuestNote[];
  canManage: boolean;
  nextOffset: number | null;
}
function eventGuestNotesPath(eventId: string, participationId: string): string {
  return `/events/${encodeURIComponent(eventId)}/participations/${encodeURIComponent(participationId)}/notes`;
}

export interface EventGuestList {
  people: EventGuestRow[];
  canManage: boolean;
  canViewRelationships: boolean;
  canViewCustomFields: boolean;
  canViewRestrictedTags: boolean;
  canViewGuestNotes: boolean;
  nextOffset: number | null;
}

interface EventGuestMembershipFilters {
  tagId?: string;
  groupId?: string;
}
export interface EventGuestViewFilters extends EventGuestMembershipFilters {
  status: EventGuestRow["status"] | null;
  category: string | null;
  query: string;
}

export interface EventGuestSavedView extends EventGuestViewFilters {
  viewId: string;
  label: string;
}

export type GuestFieldType = "text" | "integer" | "boolean";
export type GuestFieldValue = string | number | boolean | null;
export interface GuestFieldSelection {participationId:string;expectedRevision:number}
export interface GuestFieldBulkResult {processedCount:number;updatedCount:number}
export interface GuestFieldDefinition {
  fieldId: string;
  code: string;
  label: string;
  valueType: GuestFieldType;
  retired: boolean;
}
export type GuestFieldEntry = GuestFieldDefinition & { value: GuestFieldValue };

export interface EventGuestRelationship {
  relationshipId: string;
  relatedParticipationId: string;
  relatedDisplayName: string;
  direction: "mutual" | "outgoing" | "incoming";
  kind: string;
  retiredAt: string | null;
}

interface EventGuestRelationshipInput {
  relatedParticipationId: string;
  kind: string;
  directionality: "mutual" | "directed";
}

function guestRelationshipsPath(eventId: string, participationId: string): string {
  return `/events/${encodeURIComponent(eventId)}/participations/${encodeURIComponent(participationId)}/relationships`;
}

export interface GuestImportCommit {
  batchId: string;
  categorizedRows?: number;
  importedCount: number;
  skippedCount: number;
}

export interface GuestImportColumn {
  index: number;
  label: string;
}

export interface GuestImportColumnMapping {
  firstName: number;
  lastName: number;
  displayName?: number;
  preferredName?: number;
  categoryCode?: number;
}

export interface GuestImportReferenceMatch {
  source: string;
  column: number;
}

export interface GuestImportProfileChoice {
  rowNumber: number;
  personId: string;
  expectedRevision: number;
}

interface GuestImportDiagnostics {
  rowNumber: number;
  errors: ("column_count" | "name_required" | "name_invalid" | "duplicate_in_file" | "cell_not_text" | "reference_invalid" | "reference_unmatched" | "reference_unavailable" | "category_invalid" | "category_unknown" | "category_retired")[];
  duplicateCount: number;
}

export interface GuestImportReport {
  batchId: string;
  state: "ready" | "committed";
  rows: (GuestImportDiagnostics & { outcome: "ready" | "needs_review" | "invalid" | "created" | "linked" | "updated" | "skipped" })[];
}

interface GuestImportMatch {
  personId: string;
  revision: number;
  name: string;
  displayName: string | null;
  preferredName: string | null;
}

export interface GuestImportPreview {
  batchId: string;
  matchingSource: string | null;
  canCreateReferences: boolean;
  categoryMapping?: boolean;
  rows: (GuestImportDiagnostics & {
    names: GuestRegistryNames;
    sourceReference?: string;
    sourceCategoryCode?: string | null;
    category?: { categoryId: string; code: string; label: string } | null;
    matches: GuestImportMatch[];
    updateMatches: (GuestImportMatch & {
      onEvent: boolean;
      changes: { field: keyof GuestRegistryNames; current: string | null; proposed: string }[];
    })[];
  })[];
}

export interface RegistryLabel {labelId:string;label:string;retired:boolean}
export interface RegistryPersonLabels {revision:number;canManage:boolean;labels:RegistryLabel[];assignedLabelIds:string[]}
export const api = {
  ...createEventPlanApi(request),
  ...createManualAllocationApi(request),
  ...createEventChecklistApi(request),
  ...createTaskAccessApi(request),
  ...createProductionTimetableApi(request),
  ...createProductionDependencyApi(request),
  ...createProductionCueApi(request),
  ...createProductionResourcesApi(request),
  ...createReadinessApi(request),
  ...createOperationalIssuesApi(request),
  ...createExternalPrerequisitesApi(request),
  ...createProductionApprovalsApi(request),
  ...createEventHandoverApi(request),
  ...createChecklistTemplateApi(request),
  ...createEventSeriesApi(request),
  ...createEmailStudioApi(request),
  ...createInternalStaffingApi(request),
  ...createOnlineAdmissionApi(request,apiBase),
  getVenueCapacity:(organizationId:string,revisionId:string,confirmationId?:string,offset=0)=>request<Envelope<VenueCapacityWorkspace>>(`/organizations/${encodeURIComponent(organizationId)}/layouts/${encodeURIComponent(revisionId)}/capacity?offset=${offset}${confirmationId?'&confirmationId='+encodeURIComponent(confirmationId):''}`),
  reviewVenueCapacity:(organizationId:string,revisionId:string,body:VenueCapacityReviewBody)=>request<Envelope<VenueCapacityReview>>(`/organizations/${encodeURIComponent(organizationId)}/layouts/${encodeURIComponent(revisionId)}/capacity/review`,{method:'POST',body}),
  confirmVenueCapacity:(organizationId:string,revisionId:string,body:VenueCapacityConfirmBody,key:string)=>request<Envelope<VenueCapacityReceipt>>(`/organizations/${encodeURIComponent(organizationId)}/layouts/${encodeURIComponent(revisionId)}/capacity/confirm`,{method:'POST',body,idempotent:true,idempotencyKey:key}),
  getVenueWorkspace:(organizationId:string,offset=0)=>request<Envelope<VenueEditorWorkspace>>(`/organizations/${encodeURIComponent(organizationId)}/venues?offset=${offset}`),
  createVenue:(organizationId:string,body:VenueCreateBody,key:string)=>request<Envelope<VenueCreateReceipt>>(`/organizations/${encodeURIComponent(organizationId)}/venues`,{method:'POST',body,idempotent:true,idempotencyKey:key}),
  getVenueSpaces:(organizationId:string,venueId:string,offset=0)=>request<Envelope<VenueEditorSpacePage>>(`/organizations/${encodeURIComponent(organizationId)}/venues/${encodeURIComponent(venueId)}/spaces?offset=${offset}`),
  createVenueSpace:(organizationId:string,venueId:string,body:VenueSpaceCreateBody,key:string)=>request<Envelope<VenueSpaceCreateReceipt>>(`/organizations/${encodeURIComponent(organizationId)}/venues/${encodeURIComponent(venueId)}/spaces`,{method:'POST',body,idempotent:true,idempotencyKey:key}),
  getVenueLayouts:(organizationId:string,spaceId:string,offset=0)=>request<Envelope<VenueLayoutPage>>(`/organizations/${encodeURIComponent(organizationId)}/spaces/${encodeURIComponent(spaceId)}/layouts?offset=${offset}`),
  startVenueLayout:(organizationId:string,spaceId:string,body:VenueLayoutStartBody,key:string)=>request<Envelope<VenueLayoutSaveReceipt>>(`/organizations/${encodeURIComponent(organizationId)}/spaces/${encodeURIComponent(spaceId)}/layouts`,{method:'POST',body,idempotent:true,idempotencyKey:key}),
  getVenueLayout:(organizationId:string,revisionId:string)=>request<Envelope<VenueLayoutDraft>>(`/organizations/${encodeURIComponent(organizationId)}/layouts/${encodeURIComponent(revisionId)}`),
  saveVenueLayout:(organizationId:string,revisionId:string,body:VenueLayoutSaveBody,key:string)=>request<Envelope<VenueLayoutSaveReceipt>>(`/organizations/${encodeURIComponent(organizationId)}/layouts/${encodeURIComponent(revisionId)}`,{method:'PUT',body,idempotent:true,idempotencyKey:key}),
  reviewVenueLayout:(organizationId:string,revisionId:string,expectedVersion:number)=>request<Envelope<VenueLayoutReview>>(`/organizations/${encodeURIComponent(organizationId)}/layouts/${encodeURIComponent(revisionId)}/review`,{method:'POST',body:{expectedVersion}}),
  publishVenueLayout:(organizationId:string,revisionId:string,body:VenueLayoutPublishBody,key:string)=>request<Envelope<VenueLayoutPublishReceipt>>(`/organizations/${encodeURIComponent(organizationId)}/layouts/${encodeURIComponent(revisionId)}/publish`,{method:'POST',body,idempotent:true,idempotencyKey:key}),
  getEventSetupWorkspace:(organizationId:string,offset=0)=>request<Envelope<EventSetupWorkspace>>(`/organizations/${encodeURIComponent(organizationId)}/event-setup?offset=${offset}`),
  getEventSetupDraft:(organizationId:string,draftId:string)=>request<Envelope<EventSetupDraft>>(`/organizations/${encodeURIComponent(organizationId)}/event-setup/drafts/${encodeURIComponent(draftId)}`),
  saveEventSetup:(organizationId:string,draftId:string,body:EventSetupSaveBody,key:string)=>request<Envelope<EventSetupSaveReceipt>>(`/organizations/${encodeURIComponent(organizationId)}/event-setup/drafts/${encodeURIComponent(draftId)}`,{method:'PUT',body,idempotent:true,idempotencyKey:key}),
  setEventSetupPreference:(organizationId:string,expectedRevision:number,mode:EventSetupMode,key:string)=>request<Envelope<{mode:EventSetupMode;revision:number}>>(`/organizations/${encodeURIComponent(organizationId)}/event-setup/preference`,{method:'PUT',body:{expectedRevision,mode},idempotent:true,idempotencyKey:key}),
  reviewEventSetup:(organizationId:string,draftId:string,expectedRevision:number)=>request<Envelope<EventSetupReview>>(`/organizations/${encodeURIComponent(organizationId)}/event-setup/drafts/${encodeURIComponent(draftId)}/review`,{method:'POST',body:{expectedRevision}}),
  applyEventSetup:(organizationId:string,draftId:string,body:EventSetupApplyBody,key:string)=>request<Envelope<EventSetupApplyReceipt>>(`/organizations/${encodeURIComponent(organizationId)}/event-setup/drafts/${encodeURIComponent(draftId)}/apply`,{method:'POST',body,idempotent:true,idempotencyKey:key}),
  discardEventSetup:(organizationId:string,draftId:string,expectedRevision:number,key:string)=>request<Envelope<EventSetupDiscardReceipt>>(`/organizations/${encodeURIComponent(organizationId)}/event-setup/drafts/${encodeURIComponent(draftId)}/discard`,{method:'POST',body:{expectedRevision},idempotent:true,idempotencyKey:key}),
  listStaffEnrollments: (organizationId:string,offset=0) => request<Envelope<StaffEnrollmentList>>(`/organizations/${encodeURIComponent(organizationId)}/staff-enrollments?offset=${offset}`),
  queueStaffEnrollment: (organizationId:string,body:StaffEnrollmentIssue,key:string) => request<Envelope<StaffEnrollment>>(`/organizations/${encodeURIComponent(organizationId)}/staff-enrollments`,{method:"POST",body,idempotent:true,idempotencyKey:key}),
  reviewStaffEnrollment: (enrollmentToken:string) => request<Envelope<StaffEnrollmentReview>>("/public/staff-enrollments/review",{method:"POST",body:{enrollmentToken},credentials:"omit",skipCsrf:true}),
  registerStaffEnrollment: (body:StaffEnrollmentRegister,key:string) => request<Envelope<StaffEnrollmentAcceptance>>("/public/staff-enrollments/register",{method:"POST",body,idempotent:true,idempotencyKey:key,credentials:"omit",skipCsrf:true}),
  acceptExistingStaffEnrollment: (body:StaffEnrollmentAccept,key:string) => request<Envelope<StaffEnrollmentAcceptance>>("/staff-enrollments/accept",{method:"POST",body,idempotent:true,idempotencyKey:key}),
  proposeBookingCollaboration:(bookingId:string,body:{granteeOrganizationId:string;purpose:string;validFrom:string;validUntil:string|null},idempotencyKey?:string)=>request<Envelope<StaffCollaborationGrant>>(`/bookings/${encodeURIComponent(bookingId)}/collaboration-grants`,{method:"POST",idempotent:true,idempotencyKey,body}),
  listPartnerIntroductions:(organizationId:string,offset=0)=>request<Envelope<{organizationId:string;introductions:PartnerIntroduction[];nextOffset:number|null}>>(`/organizations/${encodeURIComponent(organizationId)}/partner-introductions?offset=${offset}`),
  issuePartnerIntroduction:(organizationId:string,body:{expiresAt:string;identitySharingConfirmed:true},idempotencyKey?:string)=>request<Envelope<PartnerIntroductionLink>>(`/organizations/${encodeURIComponent(organizationId)}/partner-introductions`,{method:"POST",idempotent:true,idempotencyKey,body}),
  recoverPartnerIntroduction:(introductionId:string)=>request<Envelope<PartnerIntroductionLink>>(`/partner-introductions/${encodeURIComponent(introductionId)}/link`,{method:"POST",body:{}}),
  revokePartnerIntroduction:(introductionId:string,idempotencyKey?:string)=>request<Envelope<PartnerIntroduction>>(`/partner-introductions/${encodeURIComponent(introductionId)}/revoke`,{method:"POST",idempotent:true,idempotencyKey,body:{revocationConfirmed:true}}),
  previewBookingPartnerIntroduction:(bookingId:string,body:PartnerIntroductionIntent)=>request<Envelope<BookingPartnerIntroductionReview>>(`/bookings/${encodeURIComponent(bookingId)}/partner-introduction-review`,{method:"POST",body}),
  proposeIntroducedBookingCollaboration:(bookingId:string,body:PartnerIntroductionIntent&{reviewFingerprint:string;proposalConfirmed:true},idempotencyKey?:string)=>request<Envelope<StaffCollaborationGrant>>(`/bookings/${encodeURIComponent(bookingId)}/introduced-collaboration-grants`,{method:"POST",idempotent:true,idempotencyKey,body}),
  proposeBookingDisruptionSharing:(bookingId:string,body:{granteeOrganizationId:string;purpose:string;validFrom:string;validUntil:string|null},idempotencyKey?:string)=>request<Envelope<StaffCollaborationGrant>>(`/bookings/${encodeURIComponent(bookingId)}/disruption-sharing-grants`,{method:"POST",idempotent:true,idempotencyKey,body}),
  publishPartnerBookingNotice:(bookingId:string,body:{sourceNoticeId:string;grantId:string},idempotencyKey:string)=>request<Envelope<PartnerNoticePublication>>(`/bookings/${encodeURIComponent(bookingId)}/disruption-publications`,{method:"POST",idempotent:true,idempotencyKey,body}),
  listPartnerNoticeChoices:(eventId:string,offset=0)=>request<Envelope<{options:PartnerNoticeChoice[];nextOffset:number|null}>>(`/events/${encodeURIComponent(eventId)}/partner-disruption-publications?offset=${offset}`),
  receivePartnerNotice:(eventId:string,body:{publicationId:string},idempotencyKey:string)=>request<Envelope<EventDisruptionNotice>>(`/events/${encodeURIComponent(eventId)}/partner-disruption-receipts`,{method:"POST",idempotent:true,idempotencyKey,body}),
  listCollaborationGrants:(organizationId:string,offset=0)=>request<Envelope<{grants:StaffCollaborationGrant[];nextOffset:number|null}>>(`/organizations/${encodeURIComponent(organizationId)}/collaboration-grants?offset=${offset}`),
  readCollaborationGrant:(grantId:string)=>request<Envelope<StaffCollaborationGrant & {projection:Record<string,unknown>;reviewFingerprint:string}>>(`/collaboration-grants/${encodeURIComponent(grantId)}`),
  acceptCollaborationGrant:(grantId:string,expectedReviewFingerprint?:string)=>request<Envelope<StaffCollaborationGrant>>(`/collaboration-grants/${encodeURIComponent(grantId)}/accept`,{method:"POST",idempotent:true,body:expectedReviewFingerprint?{expectedReviewFingerprint}:{}}),
  revokeCollaborationGrant:(grantId:string,reason:string)=>request<Envelope<StaffCollaborationGrant>>(`/collaboration-grants/${encodeURIComponent(grantId)}/revoke`,{method:"POST",idempotent:true,body:{reason}}),
  searchBookingReferences:(organizationId:string,query:string,offset=0)=>request<Envelope<{bookings:DisruptionBooking[];nextOffset:number|null}>>(`/organizations/${encodeURIComponent(organizationId)}/booking-references/search`,{method:"POST",body:{query,offset}}),
  createEventChange:(eventId:string,body:CreateEventChangeInput,idempotencyKey:string)=>request<Envelope<{changeRequestId:string;eventId:string;status:string}>>(`/events/${encodeURIComponent(eventId)}/change-requests`,{method:"POST",idempotent:true,idempotencyKey,body}),
  decideEventChange:(requestId:string,decision:"approve"|"reject",body:{reason:string},idempotencyKey:string)=>request<Envelope<{changeRequestId:string;status:string}>>(`/event-change-requests/${encodeURIComponent(requestId)}/${decision}`,{method:"POST",idempotent:true,idempotencyKey,body}),
  withdrawEventChange:(eventId:string,requestId:string,body:{changeKind:EventChangeKind;expectedStatus:"submitted"|"under_review"|"approved";reason:string},idempotencyKey:string)=>request<Envelope<{withdrawalId:string;changeRequestId:string;status:"withdrawn"}>>(`/events/${encodeURIComponent(eventId)}/change-requests/${encodeURIComponent(requestId)}/withdraw`,{method:"POST",idempotent:true,idempotencyKey,body}),
  getEventChangeInternalReason:(eventId:string,requestId:string,kind:EventChangeKind)=>request<Envelope<{changeRequestId:string;internalReason:string|null}>>(`/events/${encodeURIComponent(eventId)}/change-requests/${encodeURIComponent(requestId)}/internal-reason?changeKind=${kind}`),
  getEventChangeWithdrawal:(eventId:string,requestId:string,kind:EventChangeKind)=>request<Envelope<EventChangeWithdrawalDetails>>(`/events/${encodeURIComponent(eventId)}/change-requests/${encodeURIComponent(requestId)}/withdrawal?changeKind=${kind}`),
  reviewEventChangeExecution:(eventId:string,requestId:string,kind:EventChangeKind)=>request<Envelope<EventChangeExecutionReview>>(`/events/${encodeURIComponent(eventId)}/change-requests/${encodeURIComponent(requestId)}/execution-review?changeKind=${kind}`),
  executeReviewedEventChange:(eventId:string,requestId:string,body:{changeKind:EventChangeKind;expectedEventRevision:number;reviewFingerprint:string;prepareNotifications:boolean},idempotencyKey:string)=>request<Envelope<EventChangeExecutionResult>>(`/events/${encodeURIComponent(eventId)}/change-requests/${encodeURIComponent(requestId)}/execute-reviewed`,{method:"POST",idempotent:true,idempotencyKey,body}),
  listEventChangeRequests:(eventId:string,offset=0)=>request<Envelope<EventChangeReview>>(`/events/${encodeURIComponent(eventId)}/change-requests?offset=${offset}`),
  listEventChangeDecisions:(eventId:string,offset=0)=>request<Envelope<{decisions:ExecutedEventChangeDecision[];nextOffset:number|null}>>(`/events/${encodeURIComponent(eventId)}/change-decisions?offset=${offset}`),
  listEventDisruptionNotices:(eventId:string,offset=0)=>request<Envelope<{notices:EventDisruptionNotice[];nextOffset:number|null}>>(`/events/${encodeURIComponent(eventId)}/disruption-notices?offset=${offset}`),
  publishLocalEventDisruption:(eventId:string,body:{bookingId:string;sourceBookingNoticeId:string})=>request<Envelope<EventDisruptionNotice>>(`/events/${encodeURIComponent(eventId)}/disruption-notices`,{method:"POST",idempotent:true,body}),
  listDisruptionResponsePlans:(eventId:string,noticeId:string,offset=0)=>request<Envelope<DisruptionResponseHistory>>(`/events/${encodeURIComponent(eventId)}/disruption-notices/${encodeURIComponent(noticeId)}/response-plans?offset=${offset}`),
  readDisruptionCompletion:(eventId:string,noticeId:string,offset=0)=>request<Envelope<DisruptionCompletionReview>>(`/events/${encodeURIComponent(eventId)}/disruption-notices/${encodeURIComponent(noticeId)}/completion-evidence?offset=${offset}`),
  recordDisruptionCompletion:(eventId:string,noticeId:string,body:RecordDisruptionCompletionInput,idempotencyKey:string)=>request<Envelope<DisruptionCompletionResult>>(`/events/${encodeURIComponent(eventId)}/disruption-notices/${encodeURIComponent(noticeId)}/completion-evidence`,{method:"POST",idempotent:true,idempotencyKey,body}),
  recordDisruptionResponsePlan:(eventId:string,noticeId:string,body:{expectedRevision:number;resolutionKind:EventDisruptionNotice["resolutionKind"]},idempotencyKey:string)=>request<Envelope<EventDisruptionNotice>>(`/events/${encodeURIComponent(eventId)}/disruption-notices/${encodeURIComponent(noticeId)}/response-plans`,{method:"POST",idempotent:true,idempotencyKey,body}),
  acknowledgeEventDisruption:(noticeId:string)=>request<Envelope<EventDisruptionNotice>>(`/event-disruption-notices/${encodeURIComponent(noticeId)}/acknowledge`,{method:"POST",idempotent:true,body:{}}),
  endEventBookingLink:(eventId:string,linkId:string)=>request<Envelope<EventBookingLink>>(`/events/${encodeURIComponent(eventId)}/booking-links/${encodeURIComponent(linkId)}/end`,{method:"POST",idempotent:true,body:{}}),
  listPartnerBookingOptions:(eventId:string,offset=0)=>request<Envelope<{options:PartnerBookingOption[];nextOffset:number|null}>>(`/events/${encodeURIComponent(eventId)}/partner-booking-options?offset=${offset}`),
  listEventBookingLinks:(eventId:string,offset=0)=>request<Envelope<{links:EventBookingLink[];nextOffset:number|null}>>(`/events/${encodeURIComponent(eventId)}/booking-links?offset=${offset}`),
  createEventBookingLink:(eventId:string,body:Pick<EventBookingLink,"bookingOwnerOrganizationId"|"bookingId"|"relationshipKind"> & {collaborationGrantId?:string|null})=>request<Envelope<EventBookingLink>>(`/events/${encodeURIComponent(eventId)}/booking-links`,{method:"POST",idempotent:true,body}),
  getRegistryPersonLabels:(personId:string)=>request<Envelope<RegistryPersonLabels>>(`/persons/${encodeURIComponent(personId)}/labels`),
  setRegistryPersonLabels:(personId:string,expectedRevision:number,labelIds:string[])=>request<Envelope<{revision:number;assignedLabelIds:string[]}>>(`/persons/${encodeURIComponent(personId)}/labels`,{method:"PATCH",idempotent:true,body:{expectedRevision,labelIds}}),
  listRegistryLabels:(organizationId:string)=>request<Envelope<RegistryLabel[]>>(`/organizations/${encodeURIComponent(organizationId)}/persons/labels`),
  createRegistryLabel:(organizationId:string,label:string)=>request<Envelope<RegistryLabel>>(`/organizations/${encodeURIComponent(organizationId)}/persons/labels`,{method:"POST",idempotent:true,body:{label}}),
  retireRegistryLabel:(organizationId:string,labelId:string)=>request<Envelope<RegistryLabel>>(`/organizations/${encodeURIComponent(organizationId)}/persons/labels/${encodeURIComponent(labelId)}/retire`,{method:"POST",idempotent:true}),
  getEventRsvpSettings: (eventId: string) => request<Envelope<EventRsvpSettings>>(`/events/${encodeURIComponent(eventId)}/rsvp-settings`),
  publishEventRsvpSettings: (eventId: string, body: PublishEventRsvpSettingsInput, requestKey?: string) =>
    request<Envelope<EventRsvpSettings>>(`/events/${encodeURIComponent(eventId)}/rsvp-settings`, { method: "POST", idempotent: true, idempotencyKey: requestKey, body }),
  enableEventGuestRegistry: (eventId: string) =>
    request<Envelope<{ eventId: string; guestRegistryEnabled: boolean }>>(`/events/${encodeURIComponent(eventId)}/guest-registry/enable`, {
      method: "POST", idempotent: true,
    }),
  getRegistryLinkableEvents: (personId: string) =>
    request<Envelope<RegistryLinkableEvent[]>>(`/persons/${encodeURIComponent(personId)}/linkable-events`),
  linkGuestRegistryProfile: (eventId: string, personId: string, status: "eligible" | "waitlisted" | "ineligible") =>
    request<Envelope<{ eventId: string; participationId: string; status: string }>>(`/events/${encodeURIComponent(eventId)}/participations`, {
      method: "POST", body: { personId, status }, idempotent: true,
    }),
  prepareGuestImportPreview: (eventId: string, csv: string, mapping?: GuestImportColumnMapping, referenceMatch?: GuestImportReferenceMatch) =>
    request<Envelope<{ batchId: string; rowCount: number }>>(`/events/${encodeURIComponent(eventId)}/guest-imports`, {
      method: "POST", body: { csv, mapping, referenceMatch }, idempotent: true,
    }),
  inspectGuestWorkbook: (eventId: string, xlsx: string) =>
    request<Envelope<{ sheets: { index: number; name: string }[] }>>(`/events/${encodeURIComponent(eventId)}/guest-imports/xlsx/sheets`, {
      method: "POST", body: { xlsx },
    }),
  inspectGuestCsvColumns: (eventId: string, csv: string) =>
    request<Envelope<{ columns: GuestImportColumn[] }>>(`/events/${encodeURIComponent(eventId)}/guest-imports/columns`, {
      method: "POST", body: { csv },
    }),
  inspectGuestWorkbookColumns: (eventId: string, xlsx: string, sheetIndex: number, headerRow: number) =>
    request<Envelope<{ columns: GuestImportColumn[] }>>(`/events/${encodeURIComponent(eventId)}/guest-imports/xlsx/columns`, {
      method: "POST", body: { xlsx, sheetIndex, headerRow },
    }),
  prepareGuestWorkbookPreview: (
    eventId: string, xlsx: string, sheetIndex: number, headerRow: number, mapping?: GuestImportColumnMapping,
    referenceMatch?: GuestImportReferenceMatch,
  ) =>
    request<Envelope<{ batchId: string; rowCount: number }>>(`/events/${encodeURIComponent(eventId)}/guest-imports/xlsx`, {
      method: "POST", body: { xlsx, sheetIndex, headerRow, mapping, referenceMatch }, idempotent: true,
    }),
  commitGuestImport: (
    eventId: string, batchId: string, reuse: GuestImportProfileChoice[], distinctProfileRows: number[] = [],
    updates: GuestImportProfileChoice[] = [], newReferenceRows: number[] = [],
  ) =>
    request<Envelope<GuestImportCommit>>(`/events/${encodeURIComponent(eventId)}/guest-imports/${encodeURIComponent(batchId)}/commit`, {
      method: "POST",
      body: {
        reuse,
        ...(distinctProfileRows.length ? { distinctProfileRows } : {}),
        ...(updates.length ? { updates } : {}),
        ...(newReferenceRows.length ? { newReferenceRows } : {}),
      },
      idempotent: true,
    }),
  getGuestImportPreview: (eventId: string, batchId: string) =>
    request<Envelope<GuestImportPreview>>(`/events/${encodeURIComponent(eventId)}/guest-imports/${encodeURIComponent(batchId)}`),
  getGuestImportReport: (eventId: string, batchId: string) =>
    request<Envelope<GuestImportReport>>(`/events/${encodeURIComponent(eventId)}/guest-imports/${encodeURIComponent(batchId)}/report`),
  listEventGuestWorkspaces: (organizationId: string) =>
    request<Envelope<EventGuestWorkspace[]>>(`/organizations/${encodeURIComponent(organizationId)}/events/guest-lists`),
  getEventGuestList: (eventId: string, offset: number, status: EventGuestRow["status"] | "", category = "", name = "", memberships: EventGuestMembershipFilters = {}) => {
    const path = `/events/${encodeURIComponent(eventId)}/participations`;
    if (name) {
      return request<Envelope<EventGuestList>>(`${path}/search`, {
        method: "POST", body: { offset, status: status || undefined, category: category || undefined, query: name, ...memberships },
      });
    }
    const query = new URLSearchParams({ offset: String(offset) });
    if (status) query.set("status", status);
    if (category) query.set("category", category);
    if (memberships.tagId) query.set("tagId", memberships.tagId);
    if (memberships.groupId) query.set("groupId", memberships.groupId);
    return request<Envelope<EventGuestList>>(`${path}?${query}`);
  },
  getEventGuestExport: (eventId: string, status: EventGuestRow["status"] | "", category = "", name = "", memberships: EventGuestMembershipFilters = {}) => {
    type ExportRow = Pick<EventGuestRow, "displayName" | "status" | "categoryCode" | "participationCode">;
    const path = `/events/${encodeURIComponent(eventId)}/participations/export`;
    if (name) {
      return request<Envelope<{ people: ExportRow[] }>>(path, {
        method: "POST", body: { status: status || undefined, category: category || undefined, query: name, ...memberships },
      });
    }
    const query = new URLSearchParams();
    if (status) query.set("status", status);
    if (category) query.set("category", category);
    if (memberships.tagId) query.set("tagId", memberships.tagId);
    if (memberships.groupId) query.set("groupId", memberships.groupId);
    const filter = query.size ? `?${query}` : "";
    return request<Envelope<{ people: ExportRow[] }>>(`${path}${filter}`);
  },
  listEventGuestSavedViews: (eventId: string) =>
    request<Envelope<EventGuestSavedView[]>>(`/events/${encodeURIComponent(eventId)}/guest-saved-views`),
  createEventGuestSavedView: (eventId: string, label: string, filters: EventGuestViewFilters) =>
    request<Envelope<{ viewId: string }>>(`/events/${encodeURIComponent(eventId)}/guest-saved-views`, {
      method: "POST", idempotent: true,
      body: { label, query: filters.query, status: filters.status ?? undefined, category: filters.category ?? undefined,
        tagId: filters.tagId, groupId: filters.groupId },
    }),
  deleteEventGuestSavedView: (eventId: string, viewId: string) =>
    request<Envelope<{ viewId: string }>>(`/events/${encodeURIComponent(eventId)}/guest-saved-views/${encodeURIComponent(viewId)}`, {
      method: "DELETE", idempotent: true,
    }),
  setEventGuestBulkTag: (
    eventId: string, tagId: string, action: "add" | "remove", guests: { participationId: string; expectedRevision: number }[],
  ) => request<Envelope<{ processedCount: number; updatedCount: number }>>(
    `/events/${encodeURIComponent(eventId)}/participations/bulk/tags`, {
      method: "PATCH", body: { tagId, action, guests }, idempotent: true,
    }),
  setEventGuestBulkGroup: (
    eventId: string, groupId: string, action: "add" | "remove", guests: { participationId: string; expectedRevision: number }[],
  ) => request<Envelope<{ processedCount: number; updatedCount: number }>>(
    `/events/${encodeURIComponent(eventId)}/participations/bulk/groups`, {
      method: "PATCH", body: { groupId, action, guests }, idempotent: true,
    }),
  listEventGuestCategories: (eventId: string) =>
    request<Envelope<EventGuestCategory[]>>(`/events/${encodeURIComponent(eventId)}/guest-categories`),
  createEventGuestCategory: (eventId: string, body: { code: string; label: string }) =>
    request<Envelope<EventGuestCategory>>(`/events/${encodeURIComponent(eventId)}/guest-categories`, { method: "POST", body, idempotent: true }),
  retireEventGuestCategory: (eventId: string, categoryId: string) =>
    request<Envelope<EventGuestCategory>>(`/events/${encodeURIComponent(eventId)}/guest-categories/${encodeURIComponent(categoryId)}/retire`, {
      method: "POST", idempotent: true,
    }),
  setEventGuestCategory: (eventId: string, participationId: string, categoryId: string | null, expectedRevision: number) =>
    request<Envelope<{ participationId: string; categoryId: string | null; revision: number }>>(
      `/events/${encodeURIComponent(eventId)}/participations/${encodeURIComponent(participationId)}/category`, {
        method: "PATCH", body: { categoryId, expectedRevision }, idempotent: true,
      },
    ),
  setEventGuestBulkCategory: (eventId: string, categoryId: string | null, guests: { participationId: string; expectedRevision: number }[]) =>
    request<Envelope<{ processedCount: number; updatedCount: number }>>(
      `/events/${encodeURIComponent(eventId)}/participations/bulk/category`, {
        method: "PATCH", body: { categoryId, guests }, idempotent: true,
      },
    ),
  resetEventGuestBulkRosterNames: (eventId: string, guests: { participationId: string; expectedRevision: number }[]) =>
    request<Envelope<{ processedCount: number; updatedCount: number }>>(`/events/${encodeURIComponent(eventId)}/participations/bulk/roster-name-reset`, {
      method: "POST", idempotent: true, body: { guests },
    }),
  setEventGuestBulkStatus: (eventId: string, status: ManagedParticipationStatus, guests: { participationId: string; expectedRevision: number }[]) =>
    request<Envelope<{ processedCount: number; updatedCount: number }>>(
      `/events/${encodeURIComponent(eventId)}/participations/bulk/status`, {
        method: "PATCH", body: { status, guests }, idempotent: true,
      },
    ),
  listEventGuestTags: (eventId: string) =>
    request<Envelope<EventGuestTag[]>>(`/events/${encodeURIComponent(eventId)}/guest-tags`),
  createEventGuestTag: (eventId: string, body: { code: string; label: string }) =>
    request<Envelope<EventGuestTag>>(`/events/${encodeURIComponent(eventId)}/guest-tags`, { method: "POST", body, idempotent: true }),
  retireEventGuestTag: (eventId: string, tagId: string) =>
    request<Envelope<EventGuestTag>>(`/events/${encodeURIComponent(eventId)}/guest-tags/${encodeURIComponent(tagId)}/retire`, {
      method: "POST", idempotent: true,
    }),
  listEventGuestNotes: (eventId: string, participationId: string, offset: number) =>
    request<Envelope<EventGuestNotes>>(`${eventGuestNotesPath(eventId, participationId)}?offset=${offset}`),
  createEventGuestNote: (eventId: string, participationId: string, text: string) =>
    request<Envelope<Omit<EventGuestNote, "text">>>(eventGuestNotesPath(eventId, participationId), {
      method: "POST", body: { text }, idempotent: true,
    }),
  withdrawEventGuestNote: (eventId: string, participationId: string, noteId: string) =>
    request<Envelope<Omit<EventGuestNote, "text">>>(
      `${eventGuestNotesPath(eventId, participationId)}/${encodeURIComponent(noteId)}/withdraw`, { method: "POST", idempotent: true },
    ),
  setEventGuestRosterName: (eventId: string, participationId: string, displayName: string | null, expectedRevision: number) =>
    request<Envelope<{ participationId: string; revision: number }>>(
      `/events/${encodeURIComponent(eventId)}/participations/${encodeURIComponent(participationId)}/roster-name`, {
        method: "PATCH", body: { displayName, expectedRevision }, idempotent: true,
      },
    ),
  setEventGuestTags: (eventId: string, participationId: string, tagIds: string[], expectedRevision: number) =>
    request<Envelope<{ participationId: string; tagIds: string[]; revision: number }>>(
      `/events/${encodeURIComponent(eventId)}/participations/${encodeURIComponent(participationId)}/tags`, {
        method: "PATCH", body: { tagIds, expectedRevision }, idempotent: true,
      },
    ),
  listRestrictedEventGuestTags: (eventId: string, participationId?: string) =>
    request<Envelope<RestrictedEventGuestTags>>(
      restrictedEventGuestTagsPath(eventId) + (participationId ? `?participationId=${encodeURIComponent(participationId)}` : ""),
    ),
  createRestrictedEventGuestTag: (eventId: string, body: { code: string; label: string }) =>
    request<Envelope<{ tagId: string; retired: boolean }>>(restrictedEventGuestTagsPath(eventId), {
      method: "POST", body, idempotent: true,
    }),
  retireRestrictedEventGuestTag: (eventId: string, tagId: string) =>
    request<Envelope<{ tagId: string; retired: boolean }>>(
      `${restrictedEventGuestTagsPath(eventId)}/${encodeURIComponent(tagId)}/retire`, { method: "POST", idempotent: true },
    ),
  setRestrictedEventGuestTags: (eventId: string, participationId: string, tagIds: string[], expectedRevision: number) =>
    request<Envelope<{ participationId: string; tagIds: string[]; revision: number }>>(
      `/events/${encodeURIComponent(eventId)}/participations/${encodeURIComponent(participationId)}/restricted-tags`, {
        method: "PATCH", body: { tagIds, expectedRevision }, idempotent: true,
      },
    ),
  listGuestGroupPlacementRules: (eventId: string) =>
    request<Envelope<GuestGroupPlacementRules>>(guestGroupPlacementRulesPath(eventId)),
  createGuestGroupPlacementRule: (eventId: string, body: GuestGroupPlacementRuleInput) =>
    request<Envelope<{ ruleId: string; retiredAt: null }>>(guestGroupPlacementRulesPath(eventId), {
      method: "POST", body, idempotent: true,
    }),
  retireGuestGroupPlacementRule: (eventId: string, ruleId: string) =>
    request<Envelope<{ ruleId: string; retiredAt: string }>>(
      `${guestGroupPlacementRulesPath(eventId)}/${encodeURIComponent(ruleId)}/retire`, { method: "POST", idempotent: true },
    ),
  listEventGuestGroups: (eventId: string) =>
    request<Envelope<EventGuestGroup[]>>(`/events/${encodeURIComponent(eventId)}/guest-groups`),
  createEventGuestGroup: (eventId: string, body: { code: string; label: string } & Partial<GuestGroupDetails>) =>
    request<Envelope<EventGuestGroup>>(`/events/${encodeURIComponent(eventId)}/guest-groups`, { method: "POST", body, idempotent: true }),
  updateEventGuestGroup: (eventId: string, groupId: string, body: GuestGroupDetails & { expectedRevision: number }) =>
    request<Envelope<EventGuestGroup>>(eventGuestGroupPath(eventId, groupId), { method: "PATCH", body, idempotent: true }),
  retireEventGuestGroup: (eventId: string, groupId: string) =>
    request<Envelope<EventGuestGroup>>(`${eventGuestGroupPath(eventId, groupId)}/retire`, {
      method: "POST", idempotent: true,
    }),
  setEventGuestGroups: (
    eventId: string, participationId: string, groupIds: string[], expectedRevision: number, groupRoles: Record<string, GuestGroupRole>,
  ) =>
    request<Envelope<{ participationId: string; groupIds: string[]; revision: number }>>(
      `/events/${encodeURIComponent(eventId)}/participations/${encodeURIComponent(participationId)}/groups`, {
        method: "PATCH", body: { groupIds, expectedRevision, ...(Object.keys(groupRoles).length ? { groupRoles } : {}) }, idempotent: true,
      },
    ),
  listEventGuestRelationships: (eventId: string, participationId: string) =>
    request<Envelope<EventGuestRelationship[]>>(guestRelationshipsPath(eventId, participationId)),
  createEventGuestRelationship: (eventId: string, participationId: string, body: EventGuestRelationshipInput) =>
    request<Envelope<{ relationshipId: string; retiredAt: null }>>(guestRelationshipsPath(eventId, participationId), {
      method: "POST", body, idempotent: true,
    }),
  retireEventGuestRelationship: (eventId: string, participationId: string, relationshipId: string) =>
    request<Envelope<{ relationshipId: string; retiredAt: string }>>(
      `${guestRelationshipsPath(eventId, participationId)}/${encodeURIComponent(relationshipId)}/retire`,
      { method: "POST", idempotent: true },
    ),
  listGuestFieldDefinitions: (eventId: string) =>
    request<Envelope<GuestFieldDefinition[]>>(`/events/${encodeURIComponent(eventId)}/guest-custom-fields`),
  createGuestFieldDefinition: (eventId: string, body: { code: string; label: string; valueType: GuestFieldType }) =>
    request<Envelope<GuestFieldDefinition>>(`/events/${encodeURIComponent(eventId)}/guest-custom-fields`, { method: "POST", body, idempotent: true }),
  retireGuestFieldDefinition: (eventId: string, fieldId: string) =>
    request<Envelope<GuestFieldDefinition>>(`/events/${encodeURIComponent(eventId)}/guest-custom-fields/${encodeURIComponent(fieldId)}/retire`, {
      method: "POST", idempotent: true,
    }),
  listGuestFieldValues: (eventId: string, participationId: string) =>
    request<Envelope<{ revision: number; fields: GuestFieldEntry[] }>>(
      `/events/${encodeURIComponent(eventId)}/participations/${encodeURIComponent(participationId)}/custom-fields`,
    ),
  setEventGuestBulkFieldValue: (eventId: string, fieldId: string, body: {guests: GuestFieldSelection[]; value: GuestFieldValue}, requestKey?: string) =>
    request<Envelope<GuestFieldBulkResult>>(`/events/${encodeURIComponent(eventId)}/guest-custom-fields/${encodeURIComponent(fieldId)}/bulk-values`,
      {method:"PATCH",idempotent:true,idempotencyKey:requestKey,body}),
  setGuestFieldValue: (eventId: string, participationId: string, fieldId: string, body: { expectedRevision: number; value: GuestFieldValue }) =>
    request<Envelope<{ revision: number }>>(
      `/events/${encodeURIComponent(eventId)}/participations/${encodeURIComponent(participationId)}/custom-fields/${encodeURIComponent(fieldId)}`,
      { method: "PATCH", body, idempotent: true },
    ),
  updateGuestParticipationStatus: (eventId: string, participationId: string, status: ManagedParticipationStatus, expectedRevision: number) =>
    request<Envelope<{ participationId: string; status: ManagedParticipationStatus; revision: number }>>(
      `/events/${encodeURIComponent(eventId)}/participations/${encodeURIComponent(participationId)}`,
      { method: "PATCH", body: { status, expectedRevision }, idempotent: true },
    ),
  searchGuestRegistry: (organizationId: string, body: { query: string; archived: boolean; offset: number; labelId?: string | null }) =>
    request<Envelope<GuestRegistryDirectory>>(`/organizations/${encodeURIComponent(organizationId)}/persons/search`, { method: "POST", body }),
  exportGuestRegistry: (organizationId: string, body: { query: string; archived: boolean; labelId?: string | null }) =>
    request<Envelope<{ people: (GuestRegistryNames & { status: GuestRegistryProfile["status"] })[] }>>(
      `/organizations/${encodeURIComponent(organizationId)}/persons/export`, { method: "POST", body },
    ),
  getGuestRegistryMerges: (organizationId: string, offset: number) =>
    request<Envelope<GuestRegistryMergeHistory>>(`/organizations/${encodeURIComponent(organizationId)}/persons/merges?offset=${offset}`),
  previewGuestRegistryMerge: (personId: string, destinationPersonId: string) =>
    request<Envelope<GuestRegistryMergePreview>>(`/persons/${encodeURIComponent(personId)}/merge-preview`, {
      method: "POST", body: { destinationPersonId },
    }),
  previewOngoingGuestRegistryMerge: (personId:string,destinationPersonId:string) =>
    request<Envelope<OngoingGuestRegistryMergePreview>>(`/persons/${encodeURIComponent(personId)}/ongoing-merge-preview`,{
      method:"POST",body:{destinationPersonId},
    }),
  commitOngoingGuestRegistryMerge: (preview:OngoingGuestRegistryMergePreview,transferContacts=false,transferReferences=false,transferLabels=false,transferRelationships=false,requestKey?:string) =>
    request<Envelope<GuestRegistryMergeChange & {ongoingReferencesPreserved:true}>>(`/persons/${encodeURIComponent(preview.source.personId)}/ongoing-merge`,{
      method:"POST",idempotent:true,idempotencyKey:requestKey,
      body:{reviewId:preview.reviewId,destinationPersonId:preview.destination.personId,sourceRevision:preview.source.revision,
        destinationRevision:preview.destination.revision,reason:"duplicate_profile",ongoingResolution:"preserve_ongoing_event_records",
        ...(transferContacts?{contactResolution:preview.matchingContactsPresent?"retain_matching_contacts":"move_to_destination"}:{}),
        ...(transferReferences?{referenceResolution:"move_to_destination"}:{}),
        ...(transferLabels?{labelResolution:"move_to_destination"}:{}),
        ...(transferRelationships?{relationshipResolution:"move_to_destination"}:{}),
      },
    }),
  previewOperationalOverlapGuestRegistryMerge: (personId:string,destinationPersonId:string,operationalChoices:OperationalRegistryChoice[]=[]) =>
    request<Envelope<OperationalOverlapGuestRegistryMergePreview>>(`/persons/${encodeURIComponent(personId)}/operational-overlap-merge-preview`,{
      method:"POST",body:{destinationPersonId,operationalChoices},
    }),
  commitOperationalOverlapGuestRegistryMerge: (preview:OperationalOverlapGuestRegistryMergePreview,transferContacts=false,transferReferences=false,transferLabels=false,transferRelationships=false,requestKey?:string) =>
    request<Envelope<GuestRegistryMergeChange & {operationalRecordsPreserved:true}>>(`/persons/${encodeURIComponent(preview.source.personId)}/operational-overlap-merge`,{
      method:"POST",idempotent:true,idempotencyKey:requestKey,
      body:{reviewId:preview.reviewId,destinationPersonId:preview.destination.personId,sourceRevision:preview.source.revision,
        destinationRevision:preview.destination.revision,reason:"duplicate_profile",operationalChoices:preview.operationalChoices,
        operationalResolution:"preserve_reviewed_operational_record",ongoingResolution:"preserve_ongoing_event_records",
        ...(preview.closedOverlapEventCount>0?{closedOverlapResolution:"preserve_both_closed_event_records"}:{}),
        ...(transferContacts?{contactResolution:preview.matchingContactsPresent?"retain_matching_contacts":"move_to_destination"}:{}),
        ...(transferReferences?{referenceResolution:"move_to_destination"}:{}),
        ...(transferLabels?{labelResolution:"move_to_destination"}:{}),
        ...(transferRelationships?{relationshipResolution:"move_to_destination"}:{}),
      },
    }),
  previewClosedOverlapGuestRegistryMerge: (personId:string,destinationPersonId:string) =>
    request<Envelope<ClosedOverlapGuestRegistryMergePreview>>(`/persons/${encodeURIComponent(personId)}/closed-overlap-merge-preview`,{
      method:"POST",body:{destinationPersonId},
    }),
  commitClosedOverlapGuestRegistryMerge: (preview:ClosedOverlapGuestRegistryMergePreview,transferContacts=false,transferReferences=false,transferLabels=false,transferRelationships=false,requestKey?:string) =>
    request<Envelope<GuestRegistryMergeChange & {closedOverlapRecordsPreserved:true}>>(`/persons/${encodeURIComponent(preview.source.personId)}/closed-overlap-merge`,{
      method:"POST",idempotent:true,idempotencyKey:requestKey,
      body:{reviewId:preview.reviewId,destinationPersonId:preview.destination.personId,sourceRevision:preview.source.revision,
        destinationRevision:preview.destination.revision,reason:"duplicate_profile",closedOverlapResolution:"preserve_both_closed_event_records",
        ...(preview.ongoingEventCount>0?{ongoingResolution:"preserve_ongoing_event_records"}:{}),
        ...(transferContacts?{contactResolution:preview.matchingContactsPresent?"retain_matching_contacts":"move_to_destination"}:{}),
        ...(transferReferences?{referenceResolution:"move_to_destination"}:{}),
        ...(transferLabels?{labelResolution:"move_to_destination"}:{}),
        ...(transferRelationships?{relationshipResolution:"move_to_destination"}:{}),
      },
    }),
  commitGuestRegistryMerge: (preview: GuestRegistryMergePreview, transferContacts = false, transferReferences = false, transferLabels = false, transferRelationships = false, requestKey?: string) =>
    request<Envelope<GuestRegistryMergeChange>>(`/persons/${encodeURIComponent(preview.source.personId)}/merge`, {
      method: "POST", idempotent: true, idempotencyKey: requestKey,
      body: {
        reviewId: preview.reviewId,
        destinationPersonId: preview.destination.personId, sourceRevision: preview.source.revision,
        destinationRevision: preview.destination.revision, reason: "duplicate_profile",
        ...(transferContacts ? {contactResolution: preview.matchingContactsPresent ? "retain_matching_contacts" : "move_to_destination"} : {}),
        ...(transferReferences ? {referenceResolution:"move_to_destination"} : {}),
        ...(transferLabels ? {labelResolution:"move_to_destination"} : {}),
        ...(transferRelationships ? {relationshipResolution:"move_to_destination"} : {}),
      },
    }),
  restoreGuestRegistryMerge: (organizationId: string, mergeId: string) =>
    request<Envelope<GuestRegistryMergeChange>>(`/organizations/${encodeURIComponent(organizationId)}/persons/merges/${encodeURIComponent(mergeId)}/restore`, {
      method: "POST", idempotent: true,
    }),
  previewCurrentRegistryLabelRestoration:(organizationId:string,mergeId:string)=>
    request<Envelope<CurrentRegistryLabelRestorationReview>>(`/organizations/${encodeURIComponent(organizationId)}/persons/merges/${encodeURIComponent(mergeId)}/restore-labels-preview`,{method:"POST"}),
  previewCurrentRegistryRelationshipRestoration:(organizationId:string,mergeId:string)=>
    request<Envelope<CurrentRegistryRelationshipRestorationReview>>(`/organizations/${encodeURIComponent(organizationId)}/persons/merges/${encodeURIComponent(mergeId)}/restore-relationships-preview`,{method:"POST"}),
  restoreCurrentRegistryRelationships:(organizationId:string,mergeId:string,body:CurrentRegistryRelationshipRestorationChoice,idempotencyKey:string)=>
    request<Envelope<{mergeId:string;sourcePersonId:string;destinationPersonId:string;labelRestoration:RegistryLabelRestorationEvidence;relationshipRestoration:RegistryRelationshipRestorationEvidence}>>(`/organizations/${encodeURIComponent(organizationId)}/persons/merges/${encodeURIComponent(mergeId)}/restore-current-relationships`,{method:"POST",body,idempotent:true,idempotencyKey}),
  restoreCurrentRegistryLabels:(organizationId:string,mergeId:string,body:CurrentRegistryLabelRestorationChoice,idempotencyKey:string)=>
    request<Envelope<{mergeId:string;sourcePersonId:string;destinationPersonId:string;labelRestoration:RegistryLabelRestorationEvidence}>>(`/organizations/${encodeURIComponent(organizationId)}/persons/merges/${encodeURIComponent(mergeId)}/restore-current-labels`,{method:"POST",body,idempotent:true,idempotencyKey}),
  previewGuestRegistryMergeRestoration:(organizationId:string,mergeId:string)=>
    request<Envelope<GuestRegistryRestorationReview>>(`/organizations/${encodeURIComponent(organizationId)}/persons/merges/${encodeURIComponent(mergeId)}/restore-preview`,{method:"POST"}),
  restoreGuestRegistryMergeReviewed:(organizationId:string,mergeId:string,body:GuestRegistryRestorationChoice,idempotencyKey:string)=>
    request<Envelope<GuestRegistryMergeChange>>(`/organizations/${encodeURIComponent(organizationId)}/persons/merges/${encodeURIComponent(mergeId)}/restore-reviewed`,
      {method:"POST",body,idempotent:true,idempotencyKey}),
  setGuestRegistryContactVerification: (
    personId: string, contactId: string, expectedRevision: number, method: RegistryContactVerification | null,
  ) => request<Envelope<{ contactId: string; revision: number; verified: boolean }>>(
    `${registryContactPath(personId)}/${encodeURIComponent(contactId)}/verification`, {
      method: "PATCH", body: { expectedRevision, method }, idempotent: true,
    }),
  getGuestRegistryRelationships: (personId: string) =>
    request<Envelope<GuestRegistryRelationships>>(registryRelationshipsPath(personId)),
  createGuestRegistryRelationship: (personId: string, body: GuestRegistryRelationshipInput) =>
    request<Envelope<{ relationshipId: string; endedAt: null }>>(registryRelationshipsPath(personId), {
      method: "POST", body, idempotent: true,
    }),
  endGuestRegistryRelationship: (personId: string, relationshipId: string) =>
    request<Envelope<{ relationshipId: string; endedAt: string }>>(
      `${registryRelationshipsPath(personId)}/${encodeURIComponent(relationshipId)}/end`, { method: "POST", idempotent: true },
    ),
  getGuestRegistryReferences: (personId: string) =>
    request<Envelope<GuestRegistryReferences>>(registryReferencesPath(personId)),
  createGuestRegistryReference: (personId: string, body: GuestRegistryReferenceWrite) =>
    request<Envelope<GuestRegistryReferenceChange>>(registryReferencesPath(personId), { method: "POST", body, idempotent: true }),
  updateGuestRegistryReference: (personId: string, referenceId: string, body: GuestRegistryReferenceWrite) =>
    request<Envelope<GuestRegistryReferenceChange>>(registryReferencesPath(personId, referenceId), { method: "PATCH", body, idempotent: true }),
  removeGuestRegistryReference: (personId: string, referenceId: string, expectedRevision: number) =>
    request<Envelope<GuestRegistryReferenceChange>>(`${registryReferencesPath(personId, referenceId)}/remove`, {
      method: "POST", body: { expectedRevision }, idempotent: true,
    }),
  getGuestRegistryProfile: (personId: string) =>
    request<Envelope<GuestRegistryProfile>>(`/persons/${encodeURIComponent(personId)}`),
  getGuestRegistryContacts: (personId: string) =>
    request<Envelope<RegistryContactDirectory>>(registryContactPath(personId)),
  createGuestRegistryContact: (personId: string, body: RegistryContactPreferences & { kind: RegistryContact["kind"]; value: string }) =>
    request<Envelope<{ contactId: string; revision: number }>>(registryContactPath(personId), { method: "POST", body, idempotent: true }),
  updateGuestRegistryContact: (personId: string, contactId: string, body: RegistryContactPreferences & { expectedRevision: number }, requestKey?: string) =>
    request<Envelope<{ contactId: string; revision: number }>>(`${registryContactPath(personId)}/${encodeURIComponent(contactId)}`, {
      method: "PATCH", body, idempotent: true, idempotencyKey: requestKey,
    }),
  getGuestRegistryHistory: (personId: string, offset: number) =>
    request<Envelope<GuestRegistryHistory>>(`/persons/${encodeURIComponent(personId)}/history?offset=${offset}`),
  createGuestRegistryProfile: (organizationId: string, body: GuestRegistryNames) =>
    request<Envelope<GuestRegistryMutation>>(`/organizations/${encodeURIComponent(organizationId)}/persons`, { method: "POST", body, idempotent: true }),
  updateGuestRegistryProfile: (personId: string, body: GuestRegistryNames & { expectedRevision: number }) =>
    request<Envelope<GuestRegistryMutation>>(`/persons/${encodeURIComponent(personId)}`, { method: "PATCH", body, idempotent: true }),
  archiveGuestRegistryProfiles: (organizationId: string, profiles: { personId: string; expectedRevision: number }[]) =>
    request<Envelope<{ archivedCount: number }>>(`/organizations/${encodeURIComponent(organizationId)}/persons/bulk/archive`, {
      method: "POST", body: { profiles }, idempotent: true,
    }),
  archiveGuestRegistryProfile: (personId: string, expectedRevision: number) =>
    request<Envelope<GuestRegistryMutation>>(`/persons/${encodeURIComponent(personId)}/archive`, {
      method: "POST", body: { expectedRevision }, idempotent: true,
    }),
  getOrganizerEventSessions: (organizationId: string, eventId: string) =>
    request<Envelope<OrganizerEventSessionDetails[]>>(organizerEventSessionsPath(organizationId, eventId)),
  createOrganizerEventSession: (organizationId: string, eventId: string, body: CreateOrganizerEventSessionInput, requestKey?: string) =>
    request<Envelope<OrganizerEventSession>>(organizerEventSessionsPath(organizationId, eventId), { method: "POST", body, idempotent: true, idempotencyKey: requestKey }),
  updateOrganizerEventSession: (organizationId: string, eventId: string, sessionId: string, body: UpdateOrganizerEventSessionInput) =>
    request<Envelope<OrganizerEventSessionDetails>>(
      `${organizerEventSessionsPath(organizationId, eventId)}/${encodeURIComponent(sessionId)}`,
      { method: "PATCH", body, idempotent: true },
    ),
  transitionOrganizerEventSession: (organizationId: string, eventId: string, sessionId: string, body: OrganizerEventSessionTransitionInput) =>
    request<Envelope<Pick<OrganizerEventSessionDetails, "sessionId" | "status" | "detailsRevision">>>(
      `${organizerEventSessionsPath(organizationId, eventId)}/${encodeURIComponent(sessionId)}/transition`,
      { method: "POST", body, idempotent: true },
    ),
  getEventDraftCopyContext: (organizationId: string, eventId: string) =>
    request<Envelope<EventDraftCopyContext>>(`/organizations/${encodeURIComponent(organizationId)}/events/${encodeURIComponent(eventId)}/draft-copy-context`),
  copyOrganizerEventDraft: (organizationId: string, eventId: string, body: EventDraftCopyInput, key: string) =>
    request<Envelope<EventDraftCopyReceipt>>(`/organizations/${encodeURIComponent(organizationId)}/events/${encodeURIComponent(eventId)}/draft-copies`, { method: "POST", body, idempotent: true, idempotencyKey: key }),
  getOrganizerEvents: (organizationId: string) =>
    request<Envelope<OrganizerEvent[]>>(`/organizations/${encodeURIComponent(organizationId)}/events`),
  createOrganizerEvent: (organizationId: string, body: CreateOrganizerEventInput, requestKey?: string) =>
    request<Envelope<OrganizerEvent>>(`/organizations/${encodeURIComponent(organizationId)}/events`, { method: "POST", body, idempotent: true, idempotencyKey: requestKey }),
  transitionOrganizerEvent: (organizationId: string, eventId: string, body: OrganizerEventTransitionInput) =>
    request<Envelope<Pick<OrganizerEvent, "eventId" | "status" | "currentRevision" | "detailsRevision">>>(
      `/organizations/${encodeURIComponent(organizationId)}/events/${encodeURIComponent(eventId)}/transition`,
      { method: "POST", body, idempotent: true },
    ),
  updateOrganizerEventDetails: (organizationId: string, eventId: string, body: UpdateOrganizerEventDetailsInput) =>
    request<Envelope<OrganizerEvent>>(`/organizations/${encodeURIComponent(organizationId)}/events/${encodeURIComponent(eventId)}`, { method: "PATCH", body, idempotent: true }),
  archiveOrganizerEvent: (organizationId: string, eventId: string, expectedDetailsRevision: number) =>
    request<Envelope<OrganizerEventArchiveResult>>(`/organizations/${encodeURIComponent(organizationId)}/events/${encodeURIComponent(eventId)}/archive`, { method: "POST", body: { expectedDetailsRevision }, idempotent: true }),
  getBookingForms: () => request<Envelope<BookingForm[]>>("/organization/booking-forms"),
  createBookingForm: (body: { code: string; name: string; locale: "bs-BA" | "en"; fieldSchema: BookingFormSchema }) =>
    request<Envelope<BookingFormMutationResult>>("/organization/booking-forms", { method: "POST", body, idempotent: true }),
  createBookingFormRevision: (formId: string) =>
    request<Envelope<BookingFormMutationResult>>(`/booking-forms/${encodeURIComponent(formId)}/revisions`, { method: "POST", body: {}, idempotent: true }),
  updateBookingFormDraftRevision: (formId: string, revisionId: string, body: { locale: "bs-BA" | "en"; fieldSchema: BookingFormSchema }) =>
    request<Envelope<BookingFormMutationResult>>(`/booking-forms/${encodeURIComponent(formId)}/revisions/${encodeURIComponent(revisionId)}`, { method: "PUT", body, idempotent: true }),
  publishBookingFormRevision: (formId: string, revisionId: string) =>
    request<Envelope<BookingFormMutationResult>>(`/booking-forms/${encodeURIComponent(formId)}/revisions/${encodeURIComponent(revisionId)}/publish`, { method: "POST", body: {}, idempotent: true }),

  getPublicBookingForm: (organizationSlug: string, formCode: string) =>
    request<Envelope<PublicBookingForm>>(
      `/public/organizations/${encodeURIComponent(organizationSlug)}/booking-forms/${encodeURIComponent(formCode)}`,
      { credentials: "omit" },
    ),
  submitPublicBookingInquiry: (organizationSlug: string, body: PublicBookingInquirySubmission) =>
    request<Envelope<PublicBookingInquirySubmissionResult>>(
      `/public/organizations/${encodeURIComponent(organizationSlug)}/booking-inquiries`,
      { method: "POST", body, idempotent: true, credentials: "omit", skipCsrf: true },
    ),

  getPublicBookingOffer: (offerId: string, token: string) =>
    request<Envelope<PublicBookingOffer>>(
      `/public/booking-offers/${encodeURIComponent(offerId)}`,
      { credentials: "omit", extraHeaders: { "X-External-Booking-Token": token,"X-Eventor-Offer-Context":"amendment-v1" } },
    ),
  acceptPublicBookingOffer: (
    offerId: string,
    token: string,
    body: { acceptanceName: string; acceptanceNote?: string;amendmentContext?:BookingAmendmentAgreementAcknowledgement },
    requestKey: string,
  ) =>
    request<Envelope<Record<string, unknown>>>(
      `/booking-offers/${encodeURIComponent(offerId)}/accept`,
      {
        method: "POST", body, idempotent: true, idempotencyKey: requestKey,
        credentials: "omit",
        skipCsrf: true,
        extraHeaders: { "X-External-Booking-Token": token },
      },
    ),
  rejectPublicBookingOffer: (
    offerId: string,
    token: string,
    body: { reasonCode: string; reason: string; note?: string;amendmentContext?:BookingAmendmentAgreementAcknowledgement },
    requestKey: string,
  ) =>
    request<Envelope<Record<string, unknown>>>(
      `/booking-offers/${encodeURIComponent(offerId)}/reject`,
      {
        method: "POST", body, idempotent: true, idempotencyKey: requestKey,
        credentials: "omit",
        skipCsrf: true,
        extraHeaders: { "X-External-Booking-Token": token },
      },
    ),
  login: (body: { email: string; password: string; organizationSlug?: string; organizationId?: string }) =>
    request<Envelope<{ csrfToken: string; expiresAt: string } | {organizationSelectionRequired:true;organizations:{organizationId:string;organizationName:string}[]}>>("/auth/session", { method: "POST", body }),
  switchStaffOrganization:(organizationId:string)=>request<Envelope<{organizationId:string}>>("/auth/session/organization",{method:"POST",body:{organizationId}}),
  me: () => request<Envelope<Principal>>("/me"),
  getStaffWorkspaces: () => request<Envelope<{ workspaces: import("./features/application-shell/useStaffSession").StaffTab[];capabilities?:{manageCollaboration:boolean;createEvents:boolean} }>>("/me/workspaces"),
  updateUserLocale: (locale: "bs-BA" | "en" | null) => request<Envelope<{ userLocale: "bs-BA" | "en" | null }>>("/me/preferences", { method: "PATCH", body: { locale }, keepalive: true }),
  listStaffMembershipInvitations: (organizationId: string, offset = 0) =>
    request<Envelope<{ organizationId: string; invitations: StaffMembershipInvitationListEntry[]; nextOffset: number | null }>>(
      `/organizations/${encodeURIComponent(organizationId)}/staff-invitations?offset=${offset}`),
  issueStaffMembershipInvitation: (organizationId: string, body: { recipientEmail: string; expiresAt: string; replacesInvitationId?: string | null; privateSharingConfirmed: true }, requestKey: string) =>
    request<Envelope<StaffMembershipInvitationLink>>(`/organizations/${encodeURIComponent(organizationId)}/staff-invitations`,
      { method: "POST", body, idempotent: true, idempotencyKey: requestKey }),
  recoverStaffMembershipInvitationLink: (invitationId: string) =>
    request<Envelope<StaffMembershipInvitationLink>>(`/staff-invitations/${encodeURIComponent(invitationId)}/link`, { method: "POST" }),
  revokeStaffMembershipInvitation: (invitationId: string, requestKey: string) =>
    request<Envelope<StaffMembershipInvitation>>(`/staff-invitations/${encodeURIComponent(invitationId)}/revoke`,
      { method: "POST", idempotent: true, idempotencyKey: requestKey }),
  previewStaffMembershipInvitation: (invitationToken: string) =>
    request<Envelope<StaffMembershipInvitationReview>>("/staff-invitations/preview", { method: "POST", body: { invitationToken } }),
  acceptStaffMembershipInvitation: (body: { invitationToken: string; reviewFingerprint: string; accepted: true }, requestKey: string) =>
    request<Envelope<StaffMembershipInvitationAcceptance>>("/staff-invitations/accept",
      { method: "POST", body, idempotent: true, idempotencyKey: requestKey }),
  getOperationalRoleContext: (organizationId: string, membershipId?: string, roleOffset = 0, assignmentOffset = 0) =>
    request<Envelope<OperationalRoleContext>>(`/organizations/${encodeURIComponent(organizationId)}/operational-roles?roleOffset=${roleOffset}&assignmentOffset=${assignmentOffset}${membershipId ? `&membershipId=${encodeURIComponent(membershipId)}` : ""}`),
  reviewOperationalRoleAssignment: (organizationId: string, body: OperationalRoleAssignmentChoice) =>
    request<Envelope<OperationalRoleReview>>(`/organizations/${encodeURIComponent(organizationId)}/operational-roles/assignment-review`, { method: "POST", body }),
  writeOperationalRole: (organizationId: string, body: OperationalRoleCommand, requestKey: string) =>
    request<Envelope<OperationalRoleReceipt>>(`/organizations/${encodeURIComponent(organizationId)}/operational-roles/commands`, { method: "POST", body, idempotent: true, idempotencyKey: requestKey }),
  listOrganizationAccessRoles: (organizationId: string) =>
    request<Envelope<OrganizationAccessRole[]>>(`/organizations/${encodeURIComponent(organizationId)}/roles`),
  createOrganizationEventRole: (organizationId: string, body: {
    code: string; name: string; description?: string; permissionCodes: string[];
  }) => request<Envelope<{ roleId: string }>>(`/organizations/${encodeURIComponent(organizationId)}/roles`,
    { method: "POST", idempotent: true, body }),
  retireOrganizationEventRole: (organizationId: string, roleId: string) =>
    request<Envelope<{ roleId: string; retiredAt: string }>>(
      `/organizations/${encodeURIComponent(organizationId)}/roles/${encodeURIComponent(roleId)}/retire`,
      { method: "POST", idempotent: true }),
  listOrganizationAccessMembers: (organizationId: string, offset: number, query = "") =>
    request<Envelope<{ members: OrganizationAccessMember[]; nextOffset: number | null }>>(
      query ? `/organizations/${encodeURIComponent(organizationId)}/memberships/search`
        : `/organizations/${encodeURIComponent(organizationId)}/memberships?offset=${offset}`,
      query ? {method:"POST",body:{query,offset}} : {}),
  listOrganizationAccessEvents: (organizationId: string) =>
    request<Envelope<{ eventId: string; eventCode: string; title: string }[]>>(
      `/organizations/${encodeURIComponent(organizationId)}/access-events`),
  inspectTenantMemberAccess:(organizationId:string,membershipId:string,eventId?:string,offset=0)=>
    request<Envelope<TenantAccessInspection>>(`/organizations/${encodeURIComponent(organizationId)}/memberships/${encodeURIComponent(membershipId)}/access-inspection?offset=${offset}${eventId?`&eventId=${encodeURIComponent(eventId)}`:""}`),
  grantMemberEventRole: (organizationId: string, membershipId: string, roleId: string, eventId: string, expiresAt?: string | null) =>
    request<Envelope<{ grantId: string; revokedAt: null; expiresAt: string | null }>>(
      `/organizations/${encodeURIComponent(organizationId)}/memberships/${encodeURIComponent(membershipId)}/event-role-grants`,
      { method: "POST", idempotent: true, body: { roleId, eventId, ...(expiresAt === undefined ? {} : { expiresAt }) } }),
  revokeMemberEventRole: (organizationId: string, membershipId: string, grantId: string) =>
    request<Envelope<{ grantId: string; revokedAt: string }>>(
      `/organizations/${encodeURIComponent(organizationId)}/memberships/${encodeURIComponent(membershipId)}/event-role-grants/${encodeURIComponent(grantId)}/revoke`,
      { method: "POST", idempotent: true }),
  setOrganizationMemberAccess: (organizationId: string, membershipId: string, status: "active" | "suspended", expectedRevision: number) =>
    request<Envelope<{ membershipId: string; status: "active" | "suspended"; revision: number }>>(
      `/organizations/${encodeURIComponent(organizationId)}/memberships/${encodeURIComponent(membershipId)}/access-state`,
      { method: "POST", idempotent: true, body: { status, expectedRevision } }),
  listOrganizationPermissions: (organizationId: string) =>
    request<Envelope<OrganizationPermission[]>>(`/organizations/${encodeURIComponent(organizationId)}/permissions`),
  getOrganizationProfile: (organizationId: string) =>
    request<Envelope<OrganizationProfile>>(`/organizations/${encodeURIComponent(organizationId)}/profile`),
  updateOrganizationProfile: (organizationId: string, body: {
    name: string; operatingProfile: OrganizationProfile["operatingProfile"]; defaultTimezone: string; expectedRevision: number; contactDetails?: Partial<OrganizationContactDetails>;
  }, requestKey?: string) => request<Envelope<OrganizationProfile>>(`/organizations/${encodeURIComponent(organizationId)}/profile`,
    { method: "PATCH", idempotent: true, idempotencyKey: requestKey, body }),
  getOrganizationLocale: () => request<Envelope<{ defaultLocale: "bs-BA" | "en"; canManage: boolean }>>("/organization/locale"),
  setOrganizationLocale: (defaultLocale: "bs-BA" | "en") => request<Envelope<{ defaultLocale: "bs-BA" | "en" }>>("/organization/locale", { method: "PATCH", body: { defaultLocale } }),
  logout: () => request<void>("/auth/session", { method: "DELETE" }),
  getBookingInquiryCapabilities: (organizationId: string) =>
    request<Envelope<BookingInquiryCapabilities>>(
      `/organizations/${encodeURIComponent(organizationId)}/booking-inquiry-capabilities`,
    ),
  getBookingInquiryAssignees: (organizationId: string) =>
    request<Envelope<BookingInquiryAssignee[]>>(
      `/organizations/${encodeURIComponent(organizationId)}/booking-inquiry-assignees`,
    ),
  getBookingInquiries: (
    organizationId: string,
    options: { status?: string; assignedToMembershipId?: string; limit?: number; offset?: number } = {},
  ) => {
    const query = new URLSearchParams();
    if (options.status) query.set("status", options.status);
    if (options.assignedToMembershipId) query.set("assignedToMembershipId", options.assignedToMembershipId);
    if (options.limit !== undefined) query.set("limit", String(options.limit));
    if (options.offset !== undefined) query.set("offset", String(options.offset));
    return request<Envelope<BookingInquiryListItem[]> & { meta: PageMeta }>(
      `/organizations/${encodeURIComponent(organizationId)}/booking-inquiries${query.size ? `?${query.toString()}` : ""}`,
    );
  },
  getBookingInquiry: (inquiryId: string) =>
    request<Envelope<BookingInquiryDetail>>(`/booking-inquiries/${encodeURIComponent(inquiryId)}`),
  getBookingDraftOfferReference:(draftId:string)=>request<Envelope<{draftId:string;canManageOffer:boolean;offerId:string|null}>>(`/booking-drafts/${encodeURIComponent(draftId)}/offer-reference`),
  getBookingDraft: (draftId: string) =>
    request<Envelope<BookingDraftDetail>>(`/booking-drafts/${encodeURIComponent(draftId)}`),
  getBookingDraftAllocationOptions: (draftId: string) =>
    request<Envelope<BookingDraftAllocationOptions>>(
      `/booking-drafts/${encodeURIComponent(draftId)}/allocation-options`,
    ),
  previewBookingDraftAllocationAvailability: (
    draftId: string,
    body: {
      spaceLines: Array<{
        venueSpaceId: string;
        startsAt: string;
        endsAt: string;
        blockKind: "setup" | "rehearsal" | "event_use" | "teardown" | "buffer";
        requestedCapacity?: number | null;
      }>;
      resourceLines: Array<{ resourceTypeId: string; requestedQuantity: number }>;
      resourceStartsAt: string | null;
      resourceEndsAt: string | null;
    },
  ) => request<Envelope<BookingDraftAllocationAvailabilityPreview>>(
    `/booking-drafts/${encodeURIComponent(draftId)}/allocation-availability-preview`,
    { method: "POST", body },
  ),
  createBookingOffer: (draftRevisionId: string, body: BookingOfferWriteRequest) =>
    request<Envelope<BookingOfferCreateResult>>(
      `/booking-draft-revisions/${encodeURIComponent(draftRevisionId)}/offers`,
      { method: "POST", body, idempotent: true },
    ),
  createBookingOfferSuccessor: (
    offerId: string,
    body: BookingOfferWriteRequest & { draftRevisionId: string; supersedeCurrentOffer?: boolean },
  ) =>
    request<Envelope<BookingOfferCreateResult>>(
      `/booking-offers/${encodeURIComponent(offerId)}/revisions`,
      { method: "POST", body, idempotent: true },
    ),
  getBookingOffer: (offerId: string) =>
    request<Envelope<BookingOfferRecord>>(`/booking-offers/${encodeURIComponent(offerId)}`),
  issueBookingOffer: (offerId: string, requestKey?: string) =>
    request<Envelope<BookingOfferIssueResult>>(
      `/booking-offers/${encodeURIComponent(offerId)}/issue`,
      { method: "POST", body: {}, idempotent: true, idempotencyKey: requestKey },
    ),
  queueBookingOfferEmail: (offerId: string, acceptanceToken: string, requestKey?: string) =>
    request<Envelope<{ deliveryId: string; status: string; created: boolean }>>(
      `/booking-offers/${encodeURIComponent(offerId)}/email`,
      { method: "POST", body: { acceptanceToken }, idempotent: true, idempotencyKey: requestKey },
    ),
  getBookingOfferEmailDeliveries: (offerId: string, options: { status?: string; limit?: number; offset?: number } = {}) => {
    const query = new URLSearchParams();
    if (options.status) query.set("status", options.status);
    if (options.limit !== undefined) query.set("limit", String(options.limit));
    if (options.offset !== undefined) query.set("offset", String(options.offset));
    return request<BookingOfferEmailDeliveryPage>(
      `/booking-offers/${encodeURIComponent(offerId)}/email-deliveries${query.size ? `?${query.toString()}` : ""}`,
    );
  },
  reconcileBookingOfferEmailDelivery: (
    deliveryId: string,
    body: { resolution: "confirmed_sent" | "confirmed_not_sent"; reason: string; providerMessageReference?: string },
    requestKey?: string,
  ) => request<Envelope<{ deliveryId: string; status: string; canRetry: boolean }>>(
    `/booking-offer-email-deliveries/${encodeURIComponent(deliveryId)}/reconcile`,
    { method: "POST", body, idempotent: true, idempotencyKey: requestKey },
  ),
  retryBookingOfferEmailDelivery: (deliveryId: string, reason: string, requestKey?: string) =>
    request<Envelope<{ deliveryId: string; status: string; manualRetryCount: number }>>(
      `/booking-offer-email-deliveries/${encodeURIComponent(deliveryId)}/retry`,
      { method: "POST", body: { reason }, idempotent: true, idempotencyKey: requestKey },
    ),

  getBookingTaxProfiles: () =>
    request<Envelope<BookingTaxProfile[]>>("/organization/booking-tax-profiles"),
  createBookingTaxProfile: (body: {
    code: string; name: string; jurisdictionCode?: string | null; registrationIdentifier?: string | null;
    currency: string; taxBasis: "inclusive" | "exclusive" | "not_applicable";
  }) =>
    request<Envelope<BookingTaxProfileMutationResult>>(
      "/organization/booking-tax-profiles", { method: "POST", body, idempotent: true },
    ),
  createBookingTaxProfileRevision: (taxProfileId: string, body: Omit<BookingTaxProfileRevisionInput, "taxCodes">) =>
    request<Envelope<BookingTaxProfileMutationResult>>(
      `/booking-tax-profiles/${encodeURIComponent(taxProfileId)}/revisions`,
      { method: "POST", body, idempotent: true },
    ),
  updateBookingTaxProfileDraftRevision: (taxProfileId: string, revisionId: string, body: BookingTaxProfileRevisionInput) =>
    request<Envelope<BookingTaxProfileMutationResult>>(
      `/booking-tax-profiles/${encodeURIComponent(taxProfileId)}/revisions/${encodeURIComponent(revisionId)}`,
      { method: "PUT", body, idempotent: true },
    ),
  publishBookingTaxProfileRevision: (taxProfileId: string, revisionId: string) =>
    request<Envelope<BookingTaxProfileMutationResult>>(
      `/booking-tax-profiles/${encodeURIComponent(taxProfileId)}/revisions/${encodeURIComponent(revisionId)}/publish`,
      { method: "POST", body: {}, idempotent: true },
    ),
  setBookingPriceListTaxProfileRevision: (priceListId: string, revisionId: string, taxProfileRevisionId: string | null) =>
    request<Envelope<{ priceListId: string; revisionId: string; taxProfileRevisionId: string | null; state: "draft" }>>(
      `/booking-price-lists/${encodeURIComponent(priceListId)}/revisions/${encodeURIComponent(revisionId)}/tax-profile`,
      { method: "PUT", body: { taxProfileRevisionId }, idempotent: true },
    ),
  getBookingPriceLists: () =>
    request<Envelope<BookingPriceList[]>>("/organization/booking-price-lists"),
  createBookingPriceList: (body: {
    code: string; name: string; scopeKind?: "organization" | "venue" | "space";
    scopeVenueId?: string | null; scopeSpaceId?: string | null;
    currency: string; taxBasis: "inclusive" | "exclusive" | "not_applicable" | "to_be_confirmed";
  }) =>
    request<Envelope<BookingPriceListMutationResult>>(
      "/organization/booking-price-lists", { method: "POST", body, idempotent: true },
    ),
  createBookingPriceListRevision: (
    priceListId: string,
    body: {
      currency: string; taxBasis: "inclusive" | "exclusive" | "not_applicable" | "to_be_confirmed";
      effectiveFrom?: string | null; effectiveUntil?: string | null;
    },
  ) =>
    request<Envelope<BookingPriceListMutationResult>>(
      `/booking-price-lists/${encodeURIComponent(priceListId)}/revisions`,
      { method: "POST", body, idempotent: true },
    ),
  updateBookingPriceListDraftRevision: (
    priceListId: string,
    revisionId: string,
    body: {
      currency: string; taxBasis: "inclusive" | "exclusive" | "not_applicable" | "to_be_confirmed";
      effectiveFrom?: string | null; effectiveUntil?: string | null;
      items: Array<{
        itemCode: string; label: string; unit: string; unitAmount: number;
        taxCode?: string | null; quantityMin?: number; quantityMax?: number | null;
      }>;
    },
  ) =>
    request<Envelope<BookingPriceListMutationResult>>(
      `/booking-price-lists/${encodeURIComponent(priceListId)}/revisions/${encodeURIComponent(revisionId)}`,
      { method: "PUT", body, idempotent: true },
    ),
  publishBookingPriceListRevision: (priceListId: string, revisionId: string) =>
    request<Envelope<BookingPriceListMutationResult>>(
      `/booking-price-lists/${encodeURIComponent(priceListId)}/revisions/${encodeURIComponent(revisionId)}/publish`,
      { method: "POST", body: {}, idempotent: true },
    ),
  getBookingApprovalPolicies: () =>
    request<Envelope<BookingApprovalPolicy[]>>("/organization/booking-approval-policies"),
  createBookingApprovalPolicy: (body: { code: string; name: string }) =>
    request<Envelope<BookingApprovalPolicyMutationResult>>(
      "/organization/booking-approval-policies",
      { method: "POST", body, idempotent: true },
    ),
  createBookingApprovalPolicyRevision: (policyId: string, rules: BookingApprovalRule[]) =>
    request<Envelope<BookingApprovalPolicyMutationResult>>(
      `/booking-approval-policies/${encodeURIComponent(policyId)}/revisions`,
      { method: "POST", body: { rules }, idempotent: true },
    ),
  updateBookingApprovalPolicyDraftRevision: (
    policyId: string,
    revisionId: string,
    rules: BookingApprovalRule[],
  ) =>
    request<Envelope<BookingApprovalPolicyMutationResult>>(
      `/booking-approval-policies/${encodeURIComponent(policyId)}/revisions/${encodeURIComponent(revisionId)}`,
      { method: "PUT", body: { rules }, idempotent: true },
    ),
  publishBookingApprovalPolicyRevision: (policyId: string, revisionId: string) =>
    request<Envelope<BookingApprovalPolicyMutationResult>>(
      `/booking-approval-policies/${encodeURIComponent(policyId)}/revisions/${encodeURIComponent(revisionId)}/publish`,
      { method: "POST", body: {}, idempotent: true },
    ),

  readBookingAmendmentIssueReview:(offerId:string)=>request<Envelope<BookingAmendmentIssueReview>>(`/booking-offers/${encodeURIComponent(offerId)}/amendment-issue-review`),
  readBookingAmendmentFulfillment:(offerId:string,issueId:string)=>request<Envelope<BookingAmendmentFulfillmentReview>>(`/booking-offers/${encodeURIComponent(offerId)}/amendment-fulfillment?issueId=${encodeURIComponent(issueId)}`),
  fulfillBookingAmendment:(offerId:string,body:BookingAmendmentFulfillmentRequest,key:string)=>request<Envelope<BookingAmendmentFulfillmentReceipt>>(`/booking-offers/${encodeURIComponent(offerId)}/amendment-fulfillment`,{method:'POST',body,idempotent:true,idempotencyKey:key}),
  readBookingAmendmentApprovalReview:(offerId:string,issueId?:string)=>request<Envelope<BookingAmendmentApprovalReview>>(`/booking-offers/${encodeURIComponent(offerId)}/amendment-approval-review${issueId?'?issueId='+encodeURIComponent(issueId):''}`),
  readBookingAmendmentIssueReference:(bookingId:string,requestId:string)=>request<Envelope<BookingAmendmentIssueReference>>(`/bookings/${encodeURIComponent(bookingId)}/date-change-requests/${encodeURIComponent(requestId)}/amendment-issue-reference`),
  readBookingAmendmentOfferIssues:(offerId:string,beforeIssueId?:string)=>request<Envelope<BookingAmendmentOfferIssues>>(`/booking-offers/${encodeURIComponent(offerId)}/amendment-issues${beforeIssueId?'?beforeIssueId='+encodeURIComponent(beforeIssueId):''}`),
  issueBookingAmendmentAgreement:(offerId:string,body:{reviewFingerprint:string;publicationConfirmed:true},key:string)=>request<Envelope<BookingAmendmentIssueReceipt>>(`/booking-offers/${encodeURIComponent(offerId)}/amendment-issue`,{method:'POST',idempotent:true,idempotencyKey:key,body}),
  readBookingAmendmentAgreementLink:(offerId:string,issueId:string)=>request<Envelope<BookingAmendmentIssueReceipt>>(`/booking-offers/${encodeURIComponent(offerId)}/amendment-issues/${encodeURIComponent(issueId)}/link`,{method:'POST',body:{}}),
  revokeBookingAmendmentAgreement:(offerId:string,issueId:string,key:string)=>request<Envelope<BookingAmendmentIssueRevocation>>(`/booking-offers/${encodeURIComponent(offerId)}/amendment-issues/${encodeURIComponent(issueId)}/revoke`,{method:'POST',idempotent:true,idempotencyKey:key,body:{}}),
  readBookingAmendmentRecipientHistory:(offerId:string,beforeEventId?:string)=>request<Envelope<BookingAmendmentRecipientHistory>>(`/booking-offers/${encodeURIComponent(offerId)}/amendment-recipient-history${beforeEventId?'?beforeEventId='+encodeURIComponent(beforeEventId):''}`),
  readBookingAmendmentRecipientReview:(offerId:string,offset=0)=>request<Envelope<BookingAmendmentRecipientReview>>(`/booking-offers/${encodeURIComponent(offerId)}/amendment-recipient-review?offset=${offset}`),
  authorizeBookingAmendmentRecipient:(offerId:string,body:{contactId:string;selectionFingerprint:string;authorizationConfirmed:true},key:string)=>request<Envelope<BookingAmendmentRecipientReceipt>>(`/booking-offers/${encodeURIComponent(offerId)}/amendment-recipient-authorizations`,{method:"POST",idempotent:true,idempotencyKey:key,body}),
  withdrawBookingAmendmentRecipient:(offerId:string,body:{withdrawalFingerprint:string},key:string)=>request<Envelope<BookingAmendmentRecipientReceipt>>(`/booking-offers/${encodeURIComponent(offerId)}/amendment-recipient-authorizations/withdraw`,{method:"POST",idempotent:true,idempotencyKey:key,body}),
  readBookingAmendmentCapacityReview:(offerId:string)=>request<Envelope<BookingAmendmentCapacityReview>>(`/booking-offers/${encodeURIComponent(offerId)}/amendment-capacity-review`),
  readBookingAmendmentCustomerPreview:(offerId:string)=>request<Envelope<BookingAmendmentCustomerPreview>>(`/booking-offers/${encodeURIComponent(offerId)}/amendment-customer-preview`),
  readBookingAmendmentCommercialReview:(offerId:string)=>request<Envelope<BookingAmendmentCommercialReview>>(`/booking-offers/${encodeURIComponent(offerId)}/amendment-review`),
  readBookingCommercialSource:(bookingId:string)=>request<Envelope<BookingCommercialSource>>(`/bookings/${encodeURIComponent(bookingId)}/commercial-source`),
  getBookingNoticeEmailContacts:(bookingId:string,offset=0)=>request<Envelope<{contacts:BookingNoticeEmailContact[];nextOffset:number|null}>>(`/bookings/${encodeURIComponent(bookingId)}/notice-email-contacts?offset=${offset}`),
  previewBookingNoticeEmail:(bookingId:string,noticeId:string,contactId:string,locale:"en"|"bs-BA")=>request<Envelope<BookingNoticeEmailPreview>>(`/bookings/${encodeURIComponent(bookingId)}/disruption-notices/${encodeURIComponent(noticeId)}/email-deliveries/preview`,{method:"POST",body:{contactId,locale}}),
  getBookingNoticeEmailHistory:(bookingId:string,noticeId:string,offset=0)=>request<Envelope<{deliveries:BookingNoticeEmailReceipt[];nextOffset:number|null}>>(`/bookings/${encodeURIComponent(bookingId)}/disruption-notices/${encodeURIComponent(noticeId)}/email-deliveries?offset=${offset}`),
  queueBookingNoticeEmail:(bookingId:string,noticeId:string,body:QueueBookingNoticeEmailInput,idempotencyKey:string)=>request<Envelope<BookingNoticeEmailReceipt>>(`/bookings/${encodeURIComponent(bookingId)}/disruption-notices/${encodeURIComponent(noticeId)}/email-deliveries`,{method:"POST",body,idempotent:true,idempotencyKey}),
  getBookingNoticeEmailDetail:(bookingId:string,deliveryId:string)=>request<Envelope<BookingNoticeEmailDetail>>(`/bookings/${encodeURIComponent(bookingId)}/notice-email-deliveries/${encodeURIComponent(deliveryId)}`),
  reconcileBookingNoticeEmail:(bookingId:string,deliveryId:string,body:ReconcileBookingNoticeEmailInput,idempotencyKey:string)=>request<Envelope<BookingNoticeEmailReceipt>>(`/bookings/${encodeURIComponent(bookingId)}/notice-email-deliveries/${encodeURIComponent(deliveryId)}/reconcile`,{method:"POST",body,idempotent:true,idempotencyKey}),
  readBookingDateContext:(bookingId:string,offset=0)=>request<Envelope<BookingDateContext>>(`/bookings/${encodeURIComponent(bookingId)}/date-change-requests?offset=${offset}`),
  previewBookingDate:(bookingId:string,proposedReferenceStartsAt:string)=>request<Envelope<BookingDatePreview>>(`/bookings/${encodeURIComponent(bookingId)}/date-change-requests/preview`,{method:"POST",body:{proposedReferenceStartsAt}}),
  recordBookingDate:(bookingId:string,body:BookingDateInput,idempotencyKey:string)=>request<Envelope<BookingDateResult>>(`/bookings/${encodeURIComponent(bookingId)}/date-change-requests`,{method:"POST",body,idempotent:true,idempotencyKey}),
  readBookingAmendmentPreparation:(bookingId:string,requestId:string)=>request<Envelope<BookingAmendmentPreparationContext>>(`/bookings/${encodeURIComponent(bookingId)}/date-change-requests/${encodeURIComponent(requestId)}/amendment-draft-context`),
  prepareBookingAmendmentDraft:(bookingId:string,requestId:string,body:BookingAmendmentPreparationInput,idempotencyKey:string)=>request<Envelope<BookingAmendmentPreparationResult>>(`/bookings/${encodeURIComponent(bookingId)}/date-change-requests/${encodeURIComponent(requestId)}/amendment-draft`,{method:"POST",body,idempotent:true,idempotencyKey}),
  readBookingDateDetail:(bookingId:string,requestId:string)=>request<Envelope<BookingDateDetail>>(`/bookings/${encodeURIComponent(bookingId)}/date-change-requests/${encodeURIComponent(requestId)}`),
  searchDisruptionBookings: (organizationId: string, query: string, offset: number) =>
    request<Envelope<{bookings: DisruptionBooking[]; nextOffset: number | null}>>(
      `/organizations/${encodeURIComponent(organizationId)}/disruption-bookings/search`,
      {method:"POST",body:{query,offset}}),
  getBookingDisruptionNotices: (bookingId: string, offset: number) =>
    request<Envelope<{notices: BookingDisruptionNotice[]; nextOffset: number | null}>>(
      `/bookings/${encodeURIComponent(bookingId)}/disruption-notices?offset=${offset}`),
  recordBookingDisruptionNotice: (bookingId: string, body: {
    reasonCategory: string; publicSummary: string; affectedFrom: string | null; affectedUntil: string | null;
  }) => request<Envelope<{noticeId: string; noticeCode: string; issuedAt: string}>>(
      `/bookings/${encodeURIComponent(bookingId)}/disruption-notices`,{method:"POST",idempotent:true,body}),
  getBookingCancellationRequestQueue: (status?: string) => {
    const query = new URLSearchParams({ limit: "50", offset: "0" });
    if (status) query.set("status", status);
    return request<Envelope<BookingCancellationRequestQueue>>(
      `/organization/booking-cancellation-requests?${query.toString()}`,
    );
  },
  getBookingCancellationRequestsForBooking: (bookingId: string) =>
    request<Envelope<BookingCancellationRequestDetail[]>>(
      `/bookings/${encodeURIComponent(bookingId)}/cancellation-requests`,
    ),
  decideBookingCancellationRequest: (
    bookingId: string,
    requestId: string,
    body: { decision: "approved" | "rejected" | "returned_for_changes"; reason: string },
  ) =>
    request<Envelope<Record<string, unknown>>>(
      `/bookings/${encodeURIComponent(bookingId)}/cancellation-requests/${encodeURIComponent(requestId)}/decision`,
      { method: "POST", body, idempotent: true },
    ),
  previewBookingCancellation: (
    bookingId: string,
    body: { expectedBookingRevision: number; cancellationRequestId?: string },
  ) =>
    request<Envelope<BookingCancellationPreview>>(
      `/bookings/${encodeURIComponent(bookingId)}/cancellation-preview`,
      { method: "POST", body },
    ),
  executeBookingCancellation: (
    bookingId: string,
    body: { expectedBookingRevision: number; cancellationRequestId: string },
  ) =>
    request<Envelope<BookingCancellationExecutionResult>>(
      `/bookings/${encodeURIComponent(bookingId)}/cancellation-execution`,
      { method: "POST", body, idempotent: true },
    ),

  getBookingCancellationPolicies: () =>
    request<Envelope<BookingCancellationPolicy[]>>("/organization/booking-cancellation-policies"),
  createBookingCancellationPolicy: (body: { code: string; name: string }) =>
    request<Envelope<BookingCancellationPolicyMutationResult>>(
      "/organization/booking-cancellation-policies", { method: "POST", body, idempotent: true },
    ),
  createBookingCancellationPolicyRevision: (policyId: string, body: BookingCancellationPolicyRevisionInput) =>
    request<Envelope<BookingCancellationPolicyMutationResult>>(
      `/booking-cancellation-policies/${encodeURIComponent(policyId)}/revisions`,
      { method: "POST", body, idempotent: true },
    ),
  updateBookingCancellationPolicyDraftRevision: (
    policyId: string, revisionId: string, body: BookingCancellationPolicyRevisionInput,
  ) =>
    request<Envelope<BookingCancellationPolicyMutationResult>>(
      `/booking-cancellation-policies/${encodeURIComponent(policyId)}/revisions/${encodeURIComponent(revisionId)}`,
      { method: "PUT", body, idempotent: true },
    ),
  publishBookingCancellationPolicyRevision: (policyId: string, revisionId: string) =>
    request<Envelope<BookingCancellationPolicyMutationResult>>(
      `/booking-cancellation-policies/${encodeURIComponent(policyId)}/revisions/${encodeURIComponent(revisionId)}/publish`,
      { method: "POST", body: {}, idempotent: true },
    ),
  getBookingOfferApprovals: (offerId: string) =>
    request<Envelope<BookingOfferApprovalStatus>>(
      `/booking-offers/${encodeURIComponent(offerId)}/approvals`,
    ),
  decideBookingOfferApproval: (
    offerId: string,
    body: {
      offerRevisionId: string;
      ruleCode: string;
      decision: "approved" | "rejected" | "returned_for_changes";
      reason: string;
    },
    key?:string,
  ) =>
    request<Envelope<Record<string, unknown>>>(
      `/booking-offers/${encodeURIComponent(offerId)}/approvals`,
      { method: "POST", body, idempotent: true, idempotencyKey:key },
    ),
  confirmBookingFromOffer: (
    draftRevisionId: string,
    body: { expectedDraftRevisionId: string; confirmationReason: string },
  ) =>
    request<Envelope<BookingConfirmationResult>>(
      `/booking-draft-revisions/${encodeURIComponent(draftRevisionId)}/confirm`,
      { method: "POST", body, idempotent: true },
    ),
  createBookingDraftRevision: (
    draftId: string,
    body: {
      expectedRevisionNumber: number;
      values: Record<string, unknown>;
      requestedStart: string | null;
      requestedEnd: string | null;
      timezone: string;
      spaceLines: Array<{
        venueSpaceId: string;
        startsAt: string;
        endsAt: string;
        blockKind: "setup" | "rehearsal" | "event_use" | "teardown" | "buffer";
        requestedCapacity?: number | null;
      }>;
      resourceLines: Array<{
        resourceTypeId: string;
        requestedQuantity: number;
        values?: Record<string, unknown>;
      }>;
      changeReason: string;
    },
  ) =>
    request<Envelope<BookingDraftRevisionResult>>(
      `/booking-drafts/${encodeURIComponent(draftId)}/revisions`,
      { method: "POST", body, idempotent: true },
    ),
  assignBookingInquiry: (inquiryId: string, assignedToMembershipId: string | null) =>
    request<Envelope<Record<string, unknown>>>(
      `/booking-inquiries/${encodeURIComponent(inquiryId)}/assignment`,
      { method: "POST", body: { assignedToMembershipId }, idempotent: true },
    ),
  changeBookingInquiryStatus: (
    inquiryId: string,
    body: { status: "received" | "under_review" | "declined" | "spam"; reason: string },
  ) =>
    request<Envelope<Record<string, unknown>>>(
      `/booking-inquiries/${encodeURIComponent(inquiryId)}/status`,
      { method: "POST", body, idempotent: true },
    ),
  convertBookingInquiryToDraft: (inquiryId: string) =>
    request<Envelope<BookingInquiryConversion>>(
      `/booking-inquiries/${encodeURIComponent(inquiryId)}/create-draft`,
      { method: "POST", body: {}, idempotent: true },
    ),
  addBookingInquiryAnnotation: (inquiryId: string, annotation: string) =>
    request<Envelope<Record<string, unknown>>>(
      `/booking-inquiries/${encodeURIComponent(inquiryId)}/annotations`,
      { method: "POST", body: { annotation }, idempotent: true },
    ),
  getGuestInvitationEvents: (organizationId: string) =>
    request<Envelope<GuestInvitationEvent[]>>(
      `/organizations/${encodeURIComponent(organizationId)}/guest-invitation-events`,
    ),
  getGuestInvitationParticipations: (eventId: string) =>
    request<Envelope<GuestInvitationParticipation[]>>(
      `/events/${encodeURIComponent(eventId)}/guest-invitation-participations`,
    ),
  issueGuestInvitation: (
    eventId: string,
    participationId: string,
    body: {
      invitationId?: string;
      scheduleRevisionId: string;
      rsvpPolicyRevisionId: string;
      locale: "bs-BA" | "en";
      expiresAt: string;
      presentationSnapshot: Record<string, string>;
    },
  ) =>
    request<Envelope<{ invitationId: string; deliveryId: string; status: string; created: boolean }>>(
      `/events/${encodeURIComponent(eventId)}/participations/${encodeURIComponent(participationId)}/invitation`,
      { method: "POST", body, idempotent: true },
    ),
  revokeGuestInvitation: (invitationId: string, reasonCode: string) =>
    request<Envelope<Record<string, unknown>>>(
      `/invitations/${encodeURIComponent(invitationId)}/revoke`,
      { method: "POST", body: { reasonCode }, idempotent: true },
    ),
  getGuestInvitationRsvpHistory: (eventId: string, participationId: string) =>
    request<Envelope<GuestInvitationRsvpHistoryEntry[]>>(
      `/events/${encodeURIComponent(eventId)}/participations/${encodeURIComponent(participationId)}/rsvp-history`,
    ),
  getGuestInvitationDeliveryAttempts: (invitationId: string) =>
    request<Envelope<GuestInvitationDeliveryAttempt[]>>(
      `/invitations/${encodeURIComponent(invitationId)}/delivery-attempts`,
    ),
  recordStaffGuestRsvp: (
    eventId: string,
    participationId: string,
    body: {
      response: "accepted" | "declined" | "tentative";
      sourceChannel: "phone" | "in_person" | "email" | "written" | "representative" | "staff_entry" | "other";
      respondentKind: "guest" | "representative" | "staff";
      receivedAt: string;
      invitationId?: string;
      noteRestricted?: string;
      correctionOfResponseId?: string;
      correctionReason?: string;
    },
  ) =>
    request<Envelope<{ responseId: string; participationId: string; response: string; sequenceNumber: number }>>(
      `/events/${encodeURIComponent(eventId)}/participations/${encodeURIComponent(participationId)}/rsvp-records`,
      { method: "POST", body, idempotent: true },
    ),
  issueExternalBookingActionCapability: (
    bookingId: string,
    body: {
      bookingContactId: string;
      action: "booking_cancellation_request" | "booking_cancellation_status";
      expiresAt: string;
      maxUses?: number;
    },
    idempotencyKey: string,
  ) =>
    request<Envelope<ExternalBookingActionCapability>>(
      `/bookings/${encodeURIComponent(bookingId)}/external-action-capabilities`,
      { method: "POST", body, idempotent: true, idempotencyKey },
    ),
  resolveExternalBookingAction: (
    token: string,
    action: "booking_cancellation_request" | "booking_cancellation_status",
  ) =>
    request<Envelope<ExternalBookingActionContext>>("/external/booking-actions/resolve", {
      method: "POST",
      body: { action },
      idempotent: true,
      credentials: "omit",
      skipCsrf: true,
      extraHeaders: { "X-External-Booking-Action-Token": token },
    }),
  /** Retry with the captured body/key; its exact status credential must still be live. */
  submitExternalBookingCancellationRequest: (
    token: string,
    body: { reasonCode: string; explanation?: string },
    idempotencyKey: string,
  ) =>
    request<Envelope<ExternalBookingCancellationSubmission>>(
      "/external/booking-actions/cancellation-requests",
      {
        method: "POST",
        body,
        idempotent: true,
        idempotencyKey,
        credentials: "omit",
        skipCsrf: true,
        extraHeaders: { "X-External-Booking-Token": token },
      },
    ),
  getExternalBookingCancellationRequestStatus: (token: string, requestId: string) =>
    request<Envelope<ExternalBookingCancellationStatus>>(
      `/external/booking-actions/cancellation-requests/${encodeURIComponent(requestId)}`,
      {
        credentials: "omit",
        extraHeaders: { "X-External-Booking-Token": token },
      },
    ),
  getGuestInvitation: (token: string) =>
    request<Envelope<GuestInvitation>>("/guest/invitation/me", {
      credentials: "omit",
      extraHeaders: { "X-Guest-Invitation-Token": token },
    }),
  submitGuestInvitationRsvp: (
    token: string,
    body: { response: "accepted" | "declined" | "tentative"; note?: string },
    idempotencyKey: string,
  ) =>
    request<Envelope<{ responseId: string; response: string; receivedAt: string; replayed: boolean }>>(
      "/guest/invitation/me/rsvp",
      {
        method: "POST",
        body,
        idempotent: true,
        idempotencyKey,
        credentials: "omit",
        skipCsrf: true,
        extraHeaders: { "X-Guest-Invitation-Token": token },
      },
    ),
  getEmailConfiguration: () => request<Envelope<EmailConfiguration | null>>("/organization/delivery/email/configuration"),
  saveEmailConfiguration: (body: Record<string, unknown>) =>
    request<Envelope<unknown>>("/organization/delivery/email/configuration", { method: "POST", body, idempotent: true }),
  sendEmailTest: (recipient: string) =>
    request<Envelope<{ status?: string; messageId?: string }>>("/organization/delivery/email/test", {
      method: "POST", body: { recipient }, idempotent: true,
    }),
  getResendWebhookConfiguration: () =>
    request<Envelope<ResendWebhookConfiguration>>("/organization/delivery/email/resend-webhook"),
  prepareResendWebhook: () =>
    request<Envelope<{ endpointId: string; enabled: boolean; callbackUrl: string }>>(
      "/organization/delivery/email/resend-webhook/prepare",
      { method: "POST", body: {}, idempotent: true },
    ),
  activateResendWebhook: (endpointId: string, signingSecret: string) =>
    request<Envelope<{ endpointId: string; enabled: boolean; updatedAt: string }>>(
      "/organization/delivery/email/resend-webhook/activate",
      { method: "POST", body: { endpointId, signingSecret }, idempotent: true },
    ),
  getCampaigns: (options: { status?: string; limit?: number; offset?: number } = {}) => {
    const query = new URLSearchParams();
    if (options.status) query.set("status", options.status);
    if (options.limit !== undefined) query.set("limit", String(options.limit));
    if (options.offset !== undefined) query.set("offset", String(options.offset));
    return request<Envelope<CampaignListItem[]> & { meta: PageMeta }>(
      `/event-notification-campaigns${query.size ? `?${query.toString()}` : ""}`,
    );
  },
  getCampaignProgress: (campaignId: string) =>
    request<Envelope<CampaignProgress>>(`/event-notification-campaigns/${encodeURIComponent(campaignId)}`),
  getCampaignDeliveries: (campaignId: string, options: { status?: string; limit?: number; offset?: number } = {}) => {
    const query = new URLSearchParams();
    if (options.status) query.set("status", options.status);
    if (options.limit !== undefined) query.set("limit", String(options.limit));
    if (options.offset !== undefined) query.set("offset", String(options.offset));
    return request<Envelope<DeliveryAttempt[]> & { meta: PageMeta }>(
      `/event-notification-campaigns/${encodeURIComponent(campaignId)}/deliveries${query.size ? `?${query.toString()}` : ""}`,
    );
  },
  reconcileDeliveryAttempt: (attemptId: string, body: { resolution: string; reason: string }) =>
    request<Envelope<{ attemptId: string; previousStatus: string; status: string; campaignStatus: string }>>(
      `/notification-delivery-attempts/${encodeURIComponent(attemptId)}/reconcile`,
      { method: "POST", body, idempotent: true },
    ),
  retryDeliveryAttempt: (attemptId: string, reason: string) =>
    request<Envelope<{ attemptId: string; previousAttemptId: string; attemptNumber: number; status: string }>>(
      `/notification-delivery-attempts/${encodeURIComponent(attemptId)}/retry`,
      { method: "POST", body: { reason }, idempotent: true },
    ),
  getCampaignReview: (campaignId: string) =>
    request<Envelope<CampaignReview>>(`/event-notification-campaigns/${encodeURIComponent(campaignId)}/review`),
  confirmCampaign: (campaignId: string) =>
    request<Envelope<unknown>>(`/event-notification-campaigns/${encodeURIComponent(campaignId)}/confirm`, {
      method: "POST", body: {}, idempotent: true,
    }),
  queueCampaign: (campaignId: string) =>
    request<Envelope<unknown>>(`/event-notification-campaigns/${encodeURIComponent(campaignId)}/queue`, {
      method: "POST", body: {}, idempotent: true,
    }),
  cancelCampaign: (campaignId: string) =>
    request<Envelope<unknown>>(`/event-notification-campaigns/${encodeURIComponent(campaignId)}/cancel`, {
      method: "POST", body: {}, idempotent: true,
    }),
};
