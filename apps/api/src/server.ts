import {registerEmailStudioRoutes} from './email-studio-routes.js';
import {registerOperationalIssueRoutes} from './operational-issue-routes.js';
import {registerReadinessRoutes} from './readiness-routes.js';
import {registerExternalPrerequisiteRoutes} from './external-prerequisite-routes.js';
import {registerProductionApprovalRoutes} from './production-approval-routes.js';
import {registerEventHandoverRoutes} from './event-handover-routes.js';
import {registerChecklistTemplateRoutes} from './checklist-template-routes.js';
import {registerEventSeriesRoutes} from './event-series-routes.js';
import {registerProductionResourcesRoutes} from './production-resources-routes.js';
import {registerInternalStaffingRoutes} from './internal-staffing-routes.js';
import {registerProductionCueRoutes} from './production-cues-routes.js';
import {registerProductionDependencyRoutes} from './production-dependencies-routes.js';
import {registerProductionTimetableRoutes} from './production-timetable-routes.js';
import {registerAdmissionMonitorRoutes} from './admission-monitor-routes.js';
import {registerEventChecklistRoutes} from './event-checklist-routes.js';
import {registerTaskAccessRoutes} from './task-access-routes.js';
import {registerOnlineAdmissionRoutes} from './online-admission-routes.js';
import {registerEventPlanRoutes} from './event-plan-routes.js';
import {registerManualAllocationRoutes} from './manual-allocation-routes.js';
import { registerStaffEnrollmentRoutes } from './staff-enrollment-routes.js';
import { registerEventSetupRoutes } from './event-setup-routes.js';
import { registerVenueLayoutRoutes } from './venue-layout-routes.js';
import { registerVenueCapacityRoutes } from './venue-capacity-routes.js';
import { deriveStaffInvitationToken, hashStaffInvitationToken, normalizeStaffInvitationEmail, projectStaffInvitation, projectStaffInvitationList, projectStaffInvitationReview, projectStaffInvitationAcceptance, recoverStaffInvitationLink, StaffInvitationKeyMismatch, staffInvitationRecipientFingerprint, staffInvitationTokenPattern } from "./staff-invitations.js";
import {projectBookingAmendmentFulfillmentReceipt,projectBookingAmendmentFulfillmentReview} from './booking-amendment-fulfillment.js';
import { derivePartnerIntroductionToken, hashPartnerIntroductionToken, partnerIntroductionTokenPattern, projectPartnerIntroduction, projectPartnerIntroductionList, recoverPartnerIntroductionLink, projectBookingPartnerIntroductionReview, projectIntroducedCollaborationReceipt, type PartnerIntroductionIntent } from './partner-introductions.js';
import {projectBookingAmendmentApprovalReview} from './booking-amendment-approval-review.js';
import {projectBookingAmendmentRecipientReview,projectBookingAmendmentRecipientReceipt,projectBookingAmendmentRecipientHistory} from './booking-amendment-recipient-authorization.js';
import {projectBookingOfferAgreement} from './booking-offer-agreement.js';
import {BookingAmendmentIssueContactUnavailable,projectBookingAmendmentIssueReference,projectBookingAmendmentIssueReview,projectBookingAmendmentIssueReceipt,projectBookingAmendmentOfferIssues,projectBookingAmendmentIssueRevocation} from './booking-amendment-offer-issue.js';
import {projectBookingAmendmentCapacityReview} from "./booking-amendment-capacity-review.js";
import {projectBookingAmendmentCustomerPreview} from "./booking-amendment-customer-preview.js";
import {projectBookingAmendmentCommercialReview} from "./booking-amendment-commercial-review.js";
import {projectBookingCommercialSource} from "./booking-commercial-source.js";
import {renderBookingDisruptionEmail,validateBookingDisruptionRecipient,type BookingDisruptionEmailFacts} from "./booking-disruption-email.js";
import { availableStaffCapabilities, availableStaffWorkspaces, type WorkspaceGrant } from "./staff-workspaces.js";
import { isUuid, uuidPattern } from "./uuid.js";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Pool, PoolClient, QueryResultRow } from "pg";
import { decryptDeliveryCredentialBundle, decryptDeliveryCredentials, encryptDeliveryCredentialBundle, encryptDeliveryCredentials } from "./delivery-credentials-crypto.js";
import { decryptContactValue, encryptContactValue } from "./contact-crypto.js";
import { PublicFormAnswersError, PublicFormSchemaError, validatePublicFormAnswers, validatePublicFormSchema } from "./public-form-validation.js";
import { verifyResendWebhookSignature } from "./resend-webhook.js";
import { createGuestInvitationCapability, hashGuestInvitationToken } from "./guest-invitation-capability.js";
import { guestInvitationIssuanceIdempotencyDigest } from "./guest-invitation-idempotency.js";
import { classifySmtpFailure, sendSmtpTestMessage, type SmtpSettings, type SmtpTransportFactory } from "./smtp-transport.js";
import { GuestImportCsvError, inspectGuestCsvColumns, parseGuestImportCsv, type GuestImportRow, type ImportNames } from "./guest-import-csv.js";
import { GuestImportColumnError, guestImportMaxColumns, sourceCodePattern, sourceReferencePattern, type GuestImportColumnMapping } from "./guest-import-column-map.js";
import { GuestImportWorkbookError, guestWorkbookMaxBytes, guestWorkbookMaxRow, inspectGuestWorkbook, inspectGuestWorkbookColumns, parseGuestWorkbook } from "./guest-import-xlsx.js";
import type { paths } from "./generated/openapi.js";
import {
  clearStaffSessionCookies,
  STAFF_CSRF_COOKIE,
  STAFF_SESSION_COOKIE,
  SessionAuthError,
  type CreatedStaffSession,
  type StaffOrganizationSelection,
  type StaffPrincipal,
} from "./session-auth.js";
export type { StaffPrincipal } from "./session-auth.js";

type JsonRequestBody<Path extends keyof paths, Method extends keyof paths[Path]> =
  paths[Path][Method] extends { requestBody: { content: { "application/json": infer Body } } }
    ? Body : never;
const organizerEventSessionsPath = "/organizations/:organizationId/events/:eventId/sessions";
type CreateOrganizerEventSessionBody = JsonRequestBody<"/organizations/{organizationId}/events/{eventId}/sessions", "post">;
type UpdateOrganizerEventSessionBody = JsonRequestBody<"/organizations/{organizationId}/events/{eventId}/sessions/{sessionId}", "patch">;
type TransitionOrganizerEventBody = JsonRequestBody<"/organizations/{organizationId}/events/{eventId}/transition", "post">;
type TransitionOrganizerEventSessionBody = JsonRequestBody<"/organizations/{organizationId}/events/{eventId}/sessions/{sessionId}/transition", "post">;
type OrganizerEventSessionParams = OrganizerEventParams & { sessionId: string };
type OrganizerEventParams = { organizationId: string; eventId: string };
type SessionCreateBody = JsonRequestBody<"/auth/session", "post">;
type LocalePreferenceBody = { locale: "bs-BA" | "en" | null };
type OrganizationLocaleBody = { defaultLocale: "bs-BA" | "en" };
type ReservationReleaseBody = JsonRequestBody<"/bookings/{bookingId}/reservations/release", "post">;
type EventChangeBody = JsonRequestBody<"/events/{eventId}/change-requests", "post">;
type EventChangeDecisionBody = JsonRequestBody<"/event-change-requests/{requestId}/approve", "post">;
type EventChangeExecutionBody = JsonRequestBody<"/event-change-requests/{requestId}/execute", "post">;
type EmailDeliveryConfigBody = JsonRequestBody<"/organization/delivery/email/configuration", "post">;
type EmailDeliveryTestBody = JsonRequestBody<"/organization/delivery/email/test", "post">;
type BookingOfferCreateBody = {
  priceListRevisionId: string;
  cancellationPolicyRevisionId: string;
  approvalPolicyRevisionId: string;
  currency: string;
  taxBasis: "inclusive" | "exclusive" | "not_applicable" | "to_be_confirmed";
  validUntil: string;
  lineItems: Array<{ itemCode: string; quantity: number }>;
  adjustments?: Array<{ code: string; label: string; kind: "fee" | "discount" | "credit"; amount: number }>;
  taxAmount: number;
  internalReason?: string;
};
type BookingOfferSuccessorBody = BookingOfferCreateBody & { draftRevisionId: string; supersedeCurrentOffer?: boolean };
type BookingOfferAcceptanceBody = JsonRequestBody<'/booking-offers/{offerId}/accept','post'>;
type BookingOfferEmailBody = { acceptanceToken: string };
type BookingOfferRejectionBody = JsonRequestBody<'/booking-offers/{offerId}/reject','post'>;
type BookingAmendmentIssueBody = JsonRequestBody<'/booking-offers/{offerId}/amendment-issue','post'>;
type BookingConfirmationBody = {
  expectedDraftRevisionId: string;
  confirmationReason: string;
};

export type StaffAuthenticator = (request: FastifyRequest) => Promise<StaffPrincipal | null>;
export type MutationOriginVerifier = (request: FastifyRequest, principal: StaffPrincipal) => Promise<boolean>;
export interface ApiDependencies {
  readonly pool: Pool;
  readonly authenticateStaff: StaffAuthenticator;
  readonly verifyMutationOrigin: MutationOriginVerifier;
  readonly verifyLoginOrigin?: (request: FastifyRequest) => boolean;
  readonly createStaffSession?: (
    request: FastifyRequest,
    body: SessionCreateBody,
  ) => Promise<CreatedStaffSession | StaffOrganizationSelection>;
  readonly switchStaffOrganization?: (request:FastifyRequest,principal:StaffPrincipal,organizationId:string)=>Promise<CreatedStaffSession>;
  readonly revokeStaffSession?: (principal: StaffPrincipal) => Promise<void>;
  readonly getCurrentPrincipal?: (principal: StaffPrincipal) => Promise<Record<string, unknown>>;
  readonly updateUserLocale?: (principal: StaffPrincipal, locale: "bs-BA" | "en" | null) => Promise<void>;
  readonly privateFieldEncryptionKey?: Buffer;
  readonly publicAppBaseUrl?: string;
  readonly contactEncryptionKey?: Buffer;
  readonly bookingCapabilityKey?: Buffer;
  readonly publicInquiryFingerprintKey?: Buffer;
  readonly deliveryCredentialsEncryptionKey?: Buffer;
  readonly publicApiBaseUrl?: string;
  readonly smtpTransportFactory?: SmtpTransportFactory;
  readonly trustedProxyAddresses?: readonly string[];
}

declare module "fastify" {
  interface FastifyRequest { staffPrincipal: StaffPrincipal | null; rawJsonBody: string | null; }
}

interface ApiProblem {
  readonly type: "about:blank";
  readonly title: string;
  readonly status: number;
  readonly code: string;
  readonly requestId: string;
}
class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = "ApiError";
  }
}
interface IdempotencyRow extends QueryResultRow {
  request_sha256: string;
  response_status: number | null;
  response_body: Record<string, unknown> | null;
}
interface IdRow extends QueryResultRow { id: string; }
interface ResultRow extends QueryResultRow {
  result: unknown;
  released_count?: string | number;
}
interface CommandResponse {
  readonly status: number;
  readonly body: Record<string, unknown>;
}
type Command = (client: PoolClient) => Promise<Record<string, unknown>>;

interface PublicBookingInquiryBody {
  readonly formCode: string;
  readonly formRevisionId: string;
  readonly customerLocale?: "bs-BA" | "en";
  readonly requester: {
    readonly displayName: string;
    readonly email?: string;
    readonly phone?: string;
  };
  readonly requested: {
    readonly startAt?: string;
    readonly endAt?: string;
    readonly timezone?: string;
    readonly spaceCodes?: readonly string[];
  };
  readonly answers: Record<string, unknown>;
  readonly attachmentReferences?: readonly string[];
}

const idempotencyHeaders = {
  type: "object", required: ["idempotency-key"],
  properties: { "idempotency-key": { type: "string", minLength: 8, maxLength: 200 } },
  additionalProperties: true,
} as const;
const eventParams = {
  type: "object", required: ["eventId"],
  properties: { eventId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const requestParams = {
  type: "object", required: ["requestId"],
  properties: { requestId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const campaignParams = {
  type: "object", required: ["campaignId"],
  properties: { campaignId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const publicBookingFormParams = {
  type: "object",
  required: ["organizationSlug", "formCode"],
  properties: {
    organizationSlug: { type: "string", minLength: 2, maxLength: 80, pattern: "^[A-Za-z0-9][A-Za-z0-9-]*$" },
    formCode: { type: "string", minLength: 2, maxLength: 80, pattern: "^[A-Za-z0-9][A-Za-z0-9_-]*$" },
  },
  additionalProperties: false,
} as const;
const publicBookingInquiryParams = {
  type: "object",
  required: ["organizationSlug"],
  properties: {
    organizationSlug: { type: "string", minLength: 2, maxLength: 80, pattern: "^[A-Za-z0-9][A-Za-z0-9-]*$" },
  },
  additionalProperties: false,
} as const;
const publicBookingInquiryHeaders = {
  type: "object",
  required: ["idempotency-key"],
  properties: {
    "idempotency-key": { type: "string", minLength: 8, maxLength: 200 },
  },
  additionalProperties: true,
} as const;
const localePreferenceBody = { type: "object", required: ["locale"], properties: { locale: { type: ["string","null"], enum: ["bs-BA","en",null] } }, additionalProperties: false } as const;
const organizationLocaleBody = { type: "object", required: ["defaultLocale"], properties: { defaultLocale: { type: "string", enum: ["bs-BA","en"] } }, additionalProperties: false } as const;
const publicBookingInquiryBody = {
  type: "object",
  required: ["formCode", "formRevisionId", "requester", "requested", "answers"],
  properties: {
    formCode: { type: "string", minLength: 2, maxLength: 80, pattern: "^[A-Za-z0-9][A-Za-z0-9_-]*$" },
    formRevisionId: { type: "string", pattern: uuidPattern },
    customerLocale: { type: "string", enum: ["bs-BA", "en"] },
    requester: {
      type: "object",
      required: ["displayName"],
      properties: {
        displayName: { type: "string", minLength: 1, maxLength: 250 },
        email: { type: "string", format: "email", maxLength: 320 },
        phone: { type: "string", maxLength: 50 },
      },
      additionalProperties: false,
    },
    requested: {
      type: "object",
      properties: {
        startAt: { type: "string", format: "date-time" },
        endAt: { type: "string", format: "date-time" },
        timezone: { type: "string", minLength: 1, maxLength: 80 },
        spaceCodes: {
          type: "array",
          maxItems: 50,
          items: { type: "string", minLength: 1, maxLength: 80 },
        },
      },
      additionalProperties: false,
    },
    answers: { type: "object", maxProperties: 100, additionalProperties: true },
    attachmentReferences: {
      type: "array",
      maxItems: 20,
      items: { type: "string", minLength: 1, maxLength: 200 },
    },
  },
  additionalProperties: false,
} as const;
const campaignListQuery = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["draft", "previewed", "confirmed", "queued", "sending", "completed", "partial", "failed", "cancelled"] },
    limit: { type: "integer", minimum: 1, maximum: 100, default: 25 },
    offset: { type: "integer", minimum: 0, maximum: 10000, default: 0 },
  },
  additionalProperties: false,
} as const;
const inquiryParams = {
  type: "object",
  required: ["inquiryId"],
  properties: { inquiryId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const bookingOfferParams = {
  type: "object", required: ["offerId"],
  properties: { offerId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const bookingOfferRevisionParams = {
  type: "object", required: ["revisionId"],
  properties: { revisionId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const bookingApprovalPolicyParams = {
  type: "object", required: ["policyId"],
  properties: { policyId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const bookingApprovalPolicyRevisionParams = {
  type: "object", required: ["policyId", "revisionId"],
  properties: {
    policyId: { type: "string", pattern: uuidPattern },
    revisionId: { type: "string", pattern: uuidPattern },
  },
  additionalProperties: false,
} as const;
const bookingCancellationPolicyParams = {
  type: "object", required: ["policyId"],
  properties: { policyId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const bookingCancellationPolicyRevisionParams = {
  type: "object", required: ["policyId", "revisionId"],
  properties: {
    policyId: { type: "string", pattern: uuidPattern },
    revisionId: { type: "string", pattern: uuidPattern },
  },
  additionalProperties: false,
} as const;
const bookingFormParams = {
  type: "object", required: ["formId"],
  properties: { formId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const bookingFormRevisionParams = {
  type: "object", required: ["formId", "revisionId"],
  properties: {
    formId: { type: "string", pattern: uuidPattern },
    revisionId: { type: "string", pattern: uuidPattern },
  },
  additionalProperties: false,
} as const;
const bookingFormCreateBody = {
  type: "object", required: ["code", "name", "locale", "fieldSchema"],
  properties: {
    code: { type: "string", minLength: 2, maxLength: 80, pattern: "^[A-Za-z0-9][A-Za-z0-9_-]*$" },
    name: { type: "string", minLength: 1, maxLength: 250 },
    locale: { type: "string", enum: ["bs-BA", "en"] },
    fieldSchema: { type: "object", maxProperties: 10, additionalProperties: true },
  },
  additionalProperties: false,
} as const;
const bookingFormDraftBody = {
  type: "object", required: ["locale", "fieldSchema"],
  properties: {
    locale: { type: "string", enum: ["bs-BA", "en"] },
    fieldSchema: { type: "object", maxProperties: 10, additionalProperties: true },
  },
  additionalProperties: false,
} as const;
const bookingPriceListParams = {
  type: "object", required: ["priceListId"],
  properties: { priceListId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const bookingPriceListRevisionParams = {
  type: "object", required: ["priceListId", "revisionId"],
  properties: {
    priceListId: { type: "string", pattern: uuidPattern },
    revisionId: { type: "string", pattern: uuidPattern },
  },
  additionalProperties: false,
} as const;
const bookingTaxProfileParams = {
  type: "object", required: ["taxProfileId"],
  properties: { taxProfileId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const bookingTaxProfileRevisionParams = {
  type: "object", required: ["taxProfileId", "revisionId"],
  properties: {
    taxProfileId: { type: "string", pattern: uuidPattern },
    revisionId: { type: "string", pattern: uuidPattern },
  },
  additionalProperties: false,
} as const;
const bookingTaxProfileCreateBody = {
  type: "object", required: ["code", "name", "currency", "taxBasis"],
  properties: {
    code: { type: "string", minLength: 2, maxLength: 80, pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$" },
    name: { type: "string", minLength: 1, maxLength: 250 },
    jurisdictionCode: { type: ["string", "null"], maxLength: 100 },
    registrationIdentifier: { type: ["string", "null"], maxLength: 120 },
    currency: { type: "string", pattern: "^[A-Z]{3}$" },
    taxBasis: { type: "string", enum: ["inclusive", "exclusive", "not_applicable"] },
  },
  additionalProperties: false,
} as const;
const bookingTaxProfileRevisionBody = {
  type: "object",
  required: ["jurisdictionCode", "registrationIdentifier", "currency", "taxBasis", "roundingMethod", "roundingScale", "effectiveFrom", "effectiveUntil", "taxCodes"],
  properties: {
    jurisdictionCode: { type: ["string", "null"], maxLength: 100 },
    registrationIdentifier: { type: ["string", "null"], maxLength: 120 },
    currency: { type: "string", pattern: "^[A-Z]{3}$" },
    taxBasis: { type: "string", enum: ["inclusive", "exclusive", "not_applicable"] },
    roundingMethod: { type: "string", enum: ["per_line", "per_tax_code", "invoice_total"] },
    roundingScale: { type: "integer", minimum: 0, maximum: 4 },
    effectiveFrom: { type: ["string", "null"], format: "date-time" },
    effectiveUntil: { type: ["string", "null"], format: "date-time" },
    taxCodes: {
      type: "array", maxItems: 200,
      items: {
        type: "object", required: ["taxCode", "label", "treatment", "rate"],
        properties: {
          taxCode: { type: "string", minLength: 1, maxLength: 80, pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$" },
          label: { type: "string", minLength: 1, maxLength: 200 },
          treatment: { type: "string", enum: ["percentage", "zero_rated", "exempt", "out_of_scope", "manual"] },
          rate: { type: ["number", "null"], minimum: 0, maximum: 100 },
        },
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
} as const;
const bookingTaxProfileRevisionCreateBody = {
  ...bookingTaxProfileRevisionBody,
  required: ["jurisdictionCode", "registrationIdentifier", "currency", "taxBasis", "roundingMethod", "roundingScale", "effectiveFrom", "effectiveUntil"],
} as const;
const bookingPriceListTaxProfileBody = {
  type: "object", required: ["taxProfileRevisionId"],
  properties: { taxProfileRevisionId: { type: ["string", "null"], pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const bookingCancellationPolicyCreateBody = {
  type: "object", required: ["code", "name"],
  properties: {
    code: { type: "string", minLength: 2, maxLength: 80, pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$" },
    name: { type: "string", minLength: 1, maxLength: 250 },
  },
  additionalProperties: false,
} as const;
const bookingCancellationPolicyRevisionBody = {
  type: "object",
  required: ["customerMode", "publicTerms", "approvalRules", "commercialRules", "noticeRules"],
  properties: {
    customerMode: { type: "string", enum: ["request_only", "approval_required", "self_service"] },
    publicTerms: { type: "string", minLength: 1, maxLength: 10000 },
    approvalRules: { type: "object", maxProperties: 100, additionalProperties: true },
    commercialRules: { type: "object", maxProperties: 100, additionalProperties: true },
    noticeRules: { type: "object", maxProperties: 100, additionalProperties: true },
  },
  additionalProperties: false,
} as const;
const bookingPriceListCreateBody = {
  type: "object", required: ["code", "name", "currency", "taxBasis"],
  properties: {
    code: { type: "string", minLength: 2, maxLength: 80, pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$" },
    name: { type: "string", minLength: 1, maxLength: 250 },
    scopeKind: { type: "string", enum: ["organization", "venue", "space"], default: "organization" },
    scopeVenueId: { type: ["string", "null"], pattern: uuidPattern },
    scopeSpaceId: { type: ["string", "null"], pattern: uuidPattern },
    currency: { type: "string", pattern: "^[A-Z]{3}$" },
    taxBasis: { type: "string", enum: ["inclusive", "exclusive", "not_applicable", "to_be_confirmed"] },
  },
  additionalProperties: false,
} as const;
const bookingPriceListRevisionBody = {
  type: "object", required: ["currency", "taxBasis"],
  properties: {
    currency: { type: "string", pattern: "^[A-Z]{3}$" },
    taxBasis: { type: "string", enum: ["inclusive", "exclusive", "not_applicable", "to_be_confirmed"] },
    effectiveFrom: { type: ["string", "null"], format: "date-time" },
    effectiveUntil: { type: ["string", "null"], format: "date-time" },
  },
  additionalProperties: false,
} as const;
const bookingPriceListDraftBody = {
  type: "object", required: ["currency", "taxBasis", "items"],
  properties: {
    currency: { type: "string", pattern: "^[A-Z]{3}$" },
    taxBasis: { type: "string", enum: ["inclusive", "exclusive", "not_applicable", "to_be_confirmed"] },
    effectiveFrom: { type: ["string", "null"], format: "date-time" },
    effectiveUntil: { type: ["string", "null"], format: "date-time" },
    items: {
      type: "array", maxItems: 500,
      items: {
        type: "object", required: ["itemCode", "label", "unit", "unitAmount"],
        properties: {
          itemCode: { type: "string", minLength: 1, maxLength: 100, pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$" },
          label: { type: "string", minLength: 1, maxLength: 250 },
          unit: { type: "string", minLength: 1, maxLength: 40 },
          unitAmount: { type: "number", minimum: 0 },
          taxCode: { type: ["string", "null"], maxLength: 80 },
          quantityMin: { type: "number", minimum: 0, default: 1 },
          quantityMax: { type: ["number", "null"], minimum: 0 },
        },
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
} as const;
const bookingApprovalPolicyCreateBody = {
  type: "object",
  required: ["code", "name"],
  properties: {
    code: { type: "string", minLength: 2, maxLength: 80 },
    name: { type: "string", minLength: 1, maxLength: 250 },
  },
  additionalProperties: false,
} as const;
const bookingApprovalPolicyRevisionBody = {
  type: "object",
  required: ["rules"],
  properties: {
    rules: {
      type: "array",
      maxItems: 50,
      items: {
        type: "object",
        required: ["code", "condition", "requiredApprovals", "permission", "separationOfDuties"],
        properties: {
          code: { type: "string", minLength: 1, maxLength: 100 },
          condition: {
            type: "object",
            required: ["kind"],
            properties: {
              kind: { type: "string", enum: ["always", "total_at_least", "discount_at_least", "adjustment_present"] },
              amount: { type: "number", exclusiveMinimum: 0 },
              currency: { type: "string", pattern: "^[A-Z]{3}$" },
              adjustmentKind: { type: "string", enum: ["fee", "discount", "credit"] },
            },
            additionalProperties: false,
          },
          requiredApprovals: { type: "integer", minimum: 1, maximum: 10 },
          permission: { type: "string", const: "booking.approve" },
          separationOfDuties: { type: "boolean" },
        },
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
} as const;
const bookingOfferCreateBody = {
  type: "object",
  required: ["priceListRevisionId", "cancellationPolicyRevisionId", "approvalPolicyRevisionId", "currency", "taxBasis", "validUntil", "lineItems", "taxAmount"],
  properties: {
    priceListRevisionId: { type: "string", pattern: uuidPattern },
    cancellationPolicyRevisionId: { type: "string", pattern: uuidPattern },
    approvalPolicyRevisionId: { type: "string", pattern: uuidPattern },
    currency: { type: "string", pattern: "^[A-Z]{3}$" },
    taxBasis: { type: "string", enum: ["inclusive", "exclusive", "not_applicable", "to_be_confirmed"] },
    validUntil: { type: "string", format: "date-time" },
    lineItems: { type: "array", maxItems: 100, items: {
      type: "object", required: ["itemCode", "quantity"],
      properties: { itemCode: { type: "string", minLength: 1, maxLength: 100 }, quantity: { type: "number", exclusiveMinimum: 0, maximum: 999999999.999 } },
      additionalProperties: false,
    } },
    adjustments: { type: "array", maxItems: 50, items: {
      type: "object", required: ["code", "label", "kind", "amount"],
      properties: {
        code: { type: "string", minLength: 1, maxLength: 80 },
        label: { type: "string", minLength: 1, maxLength: 250 },
        kind: { type: "string", enum: ["fee", "discount", "credit"] },
        amount: { type: "number", exclusiveMinimum: 0, maximum: 999999999999.99 },
      },
      additionalProperties: false,
    } },
    taxAmount: { type: "number", minimum: 0, maximum: 999999999999.99 },
    internalReason: { type: "string", minLength: 3, maxLength: 2000 },
  },
  additionalProperties: false,
} as const;
const bookingOfferSuccessorBody = {
  type: "object",
  required: ["draftRevisionId", "priceListRevisionId", "cancellationPolicyRevisionId", "approvalPolicyRevisionId", "currency", "taxBasis", "validUntil", "lineItems", "taxAmount"],
  properties: {
    draftRevisionId: { type: "string", pattern: uuidPattern },
    priceListRevisionId: { type: "string", pattern: uuidPattern },
    cancellationPolicyRevisionId: { type: "string", pattern: uuidPattern },
    approvalPolicyRevisionId: { type: "string", pattern: uuidPattern },
    currency: { type: "string", pattern: "^[A-Z]{3}$" },
    taxBasis: { type: "string", enum: ["inclusive", "exclusive", "not_applicable", "to_be_confirmed"] },
    validUntil: { type: "string", format: "date-time" },
    lineItems: { type: "array", maxItems: 100, items: {
      type: "object", required: ["itemCode", "quantity"],
      properties: { itemCode: { type: "string", minLength: 1, maxLength: 100 }, quantity: { type: "number", exclusiveMinimum: 0, maximum: 999999999.999 } },
      additionalProperties: false,
    } },
    adjustments: { type: "array", maxItems: 50, items: {
      type: "object", required: ["code", "label", "kind", "amount"],
      properties: { code: { type: "string", minLength: 1, maxLength: 80 }, label: { type: "string", minLength: 1, maxLength: 250 }, kind: { type: "string", enum: ["fee", "discount", "credit"] }, amount: { type: "number", exclusiveMinimum: 0, maximum: 999999999999.99 } },
      additionalProperties: false,
    } },
    taxAmount: { type: "number", minimum: 0, maximum: 999999999999.99 },
    internalReason: { type: "string", minLength: 3, maxLength: 2000 },
    supersedeCurrentOffer: { type: "boolean", default: false },
  },
  additionalProperties: false,
} as const;
const bookingOfferIssueBody = { type: "object", properties: {}, additionalProperties: false } as const;
const bookingOfferEmailBody = {
  type: "object",
  required: ["acceptanceToken"],
  properties: { acceptanceToken: { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" } },
  additionalProperties: false,
} as const;
const bookingOfferEmailDeliveryQuery = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["queued","sending","sent","failed","uncertain"] },
    limit: { type: "integer", minimum: 1, maximum: 100, default: 25 },
    offset: { type: "integer", minimum: 0, maximum: 10000, default: 0 },
  },
  additionalProperties: false,
} as const;
const bookingOfferEmailReconciliationBody = {
  type: "object",
  required: ["resolution","reason"],
  properties: {
    resolution: { type: "string", enum: ["confirmed_sent","confirmed_not_sent"] },
    reason: { type: "string", minLength: 3, maxLength: 1000 },
    providerMessageReference: { type: "string", maxLength: 998 },
  },
  additionalProperties: false,
} as const;
const bookingOfferEmailRetryBody = {
  type: "object",
  required: ["reason"],
  properties: { reason: { type: "string", minLength: 3, maxLength: 1000 } },
  additionalProperties: false,
} as const;
const bookingConfirmationBody = {
  type: "object",
  required: ["expectedDraftRevisionId", "confirmationReason"],
  properties: {
    expectedDraftRevisionId: { type: "string", pattern: uuidPattern },
    confirmationReason: { type: "string", minLength: 3, maxLength: 2000 },
  },
  additionalProperties: false,
} as const;
const externalBookingActionCapabilityBody = {
  type: "object",
  required: ["bookingContactId", "action", "expiresAt"],
  properties: {
    bookingContactId: { type: "string", pattern: uuidPattern },
    action: { type: "string", enum: ["booking_cancellation_request", "booking_cancellation_status"] },
    expiresAt: { type: "string", format: "date-time" },
    maxUses: { type: "integer", minimum: 1, maximum: 20, default: 1 },
  },
  additionalProperties: false,
} as const;
const externalBookingActionResolveBody = {
  type: "object",
  required: ["action"],
  properties: {
    action: { type: "string", enum: ["booking_cancellation_request", "booking_cancellation_status"] },
  },
  additionalProperties: false,
} as const;

const bookingOfferApprovalBody = {
  type: "object",
  required: ["offerRevisionId", "ruleCode", "decision", "reason"],
  properties: {
    offerRevisionId: { type: "string", pattern: uuidPattern },
    ruleCode: { type: "string", minLength: 1, maxLength: 100 },
    decision: { type: "string", enum: ["approved", "rejected", "returned_for_changes"] },
    reason: { type: "string", minLength: 3, maxLength: 2000 },
  },
  additionalProperties: false,
} as const;

const publicOfferViewParams = {
  type: "object", required: ["offerId"],
  properties: { offerId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const externalBookingActionBootstrapHeaders = {
  type: "object",
  required: ["idempotency-key", "x-external-booking-action-token"],
  properties: {
    "idempotency-key": { type: "string", minLength: 8, maxLength: 200 },
    "x-external-booking-action-token": { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" },
  },
  additionalProperties: true,
} as const;
const publicOfferCapabilityHeaders = {
  type: "object",
  required: ["x-external-booking-token"],
  properties: {
    "x-external-booking-token": { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" },
  },
  additionalProperties: true,
} as const;
const publicOfferAgreementHeaders={...publicOfferCapabilityHeaders,properties:{...publicOfferCapabilityHeaders.properties,'x-eventor-offer-context':{type:'string',const:'amendment-v1'}}} as const;
const guestInvitationCapabilityHeaders = {
  type: "object",
  required: ["x-guest-invitation-token"],
  properties: {
    "x-guest-invitation-token": { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" },
  },
  additionalProperties: true,
} as const;
const guestInvitationResolveHeaders = {
  type: "object",
  required: ["idempotency-key", "x-guest-invitation-token"],
  properties: {
    "idempotency-key": { type: "string", minLength: 8, maxLength: 200 },
    "x-guest-invitation-token": { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" },
  },
  additionalProperties: true,
} as const;
const guestInvitationResolveBody = {
  type: "object",
  properties: { clientContext: { type: "string", maxLength: 200 } },
  additionalProperties: false,
} as const;
const guestRsvpBody = {
  type: "object",
  required: ["response"],
  properties: {
    response: { type: "string", enum: ["accepted", "declined", "tentative"] },
    note: { type: "string", maxLength: 1000 },
  },
  additionalProperties: false,
} as const;
const guestRsvpHeaders = {
  type: "object",
  required: ["idempotency-key", "x-guest-invitation-token"],
  properties: {
    "idempotency-key": { type: "string", minLength: 8, maxLength: 200 },
    "x-guest-invitation-token": { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" },
  },
  additionalProperties: true,
} as const;

const guestInvitationStaffParams = {
  type: "object", required: ["eventId", "participationId"],
  properties: {
    eventId: { type: "string", pattern: uuidPattern },
    participationId: { type: "string", pattern: uuidPattern },
  },
  additionalProperties: false,
} as const;
const guestInvitationParams = {
  type: "object", required: ["invitationId"],
  properties: { invitationId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const guestInvitationIssueBody = {
  type: "object",
  required: ["scheduleRevisionId", "rsvpPolicyRevisionId", "expiresAt", "presentationSnapshot"],
  properties: {
    invitationId: { type: "string", pattern: uuidPattern },
    scheduleRevisionId: { type: "string", pattern: uuidPattern },
    rsvpPolicyRevisionId: { type: "string", pattern: uuidPattern },
    locale: { type: "string", enum: ["bs-BA", "en"], default: "bs-BA" },
    expiresAt: { type: "string", format: "date-time" },
    presentationSnapshot: {
      type: "object",
      properties: {
        greeting: { type: "string", maxLength: 500 },
        venueName: { type: "string", maxLength: 200 },
        venueAddress: { type: "string", maxLength: 500 },
        directions: { type: "string", maxLength: 2000 },
        additionalInfo: { type: "string", maxLength: 4000 },
        accessibility: { type: "string", maxLength: 2000 },
        scheduleLabel: { type: "string", maxLength: 200 },
        hostDisplayName: { type: "string", maxLength: 200 },
      },
      additionalProperties: false,
    },
  },
  additionalProperties: false,
} as const;
const staffRsvpRecordBody = {
  type: "object",
  required: ["response", "sourceChannel", "respondentKind", "receivedAt"],
  properties: {
    response: { type: "string", enum: ["accepted", "declined", "tentative"] },
    sourceChannel: { type: "string", enum: ["phone", "in_person", "email", "written", "representative", "staff_entry", "other"] },
    respondentKind: { type: "string", enum: ["guest", "representative", "staff"] },
    receivedAt: { type: "string", format: "date-time" },
    invitationId: { type: "string", pattern: uuidPattern },
    noteRestricted: { type: "string", maxLength: 4000 },
    correctionOfResponseId: { type: "string", pattern: uuidPattern },
    correctionReason: { type: "string", minLength: 3, maxLength: 2000 },
  },
  additionalProperties: false,
} as const;

const guestInvitationRevokeBody = {
  type: "object", required: ["reasonCode"],
  properties: { reasonCode: { type: "string", minLength: 3, maxLength: 80, pattern: "^[a-z][a-z0-9_.-]*$" } },
  additionalProperties: false,
} as const;

const publicOfferDecisionParams = {
  type: "object", required: ["offerId"],
  properties: { offerId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const publicOfferDecisionHeaders = {
  type: "object", required: ["idempotency-key", "x-external-booking-token"],
  properties: {
    "idempotency-key": { type: "string", minLength: 8, maxLength: 200 },
    "x-external-booking-token": { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" },
  },
  additionalProperties: true,
} as const;
const bookingAmendmentAgreementContextBody={
  type:'object',additionalProperties:false,required:['fingerprint','locale','reviewedOriginalAndProposed'],
  properties:{fingerprint:{type:'string',pattern:'^[a-f0-9]{64}$'},locale:{type:'string',enum:['en','bs-BA']},reviewedOriginalAndProposed:{type:'boolean',const:true}},
} as const;
const publicOfferDecisionInput=(keys:readonly string[])=>async(request:FastifyRequest)=>{
  const body=request.body;
  if(body&&typeof body==='object'&&!Array.isArray(body)){
    if(Object.keys(body).some(key=>!keys.includes(key)))throw new ApiError(400,'VALIDATION_FAILED','Unsupported offer decision fields.');
    const context=(body as Record<string,unknown>).amendmentContext;
    for(const [key,value] of Object.entries(body))if(key!=='amendmentContext'&&typeof value!=='string')throw new ApiError(400,'VALIDATION_FAILED','Offer decision text must be a string.');
    if(context!==undefined){
      if(!context||typeof context!=='object'||Array.isArray(context))throw new ApiError(400,'VALIDATION_FAILED','An explicit amendment review is required.');
      const value=context as Record<string,unknown>;
      if(Object.keys(value).some(key=>!['fingerprint','locale','reviewedOriginalAndProposed'].includes(key))||typeof value.fingerprint!=='string'||typeof value.locale!=='string'||value.reviewedOriginalAndProposed!==true)throw new ApiError(400,'VALIDATION_FAILED','Unsupported amendment agreement context.');
    }
    const text=body as Record<string,unknown>;
    if(typeof text.reason==='string'&&text.reason.trim().length<3||typeof text.reasonCode==='string'&&text.reasonCode.trim().length<2||typeof text.acceptanceName==='string'&&!text.acceptanceName.trim())throw new ApiError(400,'VALIDATION_FAILED','Offer decision text must not be blank.');
  }
};
const bookingOfferAcceptanceBody = {
  type: "object",
  properties: {
    acceptanceName: { type: "string", minLength: 1, maxLength: 250 },
    acceptanceNote: { type: "string", maxLength: 1000 },
    amendmentContext:bookingAmendmentAgreementContextBody,
  },
  additionalProperties: false,
} as const;
const bookingOfferRejectionBody = {
  type: "object",
  required: ["reasonCode", "reason"],
  properties: {
    reasonCode: { type: "string", minLength: 2, maxLength: 100 },
    reason: { type: "string", minLength: 3, maxLength: 2000 },
    note: { type: "string", maxLength: 1000 },
    amendmentContext:bookingAmendmentAgreementContextBody,
  },
  additionalProperties: false,
} as const;
const bookingDraftParams = {
  type: "object",
  required: ["draftId"],
  properties: { draftId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const organizationInquiryParams = {
  type: "object",
  required: ["organizationId"],
  properties: { organizationId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const inquiryListQuery = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["received", "under_review", "converted", "declined", "withdrawn", "spam"] },
    assignedToMembershipId: { type: "string", pattern: uuidPattern },
    limit: { type: "integer", minimum: 1, maximum: 100, default: 25 },
    offset: { type: "integer", minimum: 0, maximum: 10000, default: 0 },
  },
  additionalProperties: false,
} as const;
const inquiryAssignmentBody = {
  type: "object",
  required: ["assignedToMembershipId"],
  properties: {
    assignedToMembershipId: { type: ["string", "null"], pattern: uuidPattern },
  },
  additionalProperties: false,
} as const;
const inquiryStatusBody = {
  type: "object",
  required: ["status", "reason"],
  properties: {
    status: { type: "string", enum: ["received", "under_review", "declined", "spam"] },
    reason: { type: "string", minLength: 3, maxLength: 1000 },
  },
  additionalProperties: false,
} as const;
const inquiryAnnotationBody = {
  type: "object",
  required: ["annotation"],
  properties: { annotation: { type: "string", minLength: 1, maxLength: 4000 } },
  additionalProperties: false,
} as const;
const bookingDraftAllocationAvailabilityPreviewBody = {
  type: "object",
  required: ["spaceLines", "resourceLines", "resourceStartsAt", "resourceEndsAt"],
  properties: {
    spaceLines: {
      type: "array", maxItems: 50,
      items: {
        type: "object",
        required: ["venueSpaceId", "startsAt", "endsAt", "blockKind"],
        properties: {
          venueSpaceId: { type: "string", pattern: uuidPattern },
          startsAt: { type: "string", format: "date-time" },
          endsAt: { type: "string", format: "date-time" },
          blockKind: { type: "string", enum: ["setup", "rehearsal", "event_use", "teardown", "buffer"] },
          requestedCapacity: { type: "integer", minimum: 1 },
        },
        additionalProperties: true,
      },
    },
    resourceLines: {
      type: "array", maxItems: 100,
      items: {
        type: "object",
        required: ["resourceTypeId", "requestedQuantity"],
        properties: {
          resourceTypeId: { type: "string", pattern: uuidPattern },
          requestedQuantity: { type: "number", exclusiveMinimum: 0, maximum: 999999999.999 },
        },
        additionalProperties: true,
      },
    },
    resourceStartsAt: { type: ["string", "null"], format: "date-time" },
    resourceEndsAt: { type: ["string", "null"], format: "date-time" },
  },
  additionalProperties: false,
} as const;

const bookingDraftRevisionBody = {
  type: "object",
  required: [
    "expectedRevisionNumber", "values", "requestedStart", "requestedEnd",
    "timezone", "spaceLines", "resourceLines", "changeReason",
  ],
  properties: {
    expectedRevisionNumber: { type: "integer", minimum: 0 },
    values: { type: "object", maxProperties: 100, additionalProperties: true },
    requestedStart: { type: ["string", "null"], format: "date-time" },
    requestedEnd: { type: ["string", "null"], format: "date-time" },
    timezone: { type: "string", minLength: 1, maxLength: 80 },
    spaceLines: {
      type: "array", maxItems: 50,
      items: {
        type: "object",
        required: ["venueSpaceId", "startsAt", "endsAt", "blockKind"],
        properties: {
          venueSpaceId: { type: "string", pattern: uuidPattern },
          startsAt: { type: "string", format: "date-time" },
          endsAt: { type: "string", format: "date-time" },
          blockKind: { type: "string", enum: ["setup", "rehearsal", "event_use", "teardown", "buffer"] },
          requestedCapacity: { type: "integer", minimum: 0 },
        },
        additionalProperties: false,
      },
    },
    resourceLines: {
      type: "array", maxItems: 100,
      items: {
        type: "object",
        required: ["resourceTypeId", "requestedQuantity"],
        properties: {
          resourceTypeId: { type: "string", pattern: uuidPattern },
          requestedQuantity: { type: "number", exclusiveMinimum: 0, maximum: 999999999.999 },
          values: { type: "object", maxProperties: 100, additionalProperties: true },
        },
        additionalProperties: false,
      },
    },
    changeReason: { type: "string", minLength: 3, maxLength: 2000 },
  },
  additionalProperties: false,
} as const;

const campaignDeliveryQuery = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["queued", "sending", "sent", "delivered", "failed", "bounced", "uncertain", "suppressed"] },
    limit: { type: "integer", minimum: 1, maximum: 100, default: 50 },
    offset: { type: "integer", minimum: 0, maximum: 10000, default: 0 },
  },
  additionalProperties: false,
} as const;
const resendWebhookActivateBody = {
  type: "object",
  required: ["endpointId", "signingSecret"],
  properties: {
    endpointId: { type: "string", pattern: uuidPattern },
    signingSecret: { type: "string", minLength: 24, maxLength: 512, pattern: "^whsec_[A-Za-z0-9+/]+={0,2}$" },
  },
  additionalProperties: false,
} as const;
const resendWebhookParams = {
  type: "object",
  required: ["endpointId"],
  properties: { endpointId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const deliveryReconciliationBody = {
  type: "object",
  required: ["resolution", "reason"],
  properties: {
    resolution: { type: "string", enum: ["confirmed_sent", "confirmed_not_sent", "confirmed_delivered", "confirmed_bounced"] },
    reason: { type: "string", minLength: 3, maxLength: 1000 },
  },
  additionalProperties: false,
} as const;
const deliveryRetryBody = {
  type: "object",
  required: ["reason"],
  properties: { reason: { type: "string", minLength: 3, maxLength: 1000 } },
  additionalProperties: false,
} as const;
const bookingParams = {
  type: "object", required: ["bookingId"],
  properties: { bookingId: { type: "string", pattern: uuidPattern } },
  additionalProperties: false,
} as const;
const emailDeliveryTestBody = {
  type: "object",
  required: ["recipient"],
  properties: { recipient: { type: "string", format: "email", maxLength: 320 } },
  additionalProperties: false,
} as const;
const emailDeliveryConfigBody = {
  type: "object",
  required: ["host", "port", "transportSecurity", "authMode", "senderEmail"],
  properties: {
    host: { type: "string", minLength: 1, maxLength: 253 },
    port: { type: "integer", minimum: 1, maximum: 65535 },
    transportSecurity: { type: "string", enum: ["starttls", "implicit_tls"] },
    authMode: { type: "string", enum: ["none", "password"] },
    senderEmail: { type: "string", format: "email", maxLength: 320 },
    senderName: { type: "string", maxLength: 200 },
    replyTo: { type: "string", format: "email", maxLength: 320 },
    connectionTimeoutMs: { type: "integer", minimum: 1000, maximum: 60000 },
    credentials: {
      type: "object",
      required: ["username", "password"],
      properties: {
        username: { type: "string", minLength: 1, maxLength: 320 },
        password: { type: "string", minLength: 1, maxLength: 4096 },
      },
      additionalProperties: false,
    },
    clearCredentials: { type: "boolean" },
  },
  additionalProperties: false,
} as const;
const reasonBody = {
  type: "object", required: ["reason"],
  properties: { reason: { type: "string", minLength: 3, maxLength: 2000 } },
  additionalProperties: false,
} as const;
const eventChangeBody = {
  type: "object",
  required: ["changeKind", "expectedEventRevision", "reasonCode"],
  properties: {
    changeKind: { type: "string", enum: ["cancel", "postpone", "reschedule"] },
    expectedEventRevision: { type: "integer", minimum: 1 },
    reasonCode: { type: "string", minLength: 2, maxLength: 100 },
    reasonInternal: { type: "string", maxLength: 4000 },
    publicMessage: { type: "string", maxLength: 4000 },
    replacementSchedule: {
      type: "object", required: ["startsAt", "endsAt", "timezone"],
      properties: {
        startsAt: { type: "string", format: "date-time" },
        endsAt: { type: "string", format: "date-time" },
        timezone: { type: "string", minLength: 1, maxLength: 100 },
        venueSummary: { type: "object", additionalProperties: true },
        materialChange: { type: "boolean" },
        reconfirmationPolicy: { type: "string", enum: ["none", "accepted_tentative", "all_active_invitees", "all_invited"] },
      },
      additionalProperties: false,
    },
  },
  additionalProperties: false,
} as const;
const eventExecutionBody = {
  type: "object", required: ["expectedEventRevision"],
  properties: {
    expectedEventRevision: { type: "integer", minimum: 1 },
    campaignAudience: { type: "string", enum: ["accepted_tentative", "all_active_invitees", "all_previously_invited", "custom"] },
    customParticipationIds: {
      type: "array", minItems: 1, uniqueItems: true,
      items: { type: "string", pattern: uuidPattern },
    },
    sendNotifications: { type: "boolean", default: true },
  },
  additionalProperties: false,
} as const;

function safeProblem(requestId: string, status: number, code: string, title: string): ApiProblem {
  return { type: "about:blank", title, status, code, requestId };
}
function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map((item) => stableJson(item)).join(",") + "]";
  const record = value as Record<string, unknown>;
  return "{" + Object.keys(record).sort().map((key) =>
    JSON.stringify(key) + ":" + stableJson(record[key])).join(",") + "}";
}
function requestHash(value: unknown, key?: Buffer): string {
  const canonical = stableJson(value);
  // Keyed hashing avoids a dictionary attack on low-entropy private reason text
  // stored only indirectly in the idempotency row.
  if (!key || key.length !== 32) return createHash("sha256").update(canonical).digest("hex");
  const idempotencyKey = createHmac("sha256", key)
    .update("eventor:idempotency-fingerprint:v1")
    .digest();
  return createHmac("sha256", idempotencyKey).update(canonical).digest("hex");
}
function publicInquiryFingerprint(key: Buffer | undefined, purpose: string, value: string): string {
  if (!key || key.length !== 32) {
    throw new ApiError(503, "PUBLIC_INQUIRY_SECURITY_NOT_CONFIGURED", "Public inquiry protection is not configured.");
  }
  return createHmac("sha256", key)
    .update(`eventor:public-booking-inquiry:${purpose}:v1\x00`, "utf8")
    .update(value, "utf8")
    .digest("hex");
}

function assertBoundedAnswerValues(value: unknown): void {
  let nodes = 0;
  const visit = (current: unknown, depth: number): void => {
    nodes += 1;
    if (nodes > 3000 || depth > 8) {
      throw new ApiError(422, "PUBLIC_FORM_ANSWERS_TOO_COMPLEX", "The submitted form answers are too complex.");
    }
    if (typeof current === "string") {
      if (current.length > 5000) {
        throw new ApiError(422, "PUBLIC_FORM_ANSWER_TOO_LONG", "A submitted form answer is too long.");
      }
      return;
    }
    if (Array.isArray(current)) {
      if (current.length > 250) {
        throw new ApiError(422, "PUBLIC_FORM_ANSWER_TOO_LARGE", "A submitted form answer contains too many items.");
      }
      for (const item of current) visit(item, depth + 1);
      return;
    }
    if (current !== null && typeof current === "object") {
      const entries = Object.entries(current as Record<string, unknown>);
      if (entries.length > 100) {
        throw new ApiError(422, "PUBLIC_FORM_ANSWER_TOO_LARGE", "A submitted form answer contains too many properties.");
      }
      for (const [key, item] of entries) {
        if (key.length > 100 || ["__proto__", "prototype", "constructor"].includes(key)) {
          throw new ApiError(422, "PUBLIC_FORM_ANSWER_KEY_INVALID", "A submitted form answer contains an unsupported field name.");
        }
        visit(item, depth + 1);
      }
    }
  };
  visit(value, 0);
  if (Buffer.byteLength(JSON.stringify(value), "utf8") > 32 * 1024) {
    throw new ApiError(413, "PUBLIC_FORM_ANSWERS_TOO_LARGE", "The submitted form answers exceed the allowed size.");
  }
}
function decryptInquiryCiphertext(
  value: unknown,
  key: Buffer | undefined,
  organizationId: string,
  contactKind: "email" | "phone" | "other",
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !key || key.length !== 32) {
    throw new ApiError(503, "INQUIRY_CONTACT_DECRYPTION_UNAVAILABLE", "Inquiry contact decryption is not configured.");
  }
  try {
    return decryptContactValue(Buffer.from(value, "base64"), key, { organizationId, contactKind });
  } catch {
    throw new ApiError(500, "INQUIRY_CONTACT_DECRYPTION_FAILED", "Stored inquiry contact data could not be decrypted.");
  }
}
function decryptInquiryListItem(value: unknown, key: Buffer | undefined, organizationId: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(500, "INQUIRY_PROJECTION_INVALID", "The inquiry projection is invalid.");
  }
  const record = value as Record<string, unknown>;
  const { requesterNameCiphertextBase64, ...safe } = record;
  return {
    ...safe,
    requesterName: decryptInquiryCiphertext(requesterNameCiphertextBase64, key, organizationId, "other"),
  };
}
function decryptInquiryDetail(value: unknown, key: Buffer | undefined, organizationId: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(500, "INQUIRY_PROJECTION_INVALID", "The inquiry projection is invalid.");
  }
  const record = value as Record<string, unknown>;
  const {
    requesterNameCiphertextBase64,
    requesterEmailCiphertextBase64,
    requesterPhoneCiphertextBase64,
    submittedValuesCiphertextBase64,
    ...safe
  } = record;
  const encryptedSubmission = decryptInquiryCiphertext(submittedValuesCiphertextBase64, key, organizationId, "other");
  let submittedValues: unknown;
  try {
    submittedValues = encryptedSubmission === null ? null : JSON.parse(encryptedSubmission);
  } catch {
    throw new ApiError(500, "INQUIRY_SUBMISSION_DECRYPTION_FAILED", "Stored inquiry answers could not be decoded.");
  }
  return {
    ...safe,
    requesterName: decryptInquiryCiphertext(requesterNameCiphertextBase64, key, organizationId, "other"),
    requesterEmail: decryptInquiryCiphertext(requesterEmailCiphertextBase64, key, organizationId, "email"),
    requesterPhone: decryptInquiryCiphertext(requesterPhoneCiphertextBase64, key, organizationId, "phone"),
    submittedValues,
  };
}

function decryptBookingDraftProjection(
  value: unknown,
  key: Buffer | undefined,
  organizationId: string,
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(500, "BOOKING_DRAFT_PROJECTION_INVALID", "The booking draft projection is invalid.");
  }
  const record = value as Record<string, unknown>;
  const currentRevision = record.currentRevision;
  if (currentRevision === null || currentRevision === undefined) {
    return { ...record, currentRevision: null };
  }
  if (typeof currentRevision !== "object" || Array.isArray(currentRevision)) {
    throw new ApiError(500, "BOOKING_DRAFT_PROJECTION_INVALID", "The current booking draft revision is invalid.");
  }
  const revision = currentRevision as Record<string, unknown>;
  const snapshot = revision.valuesSnapshot;
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    throw new ApiError(500, "BOOKING_DRAFT_SNAPSHOT_INVALID", "The booking draft snapshot is invalid.");
  }
  const envelope = snapshot as Record<string, unknown>;
  if (envelope.schemaVersion !== 1 || envelope.encryption !== "ECP1" ||
      envelope.contactKind !== "other" || typeof envelope.ciphertextBase64 !== "string") {
    throw new ApiError(500, "BOOKING_DRAFT_SNAPSHOT_UNSUPPORTED", "The booking draft snapshot format is unsupported.");
  }
  const encryptedValues = decryptInquiryCiphertext(
    envelope.ciphertextBase64, key, organizationId, "other",
  );
  let values: unknown;
  try {
    values = encryptedValues === null ? null : JSON.parse(encryptedValues);
  } catch {
    throw new ApiError(500, "BOOKING_DRAFT_SNAPSHOT_INVALID", "The encrypted booking draft values could not be decoded.");
  }
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    throw new ApiError(500, "BOOKING_DRAFT_SNAPSHOT_INVALID", "The decrypted booking draft values are not an object.");
  }
  const { valuesSnapshot: _valuesSnapshot, ...safeRevision } = revision;
  return {
    ...record,
    currentRevision: {
      ...safeRevision,
      values,
    },
  };
}

function decryptPrivateText(envelope: Buffer, key: Buffer | undefined): string {
  if (!key || key.length !== 32) {
    throw new ApiError(503, "PRIVATE_FIELD_ENCRYPTION_UNAVAILABLE", "Private invitation presentation decryption is not configured.");
  }
  if (!Buffer.isBuffer(envelope) || envelope.length <= 32 || envelope.subarray(0, 3).toString("ascii") !== "EV1") {
    throw new ApiError(500, "INVITATION_PRESENTATION_INVALID", "The encrypted invitation presentation is invalid.");
  }
  const nonceStart = 3;
  const tagStart = nonceStart + 12;
  const ciphertextStart = tagStart + 16;
  const encryptionKey = createHmac("sha256", key)
    .update("eventor:private-reason-encryption:v1")
    .digest();
  try {
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey, envelope.subarray(nonceStart, tagStart));
    decipher.setAuthTag(envelope.subarray(tagStart, ciphertextStart));
    return Buffer.concat([
      decipher.update(envelope.subarray(ciphertextStart)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new ApiError(500, "INVITATION_PRESENTATION_INVALID", "The encrypted invitation presentation could not be authenticated.");
  }
}

function encryptPrivateText(value: string, key: Buffer | undefined): Buffer {
  if (!key || key.length !== 32) {
    throw new ApiError(503, "PRIVATE_FIELD_ENCRYPTION_UNAVAILABLE", "Private event-reason encryption is not configured.");
  }
  const iv = randomBytes(12);
  const encryptionKey = createHmac("sha256", key)
    .update("eventor:private-reason-encryption:v1")
    .digest();
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  // Binary envelope: ASCII "EV1" + 12-byte nonce + 16-byte tag + ciphertext.
  return Buffer.concat([Buffer.from("EV1", "ascii"), iv, cipher.getAuthTag(), encrypted]);
}
function databaseError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof PublicFormAnswersError) {
    return new ApiError(422, "PUBLIC_FORM_ANSWERS_INVALID", "Submitted answers do not match the published booking form.");
  }
  if (error instanceof PublicFormSchemaError) {
    return new ApiError(500, "PUBLIC_FORM_SCHEMA_INVALID", "The published booking form schema is invalid.");
  }
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code ?? "") : "";
  switch (code) {
    case "P2691": return new ApiError(429,"ADMISSION_RATE_LIMITED","The reviewed gate validation budget is reached. Wait before scanning again; no arrival was recorded.");
    case "P2591": return new ApiError(409,"MERGE_ONGOING_REVIEW_STALE","Ongoing event references changed. Review the current profiles and events again.");
    case "P2621": return new ApiError(412,"MERGE_CLOSED_OVERLAP_REVIEW_STALE","The closed-event records changed. Review them again.");
    case "P2622": return new ApiError(409,"MERGE_CLOSED_OVERLAP_REQUEST_REUSED","This review already records different preservation choices.");
    case "P2641": return new ApiError(410,"EVENT_SETUP_EXPIRED","This saved setup expired. Start a new setup; existing events are unchanged.");
    case "P2642": return new ApiError(409,"EVENT_SETUP_CHANGED","This setup or review changed. Reload its current answers and review again.");
    case "P2643": return new ApiError(409,"EVENT_SETUP_REQUEST_REUSED","This setup already records different applied choices.");
    case "P2644": return new ApiError(409,"EVENT_SETUP_CODE_UNAVAILABLE","This event reference is already used. Choose another and review again.");
    case "P2671": return new ApiError(409,"EVENT_PLAN_CHANGED","This planning context changed. Reload and review it again.");
    case "P2672": return new ApiError(409,"EVENT_PLAN_COMMAND_REUSED","This planning command records different choices. Retry its original submission.");
    case "P2681": return new ApiError(409,"MANUAL_ALLOCATION_CHANGED","This allocation context changed. Reload, save and review it again.");
    case "P2781": return new ApiError(409,"READINESS_CHANGED","Refresh and review the current task, check and submission.");
    case "P2782": return new ApiError(409,"READINESS_HISTORY_UNAVAILABLE","This readiness history needs a supported correction.");
    case "P2791": return new ApiError(409,"EXTERNAL_COORDINATION_CHANGED","Refresh and review the current module and coordination record.");
    case "P2792": return new ApiError(409,"EXTERNAL_COORDINATION_HISTORY_UNAVAILABLE","This coordination history needs a supported correction.");
    case "P2811": return new ApiError(409,"OPERATIONAL_ISSUE_CHANGED","Refresh and review the current issue, assignment or severity label.");
    case "P2812": return new ApiError(409,"OPERATIONAL_ISSUE_SOURCE_CHANGED","Refresh the current source and review the proposal again.");
    case "P2813": return new ApiError(409,"OPERATIONAL_ISSUE_INCOMPLETE","The issue could not be recorded completely. Refresh before retrying.");
    case "P2841": return new ApiError(409,"HANDOVER_CHANGED","Review the current handover, source and participants.");
    case "P2842": return new ApiError(409,"HANDOVER_HISTORY_UNAVAILABLE","This handover history needs a supported correction.");
    case "P2843": return new ApiError(422,"HANDOVER_SOURCE_LIMIT","The complete handover source is too large. Existing handover history remains available.");
    case "P2851": return new ApiError(409,"CHECKLIST_TEMPLATE_CHANGED","Review the current template and target event before creating new tasks.");
    case "P2852": return new ApiError(409,"CHECKLIST_TEMPLATE_INCOMPLETE","The original template command could not be verified completely.");
    case "P2853": return new ApiError(422,"CHECKLIST_TEMPLATE_SOURCE_LIMIT","The complete target checklist exceeds the supported preparation limit.");
    case "P2854": return new ApiError(409,"CHECKLIST_TEMPLATE_SCHEDULE_UNRESOLVED","The postponed event has no resolved replacement date. Use its ordinary checklist or resolve the schedule first.");
    case "P2861": return new ApiError(409,"EVENT_SERIES_CHANGED","Review the current series and independent occurrence choices.");
    case "P2862": return new ApiError(409,"EVENT_SERIES_INCOMPLETE","The original series creation could not be verified completely.");
    case "P2863": return new ApiError(422,"EVENT_SERIES_LIMIT","The complete series source exceeds the supported limit.");
    case "P2864": return new ApiError(409,"EVENT_SERIES_TIMEZONE_CHANGED","The selected instant does not match the current local timezone. Review the calendar again.");
    case "P2801": return new ApiError(409,"PRODUCTION_APPROVAL_CHANGED","Review the current policy, exact plan and independent approval before publishing.");
    case "P2802": return new ApiError(409,"PRODUCTION_APPROVAL_HISTORY_UNAVAILABLE","This approval history needs a supported correction.");
    case "P2771": return new ApiError(409,"RESOURCE_PLAN_CHANGED","Refresh and review the current resource sources, coverage and quantities.");
    case "P2772": return new ApiError(409,"RESOURCE_PLAN_HISTORY_UNAVAILABLE","This resource plan needs a supported history correction.");
    case "P2761": return new ApiError(409,"STAFFING_CHANGED","Refresh and review the current staffing proposal, qualification and sources.");
    case "P2762": return new ApiError(409,"STAFFING_HISTORY_UNAVAILABLE","This staffing history needs a supported correction.");
    case "P2751": return new ApiError(409,"RUN_SHEET_CHANGED","Refresh and review the exact current run sheet and sources.");
    case "P2752": return new ApiError(409,"RUN_SHEET_HISTORY_UNAVAILABLE","This run sheet needs a supported history correction.");
    case "P2741": return new ApiError(409,"PRODUCTION_PLAN_CHANGED","Use a current feasible graph-aware draft and review the production plan again.");
    case "P2742": return new ApiError(409,"PRODUCTION_PLAN_HISTORY_UNAVAILABLE","This production plan needs a supported history correction.");
    case "P2731": return new ApiError(409,"TIMETABLE_CHANGED","The timetable or its sources changed. Review current facts or retry the original submission.");
    case "P2732": return new ApiError(409,"TIMETABLE_HISTORY_UNAVAILABLE","This timetable needs a supported history correction.");
    case "P2721": return new ApiError(409,"TASK_ACCESS_CHANGED","Task access changed. Review current facts again or retry the original submission.");
    case "P2722": return new ApiError(409,"TASK_ACCESS_HISTORY_UNAVAILABLE","This access source needs a supported history correction.");
    case "P2711": return new ApiError(409,"CHECKLIST_CHANGED","This task or command changed. Reload the current task or retry the original submission.");
    case "P2712": return new ApiError(409,"CHECKLIST_HISTORY_UNAVAILABLE","This task needs a supported history or a separate correction.");
    case "P2713": return new ApiError(409,"CHECKLIST_ACKNOWLEDGEMENT_REQUIRED","Acknowledge the current assignment before recording progress.");
    case "P2682": return new ApiError(409,"MANUAL_ALLOCATION_UNSUPPORTED","This plan needs a supported current internal source or a separate correction.");
    case "P2683": return new ApiError(409,"MANUAL_ALLOCATION_INVALID","Placements violate current capacity, eligibility, locks or required rules. Review the current diagnostics.");
    case "P2684": return new ApiError(409,"MANUAL_ALLOCATION_ACKNOWLEDGEMENT_REQUIRED","Acknowledge the exact reviewed unassigned guest list before publication.");
    case "P2661": return new ApiError(409,"VENUE_CAPACITY_CHANGED","This capacity or review changed. Reload it and review the current version.");
    case "P2662": return new ApiError(409,"VENUE_CAPACITY_COMMAND_REUSED","This capacity command already records different choices. Retry its original submission.");
    case "P2651": return new ApiError(409,"VENUE_LAYOUT_CHANGED","This layout or review changed. Reload it and review the current version.");
    case "P2652": return new ApiError(409,"VENUE_LAYOUT_COMMAND_REUSED","This venue command already records different choices. Retry its original submission.");
    case "P2653": return new ApiError(409,"VENUE_LAYOUT_FORMAT_CHANGED","This layout format or its native contents cannot be used here. Reload it before continuing.");
    case "P2631": return new ApiError(412,"MERGE_OPERATIONAL_OVERLAP_REVIEW_STALE","The operational records or prerequisites changed. Review them again.");
    case "P2632": return new ApiError(409,"MERGE_OPERATIONAL_OVERLAP_REQUEST_REUSED","This review already records different operational choices.");
    case "P2633": return new ApiError(409,"MERGE_OPERATIONAL_DEPENDENCY","Restore the dependent operational correction before this earlier profile merge.");
    case "P2592": return new ApiError(409,"MERGE_ONGOING_REQUEST_REUSED","This review already records different ongoing merge choices.");
    case "P2571": return new ApiError(409,"MERGE_RELATIONSHIP_RESTORATION_STALE","Current relationship or record state changed. Reload the restoration review.");
    case "P2572": return new ApiError(409,"MERGE_RELATIONSHIP_RESTORATION_REUSED","This merge already records different relationship restoration choices.");
    case "P2551": return new ApiError(409, "MERGE_LABEL_RESTORATION_STALE", "Current label assignments changed. Reload the restoration review.");
    case "P2552": return new ApiError(409, "MERGE_LABEL_RESTORATION_REUSED", "This merge already records different restoration choices.");
    case "P2541": return new ApiError(409, "GUEST_IMPORT_CATEGORY_CHANGED", "A reviewed category changed. Prepare a new import preview.");
    case "P2542": return new ApiError(409, "GUEST_IMPORT_EXISTING_CATEGORY_REVIEW_REQUIRED", "Edit an existing roster category separately before importing this row.");
    case "P2543": return new ApiError(409, "GUEST_IMPORT_CATEGORY_SNAPSHOT_INVALID", "The category import review is unavailable. Prepare a new preview.");
    case "P2531": return new ApiError(409, "OPERATIONAL_ROLE_REVIEW_CHANGED", "The assignment changed. Review its current choices again.");
    case "P2532": return new ApiError(409, "OPERATIONAL_ROLE_REQUEST_REUSED", "This request key already records different operational role choices.");
    case "P2533": return new ApiError(409, "OPERATIONAL_ROLE_EXPIRY_CEILING", "The requested expiry exceeds your current delegation authority.");
    case "P2534": return new ApiError(409, "OPERATIONAL_ROLE_DEFINITION_CHANGED", "This operational role no longer matches its recorded definition.");
    case "P2535": return new ApiError(409, "OPERATIONAL_ROLE_STATE_CHANGED", "The operational role or assignment changed. Refresh its current state.");
    case "P2521": return new ApiError(409, "EVENT_COPY_SOURCE_CHANGED", "The source event changed. Review its current outline before copying.");
    case "P2522": return new ApiError(409, "EVENT_COPY_REQUEST_REUSED", "This event copy request key already records different choices.");
    case "P2523": return new ApiError(409, "EVENT_COPY_OUTLINE_UNSUPPORTED", "A selected session outline needs separate correction before it can be copied.");
    case "P2524": return new ApiError(409, "EVENT_COPY_PROGRAM_LIMIT", "This source program exceeds the supported duplication review limit.");
    case "P2511": return new ApiError(409, "MATCHING_CONTACT_CONSENT_REVIEW_REQUIRED", "Matching contact consent requires a separate group review. Withdrawal remains available.");
    case "P2512": return new ApiError(409, "MATCHING_CONTACT_RETENTION_REQUIRED", "Review and explicitly retain both matching contact records before merging.");
    case "P2501": return new ApiError(412, "STAFF_INVITATION_REVIEW_STALE", "The staff invitation changed. Review it again before accepting.");
    case "P1921": return new ApiError(409, "MERGE_RELATIONSHIPS_CHANGED", "Transferred Registry relationships changed. Investigate them before restoring the profile.");
    case "P1911": return new ApiError(409, "MERGE_LABELS_CHANGED", "Transferred Registry labels changed or were removed. Investigate their assignments before restoring the profile.");
    case "P1841": return new ApiError(412, "MERGE_RESTORATION_REVIEW_STALE", "The merge or its records changed. Reload the restoration review before applying your choices.");
    case "P1831": return new ApiError(409, "MERGE_REFERENCES_CHANGED", "A transferred source reference changed or was removed. Review its correction before restoring the source profile.");
    case "P1821": return new ApiError(409, "MERGE_CONTACTS_CHANGED", "A transferred contact changed. Review its correction before restoring the source profile.");
    case "P1771": return new ApiError(409, "LAST_ORGANIZATION_ADMIN", "Keep another active organization administrator before suspending access.");
    case "42501": return new ApiError(403, "FORBIDDEN", "You are not permitted to perform this operation.");
    case "P0002": return new ApiError(404, "NOT_FOUND", "The requested resource was not found.");
    case "40001": return new ApiError(412, "STALE_REVISION", "The resource changed. Refresh it and try again.");
    case "22023":
    case "23514":
    case "23503": return new ApiError(422, "DOMAIN_VALIDATION_FAILED", "The request conflicts with domain validation rules.");
    case "23505":
    case "55000":
    case "23P01": return new ApiError(409, "STATE_CONFLICT", "The operation is not valid in the resource's current state.");
    case "08000":
    case "08003":
    case "08006": return new ApiError(503, "DATABASE_UNAVAILABLE", "The service is temporarily unavailable.");
    default: return new ApiError(500, "INTERNAL_ERROR", "An unexpected error occurred.");
  }
}
async function assertEventManagePermission(
  client: PoolClient,
  principal: StaffPrincipal,
  eventId?: string,
): Promise<void> {
  await client.query(
    "SELECT eogp.assert_staff_event_replay_permission($1::uuid,$2::uuid,$3::uuid,'event.manage')",
    [principal.organizationId, eventId ?? null, principal.membershipId],
  );
}

function parseStoredBody(value: Record<string, unknown> | string): Record<string, unknown> {
  return typeof value === "string" ? JSON.parse(value) as Record<string, unknown> : value;
}

async function runIdempotentCommand(
  dependencies: ApiDependencies,
  principal: StaffPrincipal,
  operationId: string,
  idempotencyKey: string,
  requestBody: unknown,
  command: Command,
  authorizeReplay: (client: PoolClient) => Promise<void>,
  responseStatus = 201,
  authorizeCommit?: (client: PoolClient) => Promise<void>,
): Promise<CommandResponse> {
  const client = await dependencies.pool.connect();
  const hash = requestHash(requestBody, dependencies.privateFieldEncryptionKey);
  try {
    await client.query("BEGIN");
    // The tenant comes only from the trusted session principal, never request data.
    await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

    await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
    await client.query(
      "DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id=$3 AND idempotency_key=$4 AND expires_at<=clock_timestamp()",
      [principal.organizationId, principal.membershipId, operationId, idempotencyKey],
    );
    const existing = await client.query<IdempotencyRow>(
      "SELECT request_sha256,response_status,response_body FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id=$3 AND idempotency_key=$4 FOR UPDATE",
      [principal.organizationId, principal.membershipId, operationId, idempotencyKey],
    );
    if (existing.rows.length > 0) {
      const row = existing.rows[0]!;
      if (row.request_sha256 !== hash) {
        throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used with a different request.");
      }
      if (row.response_status === null || row.response_body === null) {
        throw new ApiError(409, "REQUEST_IN_PROGRESS", "A request with this idempotency key is still being processed.");
      }
      if (authorizeReplay) await authorizeReplay(client);
      await client.query("COMMIT");
      return { status: row.response_status, body: parseStoredBody(row.response_body) };
    }

    const inserted = await client.query<IdRow>(
      "INSERT INTO eogp.idempotency_records (organization_id,principal_kind,principal_id,operation_id,idempotency_key,request_sha256,expires_at) VALUES ($1,'membership',$2,$3,$4,$5,clock_timestamp()+interval '24 hours') ON CONFLICT (organization_id,principal_kind,principal_id,operation_id,idempotency_key) DO NOTHING RETURNING id",
      [principal.organizationId, principal.membershipId, operationId, idempotencyKey, hash],
    );
    if (inserted.rows.length === 0) {
      const concurrent = await client.query<IdempotencyRow>(
        "SELECT request_sha256,response_status,response_body FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id=$3 AND idempotency_key=$4 FOR UPDATE",
        [principal.organizationId, principal.membershipId, operationId, idempotencyKey],
      );
      const row = concurrent.rows[0];
      if (!row || row.request_sha256 !== hash) {
        throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "The idempotency key is already in use.");
      }
      if (row.response_status === null || row.response_body === null) {
        throw new ApiError(409, "REQUEST_IN_PROGRESS", "The request is still being processed.");
      }
      if (authorizeReplay) await authorizeReplay(client);
      await client.query("COMMIT");
      return { status: row.response_status, body: parseStoredBody(row.response_body) };
    }

    const data = await command(client);
    const responseBody = { data };
    await client.query(
      "UPDATE eogp.idempotency_records SET response_status=$6,response_body=$7::jsonb WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id=$3 AND idempotency_key=$4 AND request_sha256=$5",
      [principal.organizationId, principal.membershipId, operationId, idempotencyKey, hash, responseStatus, JSON.stringify(responseBody)],
    );
    if (authorizeCommit) await authorizeCommit(client);
    await client.query("COMMIT");
    return { status: responseStatus, body: responseBody };
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { /* preserve the command error */ }
    throw databaseError(error);
  } finally {
    client.release();
  }
}

function principalIsValid(principal: StaffPrincipal | null): principal is StaffPrincipal {
  return Boolean(principal &&
    isUuid(principal.userId) &&
    isUuid(principal.organizationId) &&
    isUuid(principal.membershipId));
}

export function buildApi(dependencies: ApiDependencies): FastifyInstance {
  const server = Fastify({
    logger: {
      redact: [
        "req.headers.cookie",
        "req.headers.authorization",
        'req.headers["x-csrf-token"]',
        'req.headers["x-external-booking-token"]',
        'req.headers["x-external-booking-action-token"]',
        'req.headers["x-guest-invitation-token"]',
        'req.headers["svix-signature"]',
        'res.headers["set-cookie"]',
      ],
    },
    bodyLimit: 64 * 1024,
    trustProxy: dependencies.trustedProxyAddresses?.length
      ? [...dependencies.trustedProxyAddresses]
      : false,
  });
  server.decorateRequest("staffPrincipal", null);
  server.decorateRequest("rawJsonBody", null);
  server.removeContentTypeParser("application/json");
  server.addContentTypeParser("application/json", { parseAs: "string" }, (request, body, done) => {
    const rawBody = typeof body === "string" ? body : body.toString("utf8");
    request.rawJsonBody = rawBody;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody) as unknown;
    } catch {
      done(new ApiError(400, "INVALID_REQUEST", "The request body must contain valid JSON."));
      return;
    }
    done(null, parsed);
  });

  // Login is the only unauthenticated staff route and still requires an exact
  // allow-listed Origin. All other routes derive identity from the opaque DB
  // session cookie; state-changing requests additionally require CSRF validation.
  server.addHook("onRequest", async (request, reply) => {
    const pathname = request.url.split("?", 1)[0] ?? request.url;
    const publicBookingFormRead = request.method === "GET" &&
      /^\/public\/organizations\/[^/]+\/booking-forms\/[^/]+$/.test(pathname);
    const publicBookingInquiryWrite = request.method === "POST" &&
      /^\/public\/organizations\/[^/]+\/booking-inquiries$/.test(pathname);
    const publicOfferDecision = request.method === "POST" &&
      /^\/booking-offers\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\/(accept|reject)$/.test(pathname);
    const publicOfferView = request.method === "GET" &&
      /^\/public\/booking-offers\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(pathname);
    const publicGuestInvitation = (
      request.method === "GET" &&
      (pathname === "/guest/invitation/me" || pathname === "/guest/invitation/me/rsvp-history")
    ) || (
      request.method === "POST" &&
      (pathname === "/guest/invitation/resolve" || pathname === "/guest/invitation/me/rsvp")
    );
    const publicExternalBookingAction = (
      request.method === "POST" &&
      (pathname === "/external/booking-actions/resolve"
        || pathname === "/external/booking-actions/cancellation-requests")
    ) || (
      request.method === "GET" &&
      /^\/external\/booking-actions\/cancellation-requests\/[0-9a-f-]{36}$/i.test(pathname)
    );
    const publicStaffEnrollment = request.method === 'POST' && (pathname === '/public/staff-enrollments/review' || pathname === '/public/staff-enrollments/register');
    if (publicStaffEnrollment || publicBookingFormRead || publicBookingInquiryWrite || publicOfferDecision || publicOfferView || publicGuestInvitation || publicExternalBookingAction) {
      // Public intake and purpose-bound offer decisions authenticate through their own capability.
      request.staffPrincipal = null;
      return;
    }
    if (request.method === "POST" &&
        pathname.startsWith("/webhooks/resend/") &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(pathname.slice("/webhooks/resend/".length))) {
      // Provider callbacks authenticate with a signed Svix payload, not a staff session.
      return;
    }
    if (request.method === "POST" && pathname === "/auth/session") {
      if (!dependencies.verifyLoginOrigin || !dependencies.verifyLoginOrigin(request)) {
        return reply.code(403).send(safeProblem(request.id, 403, "ORIGIN_REJECTED", "The request origin could not be verified."));
      }
      request.staffPrincipal = null;
      return;
    }

    const principal = await dependencies.authenticateStaff(request);
    if (!principalIsValid(principal)) {
      return reply.code(401).send(safeProblem(request.id, 401, "UNAUTHENTICATED", "Authentication is required."));
    }
    request.staffPrincipal = principal;

    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) {
      const validOrigin = await dependencies.verifyMutationOrigin(request, principal);
      if (!validOrigin) {
        return reply.code(403).send(safeProblem(request.id, 403, "CSRF_ORIGIN_REJECTED", "The request origin or CSRF token could not be verified."));
      }
    }
  });

  server.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError || error instanceof SessionAuthError) {
      return reply.code(error.status).send(safeProblem(request.id, error.status, error.code, error.message));
    }
    if (typeof error === "object" && error !== null && "validation" in error && Boolean((error as { validation?: unknown }).validation)) {
      return reply.code(400).send(safeProblem(request.id, 400, "INVALID_REQUEST", "The request does not match the API contract."));
    }
    if (typeof error === "object" && error !== null && "code" in error && error.code === "FST_ERR_CTP_BODY_TOO_LARGE") {
      return reply.code(413).send(safeProblem(request.id, 413, "PAYLOAD_TOO_LARGE", "The request body exceeds the permitted size."));
    }
    request.log.error({ err: error }, "Unhandled API error");
    return reply.code(500).send(safeProblem(request.id, 500, "INTERNAL_ERROR", "An unexpected error occurred."));
  });

  const authorizeBookingInquiryReplay = async (
    client: PoolClient,
    principal: StaffPrincipal,
    inquiryId: string,
    capability: "canConvert" | "canAssign" | "canManage" | "canAnnotate",
  ): Promise<void> => {
    // Resolve the specific inquiry first so a replay cannot use organization-
    // level capability flags to bypass its current tenant/resource visibility.
    await client.query<ResultRow>(
      "SELECT eogp.get_booking_inquiry($1::uuid,$2::uuid,$3::uuid) AS result",
      [principal.organizationId, inquiryId, principal.membershipId],
    );
    const result = await client.query<ResultRow>(
      "SELECT eogp.get_booking_inquiry_capabilities($1::uuid,$2::uuid) AS result",
      [principal.organizationId, principal.membershipId],
    );
    const capabilities = result.rows[0]?.result as Record<string, unknown> | undefined;
    if (capabilities?.[capability] !== true) {
      throw new ApiError(403, "FORBIDDEN", "You are not permitted to access this booking inquiry operation.");
    }
  };

  const authorizeBookingCommercialReplay = async (
    client: PoolClient,
    principal: StaffPrincipal,
    permissionCode: "booking.approve" | "booking.manage" | "booking.confirm",
  ): Promise<void> => {
    await client.query(
      "SELECT eogp.assert_staff_event_replay_permission($1::uuid,NULL::uuid,$2::uuid,$3::text)",
      [principal.organizationId, principal.membershipId, permissionCode],
    );
  };

  const authorizeBookingCancellationReplay = async (
    client: PoolClient,
    principal: StaffPrincipal,
    bookingId: string,
    permissionCode: "booking.manage" | "booking.cancellation.request" | "booking.cancellation.review" | "booking.cancellation.approve" | "booking.cancellation.execute" | "booking.cancellation.override",
  ): Promise<void> => {
    await client.query(
      "SELECT eogp.assert_staff_booking_replay_permission($1::uuid,$2::uuid,$3::uuid,$4::text)",
      [principal.organizationId, bookingId, principal.membershipId, permissionCode],
    );
  };

  const authorizeNotificationCampaignSendReplay = async (
    client: PoolClient,
    principal: StaffPrincipal,
    campaignId: string,
  ): Promise<void> => {
    const campaign = await client.query<{ event_id: string }>(
      "SELECT event_id FROM eogp.event_notification_campaigns WHERE organization_id=$1 AND id=$2",
      [principal.organizationId, campaignId],
    );
    const eventId = campaign.rows[0]?.event_id;
    if (!eventId) throw new ApiError(404, "NOT_FOUND", "The notification campaign was not found.");
    await authorizeEventCommandReplay(client, principal, eventId, "event.notifications.send");
  };

  const authorizeEventCommandReplay = async (
    client: PoolClient,
    principal: StaffPrincipal,
    eventId: string,
    permissionCode: string,
  ): Promise<void> => {
    await client.query(
      "SELECT eogp.assert_staff_event_replay_permission($1::uuid,$2::uuid,$3::uuid,$4::text)",
      [principal.organizationId, eventId, principal.membershipId, permissionCode],
    );
  };

  const authorizeEventChangeRequestReplay = async (
    client: PoolClient,
    principal: StaffPrincipal,
    requestId: string,
    action: "approve" | "execute",
  ): Promise<void> => {
    const result = await client.query<{ event_id: string; change_kind: string }>(
      "SELECT event_id,change_kind FROM eogp.event_change_requests WHERE organization_id=$1 AND id=$2 FOR SHARE",
      [principal.organizationId, requestId],
    );
    const request = result.rows[0];
    if (!request) throw new ApiError(404, "NOT_FOUND", "The event change request was not found.");
    const permissionCode = request.change_kind === "cancel"
      ? action === "approve" ? "event.cancellation.approve" : "event.cancellation.execute"
      : "event.postponement.manage";
    await authorizeEventCommandReplay(client, principal, request.event_id, permissionCode);
  };

  const authorizeNotificationDeliveryReplay = async (
    client: PoolClient,
    principal: StaffPrincipal,
    attemptId: string,
    retry: boolean,
  ): Promise<void> => {
    const result = await client.query<{ event_id: string }>(
      `SELECT campaign.event_id
         FROM eogp.event_notification_delivery_attempts attempt
         JOIN eogp.event_notification_campaigns campaign
           ON campaign.organization_id=attempt.organization_id
          AND campaign.id=attempt.campaign_id
        WHERE attempt.organization_id=$1 AND attempt.id=$2
        FOR SHARE OF campaign`,
      [principal.organizationId, attemptId],
    );
    const eventId = result.rows[0]?.event_id;
    if (!eventId) throw new ApiError(404, "NOT_FOUND", "The notification delivery attempt was not found.");
    await authorizeEventCommandReplay(
      client, principal, eventId, "event.notifications.delivery.manage",
    );
    if (retry) {
      await authorizeEventCommandReplay(client, principal, eventId, "event.notifications.send");
    }
  };

  const authorizeBookingReservationReleaseReplay = async (
    client: PoolClient,
    principal: StaffPrincipal,
    bookingId: string,
  ): Promise<void> => {
    const booking = await client.query(
      "SELECT 1 FROM eogp.booking_records WHERE organization_id=$1 AND id=$2 FOR SHARE",
      [principal.organizationId, bookingId],
    );
    if (booking.rows.length === 0) throw new ApiError(404, "NOT_FOUND", "The booking was not found.");
    await authorizeBookingCancellationReplay(client, principal, bookingId, "booking.cancellation.execute");
  };

  const authorizeOrganizationDeliveryManageReplay = async (
    client: PoolClient,
    principal: StaffPrincipal,
  ): Promise<void> => {
    await client.query(
      "SELECT eogp.assert_staff_event_replay_permission($1::uuid,NULL::uuid,$2::uuid,'organization.delivery.manage')",
      [principal.organizationId, principal.membershipId],
    );
  };

  const withCommand = async (
    request: FastifyRequest,
    reply: FastifyReply,
    operationId: string,
    body: unknown,
    command: Command,
    authorizeReplay: (client: PoolClient) => Promise<void>,
    responseStatus = 201,
    authorizeCommit?: (client: PoolClient) => Promise<void>,
  ) => {
    const principal = request.staffPrincipal;
    if (!principal) throw new ApiError(401, "UNAUTHENTICATED", "Authentication is required.");
    const key = request.headers["idempotency-key"];
    if (typeof key !== "string" || key.length < 8 || key.length > 200) {
      throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key header is required.");
    }
    const response = await runIdempotentCommand(dependencies, principal, operationId, key, body, command, authorizeReplay, responseStatus, authorizeCommit);
    return reply.code(response.status).send(response.body);
  };

  server.get<{
    Params: { organizationSlug: string; formCode: string };
  }>(
    "/public/organizations/:organizationSlug/booking-forms/:formCode",
    { schema: { params: publicBookingFormParams } },
    async (request, reply) => {
      const client = await dependencies.pool.connect();
      try {
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_published_public_booking_form($1::text,$2::text) AS result",
          [request.params.organizationSlug, request.params.formCode],
        );
        const data = result.rows[0]?.result;
        if (!data || typeof data !== "object" || Array.isArray(data)) {
          return reply.code(404).send(
            safeProblem(request.id, 404, "PUBLIC_BOOKING_FORM_NOT_FOUND", "The requested booking form is not available."),
          );
        }
        return reply
          .header("cache-control", "public, max-age=60")
          .code(200)
          .send({ data });
      } catch (error) {
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{
    Params: { organizationSlug: string };
    Body: PublicBookingInquiryBody;
  }>(
    "/public/organizations/:organizationSlug/booking-inquiries",
    {
      bodyLimit: 64 * 1024,
      schema: {
        params: publicBookingInquiryParams,
        headers: publicBookingInquiryHeaders,
        body: publicBookingInquiryBody,
      },
    },
    async (request, reply) => {
      const idempotencyKey = request.headers["idempotency-key"];
      if (typeof idempotencyKey !== "string" || idempotencyKey.length < 8 || idempotencyKey.length > 200) {
        throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key header is required.");
      }
      const contactKey = dependencies.contactEncryptionKey;
      const fingerprintKey = dependencies.publicInquiryFingerprintKey;
      if (!contactKey || contactKey.length !== 32 || !fingerprintKey || fingerprintKey.length !== 32) {
        throw new ApiError(503, "PUBLIC_INQUIRY_SECURITY_NOT_CONFIGURED", "Public inquiry protection is not configured.");
      }

      const body = request.body;
      assertBoundedAnswerValues(body.answers);
      if (body.attachmentReferences && body.attachmentReferences.length > 0) {
        throw new ApiError(422, "PUBLIC_INQUIRY_ATTACHMENTS_UNAVAILABLE", "Attachments are not supported by this public form yet.");
      }

      const requesterName = body.requester.displayName.trim();
      if (!requesterName) {
        throw new ApiError(400, "REQUESTER_NAME_REQUIRED", "A requester name is required.");
      }
      const requesterEmail = body.requester.email?.trim() || null;
      const requesterPhone = body.requester.phone?.trim() || null;
      const requestedStart = body.requested.startAt ? new Date(body.requested.startAt) : null;
      const requestedEnd = body.requested.endAt ? new Date(body.requested.endAt) : null;
      if ((requestedStart && Number.isNaN(requestedStart.getTime())) ||
          (requestedEnd && Number.isNaN(requestedEnd.getTime())) ||
          (requestedStart && requestedEnd && requestedEnd <= requestedStart)) {
        throw new ApiError(422, "REQUESTED_TIME_INVALID", "The requested end must be later than the requested start.");
      }

      const client = await dependencies.pool.connect();
      try {
        const formResult = await client.query<ResultRow>(
          "SELECT eogp.get_public_booking_form_revision($1::text,$2::text,$3::uuid) AS result",
          [request.params.organizationSlug, body.formCode, body.formRevisionId],
        );
        const form = formResult.rows[0]?.result;
        if (!form || typeof form !== "object" || Array.isArray(form)) {
          const latestFormResult = await client.query<ResultRow>(
            "SELECT eogp.get_published_public_booking_form($1::text,$2::text) AS result",
            [request.params.organizationSlug, body.formCode],
          );
          const latestForm = latestFormResult.rows[0]?.result;
          if (latestForm && typeof latestForm === "object" && !Array.isArray(latestForm)) {
            return reply.code(409).send(
              safeProblem(request.id, 409, "PUBLIC_FORM_REVISION_UNAVAILABLE", "The published form changed or is no longer available. Reload it and try again."),
            );
          }
          return reply.code(404).send(
            safeProblem(request.id, 404, "PUBLIC_BOOKING_FORM_NOT_FOUND", "The requested booking form is not available."),
          );
        }
        const formProjection = form as Record<string, unknown>;
        const organizationId = formProjection.organizationId;
        const defaultTimezone = formProjection.defaultTimezone;
        if (typeof organizationId !== "string" || typeof defaultTimezone !== "string" ||
            typeof formProjection.formRevisionId !== "string" ||
            formProjection.formRevisionId.toLowerCase() !== body.formRevisionId.toLowerCase()) {
          throw new ApiError(500, "PUBLIC_BOOKING_FORM_INVALID", "The published booking form could not be loaded.");
        }
        validatePublicFormAnswers(formProjection.fieldSchema, body.answers);

        const submittedValues = {
          requested: {
            startAt: requestedStart?.toISOString() ?? null,
            endAt: requestedEnd?.toISOString() ?? null,
            timezone: body.requested.timezone?.trim() || defaultTimezone,
            spaceCodes: body.requested.spaceCodes ?? [],
          },
          answers: body.answers,
        };
        const submittedValuesCiphertext = encryptContactValue(
          JSON.stringify(submittedValues),
          contactKey,
          { organizationId, contactKind: "other" },
        );
        const requesterNameCiphertext = encryptContactValue(
          requesterName,
          contactKey,
          { organizationId, contactKind: "other" },
        );
        const emailHash = requesterEmail
          ? publicInquiryFingerprint(contactKey, "requester-email", requesterEmail.toLowerCase())
          : null;
        const emailCiphertext = requesterEmail
          ? encryptContactValue(requesterEmail, contactKey, { organizationId, contactKind: "email" })
          : null;
        const phoneHash = requesterPhone
          ? publicInquiryFingerprint(contactKey, "requester-phone", requesterPhone)
          : null;
        const phoneCiphertext = requesterPhone
          ? encryptContactValue(requesterPhone, contactKey, { organizationId, contactKind: "phone" })
          : null;
        const sourceFingerprint = publicInquiryFingerprint(
          fingerprintKey,
          "source",
          request.ip || request.socket.remoteAddress || "unknown",
        );
        const keyFingerprint = publicInquiryFingerprint(fingerprintKey, "idempotency-key", idempotencyKey);
        const payloadFingerprint = publicInquiryFingerprint(
          fingerprintKey,
          "request",
          stableJson({ organizationSlug: request.params.organizationSlug, body }),
        );
        const submitted = await client.query<ResultRow>(
          "SELECT eogp.submit_public_booking_inquiry_with_locale($1::text,$2::text,$3::uuid,$4::text,$5::text,$6::text,$7::bytea,$8::bytea,$9::text,$10::bytea,$11::text,$12::bytea,$13::timestamptz,$14::timestamptz,$15::text,$16::text) AS result",
          [
            request.params.organizationSlug,
            body.formCode,
            body.formRevisionId,
            sourceFingerprint,
            keyFingerprint,
            payloadFingerprint,
            submittedValuesCiphertext,
            requesterNameCiphertext,
            emailHash,
            emailCiphertext,
            phoneHash,
            phoneCiphertext,
            requestedStart,
            requestedEnd,
            submittedValues.requested.timezone,
            body.customerLocale ?? null,
          ],
        );
        const result = submitted.rows[0]?.result;
        if (!result || typeof result !== "object" || Array.isArray(result)) {
          throw new ApiError(500, "PUBLIC_INQUIRY_SUBMISSION_FAILED", "The inquiry could not be submitted.");
        }
        const outcome = result as Record<string, unknown>;
        if (outcome.rateLimited === true) {
          const retryAfter = Math.max(1, Math.min(3600, Number(outcome.retryAfterSeconds) || 3600));
          return reply
            .header("cache-control", "no-store")
            .header("retry-after", String(retryAfter))
            .code(429)
            .send(safeProblem(request.id, 429, "PUBLIC_INQUIRY_RATE_LIMITED", "Too many inquiries were submitted. Please try again later."));
        }
        if (outcome.idempotencyConflict === true) {
          return reply.code(409).send(
            safeProblem(request.id, 409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used with a different request."),
          );
        }
        if (outcome.formUnavailable === true) {
          return reply.code(409).send(
            safeProblem(request.id, 409, "PUBLIC_FORM_REVISION_UNAVAILABLE", "The published form changed or is no longer available. Reload it and try again."),
          );
        }
        if (typeof outcome.inquiryId !== "string" || typeof outcome.publicReference !== "string") {
          throw new ApiError(500, "PUBLIC_INQUIRY_SUBMISSION_FAILED", "The inquiry could not be submitted.");
        }
        return reply
          .header("cache-control", "no-store")
          .code(201)
          .send({
            data: {
              inquiryId: outcome.inquiryId,
              publicReference: outcome.publicReference,
              status: outcome.status,
              replayed: outcome.replayed === true,
            },
          });
      } catch (error) {
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{ Body: SessionCreateBody }>(
    "/auth/session",
    {
      schema: {
        body: {
          type: "object",
          required: ["email", "password"],
          properties: {
            email: { type: "string", format: "email", maxLength: 320 },
            password: { type: "string", minLength: 12, maxLength: 1024 },
            organizationSlug: { type: "string", minLength: 2, maxLength: 80 },
            organizationId: { type: "string", pattern: uuidPattern },
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      if (!dependencies.createStaffSession) {
        throw new ApiError(503, "AUTHENTICATION_NOT_CONFIGURED", "Staff authentication is not configured.");
      }
      const created = await dependencies.createStaffSession(request, request.body);
      if ("organizationSelectionRequired" in created) return reply.header("cache-control","no-store, private").send({data:created});
      const maxAge = Math.max(1, Math.floor((created.expiresAt.getTime() - Date.now()) / 1000));
      reply.header("set-cookie", [
        `${STAFF_SESSION_COOKIE}=${encodeURIComponent(created.sessionToken)}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Strict`,
        `${STAFF_CSRF_COOKIE}=${encodeURIComponent(created.csrfToken)}; Path=/; Max-Age=${maxAge}; Secure; SameSite=Strict`,
      ]);
      return reply.code(200).send({
        data: {
          userId: created.principal.userId,
          organizationId: created.principal.organizationId,
          membershipId: created.principal.membershipId,
          csrfToken: created.csrfToken,
          expiresAt: created.expiresAt.toISOString(),
        },
      });
    },
  );

  server.post<{Body:{organizationId:string}}>("/auth/session/organization",{schema:{body:{type:"object",additionalProperties:false,required:["organizationId"],properties:{organizationId:{type:"string",pattern:uuidPattern}}}}},async(request,reply)=>{
    if(!dependencies.switchStaffOrganization) throw new ApiError(503,"AUTHENTICATION_NOT_CONFIGURED","Workspace switching is unavailable.");
    const created=await dependencies.switchStaffOrganization(request,request.staffPrincipal!,request.body.organizationId);
    const maxAge=Math.max(1,Math.floor((created.expiresAt.getTime()-Date.now())/1000));
    reply.header("set-cookie",[
      `${STAFF_SESSION_COOKIE}=${encodeURIComponent(created.sessionToken)}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Strict`,
      `${STAFF_CSRF_COOKIE}=${encodeURIComponent(created.csrfToken)}; Path=/; Max-Age=${maxAge}; Secure; SameSite=Strict`,
    ]);
    return reply.header("cache-control","no-store, private").send({data:{organizationId:created.principal.organizationId}});
  });

  server.delete("/auth/session", async (request, reply) => {
    const principal = request.staffPrincipal!;
    if (!dependencies.revokeStaffSession) {
      throw new ApiError(503, "AUTHENTICATION_NOT_CONFIGURED", "Staff session revocation is not configured.");
    }
    await dependencies.revokeStaffSession(principal);
    reply.header("set-cookie", clearStaffSessionCookies());
    return reply.code(204).send();
  });

  server.get("/me", async (request, reply) => {
    const principal = request.staffPrincipal!;
    const data = dependencies.getCurrentPrincipal
      ? await dependencies.getCurrentPrincipal(principal)
      : {
          userId: principal.userId,
          organizationId: principal.organizationId,
          membershipId: principal.membershipId,
        };
    return reply.code(200).send({ data });
  });



  server.get("/me/workspaces", async (request, reply) => {
    const principal = request.staffPrincipal!;
    const client = await dependencies.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);
      await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
      const grants = await client.query<WorkspaceGrant>(
        `SELECT DISTINCT permission.permission_code, assignment.scope_kind
           FROM eogp.user_role_grants assignment
           JOIN eogp.role_permissions permission ON permission.organization_id=assignment.organization_id AND permission.role_id=assignment.role_id
           JOIN eogp.organization_memberships membership ON membership.organization_id=assignment.organization_id AND membership.id=assignment.membership_id
          WHERE assignment.organization_id=$1 AND assignment.membership_id=$2 AND membership.status='active'
            AND assignment.revoked_at IS NULL AND (assignment.expires_at IS NULL OR assignment.expires_at>clock_timestamp())`,
        [principal.organizationId, principal.membershipId],
      );
      await client.query("COMMIT");
      return reply.header("cache-control", "no-store, private").send({ data: { workspaces: availableStaffWorkspaces(grants.rows), capabilities:availableStaffCapabilities(grants.rows) } });
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original failure */ }
      throw databaseError(error);
    } finally { client.release(); }
  });

  server.patch<{ Body: LocalePreferenceBody }>("/me/preferences", { schema: { body: localePreferenceBody } }, async (request, reply) => {
    const principal = request.staffPrincipal!;
    if (!dependencies.updateUserLocale) throw new ApiError(503, "USER_PREFERENCES_NOT_CONFIGURED", "Staff preferences are not available.");
    await dependencies.updateUserLocale(principal, request.body.locale);
    return reply.code(200).send({ data: { userLocale: request.body.locale } });
  });

  server.get("/organization/locale", async (request, reply) => {
    const principal = request.staffPrincipal!;
    const client = await dependencies.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

      await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
      const result = await client.query<ResultRow>(
        "SELECT eogp.get_organization_locale_settings($1::uuid,$2::uuid) AS result",
        [principal.organizationId,principal.membershipId],
      );
      await client.query("COMMIT");
      return reply.code(200).send({ data: result.rows[0]?.result ?? null });
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve the query error */ }
      throw databaseError(error);
    } finally { client.release(); }
  });

  server.patch<{ Body: OrganizationLocaleBody }>("/organization/locale", { schema: { body: organizationLocaleBody } }, async (request, reply) => {
    const principal = request.staffPrincipal!;
    const client = await dependencies.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

      await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
      const result = await client.query<ResultRow>(
        "SELECT eogp.set_organization_default_locale($1::uuid,$2::uuid,$3::text) AS result",
        [principal.organizationId,principal.membershipId,request.body.defaultLocale],
      );
      await client.query("COMMIT");
      return reply.code(200).send({ data: result.rows[0]?.result ?? null });
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve the command error */ }
      throw databaseError(error);
    } finally { client.release(); }
  });

  server.get<{ Params: { organizationId: string } }>(
    "/organizations/:organizationId/booking-inquiry-capabilities",
    { schema: { params: organizationInquiryParams } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      if (request.params.organizationId !== principal.organizationId) {
        throw new ApiError(403, "FORBIDDEN", "The requested organization is not the active membership organization.");
      }
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_booking_inquiry_capabilities($1::uuid,$2::uuid) AS result",
          [principal.organizationId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? {
          canAssign: false, canManage: false, canAnnotate: false, canConvert: false, canReadDraft: false, canManageDraft: false,
        } });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.get<{ Params: { organizationId: string } }>(
    "/organizations/:organizationId/booking-inquiry-assignees",
    { schema: { params: organizationInquiryParams } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      if (request.params.organizationId !== principal.organizationId) {
        throw new ApiError(403, "FORBIDDEN", "The requested organization is not the active membership organization.");
      }
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.list_booking_inquiry_assignees($1::uuid,$2::uuid) AS result",
          [principal.organizationId, principal.membershipId],
        );
        await client.query("COMMIT");
        const projection = result.rows[0]?.result as { items?: unknown[] } | undefined;
        return reply.code(200).send({
          data: Array.isArray(projection?.items) ? projection.items : [],
        });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.get<{
    Params: { organizationId: string };
    Querystring: { status?: string; assignedToMembershipId?: string; limit?: number; offset?: number };
  }>(
    "/organizations/:organizationId/booking-inquiries",
    { schema: { params: organizationInquiryParams, querystring: inquiryListQuery } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      if (request.params.organizationId !== principal.organizationId) {
        throw new ApiError(403, "FORBIDDEN", "The requested organization is not the active membership organization.");
      }
      const limit = request.query.limit ?? 25;
      const offset = request.query.offset ?? 0;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.list_booking_inquiries($1::uuid,$2::uuid,$3::text,$4::uuid,$5::integer,$6::integer) AS result",
          [
            principal.organizationId,
            principal.membershipId,
            request.query.status ?? null,
            request.query.assignedToMembershipId ?? null,
            limit,
            offset,
          ],
        );
        await client.query("COMMIT");
        const projection = result.rows[0]?.result as {
          items?: unknown[];
          page?: { total?: number };
        } | undefined;
        const key = dependencies.contactEncryptionKey;
        const items = (projection?.items ?? []).map((item) =>
          decryptInquiryListItem(item, key, principal.organizationId)
        );
        return reply.code(200).send({
          data: items,
          meta: { limit, offset, totalCount: projection?.page?.total ?? 0 },
        });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.get<{ Params: { draftId: string } }>(
    "/booking-drafts/:draftId",
    { schema: { params: bookingDraftParams } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_booking_draft($1::uuid,$2::uuid,$3::uuid) AS result",
          [principal.organizationId, request.params.draftId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({
          data: decryptBookingDraftProjection(
            result.rows[0]?.result, dependencies.contactEncryptionKey, principal.organizationId,
          ),
        });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.get<{ Params: { draftId: string } }>(
    "/booking-drafts/:draftId/allocation-options",
    { schema: { params: bookingDraftParams } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_booking_draft_allocation_options($1::uuid,$2::uuid,$3::uuid) AS result",
          [principal.organizationId, request.params.draftId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? { spaces: [], resources: [] } });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the original read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{
    Params: { draftId: string };
    Body: {
      spaceLines: Array<Record<string, unknown>>;
      resourceLines: Array<Record<string, unknown>>;
      resourceStartsAt: string | null;
      resourceEndsAt: string | null;
    };
  }>(
    "/booking-drafts/:draftId/allocation-availability-preview",
    {
      schema: {
        params: bookingDraftParams,
        body: bookingDraftAllocationAvailabilityPreviewBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.preview_booking_draft_allocation_availability($1::uuid,$2::uuid,$3::uuid,$4::jsonb,$5::jsonb,$6::timestamptz,$7::timestamptz) AS result",
          [
            principal.organizationId,
            request.params.draftId,
            principal.membershipId,
            JSON.stringify(request.body.spaceLines),
            JSON.stringify(request.body.resourceLines),
            request.body.resourceStartsAt,
            request.body.resourceEndsAt,
          ],
        );
        await client.query("COMMIT");
        return reply.code(200).send({
          data: result.rows[0]?.result ?? {
            spaces: [],
            resources: [],
            resourceIntervalChecked: false,
            spaceAlternatives: [],
            resourcePools: [],
            advisoryOnly: true,
          },
        });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the original preview error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{
    Params: { draftId: string };
    Body: {
      expectedRevisionNumber: number;
      values: Record<string, unknown>;
      requestedStart: string | null;
      requestedEnd: string | null;
      timezone: string;
      spaceLines: Array<Record<string, unknown>>;
      resourceLines: Array<Record<string, unknown>>;
      changeReason: string;
    };
  }>(
    "/booking-drafts/:draftId/revisions",
    {
      schema: {
        params: bookingDraftParams,
        headers: idempotencyHeaders,
        body: bookingDraftRevisionBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const key = dependencies.contactEncryptionKey;
      if (!key || key.length !== 32) {
        throw new ApiError(503, "BOOKING_DRAFT_ENCRYPTION_UNAVAILABLE", "Booking draft value encryption is not configured.");
      }
      const existingRequested = request.body.values.requested;
      const requestedValues = existingRequested && typeof existingRequested === "object" &&
        !Array.isArray(existingRequested)
        ? existingRequested as Record<string, unknown>
        : {};
      const normalizedValues: Record<string, unknown> = {
        ...request.body.values,
        requested: {
          ...requestedValues,
          startAt: request.body.requestedStart,
          endAt: request.body.requestedEnd,
          timezone: request.body.timezone,
        },
      };
      assertBoundedAnswerValues(normalizedValues);
      assertBoundedAnswerValues(request.body.spaceLines);
      assertBoundedAnswerValues(request.body.resourceLines);
      const valuesCiphertext = encryptContactValue(
        JSON.stringify(normalizedValues),
        key,
        { organizationId: principal.organizationId, contactKind: "other" },
      );
      return withCommand(
        request,
        reply,
        "createBookingDraftRevision",
        { draftId: request.params.draftId, ...request.body },
        async (client) => {
          const current = await client.query<ResultRow>(
            "SELECT eogp.get_booking_draft($1::uuid,$2::uuid,$3::uuid) AS result",
            [principal.organizationId, request.params.draftId, principal.membershipId],
          );
          const projection = current.rows[0]?.result;
          if (!projection || typeof projection !== "object" || Array.isArray(projection)) {
            throw new ApiError(500, "BOOKING_DRAFT_PROJECTION_INVALID", "The booking draft projection is invalid.");
          }
          const currentRecord = projection as Record<string, unknown>;
          const currentRevision = currentRecord.currentRevision;
          if (currentRevision && typeof currentRevision === "object" && !Array.isArray(currentRevision)) {
            const fieldSchema = (currentRevision as Record<string, unknown>).fieldSchema;
            if (fieldSchema !== null && fieldSchema !== undefined) {
              const values = request.body.values;
              validatePublicFormAnswers(fieldSchema, normalizedValues.answers ?? {});
            }
          }

          const result = await client.query<ResultRow>(
            "SELECT eogp.create_booking_draft_revision($1::uuid,$2::uuid,$3::uuid,$4::integer,$5::bytea,$6::timestamptz,$7::timestamptz,$8::text,$9::jsonb,$10::jsonb,$11::text) AS result",
            [
              principal.organizationId,
              request.params.draftId,
              principal.membershipId,
              request.body.expectedRevisionNumber,
              valuesCiphertext,
              request.body.requestedStart,
              request.body.requestedEnd,
              request.body.timezone,
              JSON.stringify(request.body.spaceLines),
              JSON.stringify(request.body.resourceLines),
              request.body.changeReason,
            ],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
          // Re-check both draft visibility and the stronger write permission;
          // read access alone must not authorize replay of a revision command.
          await client.query<ResultRow>(
            "SELECT eogp.get_booking_draft($1::uuid,$2::uuid,$3::uuid) AS result",
            [principal.organizationId, request.params.draftId, principal.membershipId],
          );
          const permissionResult = await client.query<ResultRow>(
            "SELECT eogp.get_booking_inquiry_capabilities($1::uuid,$2::uuid) AS result",
            [principal.organizationId, principal.membershipId],
          );
          const capabilities = permissionResult.rows[0]?.result as Record<string, unknown> | undefined;
          if (capabilities?.canManageDraft !== true) {
            throw new ApiError(403, "FORBIDDEN", "You are not permitted to revise this booking draft.");
          }
        },
      );
    },
  );



  server.get(
    "/organization/booking-forms",
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_booking_forms($1::uuid,$2::uuid) AS result",
          [principal.organizationId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? [] });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally { client.release(); }
    },
  );

  server.post<{
    Body: { code: string; name: string; locale: "bs-BA" | "en"; fieldSchema: Record<string, unknown> };
  }>(
    "/organization/booking-forms",
    { schema: { headers: idempotencyHeaders, body: bookingFormCreateBody } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      try { validatePublicFormSchema(request.body.fieldSchema); }
      catch { throw new ApiError(422, "BOOKING_FORM_SCHEMA_INVALID", "The booking form schema is invalid."); }
      return withCommand(request, reply, "createBookingForm", request.body, async (client) => {
        const result = await client.query<ResultRow>(
          "SELECT eogp.create_booking_form($1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::jsonb) AS result",
          [principal.organizationId, principal.membershipId, request.body.code, request.body.name,
            request.body.locale, JSON.stringify(request.body.fieldSchema)],
        );
        return result.rows[0]?.result as Record<string, unknown>;
      }, async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.post<{ Params: { formId: string } }>(
    "/booking-forms/:formId/revisions",
    { schema: { params: bookingFormParams, headers: idempotencyHeaders } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(request, reply, "createBookingFormRevision",
        { formId: request.params.formId }, async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.create_booking_form_revision($1::uuid,$2::uuid,$3::uuid) AS result",
            [principal.organizationId, request.params.formId, principal.membershipId],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        }, async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.put<{
    Params: { formId: string; revisionId: string };
    Body: { locale: "bs-BA" | "en"; fieldSchema: Record<string, unknown> };
  }>(
    "/booking-forms/:formId/revisions/:revisionId",
    { schema: { params: bookingFormRevisionParams, headers: idempotencyHeaders, body: bookingFormDraftBody } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      try { validatePublicFormSchema(request.body.fieldSchema); }
      catch { throw new ApiError(422, "BOOKING_FORM_SCHEMA_INVALID", "The booking form schema is invalid."); }
      return withCommand(request, reply, "saveBookingFormDraft",
        { formId: request.params.formId, revisionId: request.params.revisionId, ...request.body },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.save_booking_form_draft($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::jsonb) AS result",
            [principal.organizationId, request.params.formId, request.params.revisionId,
              principal.membershipId, request.body.locale, JSON.stringify(request.body.fieldSchema)],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        }, async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.post<{ Params: { formId: string; revisionId: string } }>(
    "/booking-forms/:formId/revisions/:revisionId/publish",
    { schema: { params: bookingFormRevisionParams, headers: idempotencyHeaders } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(request, reply, "publishBookingFormRevision",
        { formId: request.params.formId, revisionId: request.params.revisionId },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.publish_booking_form_revision($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",
            [principal.organizationId, request.params.formId, request.params.revisionId, principal.membershipId],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        }, async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.get(
    "/organization/booking-price-lists",
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_booking_price_lists($1::uuid,$2::uuid) AS result",
          [principal.organizationId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? [] });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{
    Body: {
      code: string; name: string; scopeKind?: "organization" | "venue" | "space";
      scopeVenueId?: string | null; scopeSpaceId?: string | null;
      currency: string; taxBasis: "inclusive" | "exclusive" | "not_applicable" | "to_be_confirmed";
    };
  }>(
    "/organization/booking-price-lists",
    { schema: { headers: idempotencyHeaders, body: bookingPriceListCreateBody } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(request, reply, "createBookingPriceList", request.body, async (client) => {
        const result = await client.query<ResultRow>(
          "SELECT eogp.create_booking_price_list($1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::uuid,$7::uuid,$8::text,$9::text) AS result",
          [
            principal.organizationId, principal.membershipId, request.body.code, request.body.name,
            request.body.scopeKind ?? "organization", request.body.scopeVenueId ?? null,
            request.body.scopeSpaceId ?? null, request.body.currency, request.body.taxBasis,
          ],
        );
        return result.rows[0]?.result as Record<string, unknown>;
      }, async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.post<{
    Params: { priceListId: string };
    Body: {
      currency: string; taxBasis: "inclusive" | "exclusive" | "not_applicable" | "to_be_confirmed";
      effectiveFrom?: string | null; effectiveUntil?: string | null;
    };
  }>(
    "/booking-price-lists/:priceListId/revisions",
    { schema: { params: bookingPriceListParams, headers: idempotencyHeaders, body: bookingPriceListRevisionBody } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "createBookingPriceListRevision",
        { priceListId: request.params.priceListId, ...request.body },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.create_booking_price_list_revision($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::timestamptz,$7::timestamptz) AS result",
            [
              principal.organizationId, request.params.priceListId, principal.membershipId,
              request.body.currency, request.body.taxBasis, request.body.effectiveFrom ?? null,
              request.body.effectiveUntil ?? null,
            ],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.put<{
    Params: { priceListId: string; revisionId: string };
    Body: {
      currency: string; taxBasis: "inclusive" | "exclusive" | "not_applicable" | "to_be_confirmed";
      effectiveFrom?: string | null; effectiveUntil?: string | null;
      items: Array<{
        itemCode: string; label: string; unit: string; unitAmount: number;
        taxCode?: string | null; quantityMin?: number; quantityMax?: number | null;
      }>;
    };
  }>(
    "/booking-price-lists/:priceListId/revisions/:revisionId",
    { schema: { params: bookingPriceListRevisionParams, headers: idempotencyHeaders, body: bookingPriceListDraftBody } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "replaceBookingPriceListDraftItems",
        { priceListId: request.params.priceListId, revisionId: request.params.revisionId, ...request.body },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.replace_booking_price_list_draft_items($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::timestamptz,$8::timestamptz,$9::jsonb) AS result",
            [
              principal.organizationId, request.params.priceListId, request.params.revisionId,
              principal.membershipId, request.body.currency, request.body.taxBasis,
              request.body.effectiveFrom ?? null, request.body.effectiveUntil ?? null,
              JSON.stringify(request.body.items),
            ],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.post<{ Params: { priceListId: string; revisionId: string } }>(
    "/booking-price-lists/:priceListId/revisions/:revisionId/publish",
    { schema: { params: bookingPriceListRevisionParams, headers: idempotencyHeaders } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "publishBookingPriceListRevision",
        { priceListId: request.params.priceListId, revisionId: request.params.revisionId },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.publish_booking_price_list_revision($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",
            [principal.organizationId, request.params.priceListId, request.params.revisionId, principal.membershipId],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.get(
    "/organization/booking-approval-policies",
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_booking_approval_policies($1::uuid,$2::uuid) AS result",
          [principal.organizationId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? [] });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{ Body: { code: string; name: string } }>(
    "/organization/booking-approval-policies",
    {
      schema: {
        headers: idempotencyHeaders,
        body: bookingApprovalPolicyCreateBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "createBookingApprovalPolicy",
        request.body,
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.create_booking_approval_policy($1::uuid,$2::uuid,$3::text,$4::text) AS result",
            [principal.organizationId, principal.membershipId, request.body.code, request.body.name],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.post<{
    Params: { policyId: string };
    Body: { rules: Array<Record<string, unknown>> };
  }>(
    "/booking-approval-policies/:policyId/revisions",
    {
      schema: {
        params: bookingApprovalPolicyParams,
        headers: idempotencyHeaders,
        body: bookingApprovalPolicyRevisionBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "createBookingApprovalPolicyRevision",
        { policyId: request.params.policyId, rules: request.body.rules },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.create_booking_approval_policy_revision($1::uuid,$2::uuid,$3::uuid,$4::jsonb) AS result",
            [principal.organizationId, request.params.policyId, principal.membershipId, JSON.stringify(request.body.rules)],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.put<{
    Params: { policyId: string; revisionId: string };
    Body: { rules: Array<Record<string, unknown>> };
  }>(
    "/booking-approval-policies/:policyId/revisions/:revisionId",
    {
      schema: {
        params: bookingApprovalPolicyRevisionParams,
        headers: idempotencyHeaders,
        body: bookingApprovalPolicyRevisionBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "updateBookingApprovalPolicyDraftRevision",
        {
          policyId: request.params.policyId,
          revisionId: request.params.revisionId,
          rules: request.body.rules,
        },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.update_booking_approval_policy_draft_revision($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::jsonb) AS result",
            [
              principal.organizationId,
              request.params.policyId,
              request.params.revisionId,
              principal.membershipId,
              JSON.stringify(request.body.rules),
            ],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.post<{ Params: { policyId: string; revisionId: string } }>(
    "/booking-approval-policies/:policyId/revisions/:revisionId/publish",
    {
      schema: {
        params: bookingApprovalPolicyRevisionParams,
        headers: idempotencyHeaders,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "publishBookingApprovalPolicyRevision",
        { policyId: request.params.policyId, revisionId: request.params.revisionId },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.publish_booking_approval_policy_revision($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",
            [principal.organizationId, request.params.policyId, request.params.revisionId, principal.membershipId],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.get(
    "/organization/booking-tax-profiles",
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_booking_tax_profiles($1::uuid,$2::uuid) AS result",
          [principal.organizationId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? [] });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally { client.release(); }
    },
  );

  server.post<{ Body: {
    code: string; name: string; jurisdictionCode?: string | null; registrationIdentifier?: string | null;
    currency: string; taxBasis: "inclusive" | "exclusive" | "not_applicable";
  } }>(
    "/organization/booking-tax-profiles",
    { schema: { headers: idempotencyHeaders, body: bookingTaxProfileCreateBody } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const body = request.body;
      return withCommand(request, reply, "createBookingTaxProfile", body, async (client) => {
        const result = await client.query<ResultRow>(
          "SELECT eogp.create_booking_tax_profile($1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::text,$7::text,$8::text) AS result",
          [principal.organizationId,principal.membershipId,body.code,body.name,body.jurisdictionCode ?? null,
           body.registrationIdentifier ?? null,body.currency,body.taxBasis],
        );
        return result.rows[0]?.result as Record<string,unknown>;
      }, async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.post<{ Params: { taxProfileId: string }; Body: {
    jurisdictionCode: string | null; registrationIdentifier: string | null; currency: string;
    taxBasis: "inclusive" | "exclusive" | "not_applicable";
    roundingMethod: "per_line" | "per_tax_code" | "invoice_total"; roundingScale: number;
    effectiveFrom: string | null; effectiveUntil: string | null;
  } }>(
    "/booking-tax-profiles/:taxProfileId/revisions",
    { schema: { params: bookingTaxProfileParams, headers: idempotencyHeaders, body: bookingTaxProfileRevisionCreateBody } },
    async (request, reply) => {
      const principal=request.staffPrincipal!, body=request.body;
      return withCommand(request,reply,"createBookingTaxProfileRevision",
        {taxProfileId:request.params.taxProfileId,...body},async(client)=>{
          const result=await client.query<ResultRow>(
            "SELECT eogp.create_booking_tax_profile_revision($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::text,$8::text,$9::integer,$10::timestamptz,$11::timestamptz) AS result",
            [principal.organizationId,request.params.taxProfileId,principal.membershipId,body.jurisdictionCode,
             body.registrationIdentifier,body.currency,body.taxBasis,body.roundingMethod,body.roundingScale,
             body.effectiveFrom,body.effectiveUntil],
          );
          return result.rows[0]?.result as Record<string,unknown>;
        }, async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.put<{ Params: { taxProfileId: string; revisionId: string }; Body: {
    jurisdictionCode: string | null; registrationIdentifier: string | null; currency: string;
    taxBasis: "inclusive" | "exclusive" | "not_applicable";
    roundingMethod: "per_line" | "per_tax_code" | "invoice_total"; roundingScale: number;
    effectiveFrom: string | null; effectiveUntil: string | null;
    taxCodes: Array<{taxCode:string;label:string;treatment:"percentage"|"zero_rated"|"exempt"|"out_of_scope"|"manual";rate:number|null}>;
  } }>(
    "/booking-tax-profiles/:taxProfileId/revisions/:revisionId",
    { schema: { params: bookingTaxProfileRevisionParams, headers: idempotencyHeaders, body: bookingTaxProfileRevisionBody } },
    async (request, reply) => {
      const principal=request.staffPrincipal!, body=request.body;
      return withCommand(request,reply,"updateBookingTaxProfileDraftRevision",
        {taxProfileId:request.params.taxProfileId,revisionId:request.params.revisionId,...body},async(client)=>{
          const result=await client.query<ResultRow>(
            "SELECT eogp.update_booking_tax_profile_draft_revision($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::text,$8::text,$9::text,$10::integer,$11::timestamptz,$12::timestamptz,$13::jsonb) AS result",
            [principal.organizationId,request.params.taxProfileId,request.params.revisionId,principal.membershipId,
             body.jurisdictionCode,body.registrationIdentifier,body.currency,body.taxBasis,body.roundingMethod,
             body.roundingScale,body.effectiveFrom,body.effectiveUntil,JSON.stringify(body.taxCodes)],
          );
          return result.rows[0]?.result as Record<string,unknown>;
        }, async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.post<{ Params: { taxProfileId: string; revisionId: string } }>(
    "/booking-tax-profiles/:taxProfileId/revisions/:revisionId/publish",
    { schema: { params: bookingTaxProfileRevisionParams, headers: idempotencyHeaders } },
    async (request,reply)=>{
      const principal=request.staffPrincipal!;
      return withCommand(request,reply,"publishBookingTaxProfileRevision",
        {taxProfileId:request.params.taxProfileId,revisionId:request.params.revisionId},async(client)=>{
          const result=await client.query<ResultRow>(
            "SELECT eogp.publish_booking_tax_profile_revision($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",
            [principal.organizationId,request.params.taxProfileId,request.params.revisionId,principal.membershipId],
          );
          return result.rows[0]?.result as Record<string,unknown>;
        }, async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.put<{ Params: { priceListId: string; revisionId: string }; Body: { taxProfileRevisionId: string | null } }>(
    "/booking-price-lists/:priceListId/revisions/:revisionId/tax-profile",
    { schema: { params: bookingPriceListRevisionParams, headers: idempotencyHeaders, body: bookingPriceListTaxProfileBody } },
    async (request,reply)=>{
      const principal=request.staffPrincipal!, body=request.body;
      return withCommand(request,reply,"setBookingPriceListTaxProfileRevision",
        {priceListId:request.params.priceListId,revisionId:request.params.revisionId,...body},async(client)=>{
          const result=await client.query<ResultRow>(
            "SELECT eogp.set_booking_price_list_tax_profile_revision($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid) AS result",
            [principal.organizationId,request.params.priceListId,request.params.revisionId,body.taxProfileRevisionId,principal.membershipId],
          );
          return result.rows[0]?.result as Record<string,unknown>;
        }, async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.post<{
    Params: { bookingId: string };
    Body: { bookingContactId: string; action: "booking_cancellation_request" | "booking_cancellation_status"; expiresAt: string; maxUses?: number };
  }>(
    "/bookings/:bookingId/external-action-capabilities",
    {
      schema: {
        params: { type: "object", required: ["bookingId"], properties: { bookingId: { type: "string", pattern: uuidPattern } }, additionalProperties: false },
        headers: idempotencyHeaders,
        body: externalBookingActionCapabilityBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const capabilityKey = dependencies.bookingCapabilityKey;
      if (!capabilityKey || capabilityKey.length !== 32) {
        throw new ApiError(503, "BOOKING_CAPABILITY_KEY_UNAVAILABLE", "External booking action capability issuance is not configured.");
      }
      const idempotencyKey = request.headers["idempotency-key"];
      if (typeof idempotencyKey !== "string") {
        throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key header is required.");
      }
      const expiresAt = new Date(request.body.expiresAt);
      if (!Number.isFinite(expiresAt.getTime())
          || expiresAt.getTime() <= Date.now()
          || expiresAt.getTime() > Date.now() + 180 * 24 * 60 * 60 * 1000) {
        throw new ApiError(422, "EXTERNAL_CAPABILITY_EXPIRY_INVALID", "Capability expiry must be within the next 180 days.");
      }
      const maxUses = request.body.maxUses ?? 1;
      if (request.body.action === "booking_cancellation_request" && maxUses !== 1) {
        throw new ApiError(422, "EXTERNAL_CANCELLATION_CAPABILITY_SINGLE_USE", "Cancellation request capabilities must be single-use.");
      }
      const capabilityToken = createHmac("sha256", capabilityKey)
        .update(JSON.stringify({
          purpose: "eventor:external-booking-action-capability:v1",
          organizationId: principal.organizationId,
          membershipId: principal.membershipId,
          bookingId: request.params.bookingId,
          bookingContactId: request.body.bookingContactId,
          action: request.body.action,
          expiresAt: expiresAt.toISOString(),
          maxUses,
          idempotencyKey,
        }), "utf8")
        .digest("base64url");
      const tokenHash = createHash("sha256").update(capabilityToken, "utf8").digest("hex");
      const command = await runIdempotentCommand(
        dependencies, principal, "issueExternalBookingActionCapability", idempotencyKey,
        { bookingId: request.params.bookingId, ...request.body, expiresAt: expiresAt.toISOString(), maxUses },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.issue_external_booking_action_capability($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::timestamptz,$8::integer) AS result",
            [principal.organizationId, request.params.bookingId, request.body.bookingContactId,
              principal.membershipId, request.body.action, tokenHash, expiresAt, maxUses],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => authorizeBookingCancellationReplay(
          client, principal, request.params.bookingId, "booking.manage",
        ),
      );
      const data = command.body.data as Record<string, unknown>;
      reply.header("Cache-Control", "no-store, private");
      reply.header("Referrer-Policy", "no-referrer");
      reply.header("X-Robots-Tag", "noindex, nofollow, noarchive");
      return reply.code(command.status).send({ data: { ...data, token: capabilityToken } });
    },
  );

  server.post<{
    Params: { bookingId: string; capabilityId: string };
    Body: { reason: string };
  }>(
    "/bookings/:bookingId/external-action-capabilities/:capabilityId/revoke",
    {
      schema: {
        params: {
          type: "object", required: ["bookingId", "capabilityId"],
          properties: { bookingId: { type: "string", pattern: uuidPattern }, capabilityId: { type: "string", pattern: uuidPattern } },
          additionalProperties: false,
        },
        headers: idempotencyHeaders,
        body: reasonBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "revokeExternalBookingActionCapability",
        { bookingId: request.params.bookingId, capabilityId: request.params.capabilityId, reason: request.body.reason },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.revoke_external_booking_action_capability($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text) AS result",
            [principal.organizationId, request.params.bookingId, request.params.capabilityId,
              principal.membershipId, request.body.reason],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => authorizeBookingCancellationReplay(
          client, principal, request.params.bookingId, "booking.manage",
        ),
      );
    },
  );

  server.post<{
    Body: { action: "booking_cancellation_request" | "booking_cancellation_status" };
  }>(
    "/external/booking-actions/resolve",
    {
      schema: {
        headers: externalBookingActionBootstrapHeaders,
        body: externalBookingActionResolveBody,
      },
    },
    async (request, reply) => {
      const token = request.headers["x-external-booking-action-token"];
      if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
        throw new ApiError(401, "BOOKING_ACTION_CAPABILITY_REQUIRED", "A valid external booking action capability is required.");
      }
      const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        const result = await client.query<ResultRow>(
          "SELECT eogp.resolve_external_booking_action_capability($1::text,$2::text) AS result",
          [tokenHash, request.body.action],
        );
        await client.query("COMMIT");
        const raw = result.rows[0]?.result as Record<string, unknown> | undefined;
        if (!raw) throw new ApiError(404, "BOOKING_ACTION_CAPABILITY_NOT_FOUND", "The external booking action is not available.");
        const { organizationId: _organizationId, bookingId: _bookingId, ...data } = raw;
        reply.header("Cache-Control", "no-store, private");
        reply.header("Referrer-Policy", "no-referrer");
        reply.header("X-Robots-Tag", "noindex, nofollow, noarchive");
        return reply.code(200).send({ data });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the resolve error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.get<{
    Params: { requestId: string };
  }>(
    "/external/booking-actions/cancellation-requests/:requestId",
    {
      schema: {
        params: {
          type: "object", required: ["requestId"],
          properties: { requestId: { type: "string", pattern: uuidPattern } },
          additionalProperties: false,
        },
        headers: publicOfferCapabilityHeaders,
      },
    },
    async (request, reply) => {
      const token = request.headers["x-external-booking-token"];
      if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
        throw new ApiError(401, "BOOKING_ACTION_CAPABILITY_REQUIRED", "A valid external booking action capability is required.");
      }
      const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_external_booking_cancellation_request_status($1::text,$2::uuid) AS result",
          [tokenHash, request.params.requestId],
        );
        await client.query("COMMIT");
        const data = result.rows[0]?.result as Record<string, unknown> | undefined;
        if (!data) throw new ApiError(404, "BOOKING_CANCELLATION_REQUEST_NOT_FOUND", "The cancellation request is not available.");
        reply.header("Cache-Control", "no-store, private");
        reply.header("Referrer-Policy", "no-referrer");
        reply.header("X-Robots-Tag", "noindex, nofollow, noarchive");
        return reply.code(200).send({ data });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the status lookup error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{
    Body: { reasonCode: string; explanation?: string };
  }>(
    "/external/booking-actions/cancellation-requests",
    {
      schema: {
        headers: publicOfferDecisionHeaders,
        body: {
          type: "object", required: ["reasonCode"],
          properties: {
            reasonCode: { type: "string", minLength: 2, maxLength: 100, pattern: "^[a-z][a-z0-9_]*$" },
            explanation: { type: "string", maxLength: 4000 },
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const token = request.headers["x-external-booking-token"];
      const idempotencyKey = request.headers["idempotency-key"];
      if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)
          || typeof idempotencyKey !== "string" || idempotencyKey.length < 8 || idempotencyKey.length > 200) {
        throw new ApiError(401, "BOOKING_ACTION_CAPABILITY_REQUIRED", "A valid external booking action capability and idempotency key are required.");
      }
      const capabilityKey = dependencies.bookingCapabilityKey;
      if (!capabilityKey || capabilityKey.length !== 32) {
        throw new ApiError(503, "BOOKING_CAPABILITY_KEY_UNAVAILABLE", "External booking status links are not configured.");
      }
      const explanation = request.body.explanation?.trim() || null;
      const explanationCiphertext = explanation
        ? encryptPrivateText(explanation, dependencies.privateFieldEncryptionKey)
        : null;
      const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
      const idempotencyHash = createHash("sha256").update(idempotencyKey, "utf8").digest("hex");
      const payloadHash = requestHash(
        { reasonCode: request.body.reasonCode, explanation },
        dependencies.privateFieldEncryptionKey,
      );
      const statusToken = createHmac("sha256", capabilityKey)
        .update(JSON.stringify({
          purpose: "eventor:external-booking-cancellation-status:v1",
          requestCapabilityTokenHash: tokenHash,
          idempotencyKeyHash: idempotencyHash,
          requestHash: payloadHash,
        }), "utf8")
        .digest("base64url");
      const statusTokenHash = createHash("sha256").update(statusToken, "utf8").digest("hex");
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        const result = await client.query<ResultRow>(
          "SELECT eogp.submit_external_booking_cancellation_request($1::text,$2::text,$3::text,$4::text,$5::bytea,$6::text) AS result",
          [tokenHash, idempotencyHash, payloadHash, request.body.reasonCode, explanationCiphertext, statusTokenHash],
        );
        await client.query("COMMIT");
        const data = result.rows[0]?.result as Record<string, unknown> | undefined;
        if (!data) throw new ApiError(500, "BOOKING_CANCELLATION_RESULT_MISSING", "The cancellation request was not recorded.");
        reply.header("Cache-Control", "no-store, private");
        reply.header("Referrer-Policy", "no-referrer");
        reply.header("X-Robots-Tag", "noindex, nofollow, noarchive");
        return reply.code(201).send({ data: { ...data, statusToken } });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the submission error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.get<{
    Querystring: { status?: "submitted" | "under_review" | "approved" | "rejected" | "withdrawn" | "expired" | "effective"; limit?: number; offset?: number };
  }>(
    "/organization/booking-cancellation-requests",
    {
      schema: {
        querystring: {
          type: "object",
          properties: {
            status: { type: "string", enum: ["submitted", "under_review", "approved", "rejected", "withdrawn", "expired", "effective"] },
            limit: { type: "integer", minimum: 1, maximum: 100, default: 50 },
            offset: { type: "integer", minimum: 0, maximum: 100000, default: 0 },
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);
        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_booking_cancellation_requests($1::uuid,$2::uuid,$3::text,$4::integer,$5::integer) AS result",
          [principal.organizationId, principal.membershipId, request.query.status ?? null,
            request.query.limit ?? 50, request.query.offset ?? 0],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? { items: [], total: 0, limit: request.query.limit ?? 50, offset: request.query.offset ?? 0 } });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.get<{ Params: { bookingId: string } }>(
    "/bookings/:bookingId/cancellation-requests",
    {
      schema: {
        params: { type: "object", required: ["bookingId"], properties: { bookingId: { type: "string", pattern: uuidPattern } }, additionalProperties: false },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);
        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_booking_cancellation_requests_for_booking($1::uuid,$2::uuid,$3::uuid) AS result",
          [principal.organizationId, request.params.bookingId, principal.membershipId],
        );
        await client.query("COMMIT");
        const items = Array.isArray(result.rows[0]?.result)
          ? result.rows[0]!.result as Array<Record<string, unknown>>
          : [];
        const data = items.map((item) => {
          const { explanationCiphertextBase64, ...safeItem } = item;
          if (typeof explanationCiphertextBase64 !== "string") {
            return { ...safeItem, explanation: null };
          }
          const ciphertext = Buffer.from(explanationCiphertextBase64, "base64");
          if (ciphertext.toString("base64") !== explanationCiphertextBase64) {
            throw new ApiError(500, "BOOKING_CANCELLATION_EXPLANATION_INVALID", "A stored cancellation explanation could not be read.");
          }
          return {
            ...safeItem,
            explanation: decryptPrivateText(ciphertext, dependencies.privateFieldEncryptionKey),
          };
        });
        return reply.header("cache-control", "no-store, private").code(200).send({ data, meta: { limit: data.length, totalCount: data.length, nextCursor: null } });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{
    Params: { bookingId: string };
    Body: { reasonCode: string; explanation?: string };
  }>(
    "/bookings/:bookingId/cancellation-requests",
    {
      schema: {
        params: { type: "object", required: ["bookingId"], properties: { bookingId: { type: "string", pattern: uuidPattern } }, additionalProperties: false },
        headers: idempotencyHeaders,
        body: {
          type: "object", required: ["reasonCode"],
          properties: {
            reasonCode: { type: "string", minLength: 2, maxLength: 100, pattern: "^[a-z][a-z0-9_]*$" },
            explanation: { type: "string", maxLength: 4000 },
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const explanation = request.body.explanation?.trim() || null;
      const explanationCiphertext = explanation
        ? encryptPrivateText(explanation, dependencies.privateFieldEncryptionKey)
        : null;
      return withCommand(
        request, reply, "submitBookingCancellationRequest",
        { bookingId: request.params.bookingId, reasonCode: request.body.reasonCode, explanation },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.submit_booking_cancellation_request($1::uuid,$2::uuid,$3::uuid,$4::text,$5::bytea) AS result",
            [principal.organizationId, request.params.bookingId, principal.membershipId,
              request.body.reasonCode, explanationCiphertext],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => authorizeBookingCancellationReplay(
          client, principal, request.params.bookingId, "booking.cancellation.request",
        ),
      );
    },
  );

  server.post<{
    Params: { bookingId: string; requestId: string };
    Body: { decision: "approved" | "rejected" | "returned_for_changes"; reason: string };
  }>(
    "/bookings/:bookingId/cancellation-requests/:requestId/decision",
    {
      schema: {
        params: {
          type: "object", required: ["bookingId", "requestId"],
          properties: {
            bookingId: { type: "string", pattern: uuidPattern },
            requestId: { type: "string", pattern: uuidPattern },
          },
          additionalProperties: false,
        },
        headers: idempotencyHeaders,
        body: {
          type: "object", required: ["decision", "reason"],
          properties: {
            decision: { type: "string", enum: ["approved", "rejected", "returned_for_changes"] },
            reason: { type: "string", minLength: 3, maxLength: 1000 },
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "decideBookingCancellationRequest",
        { ...request.params, ...request.body },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.decide_booking_cancellation_request($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text) AS result",
            [principal.organizationId, request.params.bookingId, request.params.requestId,
              principal.membershipId, request.body.decision, request.body.reason],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
          await client.query(
            "SELECT eogp.assert_booking_cancellation_request_permission($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text)",
            [principal.organizationId, request.params.bookingId, request.params.requestId,
              principal.membershipId, request.body.decision === "returned_for_changes"
                ? "booking.cancellation.review" : "booking.cancellation.approve"],
          );
        },
      );
    },
  );

  server.post<{
    Params: { bookingId: string };
    Body: { expectedBookingRevision: number; cancellationRequestId?: string };
  }>(
    "/bookings/:bookingId/cancellation-preview",
    {
      schema: {
        params: { type: "object", required: ["bookingId"], properties: { bookingId: { type: "string", pattern: uuidPattern } }, additionalProperties: false },
        body: {
          type: "object", required: ["expectedBookingRevision"],
          properties: {
            expectedBookingRevision: { type: "integer", minimum: 1 },
            cancellationRequestId: { type: "string", pattern: uuidPattern },
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);
        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.preview_booking_cancellation($1::uuid,$2::uuid,$3::uuid,$4::integer,$5::uuid) AS result",
          [principal.organizationId, request.params.bookingId, principal.membershipId,
            request.body.expectedBookingRevision, request.body.cancellationRequestId ?? null],
        );
        await client.query("COMMIT");
        reply.header("Cache-Control", "no-store, private");
        return reply.code(200).send({ data: result.rows[0]?.result ?? null });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the original preview error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{
    Params: { bookingId: string };
    Body: { expectedBookingRevision: number; cancellationRequestId: string };
  }>(
    "/bookings/:bookingId/cancellation-execution",
    {
      schema: {
        params: { type: "object", required: ["bookingId"], properties: { bookingId: { type: "string", pattern: uuidPattern } }, additionalProperties: false },
        headers: idempotencyHeaders,
        body: {
          type: "object", required: ["expectedBookingRevision", "cancellationRequestId"],
          properties: {
            expectedBookingRevision: { type: "integer", minimum: 1 },
            cancellationRequestId: { type: "string", pattern: uuidPattern },
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "executeBookingCancellation",
        { bookingId: request.params.bookingId, ...request.body },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.execute_booking_cancellation($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::text) AS result",
            [principal.organizationId, request.params.bookingId, request.body.cancellationRequestId,
              principal.membershipId, request.body.expectedBookingRevision, "booking_cancellation_effective"],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => authorizeBookingCancellationReplay(
          client, principal, request.params.bookingId, "booking.cancellation.execute",
        ),
      );
    },
  );

  server.get(
    "/organization/booking-cancellation-policies",
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_booking_cancellation_policies($1::uuid,$2::uuid) AS result",
          [principal.organizationId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? [] });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{ Body: { code: string; name: string } }>(
    "/organization/booking-cancellation-policies",
    { schema: { headers: idempotencyHeaders, body: bookingCancellationPolicyCreateBody } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(request, reply, "createBookingCancellationPolicy", request.body, async (client) => {
        const result = await client.query<ResultRow>(
          "SELECT eogp.create_booking_cancellation_policy($1::uuid,$2::uuid,$3::text,$4::text) AS result",
          [principal.organizationId,principal.membershipId,request.body.code,request.body.name],
        );
        return result.rows[0]?.result as Record<string,unknown>;
      }, async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.post<{
    Params: { policyId: string };
    Body: { customerMode: "request_only" | "approval_required" | "self_service"; publicTerms: string;
      approvalRules: Record<string,unknown>; commercialRules: Record<string,unknown>; noticeRules: Record<string,unknown> };
  }>(
    "/booking-cancellation-policies/:policyId/revisions",
    { schema: { params: bookingCancellationPolicyParams, headers: idempotencyHeaders, body: bookingCancellationPolicyRevisionBody } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const body = request.body;
      return withCommand(request,reply,"createBookingCancellationPolicyRevision",
        {policyId:request.params.policyId,...body},async(client)=>{
          const result=await client.query<ResultRow>(
            "SELECT eogp.create_booking_cancellation_policy_revision($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::jsonb,$7::jsonb,$8::jsonb) AS result",
            [principal.organizationId,request.params.policyId,principal.membershipId,body.customerMode,body.publicTerms,
             JSON.stringify(body.approvalRules),JSON.stringify(body.commercialRules),JSON.stringify(body.noticeRules)],
          );
          return result.rows[0]?.result as Record<string,unknown>;
        }, async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.put<{
    Params: { policyId: string; revisionId: string };
    Body: { customerMode: "request_only" | "approval_required" | "self_service"; publicTerms: string;
      approvalRules: Record<string,unknown>; commercialRules: Record<string,unknown>; noticeRules: Record<string,unknown> };
  }>(
    "/booking-cancellation-policies/:policyId/revisions/:revisionId",
    { schema: { params: bookingCancellationPolicyRevisionParams, headers: idempotencyHeaders, body: bookingCancellationPolicyRevisionBody } },
    async (request, reply) => {
      const principal=request.staffPrincipal!; const body=request.body;
      return withCommand(request,reply,"updateBookingCancellationPolicyDraftRevision",
        {policyId:request.params.policyId,revisionId:request.params.revisionId,...body},async(client)=>{
          const result=await client.query<ResultRow>(
            "SELECT eogp.update_booking_cancellation_policy_draft_revision($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::jsonb,$8::jsonb,$9::jsonb) AS result",
            [principal.organizationId,request.params.policyId,request.params.revisionId,principal.membershipId,
             body.customerMode,body.publicTerms,JSON.stringify(body.approvalRules),JSON.stringify(body.commercialRules),JSON.stringify(body.noticeRules)],
          );
          return result.rows[0]?.result as Record<string,unknown>;
        }, async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.post<{ Params: { policyId: string; revisionId: string } }>(
    "/booking-cancellation-policies/:policyId/revisions/:revisionId/publish",
    { schema: { params: bookingCancellationPolicyRevisionParams, headers: idempotencyHeaders } },
    async (request,reply)=>{
      const principal=request.staffPrincipal!;
      return withCommand(request,reply,"publishBookingCancellationPolicyRevision",
        {policyId:request.params.policyId,revisionId:request.params.revisionId},async(client)=>{
          const result=await client.query<ResultRow>(
            "SELECT eogp.publish_booking_cancellation_policy_revision($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",
            [principal.organizationId,request.params.policyId,request.params.revisionId,principal.membershipId],
          );
          return result.rows[0]?.result as Record<string,unknown>;
        }, async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.post<{ Params: { revisionId: string }; Body: BookingConfirmationBody }>(
    "/booking-draft-revisions/:revisionId/confirm",
    {
      schema: {
        params: bookingOfferRevisionParams,
        headers: idempotencyHeaders,
        body: bookingConfirmationBody,
      },
    },
    async (request, reply) => {
      if (request.body.expectedDraftRevisionId !== request.params.revisionId) {
        throw new ApiError(409, "DRAFT_REVISION_MISMATCH", "The expected draft revision must match the revision in the request path.");
      }
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "confirmBooking",
        { revisionId: request.params.revisionId, ...request.body },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.confirm_booking_from_offer($1::uuid,$2::uuid,$3::uuid,$4::text) AS result",
            [
              principal.organizationId, request.params.revisionId,
              principal.membershipId, request.body.confirmationReason,
            ],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
          await authorizeBookingCommercialReplay(client, principal, "booking.confirm");
        },
      );
    },
  );

  server.get<{ Params: { offerId: string } }>(
    "/booking-offers/:offerId/approvals",
    { schema: { params: bookingOfferParams } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_booking_offer_approval_status($1::uuid,$2::uuid,$3::uuid) AS result",
          [principal.organizationId, request.params.offerId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? null });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{
    Params: { offerId: string };
    Body: { offerRevisionId: string; ruleCode: string; decision: "approved" | "rejected" | "returned_for_changes"; reason: string };
  }>(
    "/booking-offers/:offerId/approvals",
    {
      schema: {
        params: bookingOfferParams,
        headers: idempotencyHeaders,
        body: bookingOfferApprovalBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "decideBookingOfferApproval",
        { offerId: request.params.offerId, ...request.body },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.decide_booking_offer_approval($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::text) AS result",
            [
              principal.organizationId, request.params.offerId, request.body.offerRevisionId,
              principal.membershipId, request.body.ruleCode, request.body.decision, request.body.reason,
            ],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
          await client.query(
            "SELECT eogp.assert_booking_offer_approval_receipt($1::uuid,$2::uuid,$3::uuid,$4::uuid)",
            [principal.organizationId, request.params.offerId, request.body.offerRevisionId, principal.membershipId],
          );
        },
      );
    },
  );

  server.get<{ Params: { offerId: string } }>(
    "/public/booking-offers/:offerId",
    {
      schema: {
        params: publicOfferViewParams,
        headers: publicOfferAgreementHeaders,
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control','no-store, private').header('Referrer-Policy','no-referrer').header('X-Robots-Tag','noindex, nofollow, noarchive');
      const token = request.headers["x-external-booking-token"];
      if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
        throw new ApiError(401, "BOOKING_ACTION_CAPABILITY_REQUIRED", "A valid offer review capability is required.");
      }
      const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_public_booking_offer_with_agreement_context($1::uuid,$2::text,$3::text) AS result",
          [request.params.offerId, tokenHash,request.headers['x-eventor-offer-context']??null],
        );
        await client.query("COMMIT");
        const data = result.rows[0]?.result as Record<string, unknown> | undefined;
        if (!data) throw new ApiError(404, "OFFER_NOT_FOUND", "The customer offer was not found.");
        reply.header("Cache-Control", "no-store, private");
        reply.header("Referrer-Policy", "no-referrer");
        reply.header("X-Robots-Tag", "noindex, nofollow, noarchive");
        if(data.amendmentContext!==undefined){
          try{return reply.code(200).send({data:projectBookingOfferAgreement(data)});}
          catch{throw new ApiError(500,'BOOKING_AMENDMENT_PUBLIC_PROJECTION_INVALID','The customer amendment terms could not be read.');}
        }
        return reply.code(200).send({ data });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the view error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  const submitPublicOfferDecision = async (
    request: FastifyRequest,
    reply: FastifyReply,
    decision: "accepted" | "rejected",
    body: BookingOfferAcceptanceBody | BookingOfferRejectionBody,
  ) => {
    reply.header('Cache-Control','no-store, private').header('Referrer-Policy','no-referrer').header('X-Robots-Tag','noindex, nofollow, noarchive');
    const offerId = (request.params as { offerId?: string }).offerId;
    const token = request.headers["x-external-booking-token"];
    const idempotencyKey = request.headers["idempotency-key"];
    if (!offerId || !new RegExp(uuidPattern).test(offerId)) {
      throw new ApiError(400, "INVALID_OFFER_ID", "A valid offer identifier is required.");
    }
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      throw new ApiError(401, "BOOKING_ACTION_CAPABILITY_REQUIRED", "A valid offer decision capability is required.");
    }
    if (typeof idempotencyKey !== "string" || idempotencyKey.length < 8 || idempotencyKey.length > 200) {
      throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key header is required.");
    }

    const encryptionKey = dependencies.contactEncryptionKey;
    if (!encryptionKey || encryptionKey.length !== 32) {
      throw new ApiError(503, "BOOKING_OFFER_DECISION_ENCRYPTION_UNAVAILABLE", "Customer decision encryption is not configured.");
    }
    const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
    const idempotencyHash = createHash("sha256").update(idempotencyKey, "utf8").digest("hex");
    const payloadHash = requestHash({ offerId, decision, body }, encryptionKey);
    const client = await dependencies.pool.connect();
    try {
      await client.query("BEGIN");
      const contextResult = await client.query<ResultRow>(
        "SELECT eogp.resolve_booking_offer_capability($1::uuid,$2::text) AS result",
        [offerId, tokenHash],
      );
      const context = contextResult.rows[0]?.result as Record<string, unknown> | undefined;
      const organizationId = context?.organizationId;
      if (typeof organizationId !== "string" || !new RegExp(uuidPattern).test(organizationId)) {
        throw new ApiError(401, "BOOKING_ACTION_CAPABILITY_INVALID", "The offer decision capability is invalid.");
      }

      let acceptanceNameCiphertext: Buffer | null = null;
      let customerNoteCiphertext: Buffer | null = null;
      let reasonCode: string | null = null;
      let reasonCiphertext: Buffer | null = null;
      if (decision === "accepted") {
        const acceptance = body as BookingOfferAcceptanceBody;
        if (acceptance.acceptanceName?.trim()) {
          acceptanceNameCiphertext = encryptContactValue(
            acceptance.acceptanceName.trim(), encryptionKey,
            { organizationId, contactKind: "other" },
          );
        }
        if (acceptance.acceptanceNote?.trim()) {
          customerNoteCiphertext = encryptContactValue(
            acceptance.acceptanceNote.trim(), encryptionKey,
            { organizationId, contactKind: "other" },
          );
        }
      } else {
        const rejection = body as BookingOfferRejectionBody;
        reasonCode = rejection.reasonCode.trim();
        reasonCiphertext = encryptContactValue(
          JSON.stringify({ reason: rejection.reason.trim() }), encryptionKey,
          { organizationId, contactKind: "other" },
        );
        if (rejection.note?.trim()) {
          customerNoteCiphertext = encryptContactValue(
            rejection.note.trim(), encryptionKey,
            { organizationId, contactKind: "other" },
          );
        }
      }

      const result = await client.query<ResultRow>(
        "SELECT eogp.decide_booking_offer_with_agreement_context($1::uuid,$2::text,$3::text,$4::text,$5::text,$6::bytea,$7::bytea,$8::text,$9::bytea,$10::jsonb) AS result",
        [
          offerId, tokenHash, decision, idempotencyHash, payloadHash,
          acceptanceNameCiphertext, customerNoteCiphertext, reasonCode, reasonCiphertext,body.amendmentContext??null,
        ],
      );
      await client.query("COMMIT");
      const data = result.rows[0]?.result as Record<string, unknown> | undefined;
      if (!data) throw new ApiError(500, "OFFER_DECISION_RESULT_MISSING", "The offer decision did not return a result.");
      reply.header("Cache-Control", "no-store, private");
      reply.header("Referrer-Policy", "no-referrer");
      reply.header("X-Robots-Tag", "noindex, nofollow, noarchive");
      return reply.code(data.decision === "expired" ? 410 : 201).send({ data });
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve the decision error */ }
      throw databaseError(error);
    } finally {
      client.release();
    }
  };

  server.post<{ Params: { offerId: string }; Body: BookingOfferAcceptanceBody }>(
    "/booking-offers/:offerId/accept",
    {
      preValidation:publicOfferDecisionInput(['acceptanceName','acceptanceNote','amendmentContext']),
      schema: {
        params: publicOfferDecisionParams,
        headers: publicOfferDecisionHeaders,
        body: bookingOfferAcceptanceBody,
      },
    },
    async (request, reply) => submitPublicOfferDecision(request, reply, "accepted", request.body),
  );

  server.post<{ Params: { offerId: string }; Body: BookingOfferRejectionBody }>(
    "/booking-offers/:offerId/reject",
    {
      preValidation:publicOfferDecisionInput(['reasonCode','reason','note','amendmentContext']),
      schema: {
        params: publicOfferDecisionParams,
        headers: publicOfferDecisionHeaders,
        body: bookingOfferRejectionBody,
      },
    },
    async (request, reply) => submitPublicOfferDecision(request, reply, "rejected", request.body),
  );

  type PersonCreateBody = JsonRequestBody<"/organizations/{organizationId}/persons", "post">;
  type PersonPatchBody = JsonRequestBody<"/persons/{personId}", "patch">;
  type PersonSearchBody = JsonRequestBody<"/organizations/{organizationId}/persons/search", "post">;
  type PersonExportBody = JsonRequestBody<"/organizations/{organizationId}/persons/export", "post">;
  type PersonArchiveBody = JsonRequestBody<"/persons/{personId}/archive", "post">;
  const registryPath = "/organizations/:organizationId/persons";
  const registryFilterFields = {
    labelId: { type: ["string", "null"], pattern: uuidPattern },
    query: { type: "string", maxLength: 200 },
    archived: { type: "boolean" },
  };
  const registryOrgParams = {
    type: "object", required: ["organizationId"],
    properties: { organizationId: { type: "string", pattern: uuidPattern } },
  };
  const registryPersonParams = {
    type: "object", required: ["personId"],
    properties: { personId: { type: "string", pattern: uuidPattern } },
  };
  const personNames = {
    firstName: { type: "string", minLength: 1, maxLength: 200 },
    lastName: { type: "string", minLength: 1, maxLength: 200 },
    displayName: { type: ["string", "null"], maxLength: 250 },
    preferredName: { type: ["string", "null"], maxLength: 200 },
  };
  const personRevision = { type: "integer", minimum: 1, maximum: 2147483647 };

  function registryPrincipal(request: FastifyRequest, organizationId?: string): StaffPrincipal {
    const principal = request.staffPrincipal!;
    if (organizationId !== undefined && organizationId !== principal.organizationId) {
      throw new ApiError(403, "ORGANIZATION_SCOPE_MISMATCH", "The requested organization is not available to this session.");
    }
    return principal;
  }

  async function withRegistryRead(
    reply: FastifyReply, principal: StaffPrincipal, query: string, args: readonly unknown[],
    project: (value: unknown) => unknown = (value) => value,
  ) {
    const client = await dependencies.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.organization_id',$1,true), set_config('app.actor_membership_id',$2,true)",
        [principal.organizationId, principal.membershipId]);
      const result = await client.query<ResultRow>(query, [principal.organizationId, principal.membershipId, ...args]);
      const data = await project(result.rows[0]?.result);
      await client.query("COMMIT");
      return reply.header("cache-control", "no-store, private").send({ data });
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve the original error */ }
      throw databaseError(error);
    } finally {
      client.release();
    }
  }

  const organizationAccessPath = "/organizations/:organizationId";
  type OrganizationAccessParams = { organizationId: string };
  const operationalRoleSession = (principal: StaffPrincipal): string => {
    if (!principal.sessionId || !isUuid(principal.sessionId)) throw new ApiError(401, "UNAUTHENTICATED", "Sign in again to manage operational roles.");
    return principal.sessionId;
  };
  type OperationalRoleQuery = { membershipId?: string; roleOffset?: number; assignmentOffset?: number };
  server.get<{ Params: OrganizationAccessParams; Querystring: OperationalRoleQuery }>(`${organizationAccessPath}/operational-roles`, {
    schema: { params: organizationInquiryParams, querystring: {
      type: "object", additionalProperties: false, properties: {
        membershipId: { type: "string", pattern: uuidPattern },
        roleOffset: { type: "integer", minimum: 0, maximum: 100000 },
        assignmentOffset: { type: "integer", minimum: 0, maximum: 100000 },
      },
    } },
  }, (request, reply) => {
    const principal = registryPrincipal(request, request.params.organizationId), session = operationalRoleSession(principal);
    return withRegistryRead(reply, principal,
      "SELECT eogp.read_operational_role_context($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::integer) AS result",
      [session, request.query.membershipId ?? null, request.query.roleOffset ?? 0, request.query.assignmentOffset ?? 0]);
  });
  const assertOperationalChoices = (value: unknown, keys: readonly string[]): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)
      || Object.keys(value).length !== keys.length || Object.keys(value).some(key => !keys.includes(key))) {
      throw new ApiError(400, "VALIDATION_FAILED", "Explicit typed operational role choices are required.");
    }
    const record = value as Record<string, unknown>;
    for (const key of keys) {
      const choice = record[key];
      const valid = key === "reviewed" ? choice === true
        : key === "permissionCodes" ? Array.isArray(choice) && choice.every(code => typeof code === "string")
        : key === "description" || key === "expiresAt" ? choice === null || typeof choice === "string"
        : typeof choice === "string";
      if (!valid) throw new ApiError(400, "VALIDATION_FAILED", "Explicit typed operational role choices are required.");
    }
    return record;
  };
  type OperationalAssignmentReview = JsonRequestBody<"/organizations/{organizationId}/operational-roles/assignment-review", "post">;
  server.post<{ Params: OrganizationAccessParams; Body: OperationalAssignmentReview }>(`${organizationAccessPath}/operational-roles/assignment-review`, {
    preValidation: async request => { assertOperationalChoices(request.body, ["membershipId", "roleId", "expiresAt"]); },
    schema: { params: organizationInquiryParams, body: {
      type: "object", additionalProperties: false, required: ["membershipId", "roleId", "expiresAt"], properties: {
        membershipId: { type: "string", pattern: uuidPattern }, roleId: { type: "string", pattern: uuidPattern },
        expiresAt: { type: ["string", "null"], format: "date-time" },
      },
    } },
  }, (request, reply) => {
    const principal = registryPrincipal(request, request.params.organizationId), session = operationalRoleSession(principal);
    return withRegistryRead(reply, principal,
      "SELECT eogp.review_operational_role_assignment($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::text) AS result",
      [session, request.body.membershipId, request.body.roleId, request.body.expiresAt]);
  });
  type OperationalRoleCommand = JsonRequestBody<"/organizations/{organizationId}/operational-roles/commands", "post">;
  const operationalRoleChoiceKeys = {
    create: ["name", "description", "permissionCodes", "reviewed", "resolution"],
    grant: ["membershipId", "roleId", "expiresAt", "reviewFingerprint", "reviewed", "resolution"],
    revoke: ["membershipId", "grantId", "reviewed", "resolution"],
    retire: ["roleId", "reviewed", "resolution"],
  } as const;
  server.post<{ Params: OrganizationAccessParams; Body: OperationalRoleCommand }>(`${organizationAccessPath}/operational-roles/commands`, {
    preValidation: async request => {
      const body = request.body as unknown;
      if (!body || typeof body !== "object" || Array.isArray(body)
        || Object.keys(body).length !== 2 || !("action" in body) || !("choices" in body)
        || typeof body.action !== "string" || !Object.hasOwn(operationalRoleChoiceKeys, body.action)) {
        throw new ApiError(400, "VALIDATION_FAILED", "An explicit operational role action and its exact choices are required.");
      }
      assertOperationalChoices(body.choices, operationalRoleChoiceKeys[body.action as keyof typeof operationalRoleChoiceKeys]);
    },
    schema: { params: organizationInquiryParams, headers: idempotencyHeaders },
  }, (request, reply) => {
    const principal = registryPrincipal(request, request.params.organizationId), session = operationalRoleSession(principal);
    const { action, choices } = request.body, nonce = request.headers["idempotency-key"] as string;
    const args = [principal.organizationId, principal.membershipId, session, nonce, action, JSON.stringify(choices)];
    const authorize = async (client: PoolClient) => {
      await client.query("SELECT eogp.read_operational_role_receipt($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::jsonb)", args);
    };
    return withCommand(request, reply.header("cache-control", "no-store, private"), `organization.operational_role.${action}`,
      request.body, async client => {
        const result = await client.query<ResultRow>("SELECT eogp.write_operational_role($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::jsonb) AS result", args);
        return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
      }, authorize, action === "create" || action === "grant" ? 201 : 200, authorize);
  });

  server.get<{ Params: OrganizationAccessParams }>(`${organizationAccessPath}/roles`, {
    schema: { params: organizationInquiryParams },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request, request.params.organizationId),
    "SELECT eogp.list_organization_access_roles($1::uuid,$2::uuid) AS result", []));

  type CreateOrganizationEventRoleBody = JsonRequestBody<"/organizations/{organizationId}/roles", "post">;
  server.post<{ Params: OrganizationAccessParams; Body: CreateOrganizationEventRoleBody }>(`${organizationAccessPath}/roles`, {
    schema: {
      params: organizationInquiryParams, headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false, required: ["code", "name", "permissionCodes"],
        properties: {
          code: { type: "string", pattern: "^[A-Z0-9][A-Z0-9_-]{0,39}$" },
          name: { type: "string", minLength: 1, maxLength: 120 },
          description: { type: "string", maxLength: 500 },
          permissionCodes: {
            type: "array", minItems: 1, maxItems: 100, uniqueItems: true,
            items: { type: "string", pattern: "^[a-z][a-z0-9_.-]{1,99}$" },
          },
        },
      },
    },
  }, (request, reply) => {
    const principal = registryPrincipal(request, request.params.organizationId);
    const args = [principal.organizationId, principal.membershipId];
    const { code, name, description, permissionCodes } = request.body;
    const label = name.trim();
    const detail = description?.trim() || null;
    const permissions = [...permissionCodes].sort();
    if (!label || /[\p{Cc}\p{Cs}]/u.test(label + (detail ?? ""))) {
      throw new ApiError(400, "VALIDATION_FAILED", "Enter a valid role name and description.");
    }
    return withCommand(request, reply.header("cache-control", "no-store, private"), "organization.role.create",
      { code, name: label, description: detail, permissionCodes: permissions }, async (client) => {
        const result = await client.query<ResultRow>(
          "SELECT eogp.create_organization_event_role($1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::text[]) AS result",
          [...args, code, label, detail, permissions]);
        return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
      }, async (client) => {
        await client.query("SELECT eogp.assert_staff_event_replay_permission($1::uuid,NULL,$2::uuid,'organization.manage')", args);
      });
  });

  server.get<{ Params: OrganizationAccessParams; Querystring: { offset?: number } }>(`${organizationAccessPath}/memberships`, {
    schema: {
      params: organizationInquiryParams,
      querystring: { type: "object", additionalProperties: false,
        properties: { offset: { type: "integer", minimum: 0, maximum: 100000 } } },
    },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request, request.params.organizationId),
    "SELECT eogp.list_organization_access_members($1::uuid,$2::uuid,$3::integer) AS result", [request.query.offset ?? 0]));

  server.get<{ Params: OrganizationAccessParams }>(`${organizationAccessPath}/permissions`, {
    schema: { params: organizationInquiryParams },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request, request.params.organizationId),
    "SELECT eogp.list_organization_permission_catalogue($1::uuid,$2::uuid) AS result", []));

  server.get<{ Params: OrganizationAccessParams }>(`${organizationAccessPath}/access-events`, {
    schema: { params: organizationInquiryParams },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request, request.params.organizationId),
    "SELECT eogp.list_organization_access_events($1::uuid,$2::uuid) AS result", []));

  type RetireEventRoleParams = OrganizationAccessParams & { roleId: string };
  server.post<{ Params: RetireEventRoleParams }>(`${organizationAccessPath}/roles/:roleId/retire`, {
    schema: {
      params: {
        type: "object", additionalProperties: false, required: ["organizationId", "roleId"],
        properties: { organizationId: { type: "string", pattern: uuidPattern }, roleId: { type: "string", pattern: uuidPattern } },
      },
      headers: idempotencyHeaders,
    },
  }, (request, reply) => {
    const principal = registryPrincipal(request, request.params.organizationId);
    const scope = [principal.organizationId, principal.membershipId];
    return withCommand(request, reply.header("cache-control", "no-store, private"), "organization.role.retire",
      { roleId: request.params.roleId }, async (client) => {
        const result = await client.query<ResultRow>(
          "SELECT eogp.retire_organization_event_role($1::uuid,$2::uuid,$3::uuid) AS result", [...scope, request.params.roleId]);
        return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
      }, async (client) => {
        await client.query("SELECT eogp.assert_staff_event_replay_permission($1::uuid,NULL,$2::uuid,'organization.manage')", scope);
      }, 200);
  });

  type MemberEventRoleParams = { organizationId: string; membershipId: string };
  const memberEventRoleParams = {
    type: "object", additionalProperties: false, required: ["organizationId", "membershipId"],
    properties: {
      organizationId: { type: "string", pattern: uuidPattern }, membershipId: { type: "string", pattern: uuidPattern },
    },
  };
  server.get<{Params:MemberEventRoleParams;Querystring:{eventId?:string;offset?:number}}>(`${organizationAccessPath}/memberships/:membershipId/access-inspection`,{
    preValidation:async request=>{
      if(Object.keys(request.query).some(key=>!["eventId","offset"].includes(key)))
        throw new ApiError(400,"INVALID_REQUEST","Select an exact event scope and source-history page.");
    },
    schema:{params:memberEventRoleParams,querystring:{type:"object",additionalProperties:false,properties:{
      eventId:{type:"string",pattern:uuidPattern},offset:{type:"integer",minimum:0,maximum:100000},
    }}},
  },(request,reply)=>{
    reply.header("cache-control","no-store, private");
    const principal=registryPrincipal(request,request.params.organizationId),session=principal.sessionId;
    if(!session||!isUuid(session))throw new ApiError(401,"UNAUTHENTICATED","Sign in again to inspect current member access.");
    return withRegistryRead(reply,principal,
      "SELECT eogp.read_tenant_member_access_inspection($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::integer) AS result",
      [session,request.params.membershipId,request.query.eventId??null,request.query.offset??0]);
  });
  const memberEventRolePath = `${organizationAccessPath}/memberships/:membershipId/event-role-grants`;
  function withMemberEventRole(
    request: FastifyRequest, reply: FastifyReply, params: MemberEventRoleParams,
    roleId: string | null, eventId: string | null, grantId: string | null, expiresAt?: string | null,
  ) {
    const principal = registryPrincipal(request, params.organizationId);
    const scope = [principal.organizationId, principal.membershipId];
    return withCommand(request, reply.header("cache-control", "no-store, private"),
      grantId ? "organization.event_role.revoke" : "organization.event_role.grant",
      { membershipId: params.membershipId, roleId, eventId, grantId, ...(expiresAt === undefined ? {} : { expiresAt }) }, async (client) => {
        const result = await client.query<ResultRow>(
          grantId
            ? "SELECT eogp.write_member_event_role($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid) AS result"
            : "SELECT eogp.grant_member_event_role($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::timestamptz) AS result",
          [...scope, params.membershipId, roleId, eventId, grantId ?? expiresAt ?? null]);
        return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
      }, async (client) => {
        await client.query("SELECT eogp.assert_staff_event_replay_permission($1::uuid,NULL,$2::uuid,'organization.manage')", scope);
      }, grantId ? 200 : 201);
  }
  type GrantEventRoleBody = JsonRequestBody<"/organizations/{organizationId}/memberships/{membershipId}/event-role-grants", "post">;
  server.post<{ Params: MemberEventRoleParams; Body: GrantEventRoleBody }>(memberEventRolePath, {
    schema: {
      params: memberEventRoleParams, headers: idempotencyHeaders,
      body: { type: "object", additionalProperties: false, required: ["roleId", "eventId"],
        properties: { roleId: { type: "string", pattern: uuidPattern }, eventId: { type: "string", pattern: uuidPattern },
          expiresAt: { type: ["string", "null"], format: "date-time" } } },
    },
  }, (request, reply) => withMemberEventRole(request, reply, request.params, request.body.roleId, request.body.eventId, null, request.body.expiresAt));

  server.post<{ Params: MemberEventRoleParams & { grantId: string } }>(`${memberEventRolePath}/:grantId/revoke`, {
    schema: {
      params: { ...memberEventRoleParams, required: ["organizationId", "membershipId", "grantId"],
        properties: { ...memberEventRoleParams.properties, grantId: { type: "string", pattern: uuidPattern } } },
      headers: idempotencyHeaders,
    },
  }, (request, reply) => withMemberEventRole(request, reply, request.params, null, null, request.params.grantId));

  type MembershipAccessParams = { organizationId: string; membershipId: string };
  type MembershipAccessBody = JsonRequestBody<"/organizations/{organizationId}/memberships/{membershipId}/access-state", "post">;
  server.post<{ Params: MembershipAccessParams; Body: MembershipAccessBody }>(
    `${organizationAccessPath}/memberships/:membershipId/access-state`, {
      schema: {
        params: memberEventRoleParams, headers: idempotencyHeaders,
        body: {
          type: "object", additionalProperties: false, required: ["status", "expectedRevision"],
          properties: { status: { type: "string", enum: ["active", "suspended"] }, expectedRevision: personRevision },
        },
      },
    }, (request, reply) => {
      const principal = registryPrincipal(request, request.params.organizationId);
      const scope = [principal.organizationId,principal.membershipId];
      return withCommand(request, reply.header("cache-control", "no-store, private"), "organization.membership.access",
        { membershipId: request.params.membershipId, ...request.body }, async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.set_organization_membership_access($1::uuid,$2::uuid,$3::uuid,$4::integer,$5::text) AS result",
            [...scope,request.params.membershipId,request.body.expectedRevision,request.body.status]);
          return (result.rows[0]?.result ?? {}) as Record<string,unknown>;
        }, async (client) => {
          await client.query("SELECT eogp.assert_staff_event_replay_permission($1::uuid,NULL,$2::uuid,'organization.manage')",scope);
        }, 200);
    });

  server.post<{ Params: OrganizationAccessParams; Body: { query?: string; offset?: number } }>(
    `${organizationAccessPath}/memberships/search`, {
      schema: {
        params: organizationInquiryParams,
        body: {type:"object",additionalProperties:false,properties:{
          query:{type:"string",maxLength:200},offset:{type:"integer",minimum:0,maximum:100000},
        }},
      },
    }, (request,reply) => {
      const query = request.body.query?.trim() ?? "";
      if (/[\p{Cc}\p{Cs}]/u.test(query)) throw new ApiError(400,"VALIDATION_FAILED","Enter a valid member search.");
      return withRegistryRead(reply,registryPrincipal(request,request.params.organizationId),
        "SELECT eogp.search_organization_access_members($1::uuid,$2::uuid,$3::integer,$4::text) AS result",
        [request.body.offset ?? 0,query]);
    });

  const organizationProfilePath = `${organizationAccessPath}/profile`;
  server.get<{ Params: OrganizationAccessParams }>(organizationProfilePath, {
    schema: { params: organizationInquiryParams },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request, request.params.organizationId),
    "SELECT eogp.read_organization_profile($1::uuid,$2::uuid) AS result", []));

  type OrganizationProfileBody = JsonRequestBody<"/organizations/{organizationId}/profile", "patch">;
  server.patch<{ Params: OrganizationAccessParams; Body: OrganizationProfileBody }>(organizationProfilePath, {
    preValidation: async request => {
      const body=request.body as Record<string,unknown>;
      if(Object.keys(request.query??{}).length || body&&typeof body==='object'&&Object.keys(body).some(key=>!['name','operatingProfile','defaultTimezone','expectedRevision','contactDetails'].includes(key)))throw new ApiError(400,'VALIDATION_FAILED','Unsupported organization profile fields.');
      const contact=body?.contactDetails;
      if(contact!==undefined&&(contact===null||typeof contact!=='object'||Array.isArray(contact)||Object.values(contact).some(value=>value!==null&&typeof value!=='string')))throw new ApiError(400,'VALIDATION_FAILED','Organization contacts must be text or null.');
      if(contact&&typeof contact==='object'&&!Array.isArray(contact)&&Object.keys(contact).some(key=>!['email','phone','website','address'].includes(key)))throw new ApiError(400,'VALIDATION_FAILED','Unsupported organization contact fields.');
    },
    schema: {
      params: organizationInquiryParams, headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false, required: ["name","operatingProfile","defaultTimezone","expectedRevision"],
        properties: {
          name: {type:"string",minLength:1,maxLength:250},
          operatingProfile: {type:"string",enum:["venue_provider","event_organizer","hybrid"]},
          defaultTimezone: {type:"string",minLength:1,maxLength:100},
          expectedRevision: personRevision,
          contactDetails:{type:'object',additionalProperties:false,properties:{email:{type:['string','null'],maxLength:254},phone:{type:['string','null'],maxLength:100},website:{type:['string','null'],maxLength:1000},address:{type:['string','null'],maxLength:2000}}},
        },
      },
    },
  }, (request, reply) => {
    const principal = registryPrincipal(request,request.params.organizationId);
    const {name,operatingProfile,defaultTimezone,expectedRevision,contactDetails} = request.body;
    if(!principal.sessionId||!isUuid(principal.sessionId))throw new ApiError(401,"UNAUTHENTICATED","Sign in again to update the organization profile.");
    const session=principal.sessionId;
    if(contactDetails?.website?.trim()){try{const website=new URL(contactDetails.website.trim());if(!["http:","https:"].includes(website.protocol)||website.username||website.password||/[\s\\]/u.test(contactDetails.website.trim()))throw Error();}catch{throw new ApiError(400,"VALIDATION_FAILED","Enter an HTTP or HTTPS website without embedded credentials.");}}
    if (!name.trim() || /[\p{Cc}\p{Cs}]/u.test(name+defaultTimezone)) {
      throw new ApiError(400,"VALIDATION_FAILED","Enter valid organization settings.");
    }
    if(contactDetails?.email?.trim()&&!/^[^\s@]+@[^\s@]+$/u.test(contactDetails.email.trim()))throw new ApiError(400,'VALIDATION_FAILED','Enter a valid organization contact email.');
    const scope = [principal.organizationId,principal.membershipId,session];
    const authorize=async(client:PoolClient)=>{await client.query('SELECT eogp.assert_organization_profile_update_authority($1::uuid,$2::uuid,$3::uuid)',scope);};
    return withCommand(request,reply.header("cache-control","no-store, private"),"organization.profile.update",request.body,
      async client => {
        const result = await client.query<ResultRow>(
          "SELECT eogp.update_organization_profile($1::uuid,$2::uuid,$3::uuid,$4::integer,$5::text,$6::text,$7::text,$8::jsonb) AS result",
          [...scope,expectedRevision,name.trim(),operatingProfile,defaultTimezone.trim(),contactDetails===undefined?null:JSON.stringify(contactDetails)]);
        return (result.rows[0]?.result ?? {}) as Record<string,unknown>;
      },authorize,200,async client=>{await client.query('SET CONSTRAINTS ALL IMMEDIATE');await authorize(client);});
  });

  server.get<{Params:OrganizationAccessParams;Querystring:{offset?:number}}>(`${organizationAccessPath}/collaboration-grants`,{
    schema:{params:organizationInquiryParams,querystring:{type:"object",additionalProperties:false,properties:{offset:{type:"integer",minimum:0,maximum:100000}}}},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request,request.params.organizationId),
    "SELECT eogp.list_staff_collaboration_grants($1::uuid,$2::uuid,$3::integer) AS result",[request.query.offset??0]));
  const collaborationGrantParams={type:"object",additionalProperties:false,required:["grantId"],properties:{grantId:{type:"string",pattern:uuidPattern}}};
  server.get<{Params:{grantId:string}}>("/collaboration-grants/:grantId",{schema:{params:collaborationGrantParams}},
    (request,reply)=>withRegistryRead(reply,registryPrincipal(request),"SELECT eogp.read_staff_collaboration_grant($1::uuid,$2::uuid,$3::uuid) AS result",[request.params.grantId]));
  for(const action of ["accept","revoke"] as const){
    server.post<{Params:{grantId:string};Body:{reason?:string;expectedReviewFingerprint?:string}}>(`/collaboration-grants/:grantId/${action}`,{
      schema:{params:collaborationGrantParams,headers:idempotencyHeaders,body:action==="accept"?{type:"object",additionalProperties:false,properties:{expectedReviewFingerprint:{type:"string",pattern:"^[a-f0-9]{64}$"}}}:{type:"object",additionalProperties:false,required:["reason"],properties:{reason:{type:"string",minLength:3,maxLength:2000}}}},
    },(request,reply)=>{
      const principal=registryPrincipal(request);const grantId=request.params.grantId.toLowerCase();const reason=action==="revoke"?request.body.reason?.trim()??null:null;
      if(action==="revoke" && (!reason || reason.length<3 || /[\p{Cc}\p{Cs}]/u.test(reason)))throw new ApiError(400,"VALIDATION_FAILED","Enter a valid revocation reason.");
      const expected=action==="accept"?request.body.expectedReviewFingerprint:null;
      const scope=[principal.organizationId,principal.membershipId,grantId,action];
      return withCommand(request,reply.header("cache-control","no-store, private"),`collaboration.grant.${action}`,{grantId,reason,...(expected?{expectedReviewFingerprint:expected}:{})},async client=>{
        const result=expected
          ?await client.query<ResultRow>("SELECT eogp.accept_reviewed_collaboration_grant($1::uuid,$2::uuid,$3::uuid,$4::text) AS result",[...scope.slice(0,3),expected])
          :await client.query<ResultRow>("SELECT eogp.staff_collaboration_grant_action($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text) AS result",[...scope,reason]);
        return (result.rows[0]?.result??{}) as Record<string,unknown>;
      },async client=>{
        if(expected)await client.query("SELECT eogp.assert_reviewed_collaboration_acceptance($1::uuid,$2::uuid,$3::uuid,$4::text)",[...scope.slice(0,3),expected]);
        else await client.query("SELECT eogp.assert_staff_collaboration_action($1::uuid,$2::uuid,$3::uuid,$4::text)",scope);
      },200);
    });
  }

  server.post<{ Params: OrganizationAccessParams; Body: { offset?: number; query?: string } }>(
    `${organizationAccessPath}/disruption-bookings/search`, {
      schema: { params: organizationInquiryParams, body: {
        type:"object",additionalProperties:false,properties:{
          offset:{type:"integer",minimum:0,maximum:100000},query:{type:"string",maxLength:80},
        },
      }},
    }, (request,reply) => withRegistryRead(reply,registryPrincipal(request,request.params.organizationId),
      "SELECT eogp.list_booking_disruption_workspace($1::uuid,$2::uuid,$3::integer,$4::text) AS result",
      [request.body.offset ?? 0,request.body.query ?? ""]));

  server.post<{Params:OrganizationAccessParams;Body:{offset?:number;query?:string}}>(`${organizationAccessPath}/booking-references/search`,{
    schema:{params:organizationInquiryParams,body:{type:"object",additionalProperties:false,properties:{offset:{type:"integer",minimum:0,maximum:100000},query:{type:"string",maxLength:80}}}},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request,request.params.organizationId),
    "SELECT eogp.list_booking_disruption_workspace($1::uuid,$2::uuid,$3::integer,$4::text) AS result",[request.body.offset??0,request.body.query??""]));

  const bookingNoticesPath = "/bookings/:bookingId/disruption-notices";
  const bookingNoticeParams = {
    type:"object",additionalProperties:false,required:["bookingId"],
    properties:{bookingId:{type:"string",pattern:uuidPattern}},
  };
  server.get<{ Params:{bookingId:string}; Querystring:{offset?:number} }>(bookingNoticesPath, {
    schema: {params:bookingNoticeParams,querystring:{
      type:"object",additionalProperties:false,properties:{offset:{type:"integer",minimum:0,maximum:100000}},
    }},
  }, (request,reply) => withRegistryRead(reply,registryPrincipal(request),
    "SELECT eogp.read_booking_disruption_notices($1::uuid,$3::uuid,$2::uuid,$4::integer) AS result",
    [request.params.bookingId,request.query.offset ?? 0]));

  const commercialSourceProjection=(value:unknown)=>{
    try{return projectBookingCommercialSource(value);}
    catch{throw new ApiError(500,"BOOKING_COMMERCIAL_SOURCE_INVALID","The recorded commercial source could not be read.");}
  };
  server.get<{Params:{bookingId:string}}>("/bookings/:bookingId/commercial-source",{
    preValidation:async request=>{if(Object.keys(request.query??{}).length||request.body!==undefined&&request.body!==null)throw new ApiError(400,"VALIDATION_FAILED","Commercial source reads do not accept body or query fields.");},
    schema:{params:bookingNoticeParams,querystring:{type:"object",additionalProperties:false,properties:{}}},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),
    "SELECT eogp.read_booking_commercial_source($1::uuid,$3::uuid,$2::uuid) AS result",[request.params.bookingId.toLowerCase()],commercialSourceProjection));

  server.get<{Params:{offerId:string}}>("/booking-offers/:offerId/amendment-customer-preview",{
    preValidation:async request=>{if(Object.keys(request.query??{}).length||request.body!==undefined&&request.body!==null)throw new ApiError(400,"VALIDATION_FAILED","Commercial reviews do not accept body or query fields.");},
    schema:{params:bookingOfferParams,querystring:{type:"object",additionalProperties:false,properties:{}}},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),
    "SELECT eogp.read_booking_amendment_customer_preview($1::uuid,$3::uuid,$2::uuid) AS result",[request.params.offerId.toLowerCase()],value=>{
      try{return projectBookingAmendmentCustomerPreview(value);}
      catch{throw new ApiError(500,"BOOKING_AMENDMENT_CUSTOMER_PREVIEW_INVALID","The customer-facing amendment preview could not be read.");}
    }));

  server.get<{Params:{offerId:string}}>("/booking-offers/:offerId/amendment-capacity-review",{
    preValidation:async request=>{if(Object.keys(request.query??{}).length||request.body!==undefined&&request.body!==null)throw new ApiError(400,"VALIDATION_FAILED","Commercial reviews do not accept body or query fields.");},
    schema:{params:bookingOfferParams,querystring:{type:"object",additionalProperties:false,properties:{}}},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),
    "SELECT eogp.read_booking_amendment_capacity_review($1::uuid,$3::uuid,$2::uuid) AS result",[request.params.offerId.toLowerCase()],value=>{
      try{return projectBookingAmendmentCapacityReview(value);}
      catch{throw new ApiError(500,"BOOKING_AMENDMENT_CAPACITY_REVIEW_INVALID","The amendment capacity review could not be read.");}
    }));

  server.get<{Params:{offerId:string}}>("/booking-offers/:offerId/amendment-review",{
    preValidation:async request=>{if(Object.keys(request.query??{}).length||request.body!==undefined&&request.body!==null)throw new ApiError(400,"VALIDATION_FAILED","Commercial reviews do not accept body or query fields.");},
    schema:{params:bookingOfferParams,querystring:{type:"object",additionalProperties:false,properties:{}}},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),
    "SELECT eogp.read_booking_amendment_commercial_review($1::uuid,$3::uuid,$2::uuid) AS result",[request.params.offerId.toLowerCase()],value=>{
      try{return projectBookingAmendmentCommercialReview(value);}
      catch{throw new ApiError(500,"BOOKING_AMENDMENT_COMMERCIAL_REVIEW_INVALID","The amendment commercial review could not be read.");}
    }));

  server.get<{Params:{draftId:string}}>("/booking-drafts/:draftId/offer-reference",{
    preValidation:async request=>{if(Object.keys(request.query??{}).length||request.body!==undefined&&request.body!==null)throw new ApiError(400,"VALIDATION_FAILED","Offer reference reads do not accept body or query fields.");},
    schema:{params:bookingDraftParams,querystring:{type:"object",additionalProperties:false,properties:{}}},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),
    "SELECT eogp.get_booking_draft_offer_reference($1::uuid,$3::uuid,$2::uuid) AS result",[request.params.draftId],value=>{
      if(!value||typeof value!=="object"||Array.isArray(value))throw new ApiError(500,"BOOKING_OFFER_REFERENCE_INVALID","The draft offer reference could not be read.");
      const data=value as Record<string,unknown>;
      return {draftId:data.draftId,canManageOffer:data.canManageOffer,offerId:data.canManageOffer===true?data.offerId:null};
    }));

  const bookingDatePath="/bookings/:bookingId/date-change-requests";
  server.get<{Params:{bookingId:string};Querystring:{offset?:number}}>(bookingDatePath,{
    schema:{params:bookingNoticeParams,querystring:{type:"object",additionalProperties:false,properties:{offset:{type:"integer",minimum:0,maximum:100000}}}},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),
    "SELECT eogp.read_booking_date_change_context($1::uuid,$3::uuid,$2::uuid,$4::integer) AS result",[request.params.bookingId,request.query.offset??0]));
  type BookingDateTarget=JsonRequestBody<"/bookings/{bookingId}/date-change-requests/preview","post">;
  const bookingDateTargetSchema={type:"string",format:"date-time"} as const;
  server.post<{Params:{bookingId:string};Body:BookingDateTarget}>(`${bookingDatePath}/preview`,{
    schema:{params:bookingNoticeParams,body:{type:"object",additionalProperties:false,required:["proposedReferenceStartsAt"],properties:{proposedReferenceStartsAt:bookingDateTargetSchema}}},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),
    "SELECT eogp.preview_booking_date_change($1::uuid,$3::uuid,$2::uuid,$4::timestamptz) AS result",[request.params.bookingId,request.body.proposedReferenceStartsAt]));
  type BookingDateRecord=JsonRequestBody<"/bookings/{bookingId}/date-change-requests","post">;
  server.post<{Params:{bookingId:string};Body:BookingDateRecord}>(bookingDatePath,{
    schema:{params:bookingNoticeParams,headers:idempotencyHeaders,body:{type:"object",additionalProperties:false,required:["proposedReferenceStartsAt","reviewFingerprint","reason"],properties:{proposedReferenceStartsAt:bookingDateTargetSchema,reviewFingerprint:{type:"string",pattern:"^[a-f0-9]{64}$"},reason:{type:"string",minLength:3,maxLength:2000}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request);const reason=request.body.reason.trim();
    if(reason.length<3||/[\p{Cs}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(reason))throw new ApiError(422,"REASON_REQUIRED","Enter a valid internal explanation.");
    const input={bookingId:request.params.bookingId.toLowerCase(),body:{...request.body,reason,proposedReferenceStartsAt:new Date(request.body.proposedReferenceStartsAt).toISOString()}};
    const scope=[principal.organizationId,input.bookingId,principal.membershipId];
    const authorize=async(client:PoolClient)=>{await client.query("SELECT eogp.assert_booking_date_change_permission($1::uuid,$2::uuid,$3::uuid)",scope);};
    return withCommand(request,reply.header("cache-control","no-store, private"),"booking.date_change_request.record",input,async client=>{
      await authorize(client);const cipher=encryptPrivateText(reason,dependencies.privateFieldEncryptionKey);
      const result=await client.query<ResultRow>("SELECT eogp.record_booking_date_change($1::uuid,$2::uuid,$3::uuid,$4::timestamptz,$5::text,$6::bytea) AS result",[...scope,input.body.proposedReferenceStartsAt,input.body.reviewFingerprint,cipher]);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },authorize,201);
  });
  server.get<{Params:{bookingId:string;requestId:string}}>(`${bookingDatePath}/:requestId`,{
    schema:{params:{type:"object",additionalProperties:false,required:["bookingId","requestId"],properties:{bookingId:{type:"string",pattern:uuidPattern},requestId:{type:"string",pattern:uuidPattern}}}},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),
    "SELECT eogp.read_booking_date_change_detail($1::uuid,$3::uuid,$2::uuid,$4::uuid) AS result",[request.params.bookingId,request.params.requestId],value=>{
      if(!value||typeof value!=="object"||Array.isArray(value))throw new ApiError(500,"BOOKING_DATE_EXPLANATION_INVALID","The stored explanation could not be read.");
      const data=value as Record<string,unknown>;const ciphertext=data.reasonCiphertext;
      if(typeof ciphertext!=="string"||!ciphertext.match(/^[a-f0-9]+$/)||ciphertext.length%2)throw new ApiError(500,"BOOKING_DATE_EXPLANATION_INVALID","The stored explanation could not be read.");
      const reason=decryptPrivateText(Buffer.from(ciphertext,"hex"),dependencies.privateFieldEncryptionKey);
      return {requestId:data.requestId,bookingId:data.bookingId,bookingCode:data.bookingCode,status:data.status,recordedAt:data.recordedAt,
        recordedByMembershipId:data.recordedByMembershipId,sourceBookingRevision:data.sourceBookingRevision,sourceReferenceStartsAt:data.sourceReferenceStartsAt,
        proposedReferenceStartsAt:data.proposedReferenceStartsAt,blocks:data.blocks,reason};
    }));

  const amendmentParams={type:"object",additionalProperties:false,required:["bookingId","requestId"],properties:{bookingId:{type:"string",pattern:uuidPattern},requestId:{type:"string",pattern:uuidPattern}}} as const;
  const amendmentPath=`${bookingDatePath}/:requestId/amendment-draft`;
  const amendmentRecord=(value:unknown):Record<string,unknown>=>{
    if(!value||typeof value!=="object"||Array.isArray(value))throw new ApiError(500,"BOOKING_AMENDMENT_PROJECTION_INVALID","The amendment preparation could not be read.");
    return value as Record<string,unknown>;
  };
  const amendmentValues=(data:Record<string,unknown>,organizationId:string):Record<string,unknown>=>{
    const key=dependencies.contactEncryptionKey;
    if(!key||key.length!==32)throw new ApiError(503,"BOOKING_DRAFT_ENCRYPTION_UNAVAILABLE","Booking draft value encryption is not configured.");
    let values:Record<string,unknown>;
    try{
      const projection=decryptBookingDraftProjection({currentRevision:{valuesSnapshot:data.sourceValuesSnapshot}},key,organizationId);
      values=(projection.currentRevision as {values:Record<string,unknown>}).values;
    }catch{throw new ApiError(409,"BOOKING_AMENDMENT_SOURCE_UNAVAILABLE","The original draft answers require explicit source review.");}
    const requested=values.requested;
    const normalized={...values,requested:{...(requested&&typeof requested==="object"&&!Array.isArray(requested)?requested:{}),startAt:data.requestedStart,endAt:data.requestedEnd,timezone:data.timezone}};
    assertBoundedAnswerValues(normalized);
    assertBoundedAnswerValues(data.spaceLines);
    assertBoundedAnswerValues(data.resourceLines);
    return normalized;
  };
  server.get<{Params:{bookingId:string;requestId:string}}>(`${amendmentPath}-context`,{
    preValidation:async request=>{if(Object.keys(request.query??{}).length||request.body!==undefined&&request.body!==null)throw new ApiError(400,"VALIDATION_FAILED","Amendment preparation reads do not accept body or query fields.");},
    schema:{params:amendmentParams,querystring:{type:"object",additionalProperties:false,properties:{}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request);
    return withRegistryRead(reply,principal,"SELECT eogp.read_booking_date_amendment_preparation($1::uuid,$3::uuid,$4::uuid,$2::uuid,false) AS result",[request.params.bookingId,request.params.requestId],value=>{
      const data=amendmentRecord(value);
      const base={bookingId:data.bookingId,bookingCode:data.bookingCode,requestId:data.requestId,canPrepare:data.canPrepare,advisoryOnly:true,existingDraft:data.existingDraft};
      if(data.existingDraft)return base;
      amendmentValues(data,principal.organizationId);
      return {...base,requestedStart:data.requestedStart,requestedEnd:data.requestedEnd,timezone:data.timezone,
        spaceLineCount:Array.isArray(data.spaceLines)?data.spaceLines.length:0,resourceLineCount:Array.isArray(data.resourceLines)?data.resourceLines.length:0,
        blocks:data.blocks,reviewFingerprint:data.reviewFingerprint};
    });
  });
  type PrepareAmendmentBody=JsonRequestBody<"/bookings/{bookingId}/date-change-requests/{requestId}/amendment-draft","post">;
  server.post<{Params:{bookingId:string;requestId:string};Body:PrepareAmendmentBody}>(amendmentPath,{
    preValidation:async request=>{if(Object.keys(request.query??{}).length||request.body&&typeof request.body==="object"&&Object.keys(request.body).some(key=>!["reviewFingerprint","reason"].includes(key)))throw new ApiError(400,"VALIDATION_FAILED","Unsupported amendment preparation fields.");},
    schema:{params:amendmentParams,headers:idempotencyHeaders,body:{type:"object",additionalProperties:false,required:["reviewFingerprint","reason"],properties:{reviewFingerprint:{type:"string",pattern:"^[a-f0-9]{64}$"},reason:{type:"string",minLength:3,maxLength:2000}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request),reason=request.body.reason.trim();
    if(reason.length<3||/[\p{Cs}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(reason))throw new ApiError(422,"REASON_REQUIRED","Enter a valid internal explanation.");
    const input={bookingId:request.params.bookingId.toLowerCase(),requestId:request.params.requestId.toLowerCase(),body:{...request.body,reason}};
    const scope=[principal.organizationId,input.bookingId,input.requestId,principal.membershipId];
    return withCommand(request,reply.header("cache-control","no-store, private"),"booking.date_amendment.prepare",input,async client=>{
      // Take the owning update lock before decryption; concurrent preparations
      // must not both take share locks and then attempt an upgrade.
      const read=await client.query<ResultRow>("SELECT eogp.read_booking_date_amendment_preparation($1::uuid,$2::uuid,$3::uuid,$4::uuid,true) AS result",scope);
      const data=amendmentRecord(read.rows[0]?.result);
      if(data.existingDraft)throw new ApiError(409,"BOOKING_AMENDMENT_ALREADY_PREPARED","This date request already has a retained proposal draft.");
      const values=amendmentValues(data,principal.organizationId);
      const cipher=encryptContactValue(JSON.stringify(values),dependencies.contactEncryptionKey!,{organizationId:principal.organizationId,contactKind:"other"});
      const result=await client.query<ResultRow>("SELECT eogp.create_booking_date_amendment_draft($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::bytea,$7::text) AS result",[...scope,input.body.reviewFingerprint,cipher,reason]);
      return amendmentRecord(result.rows[0]?.result);
    },async client=>{await client.query("SELECT eogp.assert_booking_date_amendment_receipt($1::uuid,$2::uuid,$3::uuid,$4::uuid)",scope);},201);
  });

  const noticeInput=(bodyKeys:readonly string[],queryKeys:readonly string[]=[])=>async(request:FastifyRequest)=>{
    for(const [value,keys] of [[request.body,bodyKeys],[request.query,queryKeys]] as const){
      if(value&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).some(key=>!keys.includes(key)))throw new ApiError(400,"VALIDATION_FAILED","Unsupported booking notice delivery fields.");
    }
  };
  const noticeEmailPath="/bookings/:bookingId/disruption-notices/:noticeId/email-deliveries";
  const noticeEmailParams={type:"object",additionalProperties:false,required:["bookingId","noticeId"],properties:{bookingId:{type:"string",pattern:uuidPattern},noticeId:{type:"string",pattern:uuidPattern}}} as const;
  const noticeDeliveryPath="/bookings/:bookingId/notice-email-deliveries/:deliveryId";
  const noticeDeliveryParams={type:"object",additionalProperties:false,required:["bookingId","deliveryId"],properties:{bookingId:{type:"string",pattern:uuidPattern},deliveryId:{type:"string",pattern:uuidPattern}}} as const;
  const noticePageQuery={type:"object",additionalProperties:false,properties:{offset:{type:"integer",minimum:0,maximum:100000}}} as const;
  const noticeLanguage={type:"string",enum:["en","bs-BA"]} as const;
  const noticeRecord=(value:unknown):Record<string,unknown>=>{
    if(!value||typeof value!=="object"||Array.isArray(value))throw new ApiError(500,"BOOKING_NOTICE_PROJECTION_INVALID","The booking notice delivery could not be read.");
    return value as Record<string,unknown>;
  };
  const noticeReceipt=(value:unknown)=>{
    const data=noticeRecord(value);
    return {deliveryId:data.deliveryId,noticeId:data.noticeId,contactId:data.contactId,status:data.status,attemptCount:data.attemptCount,deliveryRevision:data.deliveryRevision,
      createdAt:data.createdAt,updatedAt:data.updatedAt,submissionRecordedAt:data.submissionRecordedAt,failureCode:data.failureCode,supersedesDeliveryId:data.supersedesDeliveryId};
  };
  const noticeContact=(value:unknown,organizationId:string,kind:"email"|"other"):string|null=>{
    if(value===null||value===undefined)return null;
    if(!dependencies.contactEncryptionKey||dependencies.contactEncryptionKey.length!==32)throw new ApiError(503,"BOOKING_NOTICE_CONTACT_UNAVAILABLE","Booking contact decryption is currently unavailable.");
    if(typeof value!=="string"||value.length>20000||!value.match(/^[a-f0-9]+$/)||value.length%2)return null;
    try{const text=decryptContactValue(Buffer.from(value,"hex"),dependencies.contactEncryptionKey,{organizationId,contactKind:kind});return kind==="email"?validateBookingDisruptionRecipient(text):text;}catch{return null;}
  };
  const recipientPath="/booking-offers/:offerId/amendment-recipient-authorizations";
  const recipientFingerprint={type:"string",pattern:"^[a-f0-9]{64}$"} as const;
  const recipientInput=(keys:readonly string[],queryKeys:readonly string[]=[])=>async(request:FastifyRequest)=>{
    for(const [value,allowed] of [[request.body,keys],[request.query,queryKeys]] as const)if(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).some(key=>!allowed.includes(key)))throw new ApiError(400,'VALIDATION_FAILED','Unsupported amendment recipient fields.');
  };
  const issueHeaders=(reply:FastifyReply)=>reply.header('Cache-Control','no-store, private').header('Referrer-Policy','no-referrer').header('X-Robots-Tag','noindex, nofollow, noarchive');
  server.get<{Params:{bookingId:string;requestId:string}}>('/bookings/:bookingId/date-change-requests/:requestId/amendment-issue-reference',{
    preValidation:recipientInput([]),schema:{params:{type:'object',additionalProperties:false,required:['bookingId','requestId'],properties:{bookingId:{type:'string',pattern:uuidPattern},requestId:{type:'string',pattern:uuidPattern}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request),bookingId=request.params.bookingId.toLowerCase(),requestId=request.params.requestId.toLowerCase();
    return withRegistryRead(issueHeaders(reply),principal,'SELECT eogp.read_booking_amendment_issue_reference($1::uuid,$3::uuid,$4::uuid,$2::uuid) AS result',[bookingId,requestId],value=>{
      try{const data=projectBookingAmendmentIssueReference(value);if(data.bookingId!==bookingId||data.requestId!==requestId)throw new TypeError('Unexpected retained issue scope.');return data;}
      catch{throw new ApiError(500,'BOOKING_AMENDMENT_ISSUE_HISTORY_INVALID','The retained amendment link reference could not be read.');}
    });
  });
  server.get<{Params:{offerId:string};Querystring:{issueId:string}}>('/booking-offers/:offerId/amendment-fulfillment',{
    preValidation:recipientInput([],['issueId']),schema:{params:bookingOfferParams,querystring:{type:'object',additionalProperties:false,required:['issueId'],properties:{issueId:{type:'string',pattern:uuidPattern}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request),offerId=request.params.offerId.toLowerCase(),issueId=request.query.issueId.toLowerCase();
    return withRegistryRead(issueHeaders(reply),principal,'SELECT eogp.read_booking_amendment_fulfillment($1::uuid,$3::uuid,$4::uuid,$2::uuid) AS result',[offerId,issueId],value=>{
      const data=projectBookingAmendmentFulfillmentReview(value);
      if(data.offerId!==offerId||data.issueId!==issueId)throw new ApiError(500,'BOOKING_AMENDMENT_FULFILLMENT_INVALID','The amendment fulfillment review could not be read.');
      return data;
    });
  });
  server.post<{Params:{offerId:string};Body:{issueId:string;expectedBookingRevision:number;reviewFingerprint:string;reviewedTerms:true}}>('/booking-offers/:offerId/amendment-fulfillment',{
    preValidation:async request=>{
      await recipientInput(['issueId','expectedBookingRevision','reviewFingerprint','reviewedTerms'])(request);
      if((request.body as {reviewedTerms?:unknown}|null)?.reviewedTerms!==true)throw new ApiError(400,'VALIDATION_FAILED','Explicit review of the agreed replacement is required.');
    },schema:{params:bookingOfferParams,headers:idempotencyHeaders,body:{type:'object',additionalProperties:false,required:['issueId','expectedBookingRevision','reviewFingerprint','reviewedTerms'],properties:{issueId:{type:'string',pattern:uuidPattern},expectedBookingRevision:{type:'integer',minimum:1,maximum:2147483647},reviewFingerprint:recipientFingerprint,reviewedTerms:{type:'boolean',const:true}}}},
  },async(request,reply)=>{
    issueHeaders(reply);
    const principal=registryPrincipal(request),offerId=request.params.offerId.toLowerCase(),body={...request.body,issueId:request.body.issueId.toLowerCase()};
    // One intent and the existing canonical command cache; no parallel receipt store.
    if(!dependencies.privateFieldEncryptionKey||dependencies.privateFieldEncryptionKey.length!==32)throw new ApiError(503,'PRIVATE_FIELD_KEY_UNAVAILABLE','Private command protection is not configured.');
    const intent={offerId,...body};let freshEffect=false;
    const authorize=async(client:PoolClient,forNew:boolean)=>{await client.query('SELECT eogp.assert_booking_amendment_apply_receipt($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::boolean)',[principal.organizationId,offerId,body.issueId,principal.membershipId,forNew]);};
    return withCommand(request,reply,'fulfillBookingAmendment',intent,async client=>{
      const result=await client.query<ResultRow>('SELECT eogp.fulfill_booking_amendment($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::text,$7::text) AS result',[principal.organizationId,offerId,body.issueId,principal.membershipId,body.expectedBookingRevision,body.reviewFingerprint,requestHash(intent,dependencies.privateFieldEncryptionKey)]);
      const raw=result.rows[0]?.result as Record<string,unknown>|undefined;
      if(!raw||typeof raw._freshEffect!=='boolean')throw new ApiError(500,'BOOKING_AMENDMENT_FULFILLMENT_INVALID','The amendment receipt could not be read.');
      freshEffect=raw._freshEffect;
      const receipt=projectBookingAmendmentFulfillmentReceipt(raw);
      if(receipt.issueId!==body.issueId)throw new ApiError(500,'BOOKING_AMENDMENT_FULFILLMENT_INVALID','Unexpected amendment receipt scope.');
      return receipt;
    },client=>authorize(client,false),201,client=>authorize(client,freshEffect));
  });
  server.get<{Params:{offerId:string};Querystring:{issueId?:string}}>('/booking-offers/:offerId/amendment-approval-review',{
    preValidation:recipientInput([],['issueId']),schema:{params:bookingOfferParams,querystring:{type:'object',additionalProperties:false,properties:{issueId:{type:'string',pattern:uuidPattern}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request),offerId=request.params.offerId.toLowerCase(),issueId=request.query.issueId?.toLowerCase()??null;
    return withRegistryRead(issueHeaders(reply),principal,'SELECT eogp.read_booking_amendment_approval_review($1::uuid,$3::uuid,$4::uuid,$2::uuid) AS result',[offerId,issueId],value=>{
      try{const data=projectBookingAmendmentApprovalReview(value);if(data.offerId!==offerId||issueId!==null&&data.issueId!==issueId||data.reviewingMembershipId!==principal.membershipId)throw new TypeError('Unexpected approval review scope.');return data;}
      catch{throw new ApiError(500,'BOOKING_AMENDMENT_APPROVAL_REVIEW_INVALID','The amendment approval review could not be read.');}
    });
  });
  server.get<{Params:{offerId:string}}>('/booking-offers/:offerId/amendment-issue-review',{
    preValidation:recipientInput([]),schema:{params:bookingOfferParams},
  },(request,reply)=>{
    const principal=registryPrincipal(request),offerId=request.params.offerId.toLowerCase();
    return withRegistryRead(issueHeaders(reply),principal,'SELECT eogp.read_booking_amendment_offer_issue_review($1::uuid,$3::uuid,$2::uuid) AS result',[offerId],value=>{
      try{
        const data=projectBookingAmendmentIssueReview(value,(cipher,kind)=>noticeContact(cipher,principal.organizationId,kind));
        if(data.reviewContext.offerId!==offerId)throw new TypeError('Unexpected issue review scope.');
        return data;
      }catch(error){
        if(error instanceof BookingAmendmentIssueContactUnavailable||error instanceof ApiError&&error.status===503)throw new ApiError(503,'BOOKING_AMENDMENT_ISSUE_CONTACT_UNAVAILABLE','The recorded amendment recipient cannot currently be read.');
        throw new ApiError(500,'BOOKING_AMENDMENT_ISSUE_REVIEW_INVALID','The exact amendment issue review could not be read.');
      }
    });
  });
  server.get<{Params:{offerId:string};Querystring:{beforeIssueId?:string}}>('/booking-offers/:offerId/amendment-issues',{
    preValidation:recipientInput([],['beforeIssueId']),schema:{params:bookingOfferParams,querystring:{type:'object',additionalProperties:false,properties:{beforeIssueId:{type:'string',pattern:uuidPattern}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request),offerId=request.params.offerId.toLowerCase();
    return withRegistryRead(issueHeaders(reply),principal,'SELECT eogp.read_booking_amendment_offer_issues($1::uuid,$3::uuid,$2::uuid,$4::uuid) AS result',[offerId,request.query.beforeIssueId?.toLowerCase()??null],value=>{
      try{
        const data=projectBookingAmendmentOfferIssues(value,(cipher,kind)=>dependencies.contactEncryptionKey?.length===32?noticeContact(cipher,principal.organizationId,kind):null);
        if(data.offerId!==offerId)throw new TypeError('Unexpected amendment issue history scope.');
        return data;
      }catch{throw new ApiError(500,'BOOKING_AMENDMENT_ISSUE_HISTORY_INVALID','The retained amendment issues could not be read.');}
    });
  });
  server.post<{Params:{offerId:string};Body:BookingAmendmentIssueBody}>('/booking-offers/:offerId/amendment-issue',{
    preValidation:async request=>{
      await recipientInput(['reviewFingerprint','publicationConfirmed'])(request);
      const body=request.body as Record<string,unknown>|null;
      if(!body||typeof body.reviewFingerprint!=='string'||body.publicationConfirmed!==true)throw new ApiError(400,'VALIDATION_FAILED','Explicit amendment publication confirmation is required.');
    },schema:{params:bookingOfferParams,headers:idempotencyHeaders,body:{type:'object',additionalProperties:false,required:['reviewFingerprint','publicationConfirmed'],properties:{reviewFingerprint:recipientFingerprint,publicationConfirmed:{type:'boolean',const:true}}}},
  },async(request,reply)=>{
    issueHeaders(reply);
    const principal=registryPrincipal(request),offerId=request.params.offerId.toLowerCase(),capabilityKey=dependencies.bookingCapabilityKey,idempotencyKey=request.headers['idempotency-key'];
    if(!capabilityKey||capabilityKey.length!==32)throw new ApiError(503,'BOOKING_CAPABILITY_KEY_UNAVAILABLE','Customer offer capability issuance is not configured.');
    if(typeof idempotencyKey!=='string')throw new ApiError(400,'IDEMPOTENCY_KEY_REQUIRED','A valid Idempotency-Key header is required.');
    const acceptanceToken=createHmac('sha256',capabilityKey).update(JSON.stringify({purpose:'eventor:booking-amendment-offer-capability:v1',organizationId:principal.organizationId,membershipId:principal.membershipId,offerId,reviewFingerprint:request.body.reviewFingerprint,idempotencyKey}),'utf8').digest('base64url');
    const tokenHash=createHash('sha256').update(acceptanceToken,'utf8').digest('hex');
    const command=await runIdempotentCommand(dependencies,principal,'booking.amendment.offer.issue',idempotencyKey,{offerId,body:request.body},async client=>{
      const result=await client.query<ResultRow>('SELECT eogp.issue_booking_amendment_offer_agreement($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text) AS result',[principal.organizationId,offerId,principal.membershipId,request.body.reviewFingerprint,tokenHash,idempotencyKey]);
      try{return projectBookingAmendmentIssueReceipt(result.rows[0]?.result);}catch{throw new ApiError(500,'BOOKING_AMENDMENT_ISSUE_RECEIPT_INVALID','The customer amendment issue receipt could not be read.');}
    },async client=>{await client.query('SELECT eogp.assert_booking_amendment_offer_issue_receipt($1::uuid,$2::uuid,$3::uuid,$4::text)',[principal.organizationId,offerId,principal.membershipId,tokenHash]);});
    let data;
    try{data=projectBookingAmendmentIssueReceipt(command.body.data);}catch{throw new ApiError(500,'BOOKING_AMENDMENT_ISSUE_RECEIPT_INVALID','The recorded customer amendment issue receipt could not be read.');}
    // Only the deterministic hash is persisted. Raw credentials never enter the
    // stored idempotency body, audit metadata or retained status projections.
    return reply.code(command.status).send({data:{...data,acceptanceToken}});
  });
  server.post<{Params:{offerId:string;issueId:string};Body:Record<string,never>}>('/booking-offers/:offerId/amendment-issues/:issueId/link',{
    preValidation:recipientInput([]),schema:{params:{type:'object',additionalProperties:false,required:['offerId','issueId'],properties:{offerId:{type:'string',pattern:uuidPattern},issueId:{type:'string',pattern:uuidPattern}}},body:{type:'object',additionalProperties:false}},
  },async(request,reply)=>{
    issueHeaders(reply);
    const principal=registryPrincipal(request),offerId=request.params.offerId.toLowerCase(),issueId=request.params.issueId.toLowerCase(),key=dependencies.bookingCapabilityKey;
    if(!key||key.length!==32)throw new ApiError(503,'BOOKING_CAPABILITY_KEY_UNAVAILABLE','Customer offer capability issuance is not configured.');
    const client=await dependencies.pool.connect();
    try{
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[principal.organizationId,principal.membershipId]);
      const result=await client.query<ResultRow>('SELECT eogp.read_booking_amendment_offer_link_material($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result',[principal.organizationId,offerId,issueId,principal.membershipId]);
      const material=result.rows[0]?.result as Record<string,unknown>|undefined;
      if(!material||typeof material.derivationNonce!=='string'||material.derivationNonce.length<8||material.derivationNonce.length>200||typeof material.reviewFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(material.reviewFingerprint)||typeof material.expectedTokenHash!=='string'||!/^[a-f0-9]{64}$/.test(material.expectedTokenHash))throw new ApiError(500,'BOOKING_AMENDMENT_ISSUE_RECEIPT_INVALID','The customer link receipt could not be read.');
      let data;try{data=projectBookingAmendmentIssueReceipt(material.receipt);}catch{throw new ApiError(500,'BOOKING_AMENDMENT_ISSUE_RECEIPT_INVALID','The customer link receipt could not be read.');}
      if(data.offerId!==offerId||data.issueId!==issueId)throw new ApiError(500,'BOOKING_AMENDMENT_ISSUE_RECEIPT_INVALID','The customer link receipt has an unexpected scope.');
      const acceptanceToken=createHmac('sha256',key).update(JSON.stringify({purpose:'eventor:booking-amendment-offer-capability:v1',organizationId:principal.organizationId,membershipId:principal.membershipId,offerId,reviewFingerprint:material.reviewFingerprint,idempotencyKey:material.derivationNonce}),'utf8').digest('base64url');
      if(!timingSafeEqual(createHash('sha256').update(acceptanceToken,'utf8').digest(),Buffer.from(material.expectedTokenHash,'hex')))throw new ApiError(503,'BOOKING_CAPABILITY_KEY_UNAVAILABLE','The original customer link key is unavailable.');
      await client.query('COMMIT');
      return reply.send({data:{...data,acceptanceToken}});
    }catch(error){try{await client.query('ROLLBACK');}catch{/* Preserve original failure. */}throw databaseError(error);}
    finally{client.release();}
  });
  server.post<{Params:{offerId:string;issueId:string};Body:Record<string,never>}>('/booking-offers/:offerId/amendment-issues/:issueId/revoke',{
    preValidation:recipientInput([]),schema:{params:{type:'object',additionalProperties:false,required:['offerId','issueId'],properties:{offerId:{type:'string',pattern:uuidPattern},issueId:{type:'string',pattern:uuidPattern}}},headers:idempotencyHeaders,body:{type:'object',additionalProperties:false}},
  },(request,reply)=>{
    const principal=registryPrincipal(request),input={offerId:request.params.offerId.toLowerCase(),issueId:request.params.issueId.toLowerCase()};
    return withCommand(request,issueHeaders(reply),'booking.amendment.offer.revoke',input,async client=>{
      const result=await client.query<ResultRow>('SELECT eogp.revoke_booking_amendment_offer_agreement($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result',[principal.organizationId,input.offerId,input.issueId,principal.membershipId]);
      try{return projectBookingAmendmentIssueRevocation(result.rows[0]?.result);}catch{throw new ApiError(500,'BOOKING_AMENDMENT_ISSUE_REVOCATION_INVALID','The amendment link revocation receipt could not be read.');}
    },async client=>{await authorizeBookingCommercialReplay(client,principal,'booking.manage');});
  });
  server.get<{Params:{offerId:string};Querystring:{beforeEventId?:string}}>("/booking-offers/:offerId/amendment-recipient-history",{
    preValidation:recipientInput([],['beforeEventId']),schema:{params:bookingOfferParams,querystring:{type:'object',additionalProperties:false,properties:{beforeEventId:{type:'string',pattern:uuidPattern}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request);
    return withRegistryRead(reply,principal,"SELECT eogp.read_booking_amendment_recipient_history($1::uuid,$3::uuid,$2::uuid,$4::uuid) AS result",[request.params.offerId.toLowerCase(),request.query.beforeEventId?.toLowerCase()??null],value=>{
      try{return projectBookingAmendmentRecipientHistory(value,(cipher,kind)=>noticeContact(cipher,principal.organizationId,kind));}
      catch(error){if(error instanceof ApiError&&error.status===503)throw new ApiError(503,'BOOKING_AMENDMENT_RECIPIENT_HISTORY_UNAVAILABLE','Recorded contact decryption is currently unavailable.');throw new ApiError(500,'BOOKING_AMENDMENT_RECIPIENT_HISTORY_INVALID','The amendment recipient history could not be read.');}
    });
  });
  server.get<{Params:{offerId:string};Querystring:{offset?:number}}>("/booking-offers/:offerId/amendment-recipient-review",{
    preValidation:recipientInput([],['offset']),schema:{params:bookingOfferParams,querystring:noticePageQuery},
  },(request,reply)=>{
    const principal=registryPrincipal(request);
    return withRegistryRead(reply,principal,"SELECT eogp.read_booking_amendment_recipient_review($1::uuid,$3::uuid,$2::uuid,$4::integer) AS result",[request.params.offerId.toLowerCase(),request.query.offset??0],value=>{
      try{return projectBookingAmendmentRecipientReview(value,(cipher,kind)=>noticeContact(cipher,principal.organizationId,kind));}
      catch(error){if(error instanceof ApiError&&error.status===503)throw new ApiError(503,'BOOKING_AMENDMENT_RECIPIENT_UNAVAILABLE','Booking contact decryption is currently unavailable.');throw new ApiError(500,'BOOKING_AMENDMENT_RECIPIENT_INVALID','The amendment recipient review could not be read.');}
    });
  });
  type RecipientAuthorizationBody=JsonRequestBody<"/booking-offers/{offerId}/amendment-recipient-authorizations","post">;
  server.post<{Params:{offerId:string};Body:RecipientAuthorizationBody}>(recipientPath,{
    preValidation:recipientInput(['contactId','selectionFingerprint','authorizationConfirmed']),
    schema:{params:bookingOfferParams,headers:idempotencyHeaders,body:{type:'object',additionalProperties:false,required:['contactId','selectionFingerprint','authorizationConfirmed'],properties:{contactId:{type:'string',pattern:uuidPattern},selectionFingerprint:recipientFingerprint,authorizationConfirmed:{type:'boolean',const:true}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request),input={offerId:request.params.offerId.toLowerCase(),body:{...request.body,contactId:request.body.contactId.toLowerCase()}};
    return withCommand(request,reply.header('cache-control','no-store, private'),'booking.amendment.recipient.authorize',input,async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.record_booking_amendment_recipient_authorization($1::uuid,$2::uuid,$3::uuid,'authorize',$4::uuid,$5::text,true) AS result",[principal.organizationId,input.offerId,principal.membershipId,input.body.contactId,input.body.selectionFingerprint]);
      try{return projectBookingAmendmentRecipientReceipt(result.rows[0]?.result);}catch{throw new ApiError(500,'BOOKING_AMENDMENT_RECIPIENT_INVALID','The authorization receipt could not be read.');}
    },async client=>{await client.query('SELECT eogp.assert_booking_amendment_recipient_receipt($1::uuid,$2::uuid,$3::uuid)',[principal.organizationId,input.offerId,principal.membershipId]);});
  });
  type RecipientWithdrawalBody=JsonRequestBody<"/booking-offers/{offerId}/amendment-recipient-authorizations/withdraw","post">;
  server.post<{Params:{offerId:string};Body:RecipientWithdrawalBody}>(`${recipientPath}/withdraw`,{
    preValidation:recipientInput(['withdrawalFingerprint']),schema:{params:bookingOfferParams,headers:idempotencyHeaders,body:{type:'object',additionalProperties:false,required:['withdrawalFingerprint'],properties:{withdrawalFingerprint:recipientFingerprint}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request),input={offerId:request.params.offerId.toLowerCase(),body:request.body};
    return withCommand(request,reply.header('cache-control','no-store, private'),'booking.amendment.recipient.withdraw',input,async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.record_booking_amendment_recipient_authorization($1::uuid,$2::uuid,$3::uuid,'withdraw',NULL,$4::text,false) AS result",[principal.organizationId,input.offerId,principal.membershipId,input.body.withdrawalFingerprint]);
      try{return projectBookingAmendmentRecipientReceipt(result.rows[0]?.result);}catch{throw new ApiError(500,'BOOKING_AMENDMENT_RECIPIENT_INVALID','The withdrawal receipt could not be read.');}
    },async client=>{await client.query('SELECT eogp.assert_booking_amendment_recipient_receipt($1::uuid,$2::uuid,$3::uuid)',[principal.organizationId,input.offerId,principal.membershipId]);});
  });
  const noticeMessage=(value:unknown)=>{try{return renderBookingDisruptionEmail(noticeRecord(value) as unknown as BookingDisruptionEmailFacts);}catch{return null;}};
  const noticePreview=(value:unknown,organizationId:string)=>{
    const data=noticeRecord(value),facts=noticeRecord(data.facts),sender=noticeRecord(data.sender),name=noticeContact(data.contactDisplayNameCiphertext,organizationId,"other"),email=noticeContact(data.recipientCiphertext,organizationId,"email");
    const message=data.supported===true?noticeMessage(facts):null;
    const supported=data.supported===true&&name!==null&&email!==null&&message!==null;
    return {bookingId:data.bookingId,bookingCode:data.bookingCode,contactId:data.contactId,partyRole:data.partyRole,contactName:name,recipientEmail:email,locale:facts.locale,
      sender:{name:sender.name,email:sender.email,replyTo:sender.replyTo},supported,canQueue:supported&&data.canQueue===true,message:supported?message:null,
      existingDelivery:data.existingDelivery?noticeReceipt(data.existingDelivery):null,reviewFingerprint:data.reviewFingerprint};
  };
  server.get<{Params:{bookingId:string};Querystring:{offset?:number}}>("/bookings/:bookingId/notice-email-contacts",{
    preValidation:noticeInput([], ["offset"]),schema:{params:bookingNoticeParams,querystring:noticePageQuery},
  },(request,reply)=>{
    const principal=registryPrincipal(request);
    return withRegistryRead(reply,principal,"SELECT eogp.list_booking_disruption_email_contacts($1::uuid,$3::uuid,$2::uuid,$4::integer) AS result",[request.params.bookingId,request.query.offset??0],value=>{
      const data=noticeRecord(value);if(!Array.isArray(data.contacts)||data.contacts.length>50)throw new ApiError(500,"BOOKING_NOTICE_PROJECTION_INVALID","The booking contact choices could not be read.");
      return {contacts:data.contacts.map(value=>{const row=noticeRecord(value),name=noticeContact(row.displayNameCiphertext,principal.organizationId,"other"),email=noticeContact(row.emailCiphertext,principal.organizationId,"email");return{contactId:row.contactId,partyRole:row.partyRole,displayName:name,email,isPrimary:row.isPrimary===true,usable:name!==null&&email!==null};}),nextOffset:data.nextOffset};
    });
  });
  type NoticeEmailPreviewBody=JsonRequestBody<"/bookings/{bookingId}/disruption-notices/{noticeId}/email-deliveries/preview","post">;
  server.post<{Params:{bookingId:string;noticeId:string};Body:NoticeEmailPreviewBody}>(`${noticeEmailPath}/preview`,{
    preValidation:noticeInput(["contactId","locale"]),schema:{params:noticeEmailParams,body:{type:"object",additionalProperties:false,required:["contactId","locale"],properties:{contactId:{type:"string",pattern:uuidPattern},locale:noticeLanguage}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request);
    return withRegistryRead(reply,principal,"SELECT eogp.preview_booking_disruption_email($1::uuid,$3::uuid,$2::uuid,$4::uuid,$5::uuid,$6::text) AS result",[request.params.bookingId,request.params.noticeId,request.body.contactId,request.body.locale],value=>noticePreview(value,principal.organizationId));
  });
  server.get<{Params:{bookingId:string;noticeId:string};Querystring:{offset?:number}}>(noticeEmailPath,{
    preValidation:noticeInput([], ["offset"]),schema:{params:noticeEmailParams,querystring:noticePageQuery},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),
    "SELECT eogp.list_booking_disruption_email_history($1::uuid,$3::uuid,$2::uuid,$4::uuid,$5::integer) AS result",[request.params.bookingId,request.params.noticeId,request.query.offset??0],value=>{
      const data=noticeRecord(value);if(!Array.isArray(data.deliveries)||data.deliveries.length>50)throw new ApiError(500,"BOOKING_NOTICE_PROJECTION_INVALID","The delivery history could not be read.");return{deliveries:data.deliveries.map(noticeReceipt),nextOffset:data.nextOffset};
    }));
  type QueueNoticeEmailBody=JsonRequestBody<"/bookings/{bookingId}/disruption-notices/{noticeId}/email-deliveries","post">;
  server.post<{Params:{bookingId:string;noticeId:string};Body:QueueNoticeEmailBody}>(noticeEmailPath,{
    preValidation:noticeInput(["contactId","locale","reviewFingerprint"]),schema:{params:noticeEmailParams,headers:idempotencyHeaders,body:{type:"object",additionalProperties:false,required:["contactId","locale","reviewFingerprint"],properties:{contactId:{type:"string",pattern:uuidPattern},locale:noticeLanguage,reviewFingerprint:{type:"string",pattern:"^[a-f0-9]{64}$"}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request),input={bookingId:request.params.bookingId.toLowerCase(),noticeId:request.params.noticeId.toLowerCase(),body:{...request.body,contactId:request.body.contactId.toLowerCase()}};
    const scope=[principal.organizationId,input.bookingId,principal.membershipId,input.noticeId,input.body.contactId,input.body.locale];
    const authorize=async(client:PoolClient)=>{await client.query("SELECT eogp.assert_booking_disruption_email_permission($1::uuid,$2::uuid,$3::uuid)",scope.slice(0,3));};
    return withCommand(request,reply.header("cache-control","no-store, private"),"booking.disruption_email.queue",input,async client=>{
      await authorize(client);
      const current=await client.query<ResultRow>("SELECT eogp.preview_booking_disruption_email($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::text) AS result",scope);
      const prepared=noticePreview(current.rows[0]?.result,principal.organizationId);
      if(prepared.reviewFingerprint!==input.body.reviewFingerprint)throw new ApiError(412,"PRECONDITION_FAILED","The notice delivery review changed. Reload and review again.");
      if(!prepared.canQueue)throw new ApiError(422,"BOOKING_NOTICE_EMAIL_UNAVAILABLE","The selected notice, contact or SMTP configuration requires another review.");
      const result=await client.query<ResultRow>("SELECT eogp.queue_booking_disruption_email($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::text,$7::text) AS result",[...scope,input.body.reviewFingerprint]);
      return noticeReceipt(result.rows[0]?.result);
    },authorize,201);
  });
  const noticeDetail=(value:unknown,organizationId:string)=>{
      const data=noticeRecord(value),name=noticeContact(data.contactDisplayNameCiphertext,organizationId,"other"),email=noticeContact(data.recipientCiphertext,organizationId,"email"),message=noticeMessage(data.facts);
      if(!Array.isArray(data.attempts)||data.attempts.length>5)throw new ApiError(500,"BOOKING_NOTICE_PROJECTION_INVALID","The delivery attempts could not be read.");
      const attempts=data.attempts.map(value=>{const a=noticeRecord(value);return{attemptId:a.attemptId,attemptNumber:a.attemptNumber,claimedAt:a.claimedAt,leaseExpiresAt:a.leaseExpiresAt,outcome:a.outcome,failureCode:a.failureCode,providerMessageReference:a.providerMessageReference,recordedAt:a.recordedAt};});
      let reconciliation:Record<string,unknown>|null=null;
      if(data.reconciliation){const r=noticeRecord(data.reconciliation);if(typeof r.reasonCiphertext!=="string"||!r.reasonCiphertext.match(/^[a-f0-9]+$/)||r.reasonCiphertext.length%2)throw new ApiError(500,"BOOKING_NOTICE_REASON_INVALID","The stored delivery explanation could not be read.");
        if(!dependencies.privateFieldEncryptionKey||dependencies.privateFieldEncryptionKey.length!==32)throw new ApiError(503,"PRIVATE_FIELD_ENCRYPTION_UNAVAILABLE","Private delivery explanations are currently unavailable.");
        let reason:string;try{reason=decryptPrivateText(Buffer.from(r.reasonCiphertext,"hex"),dependencies.privateFieldEncryptionKey);}catch{throw new ApiError(500,"BOOKING_NOTICE_REASON_INVALID","The stored delivery explanation could not be read.");}
        reconciliation={reconciliationId:r.reconciliationId,outcome:r.outcome,recordedAt:r.recordedAt,recordedByMembershipId:r.recordedByMembershipId,reason,providerMessageReference:r.providerMessageReference};
      }
      return{delivery:noticeReceipt(data.delivery),partyRole:data.partyRole,contactName:name,recipientEmail:email,requestedByMembershipId:data.requestedByMembershipId,providerMessageReference:data.providerMessageReference,message,attempts,reconciliation,canReconcile:data.canReconcile===true&&name!==null&&email!==null&&message!==null,reviewFingerprint:data.reviewFingerprint};
  };
  server.get<{Params:{bookingId:string;deliveryId:string}}>(noticeDeliveryPath,{preValidation:noticeInput([]),schema:{params:noticeDeliveryParams}},(request,reply)=>{
    const principal=registryPrincipal(request);
    return withRegistryRead(reply,principal,"SELECT eogp.read_booking_disruption_email_detail($1::uuid,$3::uuid,$2::uuid,$4::uuid) AS result",[request.params.bookingId,request.params.deliveryId],value=>{
      return noticeDetail(value,principal.organizationId);
    });
  });
  type ReconcileNoticeEmailBody=JsonRequestBody<"/bookings/{bookingId}/notice-email-deliveries/{deliveryId}/reconcile","post">;
  server.post<{Params:{bookingId:string;deliveryId:string};Body:ReconcileNoticeEmailBody}>(`${noticeDeliveryPath}/reconcile`,{
    preValidation:noticeInput(["outcome","reviewFingerprint","reason","providerMessageReference"]),schema:{params:noticeDeliveryParams,headers:idempotencyHeaders,body:{type:"object",additionalProperties:false,required:["outcome","reviewFingerprint","reason","providerMessageReference"],properties:{outcome:{type:"string",enum:["confirmed_sent","confirmed_not_sent"]},reviewFingerprint:{type:"string",pattern:"^[a-f0-9]{64}$"},reason:{type:"string",minLength:3,maxLength:2000},providerMessageReference:{type:["string","null"],maxLength:998}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request),reason=request.body.reason.trim(),reference=request.body.providerMessageReference?.trim()||null;
    if(reason.length<3||/[\p{Cs}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(reason)||(reference!==null&&/[\p{Cc}\p{Cs}]/u.test(reference)))throw new ApiError(422,"REASON_REQUIRED","Enter valid delivery evidence and an internal explanation.");
    const input={bookingId:request.params.bookingId.toLowerCase(),deliveryId:request.params.deliveryId.toLowerCase(),body:{...request.body,reason,providerMessageReference:reference}},scope=[principal.organizationId,input.bookingId,principal.membershipId,input.deliveryId];
    const authorize=async(client:PoolClient)=>{await client.query("SELECT eogp.assert_booking_disruption_email_permission($1::uuid,$2::uuid,$3::uuid)",scope.slice(0,3));};
    return withCommand(request,reply.header("cache-control","no-store, private"),"booking.disruption_email.reconcile",input,async client=>{
      await authorize(client);
      await client.query("SELECT eogp.lock_booking_disruption_email_reconciliation($1::uuid,$2::uuid,$3::uuid,$4::uuid)",scope);
      const current=await client.query<ResultRow>("SELECT eogp.read_booking_disruption_email_detail($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",scope);
      const prepared=noticeDetail(current.rows[0]?.result,principal.organizationId);
      if(prepared.reviewFingerprint!==input.body.reviewFingerprint)throw new ApiError(412,"PRECONDITION_FAILED","The delivery review changed. Reload and review again.");
      if(!prepared.canReconcile)throw new ApiError(422,"BOOKING_NOTICE_EMAIL_UNAVAILABLE","This delivery requires another private evidence review.");
      const cipher=encryptPrivateText(reason,dependencies.privateFieldEncryptionKey);
      const result=await client.query<ResultRow>("SELECT eogp.reconcile_booking_disruption_email($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::bytea,$8::text) AS result",[...scope,input.body.outcome,input.body.reviewFingerprint,cipher,reference]);return noticeReceipt(result.rows[0]?.result);
    },authorize,200);
  });

  type BookingCollaborationBody=JsonRequestBody<"/bookings/{bookingId}/collaboration-grants","post">;
  server.post<{Params:{bookingId:string};Body:BookingCollaborationBody}>("/bookings/:bookingId/collaboration-grants",{
    schema:{params:bookingNoticeParams,headers:idempotencyHeaders,body:{type:"object",additionalProperties:false,required:["granteeOrganizationId","purpose","validFrom","validUntil"],properties:{
      granteeOrganizationId:{type:"string",pattern:uuidPattern},purpose:{type:"string",minLength:1,maxLength:1000},validFrom:{type:"string",format:"date-time"},validUntil:{type:["string","null"],format:"date-time"},
    }}},
  },(request,reply)=>{
    const principal=registryPrincipal(request);const purpose=request.body.purpose.trim();
    if(!purpose || /[\p{Cc}\p{Cs}]/u.test(purpose))throw new ApiError(400,"VALIDATION_FAILED","Enter a valid collaboration purpose.");
    const input={bookingId:request.params.bookingId.toLowerCase(),granteeOrganizationId:request.body.granteeOrganizationId.toLowerCase(),purpose,
      validFrom:new Date(request.body.validFrom).toISOString(),validUntil:request.body.validUntil===null?null:new Date(request.body.validUntil).toISOString()};
    if(input.granteeOrganizationId===principal.organizationId || (input.validUntil!==null && Date.parse(input.validUntil)<=Date.parse(input.validFrom)))throw new ApiError(400,"VALIDATION_FAILED","Enter another recipient organization and a valid period.");
    const scope=[principal.organizationId,input.bookingId,principal.membershipId];const grantId=randomUUID();
    return withCommand(request,reply.header("cache-control","no-store, private"),"booking.collaboration.propose",input,async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.propose_booking_collaboration($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::text,$7::timestamptz,$8::timestamptz) AS result",[...scope,grantId,input.granteeOrganizationId,purpose,input.validFrom,input.validUntil]);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },async client=>{await client.query("SELECT eogp.assert_booking_collaboration_proposal_permission($1::uuid,$2::uuid,$3::uuid)",scope);},201);
  });

  // Existing-account enrollment reuses normal staff sessions. Target enrollment
  // receipts live with their invitation, never in an unrelated source cache.
  const staffInvitationParams = { type: "object", additionalProperties: false, required: ["invitationId"],
    properties: { invitationId: { type: "string", pattern: uuidPattern } } };
  const staffInvitationInput = (keys: readonly string[], queryKeys: readonly string[] = [], confirmation?: string) => async (request: FastifyRequest) => {
    if (request.body !== undefined && (!request.body || typeof request.body !== "object" || Array.isArray(request.body))) {
      throw new ApiError(400, "VALIDATION_FAILED", "Staff invitation input must be an object.");
    }
    for (const [value, allowed] of [[request.body, keys], [request.query, queryKeys]] as const) {
      if (value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).some(key => !allowed.includes(key))) {
        throw new ApiError(400, "VALIDATION_FAILED", "Unsupported staff invitation fields.");
      }
    }
    if (confirmation && (!request.body || typeof request.body !== "object" || (request.body as Record<string, unknown>)[confirmation] !== true)) {
      throw new ApiError(400, "VALIDATION_FAILED", "Explicit staff invitation confirmation is required.");
    }
  };
  const staffInvitationHeaders = (reply: FastifyReply) => reply.header("cache-control", "no-store, private").header("referrer-policy", "no-referrer");
  function staffInvitationProject<T>(project: () => T): T {
    try { return project(); }
    catch (error) {
      if (error instanceof StaffInvitationKeyMismatch) throw new ApiError(409, "STAFF_INVITATION_KEY_CHANGED", "Prepare a replacement staff invitation link.");
      throw new ApiError(500, "STAFF_INVITATION_PROJECTION_INVALID", "The private staff invitation could not be read.");
    }
  }
  function staffInvitationKeys() {
    const capability = dependencies.bookingCapabilityKey, contact = dependencies.contactEncryptionKey;
    if (capability?.length !== 32 || contact?.length !== 32) throw new ApiError(503, "STAFF_INVITATION_UNAVAILABLE", "Staff invitations are not configured on this host.");
    return { capability, contact };
  }
  function staffInvitationNonce(request: FastifyRequest, purpose: "issue" | "revoke" | "accept"): string {
    const key = request.headers["idempotency-key"];
    if (typeof key !== "string" || key.length < 8 || key.length > 200 || /[\p{Cc}\p{Cs}]/u.test(key)) {
      throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key header is required.");
    }
    return createHash("sha256").update(JSON.stringify({ purpose: `eventor:staff-invitation-${purpose}:v1`, key }), "utf8").digest("hex");
  }
  function staffInvitationSession(principal: StaffPrincipal): string {
    if (!principal.sessionId || !isUuid(principal.sessionId)) throw new ApiError(401, "UNAUTHENTICATED", "Sign in again to review this staff invitation.");
    return principal.sessionId;
  }
  async function reserveStaffInvitationAttempt(principal: StaffPrincipal): Promise<void> {
    const sessionId = staffInvitationSession(principal), client = await dependencies.pool.connect();
    let allowed: boolean;
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)", [principal.organizationId, principal.membershipId]);
      const result = await client.query<ResultRow>("SELECT eogp.reserve_staff_invitation_attempt($1::uuid,$2::uuid,$3::uuid) AS result", [principal.organizationId, principal.membershipId, sessionId]);
      if (typeof result.rows[0]?.result !== "boolean") throw new ApiError(500, "STAFF_INVITATION_PROJECTION_INVALID", "The staff invitation request could not be checked.");
      allowed = result.rows[0].result;
      // Failed resolution must not undo its request reservation.
      await client.query("COMMIT");
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* Preserve the original failure. */ }
      throw databaseError(error);
    } finally { client.release(); }
    if (!allowed) throw new ApiError(429, "STAFF_INVITATION_RATE_LIMITED", "Too many staff invitation requests. Try again in a minute.");
  }
  server.get<{ Params: OrganizationAccessParams; Querystring: { offset?: number } }>(`${organizationAccessPath}/staff-invitations`, {
    preValidation: staffInvitationInput([], ["offset"]), schema: { params: organizationInquiryParams,
      querystring: { type: "object", additionalProperties: false, properties: { offset: { type: "integer", minimum: 0, maximum: 100000 } } } },
  }, (request, reply) => {
    const principal = registryPrincipal(request, request.params.organizationId), keys = staffInvitationKeys();
    return withRegistryRead(staffInvitationHeaders(reply), principal, "SELECT eogp.read_staff_membership_invitations($1::uuid,$2::uuid,$3::integer) AS result",
      [request.query.offset ?? 0], value => staffInvitationProject(() => projectStaffInvitationList(value, principal.organizationId, keys.contact)));
  });
  type StaffInvitationIssueBody = JsonRequestBody<"/organizations/{organizationId}/staff-invitations", "post">;
  server.post<{ Params: OrganizationAccessParams; Body: StaffInvitationIssueBody }>(`${organizationAccessPath}/staff-invitations`, {
    preValidation: staffInvitationInput(["recipientEmail", "expiresAt", "replacesInvitationId", "privateSharingConfirmed"], [], "privateSharingConfirmed"),
    schema: { params: organizationInquiryParams, headers: idempotencyHeaders, body: { type: "object", additionalProperties: false,
      required: ["recipientEmail", "expiresAt", "privateSharingConfirmed"], properties: {
        recipientEmail: { type: "string", format: "email", maxLength: 320 }, expiresAt: { type: "string", format: "date-time" },
        replacesInvitationId: { type: ["string", "null"], pattern: uuidPattern }, privateSharingConfirmed: { type: "boolean", const: true },
      } } },
  }, async (request, reply) => {
    staffInvitationHeaders(reply);
    const principal = registryPrincipal(request, request.params.organizationId), keys = staffInvitationKeys(), nonce = staffInvitationNonce(request, "issue");
    let recipientEmail: string, expiresAt: string;
    try { recipientEmail = normalizeStaffInvitationEmail(request.body.recipientEmail); expiresAt = new Date(request.body.expiresAt).toISOString(); }
    catch { throw new ApiError(422, "DOMAIN_VALIDATION_FAILED", "Enter an existing staff account email and a finite future expiry."); }
    const replacesInvitationId = request.body.replacesInvitationId?.toLowerCase() ?? null;
    const recipientFingerprint = staffInvitationRecipientFingerprint(keys.contact, principal.organizationId, recipientEmail);
    const invitationToken = deriveStaffInvitationToken(keys.capability, { ...principal, nonce, expiresAt, recipientFingerprint, replacesInvitationId });
    const hash = hashStaffInvitationToken(invitationToken)!;
    let recordedId: string | undefined, effectId: string | undefined;
    const authorize = async (client: PoolClient) => {
      const result = await client.query<{ invitation_id: string }>("SELECT eogp.assert_staff_invitation_issuance_receipt($1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::timestamptz,$7::uuid) AS invitation_id",
        [principal.organizationId, principal.membershipId, nonce, hash, recipientFingerprint, expiresAt, replacesInvitationId]);
      const id = result.rows[0]?.invitation_id;
      if (!id || !isUuid(id) || (effectId && id.toLowerCase() !== effectId)) throw new ApiError(500, "STAFF_INVITATION_PROJECTION_INVALID", "Unexpected staff invitation issuance scope.");
      recordedId = id.toLowerCase();
    };
    const command = await runIdempotentCommand(dependencies, principal, "organization.staff_invitation.issue", nonce,
      { recipientEmail, expiresAt, replacesInvitationId, privateSharingConfirmed: true }, async client => {
        const ciphertext = encryptContactValue(recipientEmail, keys.contact, { organizationId: principal.organizationId, contactKind: "email" });
        const result = await client.query<ResultRow>("SELECT eogp.issue_staff_membership_invitation($1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::bytea,$7::text,$8::timestamptz,$9::uuid) AS result",
          [principal.organizationId, principal.membershipId, hash, nonce, recipientFingerprint, ciphertext, recipientEmail, expiresAt, replacesInvitationId]);
        const receipt = staffInvitationProject(() => projectStaffInvitation(result.rows[0]?.result, principal.organizationId));
        if (receipt.expiresAt !== expiresAt || !receipt.canRecover) throw new ApiError(500, "STAFF_INVITATION_PROJECTION_INVALID", "Unexpected staff invitation issuance meaning.");
        effectId = receipt.invitationId;
        return receipt;
      }, authorize, 201, authorize);
    const receipt = staffInvitationProject(() => projectStaffInvitation(command.body.data, principal.organizationId));
    if (receipt.invitationId !== recordedId || receipt.expiresAt !== expiresAt || !receipt.canRecover) throw new ApiError(500, "STAFF_INVITATION_PROJECTION_INVALID", "Unexpected staff invitation receipt scope.");
    // Only nonsecret metadata was cached; contact and raw credential are not.
    return reply.code(command.status).send({ data: { ...receipt, recipientEmail, invitationToken } });
  });
  server.post<{ Params: { invitationId: string } }>("/staff-invitations/:invitationId/link", {
    preValidation: staffInvitationInput([]), schema: { params: staffInvitationParams },
  }, async (request, reply) => {
    staffInvitationHeaders(reply);
    const principal = registryPrincipal(request), keys = staffInvitationKeys(), invitationId = request.params.invitationId.toLowerCase(), client = await dependencies.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)", [principal.organizationId, principal.membershipId]);
      const result = await client.query<ResultRow>("SELECT eogp.read_staff_invitation_link_material($1::uuid,$2::uuid,$3::uuid) AS result", [principal.organizationId, principal.membershipId, invitationId]);
      const raw = result.rows[0]?.result as Record<string, unknown> | undefined;
      const link = staffInvitationProject(() => recoverStaffInvitationLink(raw, keys.capability, keys.contact, { ...principal, invitationId }));
      const checked = await client.query<{ invitation_id: string }>("SELECT eogp.assert_staff_invitation_issuance_receipt($1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::timestamptz,$7::uuid) AS invitation_id",
        [principal.organizationId, principal.membershipId, raw?.derivationNonce, hashStaffInvitationToken(link.invitationToken), raw?.recipientFingerprint, link.expiresAt, raw?.replacesInvitationId]);
      if (checked.rows[0]?.invitation_id?.toLowerCase() !== invitationId) throw new ApiError(500, "STAFF_INVITATION_PROJECTION_INVALID", "Unexpected staff invitation recovery scope.");
      await client.query("COMMIT");
      return reply.send({ data: link });
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* Preserve the original failure. */ }
      throw databaseError(error);
    } finally { client.release(); }
  });
  server.post<{ Params: { invitationId: string } }>("/staff-invitations/:invitationId/revoke", {
    preValidation: staffInvitationInput([]), schema: { params: staffInvitationParams, headers: idempotencyHeaders },
  }, async (request, reply) => {
    staffInvitationHeaders(reply);
    const principal = registryPrincipal(request), invitationId = request.params.invitationId.toLowerCase(), nonce = staffInvitationNonce(request, "revoke");
    const authorize = async (client: PoolClient) => {
      await client.query("SELECT eogp.assert_staff_invitation_management_receipt($1::uuid,$2::uuid,$3::uuid)", [principal.organizationId, principal.membershipId, invitationId]);
    };
    const command = await runIdempotentCommand(dependencies, principal, "organization.staff_invitation.revoke", nonce, { invitationId }, async client => {
      const result = await client.query<ResultRow>("SELECT eogp.revoke_staff_membership_invitation($1::uuid,$2::uuid,$3::uuid) AS result", [principal.organizationId, principal.membershipId, invitationId]);
      const receipt = staffInvitationProject(() => projectStaffInvitation(result.rows[0]?.result, principal.organizationId));
      if (receipt.invitationId !== invitationId) throw new ApiError(500, "STAFF_INVITATION_PROJECTION_INVALID", "Unexpected staff invitation revocation scope.");
      return receipt;
    }, authorize, 200, authorize);
    const receipt = staffInvitationProject(() => projectStaffInvitation(command.body.data, principal.organizationId));
    if (receipt.invitationId !== invitationId) throw new ApiError(500, "STAFF_INVITATION_PROJECTION_INVALID", "Unexpected staff invitation revocation receipt.");
    return reply.code(command.status).send({ data: receipt });
  });
  type StaffInvitationPreviewBody = JsonRequestBody<"/staff-invitations/preview", "post">;
  server.post<{ Body: StaffInvitationPreviewBody }>("/staff-invitations/preview", {
    preValidation: staffInvitationInput(["invitationToken"]), schema: { body: { type: "object", additionalProperties: false, required: ["invitationToken"],
      properties: { invitationToken: { type: "string", pattern: staffInvitationTokenPattern, minLength: 49, maxLength: 49 } } } },
  }, async (request, reply) => {
    staffInvitationHeaders(reply);
    const principal = registryPrincipal(request), keys = staffInvitationKeys(), sessionId = staffInvitationSession(principal), hash = hashStaffInvitationToken(request.body.invitationToken)!;
    await reserveStaffInvitationAttempt(principal);
    return withRegistryRead(reply, principal, "SELECT eogp.preview_staff_membership_invitation($1::uuid,$2::uuid,$3::uuid,$4::text) AS result", [sessionId, hash],
      value => staffInvitationProject(() => projectStaffInvitationReview(value, hash, keys.contact)));
  });
  type StaffInvitationAcceptBody = JsonRequestBody<"/staff-invitations/accept", "post">;
  server.post<{ Body: StaffInvitationAcceptBody }>("/staff-invitations/accept", {
    preValidation: staffInvitationInput(["invitationToken", "reviewFingerprint", "accepted"], [], "accepted"),
    schema: { headers: idempotencyHeaders, body: { type: "object", additionalProperties: false, required: ["invitationToken", "reviewFingerprint", "accepted"],
      properties: { invitationToken: { type: "string", pattern: staffInvitationTokenPattern, minLength: 49, maxLength: 49 },
        reviewFingerprint: { type: "string", pattern: "^[0-9a-f]{64}$" }, accepted: { type: "boolean", const: true } } } },
  }, async (request, reply) => {
    staffInvitationHeaders(reply);
    const principal = registryPrincipal(request), sessionId = staffInvitationSession(principal), nonce = staffInvitationNonce(request, "accept");
    staffInvitationKeys();
    const hash = hashStaffInvitationToken(request.body.invitationToken)!, reviewFingerprint = request.body.reviewFingerprint;
    await reserveStaffInvitationAttempt(principal);
    return withRegistryRead(reply, principal, "SELECT eogp.accept_staff_membership_invitation($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text) AS result", [sessionId, hash, reviewFingerprint, nonce],
      value => staffInvitationProject(() => projectStaffInvitationAcceptance(value, { tokenHash: hash, reviewFingerprint, nonce })));
  });

  // Private identity introductions never replace the canonical grant or its
  // independent recipient acceptance. Raw credentials stay outside the cache.
  const partnerIntroductionParams={type:"object",additionalProperties:false,required:["introductionId"],properties:{introductionId:{type:"string",pattern:uuidPattern}}};
  const partnerIntentProperties={
    introductionToken:{type:"string",minLength:49,maxLength:49,pattern:partnerIntroductionTokenPattern},
    proposalKind:{type:"string",enum:["booking_link","disruption_notice"]},purpose:{type:"string",minLength:1,maxLength:1000},
    validFrom:{type:"string",format:"date-time"},validUntil:{type:["string","null"],format:"date-time"},
  } as const;
  const partnerIntentKeys=["introductionToken","proposalKind","purpose","validFrom","validUntil"] as const;
  const partnerInput=(keys:readonly string[],queryKeys:readonly string[]=[],confirmation?:string)=>async(request:FastifyRequest)=>{
    for(const [value,allowed] of [[request.body,keys],[request.query,queryKeys]] as const)if(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).some(key=>!allowed.includes(key)))throw new ApiError(400,'VALIDATION_FAILED','Unsupported partner introduction fields.');
    if(confirmation&&(!request.body||typeof request.body!=='object'||(request.body as Record<string,unknown>)[confirmation]!==true))throw new ApiError(400,'VALIDATION_FAILED','Explicit partner introduction confirmation is required.');
  };
  const partnerHeaders=(reply:FastifyReply)=>reply.header("cache-control","no-store, private").header("referrer-policy","no-referrer").header("x-robots-tag","noindex, nofollow, noarchive");
  function partnerCommandKey(request:FastifyRequest):string {
    const key=request.headers['idempotency-key'];
    if(typeof key!=='string'||key.length<8||key.length>200||/[\p{Cc}\p{Cs}]/u.test(key))throw new ApiError(400,'IDEMPOTENCY_KEY_REQUIRED','A valid Idempotency-Key header is required.');
    // An integration might reuse a credential as its request key. Keep only a
    // purpose-separated digest in the canonical cache and provenance nonce.
    return createHash('sha256').update(JSON.stringify({purpose:'eventor:partner-command-key:v1',key}),'utf8').digest('hex');
  }
  function partnerProject<T>(project:()=>T):T {
    try{return project();}catch{throw new ApiError(500,"PARTNER_INTRODUCTION_PROJECTION_INVALID","The private partner introduction could not be read.");}
  }
  function partnerCapabilityKey():Buffer {
    const key=dependencies.bookingCapabilityKey;
    if(!key||key.length!==32)throw new ApiError(503,"PARTNER_INTRODUCTION_KEY_UNAVAILABLE","Private partner links are not configured.");
    return key;
  }
  function normalizePartnerIntent(body:PartnerIntroductionIntent):PartnerIntroductionIntent {
    const purpose=body.purpose.trim();
    if(!purpose||/[\p{Cc}\p{Cs}]/u.test(purpose)||!hashPartnerIntroductionToken(body.introductionToken)||purpose.includes(body.introductionToken))throw new ApiError(400,"VALIDATION_FAILED","Enter a proposal purpose without private partner credentials.");
    let validFrom:string,validUntil:string|null;
    try{validFrom=new Date(body.validFrom).toISOString();validUntil=body.validUntil===null?null:new Date(body.validUntil).toISOString();}
    catch{throw new ApiError(400,"VALIDATION_FAILED","Enter an explicit valid proposal period.");}
    if(validUntil!==null&&validUntil<=validFrom)throw new ApiError(400,"VALIDATION_FAILED","Enter an explicit valid proposal period.");
    return{introductionToken:body.introductionToken,proposalKind:body.proposalKind,purpose,validFrom,validUntil};
  }
  server.get<{Params:OrganizationAccessParams;Querystring:{offset?:number}}>(`${organizationAccessPath}/partner-introductions`,{
    preValidation:partnerInput([],['offset']),schema:{params:organizationInquiryParams,querystring:{type:"object",additionalProperties:false,properties:{offset:{type:"integer",minimum:0,maximum:100000}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request,request.params.organizationId);
    return withRegistryRead(partnerHeaders(reply),principal,'SELECT eogp.read_partner_introductions($1::uuid,$2::uuid,$3::integer) AS result',[request.query.offset??0],
      value=>partnerProject(()=>projectPartnerIntroductionList(value,principal.organizationId)));
  });
  type IssuePartnerIntroductionBody=JsonRequestBody<'/organizations/{organizationId}/partner-introductions','post'>;
  server.post<{Params:OrganizationAccessParams;Body:IssuePartnerIntroductionBody}>(`${organizationAccessPath}/partner-introductions`,{
    preValidation:partnerInput(['expiresAt','identitySharingConfirmed'],[],'identitySharingConfirmed'),schema:{params:organizationInquiryParams,headers:idempotencyHeaders,body:{type:"object",additionalProperties:false,required:['expiresAt','identitySharingConfirmed'],properties:{expiresAt:{type:"string",format:"date-time"},identitySharingConfirmed:{type:"boolean",const:true}}}},
  },async(request,reply)=>{
    partnerHeaders(reply);
    const principal=registryPrincipal(request,request.params.organizationId),key=partnerCapabilityKey(),nonce=partnerCommandKey(request);
    let expiresAt:string;try{expiresAt=new Date(request.body.expiresAt).toISOString();}catch{throw new ApiError(400,'VALIDATION_FAILED','Enter a finite introduction expiry.');}
    const introductionToken=derivePartnerIntroductionToken(key,{...principal,expiresAt,nonce}),hash=hashPartnerIntroductionToken(introductionToken)!;
    const authorize=async(client:PoolClient)=>{await client.query('SELECT eogp.assert_partner_introduction_receipt($1::uuid,$2::uuid,$3::text)',[principal.organizationId,principal.membershipId,hash]);};
    const command=await runIdempotentCommand(dependencies,principal,'collaboration.partner_introduction.issue',nonce,{expiresAt,identitySharingConfirmed:true},async client=>{
      const result=await client.query<ResultRow>('SELECT eogp.issue_partner_introduction($1::uuid,$2::uuid,$3::text,$4::text,$5::timestamptz) AS result',[principal.organizationId,principal.membershipId,hash,nonce,expiresAt]);
      const receipt=partnerProject(()=>projectPartnerIntroduction(result.rows[0]?.result));
      if(receipt.organizationId!==principal.organizationId||receipt.expiresAt!==expiresAt)throw new ApiError(500,'PARTNER_INTRODUCTION_PROJECTION_INVALID','Unexpected partner introduction issuance scope.');
      return receipt;
    },authorize,201,authorize);
    const receipt=partnerProject(()=>projectPartnerIntroduction(command.body.data));
    if(receipt.organizationId!==principal.organizationId||receipt.expiresAt!==expiresAt)throw new ApiError(500,'PARTNER_INTRODUCTION_PROJECTION_INVALID','Unexpected partner introduction receipt scope.');
    return reply.code(command.status).send({data:{...receipt,introductionToken}});
  });
  server.post<{Params:{introductionId:string};Body:Record<string,never>}>('/partner-introductions/:introductionId/link',{
    preValidation:partnerInput([]),schema:{params:partnerIntroductionParams,body:{type:'object',additionalProperties:false}},
  },async(request,reply)=>{
    partnerHeaders(reply);
    const principal=registryPrincipal(request),key=partnerCapabilityKey(),introductionId=request.params.introductionId.toLowerCase(),client=await dependencies.pool.connect();
    try{
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[principal.organizationId,principal.membershipId]);
      const result=await client.query<ResultRow>('SELECT eogp.read_partner_introduction_link_material($1::uuid,$2::uuid,$3::uuid) AS result',[principal.organizationId,principal.membershipId,introductionId]);
      const recovered=partnerProject(()=>recoverPartnerIntroductionLink(result.rows[0]?.result,key,{...principal,introductionId}));
      await client.query('SELECT eogp.assert_partner_introduction_receipt($1::uuid,$2::uuid,$3::text)',[principal.organizationId,principal.membershipId,recovered.tokenHash]);
      await client.query('COMMIT');return reply.send({data:recovered.link});
    }catch(error){try{await client.query('ROLLBACK');}catch{/* Preserve the owning failure. */}throw databaseError(error);}finally{client.release();}
  });
  type RevokePartnerIntroductionBody=JsonRequestBody<'/partner-introductions/{introductionId}/revoke','post'>;
  server.post<{Params:{introductionId:string};Body:RevokePartnerIntroductionBody}>('/partner-introductions/:introductionId/revoke',{
    preValidation:partnerInput(['revocationConfirmed'],[],'revocationConfirmed'),schema:{params:partnerIntroductionParams,headers:idempotencyHeaders,body:{type:'object',additionalProperties:false,required:['revocationConfirmed'],properties:{revocationConfirmed:{type:'boolean',const:true}}}},
  },async(request,reply)=>{
    const principal=registryPrincipal(request),introductionId=request.params.introductionId.toLowerCase();
    const nonce=partnerCommandKey(request);
    const authorize=async(client:PoolClient)=>{await client.query('SELECT eogp.assert_partner_introduction_management_receipt($1::uuid,$2::uuid,$3::uuid)',[principal.organizationId,principal.membershipId,introductionId]);};
    partnerHeaders(reply);
    const command=await runIdempotentCommand(dependencies,principal,'collaboration.partner_introduction.revoke',nonce,{introductionId,revocationConfirmed:true},async client=>{
      const result=await client.query<ResultRow>('SELECT eogp.revoke_partner_introduction($1::uuid,$2::uuid,$3::uuid) AS result',[principal.organizationId,principal.membershipId,introductionId]);
      const receipt=partnerProject(()=>projectPartnerIntroduction(result.rows[0]?.result));
      if(receipt.organizationId!==principal.organizationId||receipt.introductionId!==introductionId)throw new ApiError(500,'PARTNER_INTRODUCTION_PROJECTION_INVALID','Unexpected partner introduction revocation scope.');
      return receipt;
    },authorize,200,authorize);
    return reply.code(command.status).send(command.body);
  });
  type PartnerIntroductionReviewBody=JsonRequestBody<'/bookings/{bookingId}/partner-introduction-review','post'>;
  server.post<{Params:{bookingId:string};Body:PartnerIntroductionReviewBody}>('/bookings/:bookingId/partner-introduction-review',{
    preValidation:partnerInput(partnerIntentKeys),schema:{params:bookingNoticeParams,body:{type:'object',additionalProperties:false,required:partnerIntentKeys,properties:partnerIntentProperties}},
  },(request,reply)=>{
    const principal=registryPrincipal(request),bookingId=request.params.bookingId.toLowerCase(),intent=normalizePartnerIntent(request.body),hash=hashPartnerIntroductionToken(intent.introductionToken)!;
    return withRegistryRead(partnerHeaders(reply),principal,'SELECT eogp.preview_booking_partner_introduction($1::uuid,$3::uuid,$2::uuid,$4::text,$5::text,$6::text,$7::timestamptz,$8::timestamptz) AS result',
      [bookingId,hash,intent.proposalKind,intent.purpose,intent.validFrom,intent.validUntil],value=>partnerProject(()=>projectBookingPartnerIntroductionReview(value,{organizationId:principal.organizationId,bookingId,intent})));
  });
  type IntroducedCollaborationBody=JsonRequestBody<'/bookings/{bookingId}/introduced-collaboration-grants','post'>;
  server.post<{Params:{bookingId:string};Body:IntroducedCollaborationBody}>('/bookings/:bookingId/introduced-collaboration-grants',{
    preValidation:partnerInput([...partnerIntentKeys,'reviewFingerprint','proposalConfirmed'],[],'proposalConfirmed'),schema:{params:bookingNoticeParams,headers:idempotencyHeaders,body:{type:'object',additionalProperties:false,required:[...partnerIntentKeys,'reviewFingerprint','proposalConfirmed'],properties:{...partnerIntentProperties,reviewFingerprint:recipientFingerprint,proposalConfirmed:{type:'boolean',const:true}}}},
  },async(request,reply)=>{
    const principal=registryPrincipal(request),bookingId=request.params.bookingId.toLowerCase(),intent=normalizePartnerIntent(request.body),hash=hashPartnerIntroductionToken(intent.introductionToken)!;
    const nonce=partnerCommandKey(request);
    const {introductionToken:privateCredential,...meaning}=intent;void privateCredential;
    const requestMeaning={bookingId,...meaning,introductionHash:hash,reviewFingerprint:request.body.reviewFingerprint,proposalConfirmed:true};
    let freshEffect=false;
    const authorize=async(client:PoolClient,fresh:boolean)=>{await client.query('SELECT eogp.assert_introduced_collaboration_receipt($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::boolean)',[principal.organizationId,bookingId,principal.membershipId,intent.proposalKind,nonce,fresh]);};
    partnerHeaders(reply);
    const command=await runIdempotentCommand(dependencies,principal,'booking.collaboration.introduced.propose',nonce,requestMeaning,async client=>{
      const result=await client.query<ResultRow>('SELECT eogp.propose_booking_partner_introduction($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::text,$8::timestamptz,$9::timestamptz,$10::text,$11::text) AS result',
        [principal.organizationId,bookingId,principal.membershipId,randomUUID(),hash,intent.proposalKind,intent.purpose,intent.validFrom,intent.validUntil,request.body.reviewFingerprint,nonce]);
      const projected=partnerProject(()=>projectIntroducedCollaborationReceipt(result.rows[0]?.result,{organizationId:principal.organizationId,bookingId,intent}));
      freshEffect=projected.freshEffect;return projected.receipt;
    },client=>authorize(client,false),201,client=>authorize(client,freshEffect));
    return reply.code(command.status).send(command.body);
  });

  type BookingDisruptionSharingBody=JsonRequestBody<"/bookings/{bookingId}/disruption-sharing-grants","post">;
  server.post<{Params:{bookingId:string};Body:BookingDisruptionSharingBody}>("/bookings/:bookingId/disruption-sharing-grants",{
    schema:{params:bookingNoticeParams,headers:idempotencyHeaders,body:{type:"object",additionalProperties:false,required:["granteeOrganizationId","purpose","validFrom","validUntil"],properties:{
      granteeOrganizationId:{type:"string",pattern:uuidPattern},purpose:{type:"string",minLength:1,maxLength:1000},validFrom:{type:"string",format:"date-time"},validUntil:{type:["string","null"],format:"date-time"},
    }}},
  },(request,reply)=>{
    const principal=registryPrincipal(request);const purpose=request.body.purpose.trim();
    if(!purpose || /[\p{Cc}\p{Cs}]/u.test(purpose))throw new ApiError(400,"VALIDATION_FAILED","Enter a valid collaboration purpose.");
    const input={bookingId:request.params.bookingId.toLowerCase(),granteeOrganizationId:request.body.granteeOrganizationId.toLowerCase(),purpose,
      validFrom:new Date(request.body.validFrom).toISOString(),validUntil:request.body.validUntil===null?null:new Date(request.body.validUntil).toISOString()};
    if(input.granteeOrganizationId===principal.organizationId || (input.validUntil!==null && Date.parse(input.validUntil)<=Date.parse(input.validFrom)))throw new ApiError(400,"VALIDATION_FAILED","Enter another recipient organization and a valid period.");
    const scope=[principal.organizationId,input.bookingId,principal.membershipId];const grantId=randomUUID();
    return withCommand(request,reply.header("cache-control","no-store, private"),"booking.disruption_sharing.propose",input,async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.propose_booking_disruption_sharing($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::text,$7::timestamptz,$8::timestamptz) AS result",[...scope,grantId,input.granteeOrganizationId,purpose,input.validFrom,input.validUntil]);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },async client=>{await client.query("SELECT eogp.assert_booking_collaboration_proposal_permission($1::uuid,$2::uuid,$3::uuid)",scope);},201);
  });

  type PublishPartnerDisruptionBody=JsonRequestBody<"/bookings/{bookingId}/disruption-publications","post">;
  server.post<{Params:{bookingId:string};Body:PublishPartnerDisruptionBody}>("/bookings/:bookingId/disruption-publications",{
    schema:{params:bookingNoticeParams,headers:idempotencyHeaders,body:{type:"object",additionalProperties:false,required:["sourceNoticeId","grantId"],properties:{
      sourceNoticeId:{type:"string",pattern:uuidPattern},grantId:{type:"string",pattern:uuidPattern},
    }}},
  },(request,reply)=>{
    const principal=registryPrincipal(request);
    const input={bookingId:request.params.bookingId.toLowerCase(),sourceNoticeId:request.body.sourceNoticeId.toLowerCase(),grantId:request.body.grantId.toLowerCase()};
    const scope=[principal.organizationId,input.bookingId,principal.membershipId,input.sourceNoticeId,input.grantId];
    return withCommand(request,reply.header("cache-control","no-store, private"),"booking.disruption_notice.share",input,async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.publish_booking_disruption_for_partner($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid) AS result",scope);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },async client=>{await client.query("SELECT eogp.assert_booking_disruption_publication($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)",scope);},201);
  });

  type RecordDisruptionNoticeBody = JsonRequestBody<"/bookings/{bookingId}/disruption-notices","post">;
  server.post<{ Params:{bookingId:string}; Body:RecordDisruptionNoticeBody }>(bookingNoticesPath, {
    schema: {params:bookingNoticeParams,headers:idempotencyHeaders,body:{
      type:"object",additionalProperties:false,required:["reasonCategory","publicSummary"],
      properties:{
        reasonCategory:{type:"string",pattern:"^[a-z][a-z0-9_.-]{1,79}$"},
        publicSummary:{type:"string",minLength:1,maxLength:2000},
        affectedFrom:{type:["string","null"],format:"date-time"},affectedUntil:{type:["string","null"],format:"date-time"},
      },
    }},
  }, (request,reply) => {
    const principal = registryPrincipal(request);
    const {reasonCategory,publicSummary,affectedFrom,affectedUntil} = request.body;
    if (!publicSummary.trim() || /[\p{Cc}\p{Cs}]/u.test(publicSummary.replace(/[\t\r\n]/g,""))) {
      throw new ApiError(400,"VALIDATION_FAILED","Enter a valid disruption summary.");
    }
    const noticeId = randomUUID();
    const bookingId = request.params.bookingId;
    const scope = [principal.organizationId,bookingId,principal.membershipId];
    return withCommand(request,reply.header("cache-control","no-store, private"),"booking.disruption_notice.record",
      {bookingId,...request.body},async client => {
        const result = await client.query<ResultRow>(
          "SELECT eogp.record_booking_disruption_notice($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::timestamptz,$8::timestamptz) AS result",
          [...scope,noticeId,reasonCategory,publicSummary.trim(),affectedFrom ?? null,affectedUntil ?? null]);
        return (result.rows[0]?.result ?? {}) as Record<string,unknown>;
      },async client => {
        await client.query("SELECT eogp.assert_staff_booking_replay_permission($1::uuid,$2::uuid,$3::uuid,'booking.manage')",scope);
      },201);
  });

  function readRegistry(
    reply: FastifyReply, principal: StaffPrincipal, personId: string | null, filter: PersonSearchBody = {},
  ) {
    return withRegistryRead(reply, principal,
      "SELECT eogp.read_guest_registry($1::uuid,$2::uuid,$3::uuid,$4::text,$5::boolean,$6::integer,$7::uuid) AS result",
      [personId, filter.query ?? "", filter.archived ?? false, filter.offset ?? 0,filter.labelId ?? null]);
  }

  async function writeRegistry(
    request: FastifyRequest, reply: FastifyReply, principal: StaffPrincipal,
    action: "create" | "update" | "archive", personId: string | null,
    expectedRevision: number | null, names: Partial<PersonCreateBody>,
  ) {
    if (dependencies.privateFieldEncryptionKey?.length !== 32) {
      throw new ApiError(503, "PRIVATE_FIELD_ENCRYPTION_UNAVAILABLE", "Guest profile protection is not configured.");
    }
    return withCommand(
      request, reply.header("cache-control", "no-store, private"), `guest.registry.${action}`,
      { personId, expectedRevision, names },
      async (client) => {
        const result = await client.query<ResultRow>(
          "SELECT eogp.write_guest_registry_person($1::uuid,$2::uuid,$3::uuid,$4::integer,$5::text,$6::jsonb) AS result",
          [principal.organizationId, principal.membershipId, personId, expectedRevision, action, names],
        );
        return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
      },
      async (client) => {
        await client.query("SELECT eogp.assert_guest_registry_permission($1::uuid,$2::uuid,true)",
          [principal.organizationId, principal.membershipId]);
      },
      action === "create" ? 201 : 200,
    );
  }

  type RegistryContactCreate = JsonRequestBody<"/persons/{personId}/contacts", "post">;
  type RegistryContactUpdate = JsonRequestBody<"/persons/{personId}/contacts/{contactId}", "patch">;
  const contactPrefs = {
    consent: { type: "string", enum: ["unknown", "permitted", "restricted", "withdrawn"] },
    primary: { type: "boolean" },
  };
  const encryptedContactSql = "SELECT eogp.write_guest_registry_contact($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::text,$7::text,$8::bytea,$9::text,$10::boolean) AS result";

  function registryContactKey(): Buffer {
    const key = dependencies.contactEncryptionKey;
    if (key?.length !== 32) {
      throw new ApiError(503, "CONTACT_ENCRYPTION_UNAVAILABLE", "Guest contact protection is not configured.");
    }
    return key;
  }

  async function writeRegistryContact(
    request: FastifyRequest, reply: FastifyReply, personId: string, contactId: string | null,
    body: RegistryContactCreate | RegistryContactUpdate,
  ) {
    const principal = registryPrincipal(request);
    const key = registryContactKey();
    if (dependencies.privateFieldEncryptionKey?.length !== 32) {
      throw new ApiError(503, "PRIVATE_FIELD_ENCRYPTION_UNAVAILABLE", "Guest contact protection is not configured.");
    }

    let encrypted: Buffer | null = null;
    let fingerprint: string | null = null;
    let kind: "email" | "phone" | null = null;
    if ("value" in body) {
      kind = body.kind;
      const value = body.value.trim();
      const addressPattern = kind === "email" ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/ : /^\+[1-9][0-9]{7,14}$/;
      if (!addressPattern.test(value)) {
        throw new ApiError(422, "DOMAIN_VALIDATION_FAILED", "Enter a valid email address or international phone number.");
      }
      encrypted = encryptContactValue(value, key, { organizationId: principal.organizationId, contactKind: kind });
      fingerprint = createHmac("sha256", key)
        .update(`eventor:registry-contact-fingerprint:v1\0${principal.organizationId}\0${kind}\0${value.toLowerCase()}`)
        .digest("hex");
    }

    return withCommand(
      request, reply.header("cache-control", "no-store, private"), "guest.registry.contact.write",
      { ...body, personId, contactId },
      async (client) => {
        const result = await client.query<ResultRow>(encryptedContactSql, [
          principal.organizationId, principal.membershipId, personId, contactId,
          "expectedRevision" in body ? body.expectedRevision : null, kind, fingerprint, encrypted, body.consent, body.primary,
        ]);
        return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
      },
      async (client) => {
        await client.query("SELECT eogp.assert_guest_contact_permission($1::uuid,$2::uuid,true)",
          [principal.organizationId, principal.membershipId]);
      },
      contactId ? 200 : 201,
    );
  }

  server.get<{ Params: { personId: string } }>("/persons/:personId/contacts", { schema: { params: registryPersonParams } },
    (request, reply) => {
      const principal = registryPrincipal(request);
      const key = registryContactKey();
      return withRegistryRead(reply, principal, "SELECT eogp.read_guest_registry_contacts($1::uuid,$2::uuid,$3::uuid) AS result",
        [request.params.personId], (value) => {
          const directory = value as {
            canManage: boolean;
            canVerify: boolean;
            contacts: {
              contactId: string; kind: "email" | "phone"; ciphertext: string; revision: number;
              consent: string; primary: boolean; verified: boolean; matchingCount: number;
              verification: { method: "in_person" | "callback"; at: string } | null;
            }[];
          };
          return {
            canManage: directory.canManage,
            canVerify: directory.canVerify,
            contacts: directory.contacts.map(({ ciphertext, kind, ...metadata }) => ({
              ...metadata, kind,
              value: decryptContactValue(Buffer.from(ciphertext, "base64"), key, {
                organizationId: principal.organizationId, contactKind: kind,
              }),
            })),
          };
        });
    });

  server.post<{ Params: { personId: string }; Body: RegistryContactCreate }>("/persons/:personId/contacts", {
    schema: {
      params: registryPersonParams, headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false, required: ["kind", "value", "consent", "primary"],
        properties: {
          kind: { type: "string", enum: ["email", "phone"] },
          value: { type: "string", minLength: 1, maxLength: 320 },
          ...contactPrefs,
        },
      },
    },
  }, (request, reply) => writeRegistryContact(request, reply, request.params.personId, null, request.body));

  server.patch<{ Params: { personId: string; contactId: string }; Body: RegistryContactUpdate }>("/persons/:personId/contacts/:contactId", {
    schema: {
      params: {
        ...registryPersonParams, required: ["personId", "contactId"],
        properties: { ...registryPersonParams.properties, contactId: { type: "string", pattern: uuidPattern } },
      },
      headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false, required: ["expectedRevision", "consent", "primary"],
        properties: { ...contactPrefs, expectedRevision: personRevision },
      },
    },
  }, (request, reply) => writeRegistryContact(request, reply, request.params.personId, request.params.contactId, request.body));

  type ContactVerificationBody = JsonRequestBody<"/persons/{personId}/contacts/{contactId}/verification", "patch">;
  server.patch<{ Params: { personId: string; contactId: string }; Body: ContactVerificationBody }>(
    "/persons/:personId/contacts/:contactId/verification", {
      schema: {
        params: {
          ...registryPersonParams, required: ["personId", "contactId"],
          properties: { ...registryPersonParams.properties, contactId: { type: "string", pattern: uuidPattern } },
        },
        headers: idempotencyHeaders,
        body: {
          type: "object", additionalProperties: false, required: ["expectedRevision", "method"],
          properties: { expectedRevision: personRevision, method: { enum: ["in_person", "callback", null] } },
        },
      },
    }, (request, reply) => {
      const { organizationId, membershipId } = registryPrincipal(request);
      const { personId, contactId } = request.params;
      const { expectedRevision, method } = request.body;
      return withCommand(request, reply.header("cache-control", "no-store, private"), "guest.registry.contact.verification",
        { personId, contactId, expectedRevision, method }, async (client) => {
          const { rows } = await client.query<ResultRow>(
            "SELECT eogp.set_guest_registry_contact_verification($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::text) AS result",
            [organizationId, membershipId, personId, contactId, expectedRevision, method],
          );
          return (rows[0]?.result ?? {}) as Record<string, unknown>;
        }, async (client) => {
          await client.query("SELECT eogp.assert_guest_contact_verification_permission($1::uuid,$2::uuid)", [organizationId, membershipId]);
        }, 200);
    });

  const sourceReferenceWriteProperties = {
    source: { type: "string", pattern: sourceCodePattern },
    value: { type: "string", pattern: sourceReferencePattern },
    expectedRevision: personRevision,
  };
  const sourceReferenceParams = {
    ...registryPersonParams, required: ["personId", "referenceId"],
    properties: { ...registryPersonParams.properties, referenceId: { type: "string", pattern: uuidPattern } },
  };
  type SourceReferenceWrite = { source: string; value: string; expectedRevision: number };
  type SourceReferenceParams = { personId: string; referenceId: string };
  function sourceReferenceRoot(): Buffer {
    const key = dependencies.privateFieldEncryptionKey;
    if (key?.length !== 32) {
      throw new ApiError(503, "PRIVATE_FIELD_ENCRYPTION_UNAVAILABLE", "Registry source reference protection is not configured.");
    }
    return key;
  }
  function sourceReferenceFingerprint(organizationId: string, source: string, value: string): string {
    return createHmac("sha256", sourceReferenceRoot())
      .update(`eventor:registry-source-reference-lookup:v1\0${organizationId}\0${source}\0${value}`).digest("hex");
  }
  function sourceReferenceKey(organizationId: string, personId: string, source: string): Buffer {
    return createHmac("sha256", sourceReferenceRoot())
      .update(`eventor:registry-source-reference-value:v1\0${organizationId}\0${personId.toLowerCase()}\0${source}`).digest();
  }

  server.get<{ Params: { personId: string } }>("/persons/:personId/references", {
    schema: { params: registryPersonParams },
  }, (request, reply) => {
    const principal = registryPrincipal(request);
    const organizationId = principal.organizationId;
    const { personId } = request.params;
    return withRegistryRead(reply, principal, "SELECT eogp.read_guest_registry_references($1::uuid,$2::uuid,$3::uuid) AS result",
      [personId], (value) => {
        const directory = value as {
          references: { referenceId: string; source: string; ciphertext: string; encryptionPersonId: string }[];
          canManage: boolean; profileRevision: number;
        };
        return {
          ...directory,
          references: directory.references.map(({ ciphertext, source, referenceId, encryptionPersonId }) => ({
            referenceId, source,
            value: decryptContactValue(Buffer.from(ciphertext, "base64"), sourceReferenceKey(organizationId, encryptionPersonId, source),
              { organizationId, contactKind: "other" }),
          })),
        };
      });
  });

  function writeRegistryReference(
    request: FastifyRequest, reply: FastifyReply, personId: string, referenceId: string | null,
    expectedRevision: number, input?: Pick<SourceReferenceWrite, "source" | "value">,
  ) {
    const { organizationId, membershipId } = registryPrincipal(request);
    const action = !referenceId ? "add" : input ? "replace" : "remove";
    const source = input?.source.toUpperCase() ?? null;
    const fingerprint = source && input ? sourceReferenceFingerprint(organizationId, source, input.value) : null;
    const ciphertext = source && input
      ? encryptContactValue(input.value, sourceReferenceKey(organizationId, personId, source), { organizationId, contactKind: "other" })
      : null;
    return withCommand(request, reply.header("cache-control", "no-store, private"),
      "guest.registry.reference." + action, { personId, referenceId, expectedRevision, source, fingerprint },
      async (client) => {
        const { rows } = await client.query<ResultRow>(
          "SELECT eogp.write_guest_registry_reference($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::text,$7::text,$8::text,$9::bytea) AS result",
          [organizationId, membershipId, personId, referenceId, expectedRevision, action, source, fingerprint, ciphertext],
        );
        return (rows[0]?.result ?? {}) as Record<string, unknown>;
      }, async (client) => {
        await client.query("SELECT eogp.assert_guest_reference_permission($1::uuid,$2::uuid,true)", [organizationId, membershipId]);
      }, action === "add" ? 201 : 200);
  }

  const sourceReferenceWriteSchema = {
    type: "object", additionalProperties: false, required: ["source", "value", "expectedRevision"], properties: sourceReferenceWriteProperties,
  };
  server.post<{ Params: { personId: string }; Body: SourceReferenceWrite }>("/persons/:personId/references", {
    schema: { params: registryPersonParams, headers: idempotencyHeaders, body: sourceReferenceWriteSchema },
  }, (request, reply) => writeRegistryReference(request, reply, request.params.personId, null, request.body.expectedRevision, request.body));

  server.patch<{ Params: SourceReferenceParams; Body: SourceReferenceWrite }>("/persons/:personId/references/:referenceId", {
    schema: { params: sourceReferenceParams, headers: idempotencyHeaders, body: sourceReferenceWriteSchema },
  }, (request, reply) => writeRegistryReference(request, reply, request.params.personId, request.params.referenceId,
    request.body.expectedRevision, request.body));

  server.post<{ Params: SourceReferenceParams; Body: { expectedRevision: number } }>("/persons/:personId/references/:referenceId/remove", {
    schema: {
      params: sourceReferenceParams, headers: idempotencyHeaders,
      body: { type: "object", additionalProperties: false, required: ["expectedRevision"], properties: { expectedRevision: personRevision } },
    },
  }, (request, reply) => writeRegistryReference(request, reply, request.params.personId, request.params.referenceId, request.body.expectedRevision));

  const registryRelationshipsPath = "/persons/:personId/relationships";
  type RegistryRelationshipInput = JsonRequestBody<"/persons/{personId}/relationships", "post">;
  function writeRegistryRelationship(
    request: FastifyRequest, reply: FastifyReply, personId: string,
    relationshipId: string | null, input: RegistryRelationshipInput | null,
  ) {
    const { organizationId, membershipId } = registryPrincipal(request);
    const operation = relationshipId ? "guest.registry.relationship.end" : "guest.registry.relationship.create";
    return withCommand(request, reply.header("cache-control", "no-store, private"), operation, { personId, relationshipId, ...input },
      async (client) => {
        const { rows } = await client.query<ResultRow>(
          "SELECT eogp.write_guest_registry_relationship($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::text,$7::text) AS result",
          [organizationId, membershipId, personId, relationshipId, input?.relatedPersonId ?? null,
            input?.kind ?? null, input?.directionality ?? null],
        );
        return (rows[0]?.result ?? {}) as Record<string, unknown>;
      }, async (client) => {
        await client.query("SELECT eogp.assert_guest_registry_relationship_permission($1::uuid,$2::uuid,true)",
          [organizationId, membershipId]);
      }, relationshipId ? 200 : 201);
  }

  server.get<{ Params: { personId: string } }>(registryRelationshipsPath, {
    schema: { params: registryPersonParams },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request),
    "SELECT eogp.read_guest_registry_relationships($1::uuid,$2::uuid,$3::uuid) AS result", [request.params.personId]));

  server.post<{ Params: { personId: string }; Body: RegistryRelationshipInput }>(registryRelationshipsPath, {
    schema: {
      params: registryPersonParams, headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false, required: ["relatedPersonId", "kind", "directionality"],
        properties: {
          relatedPersonId: { type: "string", pattern: uuidPattern },
          kind: { type: "string", enum: ["household", "family", "assistant", "delegate", "colleague", "partner", "other"] },
          directionality: { type: "string", enum: ["mutual", "directed"] },
        },
      },
    },
  }, (request, reply) => writeRegistryRelationship(request, reply, request.params.personId, null, request.body));

  server.post<{ Params: { personId: string; relationshipId: string } }>(`${registryRelationshipsPath}/:relationshipId/end`, {
    schema: {
      params: {
        ...registryPersonParams, required: ["personId", "relationshipId"],
        properties: { ...registryPersonParams.properties, relationshipId: { type: "string", pattern: uuidPattern } },
      },
      headers: idempotencyHeaders,
    },
  }, (request, reply) => writeRegistryRelationship(request, reply, request.params.personId, request.params.relationshipId, null));

  server.get<{ Params: { organizationId: string } }>(registryPath, { schema: { params: registryOrgParams } },
    (request, reply) => readRegistry(reply, registryPrincipal(request, request.params.organizationId), null));

  server.post<{ Params: { organizationId: string }; Body: PersonSearchBody }>(`${registryPath}/search`, {
    schema: {
      params: registryOrgParams,
      body: {
        type: "object", additionalProperties: false,
        properties: {
          ...registryFilterFields,
          offset: { type: "integer", minimum: 0, maximum: 100000 },
        },
      },
    },
  }, (request, reply) => readRegistry(reply,
    registryPrincipal(request, request.params.organizationId), null, request.body));

  server.post<{ Params: { organizationId: string }; Body: PersonExportBody }>(`${registryPath}/export`, {
    schema: {
      params: registryOrgParams,
      body: { type: "object", additionalProperties: false, properties: registryFilterFields },
    },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request, request.params.organizationId),
    "SELECT eogp.read_guest_registry_export($1::uuid,$2::uuid,$3::text,$4::boolean,$5::uuid) AS result",
    [request.body.query ?? "", request.body.archived ?? false,request.body.labelId ?? null], (value) => {
      const result = value as { limitExceeded?: boolean };
      if (result.limitExceeded) {
        throw new ApiError(422, "GUEST_REGISTRY_EXPORT_LIMIT", "The export exceeds 20,000 profiles. Narrow the name or classification filters.");
      }
      return result;
    }));

  type BulkArchiveProfilesBody = JsonRequestBody<"/organizations/{organizationId}/persons/bulk/archive", "post">;
  server.post<{ Params: { organizationId: string }; Body: BulkArchiveProfilesBody }>(`${registryPath}/bulk/archive`, {
    schema: {
      params: registryOrgParams, headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false, required: ["profiles"],
        properties: {
          profiles: {
            type: "array", minItems: 1, maxItems: 50,
            items: {
              type: "object", additionalProperties: false, required: ["personId", "expectedRevision"],
              properties: { personId: { type: "string", pattern: uuidPattern }, expectedRevision: personRevision },
            },
          },
        },
      },
    },
  }, (request, reply) => {
    const { organizationId, membershipId } = registryPrincipal(request, request.params.organizationId);
    const profiles = request.body.profiles.map(({ personId, expectedRevision }) => ({ personId: personId.toLowerCase(), expectedRevision }))
      .sort((left, right) => left.personId.localeCompare(right.personId));
    return withCommand(request, reply.header("cache-control", "no-store, private"), "guest.registry.bulk_archive",
      { organizationId, profiles }, async (client) => {
        const { rows } = await client.query<ResultRow>("SELECT eogp.archive_guest_registry_profiles($1::uuid,$2::uuid,$3::jsonb) AS result",
          [organizationId, membershipId, JSON.stringify(profiles)]);
        return (rows[0]?.result ?? {}) as Record<string, unknown>;
      }, async (client) => {
        await client.query("SELECT eogp.assert_guest_registry_permission($1::uuid,$2::uuid,true)", [organizationId, membershipId]);
      }, 200);
  });

  server.get<{ Params: { organizationId: string }; Querystring: { offset?: number } }>(`${registryPath}/merges`, {
    schema: {
      params: registryOrgParams,
      querystring: { type: "object", properties: { offset: { type: "integer", minimum: 0, maximum: 100000 } } },
    },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request, request.params.organizationId),
    "SELECT eogp.list_current_registry_relationship_merge_history($1::uuid,$2::uuid,$3::integer) AS result", [request.query.offset ?? 0]));

  const mergeTarget = { type: "string", pattern: uuidPattern };
  server.post<{ Params: { personId: string }; Body: { destinationPersonId: string } }>("/persons/:personId/merge-preview", {
    schema: {
      params: registryPersonParams,
      body: {
        type: "object", additionalProperties: false, required: ["destinationPersonId"],
        properties: { destinationPersonId: mergeTarget },
      },
    },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request),
    "SELECT eogp.preview_guest_registry_merge($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",
    [request.params.personId, request.body.destinationPersonId]));

  function withRegistryMergeCommand(
    request: FastifyRequest, reply: FastifyReply, principal: StaffPrincipal, operation: string,
    body: Record<string, unknown>, query: string, args: readonly unknown[], statusCode = 200,
    mergePermissions?: { transfer?: boolean; references?: boolean; relationships?: boolean } | { restoreMergeId: string },
  ) {
    const identity = [principal.organizationId, principal.membershipId];
    const currentRestore = async (client:PoolClient) => {
      if (mergePermissions && "restoreMergeId" in mergePermissions) await client.query(
        "SELECT eogp.assert_closed_overlap_restore_authority($1::uuid,$2::uuid,$3::uuid,$4::uuid)",
        [...identity,principal.sessionId??null,mergePermissions.restoreMergeId]);
    };
    return withCommand(request, reply.header("cache-control", "no-store, private"), operation, body, async (client) => {
      await currentRestore(client);
      const result = await client.query<ResultRow>(query, [...identity, ...args]);
      return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
    }, async (client) => {
      await client.query("SELECT eogp.assert_guest_registry_merge_permission($1::uuid,$2::uuid)", identity);
      if (mergePermissions && "restoreMergeId" in mergePermissions) {
        await client.query("SELECT eogp.assert_guest_registry_merge_restore_permission($1::uuid,$2::uuid,$3::uuid)",
          [...identity,mergePermissions.restoreMergeId]);
        await currentRestore(client);
      } else if (mergePermissions) {
        if (mergePermissions.transfer) await client.query("SELECT eogp.assert_guest_contact_permission($1::uuid,$2::uuid,true)",identity);
        if (mergePermissions.relationships) await client.query("SELECT eogp.assert_guest_registry_relationship_permission($1::uuid,$2::uuid,true)",identity);
        if (mergePermissions.references) await client.query("SELECT eogp.assert_guest_reference_permission($1::uuid,$2::uuid,true)",identity);
      }
    }, statusCode, async client => {
      if (mergePermissions && "restoreMergeId" in mergePermissions) {
        await client.query("SET CONSTRAINTS ALL IMMEDIATE");
        await currentRestore(client);
      }
    });
  }

  server.get<{Params:{personId:string}}>("/persons/:personId/labels",{schema:{params:registryPersonParams}},(request,reply)=>
    withRegistryRead(reply,registryPrincipal(request),"SELECT eogp.list_registry_person_labels($1::uuid,$2::uuid,$3::uuid) AS result",[request.params.personId]));
  function registryLabelCommand(request:FastifyRequest,reply:FastifyReply,principal:StaffPrincipal,operation:string,input:Record<string,unknown>,sql:string,args:readonly unknown[],status=200) {
    return withCommand(request,reply.header("cache-control","no-store, private"),operation,input,async client=>{
      const result=await client.query<ResultRow>(sql,[principal.organizationId,principal.membershipId,...args]);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },async client=>{await client.query("SELECT eogp.assert_guest_registry_permission($1::uuid,$2::uuid,true)",[principal.organizationId,principal.membershipId]);},status);
  }
  type RegistryLabelsBody=JsonRequestBody<"/persons/{personId}/labels","patch">;
  server.patch<{Params:{personId:string};Body:RegistryLabelsBody}>("/persons/:personId/labels",{schema:{params:registryPersonParams,headers:idempotencyHeaders,
    body:{type:"object",additionalProperties:false,required:["expectedRevision","labelIds"],properties:{expectedRevision:personRevision,labelIds:{type:"array",maxItems:100,uniqueItems:true,items:{type:"string",pattern:uuidPattern}}}}}},(request,reply)=>{
      const labelIds=request.body.labelIds.map(id=>id.toLowerCase()).sort();
      return registryLabelCommand(request,reply,registryPrincipal(request),"guest.registry.labels.set",{personId:request.params.personId,expectedRevision:request.body.expectedRevision,labelIds},
        "SELECT eogp.set_registry_person_labels($1::uuid,$2::uuid,$3::uuid,$4::integer,$5::uuid[]) AS result",[request.params.personId,request.body.expectedRevision,labelIds]);
  });
  server.get<{Params:{organizationId:string}}>(`${registryPath}/labels`,{schema:{params:registryOrgParams}},(request,reply)=>
    withRegistryRead(reply,registryPrincipal(request,request.params.organizationId),"SELECT eogp.list_registry_labels($1::uuid,$2::uuid) AS result",[]));
  type RegistryLabelCreateBody=JsonRequestBody<"/organizations/{organizationId}/persons/labels","post">;
  server.post<{Params:{organizationId:string};Body:RegistryLabelCreateBody}>(`${registryPath}/labels`,{schema:{params:registryOrgParams,headers:idempotencyHeaders,
    body:{type:"object",additionalProperties:false,required:["label"],properties:{label:{type:"string",minLength:1,maxLength:80}}}}},(request,reply)=>
    registryLabelCommand(request,reply,registryPrincipal(request,request.params.organizationId),"guest.registry.label.create",request.body,
      "SELECT eogp.write_registry_label($1::uuid,$2::uuid,NULL,$3::text) AS result",[request.body.label],201));
  server.post<{Params:{organizationId:string;labelId:string}}>(`${registryPath}/labels/:labelId/retire`,{schema:{headers:idempotencyHeaders,params:{type:"object",required:["organizationId","labelId"],properties:{organizationId:{type:"string",pattern:uuidPattern},labelId:{type:"string",pattern:uuidPattern}}}}},(request,reply)=>
    registryLabelCommand(request,reply,registryPrincipal(request,request.params.organizationId),"guest.registry.label.retire",{labelId:request.params.labelId},
      "SELECT eogp.write_registry_label($1::uuid,$2::uuid,$3::uuid,NULL) AS result",[request.params.labelId]));

  function assertRegistryMergeFields(request:FastifyRequest,allowed:readonly string[]):void {
    if(Object.keys(request.query??{}).length || request.body&&typeof request.body==="object"&&Object.keys(request.body).some(key=>!allowed.includes(key))) {
      throw new ApiError(400,"VALIDATION_FAILED","Unsupported Registry merge fields.");
    }
  }
  function ongoingRegistrySession(principal: StaffPrincipal): string {
    if (!principal.sessionId || !isUuid(principal.sessionId)) {
      throw new ApiError(401,"UNAUTHENTICATED","Sign in again to review ongoing event records.");
    }
    return principal.sessionId;
  }
  type OngoingRegistryPreviewBody=JsonRequestBody<"/persons/{personId}/ongoing-merge-preview","post">;
  server.post<{Params:{personId:string};Body:OngoingRegistryPreviewBody}>("/persons/:personId/ongoing-merge-preview",{
    preValidation:async request=>assertRegistryMergeFields(request,["destinationPersonId"]),
    schema:{params:registryPersonParams,querystring:{type:"object",additionalProperties:false,properties:{}},
      body:{type:"object",additionalProperties:false,required:["destinationPersonId"],properties:{destinationPersonId:mergeTarget}}},
  },(request,reply)=>{
    reply.header("cache-control","no-store, private");
    const principal=registryPrincipal(request),session=ongoingRegistrySession(principal);
    return withRegistryRead(reply,principal,"SELECT eogp.preview_ongoing_registry_merge($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid) AS result",
      [session,request.params.personId,request.body.destinationPersonId]);
  });
  type OngoingRegistryMergeBody=JsonRequestBody<"/persons/{personId}/ongoing-merge","post">;
  server.post<{Params:{personId:string};Body:OngoingRegistryMergeBody}>("/persons/:personId/ongoing-merge",{
    preValidation:async request=>assertRegistryMergeFields(request,["reviewId","destinationPersonId","sourceRevision","destinationRevision","reason","contactResolution","referenceResolution","labelResolution","relationshipResolution","ongoingResolution"]),
    schema:{params:registryPersonParams,headers:idempotencyHeaders,querystring:{type:"object",additionalProperties:false,properties:{}},
      body:{type:"object",additionalProperties:false,
        required:["reviewId","destinationPersonId","sourceRevision","destinationRevision","reason","ongoingResolution"],
        properties:{reviewId:mergeTarget,destinationPersonId:mergeTarget,sourceRevision:personRevision,destinationRevision:personRevision,
          reason:{type:"string",const:"duplicate_profile"},ongoingResolution:{type:"string",const:"preserve_ongoing_event_records"},
          contactResolution:{type:"string",enum:["move_to_destination","retain_matching_contacts"]},
          referenceResolution:{type:"string",const:"move_to_destination"},labelResolution:{type:"string",const:"move_to_destination"},
          relationshipResolution:{type:"string",const:"move_to_destination"}}}},
  },(request,reply)=>{
    reply.header("cache-control","no-store, private");
    const principal=registryPrincipal(request),body=request.body,session=ongoingRegistrySession(principal);
    const args=[principal.organizationId,principal.membershipId,session,request.params.personId,body.destinationPersonId,
      body.sourceRevision,body.destinationRevision,body.reason,body.reviewId,body.contactResolution??null,
      body.referenceResolution??null,body.labelResolution??null,body.relationshipResolution??null,body.ongoingResolution];
    const parameters="($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::integer,$7::integer,$8::text,$9::uuid,$10::text,$11::text,$12::text,$13::text,$14::text) AS result";
    const recover=async(client:PoolClient)=>{await client.query("SELECT eogp.recover_ongoing_registry_merge"+parameters,args);};
    return withCommand(request,reply,"guest.registry.ongoing_merge",{personId:request.params.personId,...body},async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.commit_ongoing_registry_merge"+parameters,args);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },recover,201,async client=>{
      await client.query("SET CONSTRAINTS ALL IMMEDIATE");
      await recover(client);
    });
  });

  type ClosedOverlapRegistryPreviewBody=JsonRequestBody<"/persons/{personId}/closed-overlap-merge-preview","post">;
  server.post<{Params:{personId:string};Body:ClosedOverlapRegistryPreviewBody}>("/persons/:personId/closed-overlap-merge-preview",{
    preValidation:async request=>assertRegistryMergeFields(request,["destinationPersonId"]),
    schema:{params:registryPersonParams,querystring:{type:"object",additionalProperties:false,properties:{}},
      body:{type:"object",additionalProperties:false,required:["destinationPersonId"],properties:{destinationPersonId:mergeTarget}}},
  },(request,reply)=>{
    reply.header("cache-control","no-store, private");
    const principal=registryPrincipal(request),session=ongoingRegistrySession(principal);
    return withRegistryRead(reply,principal,"SELECT eogp.preview_closed_overlap_registry_merge($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid) AS result",
      [session,request.params.personId,request.body.destinationPersonId]);
  });
  type ClosedOverlapRegistryMergeBody=JsonRequestBody<"/persons/{personId}/closed-overlap-merge","post">;
  server.post<{Params:{personId:string};Body:ClosedOverlapRegistryMergeBody}>("/persons/:personId/closed-overlap-merge",{
    preValidation:async request=>assertRegistryMergeFields(request,["reviewId","destinationPersonId","sourceRevision","destinationRevision","reason","contactResolution","referenceResolution","labelResolution","relationshipResolution","closedOverlapResolution","ongoingResolution"]),
    schema:{params:registryPersonParams,headers:idempotencyHeaders,querystring:{type:"object",additionalProperties:false,properties:{}},
      body:{type:"object",additionalProperties:false,
        required:["reviewId","destinationPersonId","sourceRevision","destinationRevision","reason","closedOverlapResolution"],
        properties:{reviewId:mergeTarget,destinationPersonId:mergeTarget,sourceRevision:personRevision,destinationRevision:personRevision,
          reason:{type:"string",const:"duplicate_profile"},closedOverlapResolution:{type:"string",const:"preserve_both_closed_event_records"},ongoingResolution:{type:"string",const:"preserve_ongoing_event_records"},
          contactResolution:{type:"string",enum:["move_to_destination","retain_matching_contacts"]},
          referenceResolution:{type:"string",const:"move_to_destination"},labelResolution:{type:"string",const:"move_to_destination"},
          relationshipResolution:{type:"string",const:"move_to_destination"}}}},
  },(request,reply)=>{
    reply.header("cache-control","no-store, private");
    const principal=registryPrincipal(request),body=request.body,session=ongoingRegistrySession(principal);
    const args=[principal.organizationId,principal.membershipId,session,request.params.personId,body.destinationPersonId,
      body.sourceRevision,body.destinationRevision,body.reason,body.reviewId,body.contactResolution??null,
      body.referenceResolution??null,body.labelResolution??null,body.relationshipResolution??null,body.closedOverlapResolution,body.ongoingResolution??null];
    const parameters="($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::integer,$7::integer,$8::text,$9::uuid,$10::text,$11::text,$12::text,$13::text,$14::text,$15::text) AS result";
    const recover=async(client:PoolClient)=>{await client.query("SELECT eogp.recover_closed_overlap_registry_merge"+parameters,args);};
    return withCommand(request,reply,"guest.registry.closed_overlap_merge",{personId:request.params.personId,...body},async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.commit_closed_overlap_registry_merge"+parameters,args);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },recover,201,async client=>{
      await client.query("SET CONSTRAINTS ALL IMMEDIATE");
      await recover(client);
    });
  });

  const operationalChoicesSchema={type:"array",maxItems:50,items:{type:"object",additionalProperties:false,
    required:["eventId","participationId"],properties:{eventId:mergeTarget,participationId:mergeTarget}}} as const;
  function assertOperationalChoiceFields(request:FastifyRequest):void {
    const choices=(request.body as {operationalChoices?:unknown}|null)?.operationalChoices;
    if(Array.isArray(choices)&&choices.some(choice=>choice&&typeof choice==="object"&&Object.keys(choice).some(key=>!["eventId","participationId"].includes(key)))) {
      throw new ApiError(400,"VALIDATION_FAILED","Unsupported operational choice fields.");
    }
  }
  type OperationalOverlapRegistryPreviewBody=JsonRequestBody<"/persons/{personId}/operational-overlap-merge-preview","post">;
  server.post<{Params:{personId:string};Body:OperationalOverlapRegistryPreviewBody}>("/persons/:personId/operational-overlap-merge-preview",{
    preValidation:async request=>{assertRegistryMergeFields(request,["destinationPersonId","operationalChoices"]);assertOperationalChoiceFields(request);},
    schema:{params:registryPersonParams,querystring:{type:"object",additionalProperties:false,properties:{}},
      body:{type:"object",additionalProperties:false,required:["destinationPersonId","operationalChoices"],
        properties:{destinationPersonId:mergeTarget,operationalChoices:operationalChoicesSchema}}},
  },(request,reply)=>{
    reply.header("cache-control","no-store, private");
    const principal=registryPrincipal(request),session=ongoingRegistrySession(principal);
    return withRegistryRead(reply,principal,"SELECT eogp.preview_operational_overlap_registry_merge($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::jsonb) AS result",
      [session,request.params.personId,request.body.destinationPersonId,JSON.stringify(request.body.operationalChoices)]);
  });
  type OperationalOverlapRegistryMergeBody=JsonRequestBody<"/persons/{personId}/operational-overlap-merge","post">;
  server.post<{Params:{personId:string};Body:OperationalOverlapRegistryMergeBody}>("/persons/:personId/operational-overlap-merge",{
    preValidation:async request=>{assertRegistryMergeFields(request,["reviewId","destinationPersonId","sourceRevision","destinationRevision","reason","contactResolution","referenceResolution","labelResolution","relationshipResolution","operationalChoices","operationalResolution","closedOverlapResolution","ongoingResolution"]);assertOperationalChoiceFields(request);},
    schema:{params:registryPersonParams,headers:idempotencyHeaders,querystring:{type:"object",additionalProperties:false,properties:{}},
      body:{type:"object",additionalProperties:false,
        required:["reviewId","destinationPersonId","sourceRevision","destinationRevision","reason","operationalChoices","operationalResolution","ongoingResolution"],
        properties:{reviewId:mergeTarget,destinationPersonId:mergeTarget,sourceRevision:personRevision,destinationRevision:personRevision,
          reason:{type:"string",const:"duplicate_profile"},operationalChoices:{...operationalChoicesSchema,minItems:1},
          operationalResolution:{type:"string",const:"preserve_reviewed_operational_record"},
          closedOverlapResolution:{type:"string",const:"preserve_both_closed_event_records"},ongoingResolution:{type:"string",const:"preserve_ongoing_event_records"},
          contactResolution:{type:"string",enum:["move_to_destination","retain_matching_contacts"]},
          referenceResolution:{type:"string",const:"move_to_destination"},labelResolution:{type:"string",const:"move_to_destination"},
          relationshipResolution:{type:"string",const:"move_to_destination"}}}},
  },(request,reply)=>{
    reply.header("cache-control","no-store, private");
    const principal=registryPrincipal(request),body=request.body,session=ongoingRegistrySession(principal);
    const args=[principal.organizationId,principal.membershipId,session,request.params.personId,body.destinationPersonId,
      body.sourceRevision,body.destinationRevision,body.reason,body.reviewId,body.contactResolution??null,
      body.referenceResolution??null,body.labelResolution??null,body.relationshipResolution??null,JSON.stringify(body.operationalChoices),
      body.operationalResolution,body.closedOverlapResolution??null,body.ongoingResolution];
    const parameters="($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::integer,$7::integer,$8::text,$9::uuid,$10::text,$11::text,$12::text,$13::text,$14::jsonb,$15::text,$16::text,$17::text) AS result";
    const recover=async(client:PoolClient)=>{await client.query("SELECT eogp.recover_operational_overlap_registry_merge"+parameters,args);};
    return withCommand(request,reply,"guest.registry.operational_overlap_merge",{personId:request.params.personId,...body},async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.commit_operational_overlap_registry_merge"+parameters,args);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },recover,201,async client=>{
      await client.query("SET CONSTRAINTS ALL IMMEDIATE");
      await recover(client);
    });
  });

  type RegistryMergeBody = JsonRequestBody<"/persons/{personId}/merge", "post">;
  server.post<{ Params: { personId: string }; Body: RegistryMergeBody }>("/persons/:personId/merge", {
    preValidation:async request=>assertRegistryMergeFields(request,["reviewId","destinationPersonId","sourceRevision","destinationRevision","reason","contactResolution","referenceResolution","labelResolution","relationshipResolution"]),
    schema: {
      params: registryPersonParams, headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false,
        required: ["reviewId", "destinationPersonId", "sourceRevision", "destinationRevision", "reason"],
        properties: {
          destinationPersonId: mergeTarget, sourceRevision: personRevision, destinationRevision: personRevision,
          reviewId: mergeTarget,
          reason: { type: "string", const: "duplicate_profile" },
          contactResolution: { type: "string", enum: ["move_to_destination", "retain_matching_contacts"] },
          referenceResolution: { type: "string", const: "move_to_destination" },
          labelResolution: { type: "string", const: "move_to_destination" },
          relationshipResolution: { type: "string", const: "move_to_destination" },
        },
      },
    },
  }, (request, reply) => {
    const { personId } = request.params;
    const { destinationPersonId, sourceRevision, destinationRevision, reason, reviewId, contactResolution, referenceResolution, labelResolution, relationshipResolution } = request.body;
    return withRegistryMergeCommand(request, reply, registryPrincipal(request), "guest.registry.merge",
      { personId, ...request.body },
      "SELECT eogp.commit_guest_registry_merge($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::integer,$7::text,$8::uuid,$9::text,$10::text,$11::text,$12::text) AS result",
      [personId, destinationPersonId, sourceRevision, destinationRevision, reason, reviewId, contactResolution ?? null, referenceResolution ?? null, labelResolution ?? null, relationshipResolution ?? null], 201,
      contactResolution || referenceResolution || relationshipResolution ? {transfer:!!contactResolution,references:!!referenceResolution,relationships:!!relationshipResolution} : undefined);
  });

  server.post<{ Params: { organizationId: string; mergeId: string } }>(`${registryPath}/merges/:mergeId/restore`, {
    schema: {
      params: {
        ...registryOrgParams, required: ["organizationId", "mergeId"],
        properties: { ...registryOrgParams.properties, mergeId: { type: "string", pattern: uuidPattern } },
      },
      headers: idempotencyHeaders,
    },
  }, (request, reply) => withRegistryMergeCommand(request, reply, registryPrincipal(request, request.params.organizationId),
    "guest.registry.merge.restore", { mergeId: request.params.mergeId },
    "SELECT eogp.restore_guest_registry_merge($1::uuid,$2::uuid,$3::uuid) AS result", [request.params.mergeId],200,
    {restoreMergeId:request.params.mergeId}));

  const registryMergeRestorationParams = {
    type:"object",additionalProperties:false,required:["organizationId","mergeId"],
    properties:{organizationId:mergeTarget,mergeId:mergeTarget},
  };
  server.post<{Params:{organizationId:string;mergeId:string}}>(`${registryPath}/merges/:mergeId/restore-preview`,{
    schema:{params:registryMergeRestorationParams},
  },(request,reply)=>{
    const principal=registryPrincipal(request,request.params.organizationId);
    return withRegistryRead(reply,principal,
      "SELECT eogp.preview_registry_restoration_current_session($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",
      [request.params.mergeId,principal.sessionId??null]);
  });
  type ReviewedRestorationBody = JsonRequestBody<"/organizations/{organizationId}/persons/merges/{mergeId}/restore-reviewed","post">;
  server.post<{Params:{organizationId:string;mergeId:string};Body:ReviewedRestorationBody}>(`${registryPath}/merges/:mergeId/restore-reviewed`,{
    schema:{params:registryMergeRestorationParams,headers:idempotencyHeaders,body:{
      type:"object",additionalProperties:false,required:["reviewId","returnContactIds","returnReferenceIds","keepRemovedReferences","resolution"],
      properties:{reviewId:mergeTarget,
        returnContactIds:{type:"array",uniqueItems:true,items:mergeTarget},returnReferenceIds:{type:"array",uniqueItems:true,items:mergeTarget},
        keepRemovedReferences:{type:"boolean"},resolution:{type:"string",const:"return_selected_current_records"},
      },
    }},
  },(request,reply)=>{
    const {reviewId,returnContactIds,returnReferenceIds,keepRemovedReferences,resolution}=request.body;
    const contacts=[...returnContactIds].sort(); const references=[...returnReferenceIds].sort();
    return withRegistryMergeCommand(request,reply,registryPrincipal(request,request.params.organizationId),"guest.registry.merge.restore_reviewed",
      {mergeId:request.params.mergeId,reviewId,returnContactIds:contacts,returnReferenceIds:references,keepRemovedReferences,resolution},
      "SELECT eogp.restore_guest_registry_merge_reviewed($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid[],$6::uuid[],$7::boolean,$8::text) AS result",
      [request.params.mergeId,reviewId,contacts,references,keepRemovedReferences,resolution],200,{restoreMergeId:request.params.mergeId});
  });

  const currentLabelRestorationBody = {
    type: "object", additionalProperties: false,
    required: ["reviewId", "returnContactIds", "returnReferenceIds", "keepRemovedReferences", "returnLabelIds", "keepRemovedLabels"],
    properties: {
      reviewId: mergeTarget, returnContactIds: {type:"array",uniqueItems:true,items:mergeTarget},
      returnReferenceIds: {type:"array",uniqueItems:true,items:mergeTarget}, keepRemovedReferences: {type:"boolean"},
      returnLabelIds: {type:"array",maxItems:100,uniqueItems:true,items:mergeTarget}, keepRemovedLabels: {type:"boolean"},
    },
  };
  server.post<{Params:{organizationId:string;mergeId:string}}>(`${registryPath}/merges/:mergeId/restore-labels-preview`, {
    schema:{params:registryMergeRestorationParams},
  }, (request,reply) => {
    const principal=registryPrincipal(request,request.params.organizationId);
    const session=principal.sessionId;
    if(!session) throw new ApiError(401,"UNAUTHENTICATED","Sign in again to review restoration.");
    return withRegistryRead(reply,principal,
      "SELECT eogp.preview_current_registry_label_restoration($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",
      [request.params.mergeId,session]);
  });
  type CurrentLabelRestorationBody = JsonRequestBody<"/organizations/{organizationId}/persons/merges/{mergeId}/restore-current-labels","post">;
  server.post<{Params:{organizationId:string;mergeId:string};Body:CurrentLabelRestorationBody}>(`${registryPath}/merges/:mergeId/restore-current-labels`, {
    preValidation:async request=>{
      const b=request.body as Record<string,unknown>|null;
      if(!b||typeof b!=="object"||Array.isArray(b)||Object.keys(b).some(k=>!["reviewId","returnContactIds","returnReferenceIds","keepRemovedReferences","returnLabelIds","keepRemovedLabels"].includes(k))
        ||typeof b.reviewId!=="string"||typeof b.keepRemovedReferences!=="boolean"||typeof b.keepRemovedLabels!=="boolean"
        ||[b.returnContactIds,b.returnReferenceIds,b.returnLabelIds].some(v=>!Array.isArray(v)||v.some(id=>typeof id!=="string")))
        throw new ApiError(400,"VALIDATION_FAILED","Select exact typed current-record restoration choices.");
    },
    schema:{params:registryMergeRestorationParams,headers:idempotencyHeaders,body:currentLabelRestorationBody},
  }, (request,reply) => {
    const principal=registryPrincipal(request,request.params.organizationId), session=principal.sessionId;
    if(!session) throw new ApiError(401,"UNAUTHENTICATED","Sign in again to restore current labels.");
    const args=[principal.organizationId,principal.membershipId,request.params.mergeId,session];
    const authorize=async(client:PoolClient)=>{await client.query("SELECT eogp.assert_current_label_restoration_authority($1::uuid,$2::uuid,$3::uuid,$4::uuid)",args);};
    const b=request.body,body={mergeId:request.params.mergeId,...b,returnContactIds:[...b.returnContactIds].sort(),
      returnReferenceIds:[...b.returnReferenceIds].sort(),returnLabelIds:[...b.returnLabelIds].sort()};
    return withCommand(request,reply.header("cache-control","no-store, private"),"guest.registry.merge.restore_current_labels",body,
      async client=>{
        const result=await client.query<ResultRow>("SELECT eogp.restore_current_registry_labels($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid[],$7::uuid[],$8::boolean,$9::uuid[],$10::boolean,$11::text) AS result",
          [...args,b.reviewId,body.returnContactIds,body.returnReferenceIds,b.keepRemovedReferences,body.returnLabelIds,b.keepRemovedLabels,request.headers["idempotency-key"]]);
        return (result.rows[0]?.result??{}) as Record<string,unknown>;
      },authorize,200,authorize);
  });

  server.post<{Params:{organizationId:string;mergeId:string}}>(`${registryPath}/merges/:mergeId/restore-relationships-preview`, {
    schema:{params:registryMergeRestorationParams},
  },(request,reply)=>{
    const principal=registryPrincipal(request,request.params.organizationId),session=principal.sessionId;
    if(!session)throw new ApiError(401,"UNAUTHENTICATED","Sign in again to review current relationships.");
    return withRegistryRead(reply.header("cache-control","no-store, private"),principal,
      "SELECT eogp.preview_current_registry_relationship_restoration($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",[request.params.mergeId,session]);
  });
  type CurrentRelationshipRestorationBody=JsonRequestBody<"/organizations/{organizationId}/persons/merges/{mergeId}/restore-current-relationships","post">;
  server.post<{Params:{organizationId:string;mergeId:string};Body:CurrentRelationshipRestorationBody}>(`${registryPath}/merges/:mergeId/restore-current-relationships`,{
    preValidation:async request=>{
      const b=request.body as Record<string,unknown>|null;
      if(!b||typeof b!=="object"||Array.isArray(b)||Object.keys(b).some(k=>!["reviewId","returnContactIds","returnReferenceIds","keepRemovedReferences","returnLabelIds","keepRemovedLabels","returnRelationshipIds","preserveEndedOrMissingRelationships"].includes(k))
       ||typeof b.reviewId!=="string"||typeof b.keepRemovedReferences!=="boolean"||typeof b.keepRemovedLabels!=="boolean"||typeof b.preserveEndedOrMissingRelationships!=="boolean"
       ||[b.returnContactIds,b.returnReferenceIds,b.returnLabelIds,b.returnRelationshipIds].some(v=>!Array.isArray(v)||v.some(id=>typeof id!=="string")))
        throw new ApiError(400,"VALIDATION_FAILED","Select exact typed current relationship restoration choices.");
    },
    schema:{params:registryMergeRestorationParams,headers:idempotencyHeaders,body:{...currentLabelRestorationBody,
      required:[...currentLabelRestorationBody.required,"returnRelationshipIds","preserveEndedOrMissingRelationships"],
      properties:{...currentLabelRestorationBody.properties,returnRelationshipIds:{type:"array",maxItems:1000,uniqueItems:true,items:mergeTarget},preserveEndedOrMissingRelationships:{type:"boolean"}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request,request.params.organizationId),session=principal.sessionId;
    if(!session)throw new ApiError(401,"UNAUTHENTICATED","Sign in again to restore current relationships.");
    const args=[principal.organizationId,principal.membershipId,request.params.mergeId,session];
    const authorize=async(client:PoolClient)=>{await client.query("SELECT eogp.assert_current_label_restoration_authority($1::uuid,$2::uuid,$3::uuid,$4::uuid)",args);};
    const b=request.body,body={mergeId:request.params.mergeId,...b,returnContactIds:[...b.returnContactIds].sort(),returnReferenceIds:[...b.returnReferenceIds].sort(),returnLabelIds:[...b.returnLabelIds].sort(),returnRelationshipIds:[...b.returnRelationshipIds].sort()};
    return withCommand(request,reply.header("cache-control","no-store, private"),"guest.registry.merge.restore_current_relationships",body,async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.restore_current_registry_relationships($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid[],$7::uuid[],$8::boolean,$9::uuid[],$10::boolean,$11::uuid[],$12::boolean,$13::text) AS result",
       [...args,b.reviewId,body.returnContactIds,body.returnReferenceIds,b.keepRemovedReferences,body.returnLabelIds,b.keepRemovedLabels,body.returnRelationshipIds,b.preserveEndedOrMissingRelationships,request.headers["idempotency-key"]]);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },authorize,200,authorize);
  });

  server.get<{ Params: { personId: string } }>("/persons/:personId", { schema: { params: registryPersonParams } },
    (request, reply) => readRegistry(reply, registryPrincipal(request), request.params.personId));

  server.get<{ Params: { personId: string } }>("/persons/:personId/linkable-events", {
    schema: { params: registryPersonParams },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request),
    "SELECT eogp.list_registry_linkable_events($1::uuid,$2::uuid,$3::uuid) AS result",
    [request.params.personId]));

  type ParticipationLinkBody = JsonRequestBody<"/events/{eventId}/participations", "post">;
  const participationEventParams = {
    type: "object", required: ["eventId"], properties: { eventId: { type: "string", pattern: uuidPattern } },
  };

  server.get<{Params:{eventId:string};Querystring:{offset?:number}}>("/events/:eventId/booking-links",{
    schema:{params:eventParams,querystring:{type:"object",properties:{offset:{type:"integer",minimum:0,maximum:100000}}}},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),
    "SELECT eogp.list_event_booking_links($1::uuid,$3::uuid,$2::uuid,$4::integer) AS result",[request.params.eventId,request.query.offset??0]));
  server.get<{Params:{eventId:string};Querystring:{offset?:number}}>("/events/:eventId/partner-booking-options",{
    schema:{params:eventParams,querystring:{type:"object",additionalProperties:false,properties:{offset:{type:"integer",minimum:0,maximum:100000}}}},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),
    "SELECT eogp.list_event_partner_booking_options($1::uuid,$3::uuid,$2::uuid,$4::integer) AS result",[request.params.eventId,request.query.offset??0]));
  type EventBookingLinkBody=JsonRequestBody<"/events/{eventId}/booking-links","post">;
  server.post<{Params:{eventId:string};Body:EventBookingLinkBody}>("/events/:eventId/booking-links",{
    schema:{params:eventParams,headers:idempotencyHeaders,body:{type:"object",additionalProperties:false,
      required:["bookingOwnerOrganizationId","bookingId","relationshipKind"],properties:{
        bookingOwnerOrganizationId:{type:"string",pattern:uuidPattern},bookingId:{type:"string",pattern:uuidPattern},
        collaborationGrantId:{type:["string","null"],pattern:uuidPattern},relationshipKind:{type:"string",enum:["venue_for_event","service_for_event","other"]},
      }}},
  },(request,reply)=>{
    const principal=registryPrincipal(request);
    const input={eventId:request.params.eventId.toLowerCase(),bookingOwnerOrganizationId:request.body.bookingOwnerOrganizationId.toLowerCase(),
      bookingId:request.body.bookingId.toLowerCase(),collaborationGrantId:request.body.collaborationGrantId?.toLowerCase()??null,relationshipKind:request.body.relationshipKind};
    const identity=[principal.organizationId,input.eventId,principal.membershipId,input.bookingOwnerOrganizationId,input.bookingId,input.collaborationGrantId];
    return withCommand(request,reply.header("cache-control","no-store, private"),"event.booking_link.create",input,async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.create_event_booking_link($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::text) AS result",[...identity,input.relationshipKind]);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },async client=>{await client.query("SELECT eogp.assert_event_booking_link_permission($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid)",identity);},201);
  });

  server.post<{Params:{eventId:string;linkId:string};Body:Record<string,never>}>("/events/:eventId/booking-links/:linkId/end",{
    schema:{params:{type:"object",additionalProperties:false,required:["eventId","linkId"],properties:{eventId:{type:"string",pattern:uuidPattern},linkId:{type:"string",pattern:uuidPattern}}},headers:idempotencyHeaders,body:{type:"object",additionalProperties:false}},
  },(request,reply)=>{
    const principal=registryPrincipal(request);const input={eventId:request.params.eventId.toLowerCase(),linkId:request.params.linkId.toLowerCase()};
    const scope=[principal.organizationId,input.eventId,principal.membershipId,input.linkId];
    return withCommand(request,reply.header("cache-control","no-store, private"),"event.booking_link.end",input,async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.end_event_booking_link($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",scope);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },async client=>{await client.query("SELECT eogp.assert_event_booking_link_end_permission($1::uuid,$2::uuid,$3::uuid,$4::uuid)",scope);},200);
  });

  server.get<{Params:{eventId:string};Querystring:{offset?:number}}>("/events/:eventId/disruption-notices",{
    schema:{params:eventParams,querystring:{type:"object",additionalProperties:false,properties:{offset:{type:"integer",minimum:0,maximum:100000}}}},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),
    "SELECT eogp.list_event_disruption_notices($1::uuid,$3::uuid,$2::uuid,$4::integer) AS result",[request.params.eventId,request.query.offset??0]));
  type PublishEventDisruptionBody=JsonRequestBody<"/events/{eventId}/disruption-notices","post">;
  server.post<{Params:{eventId:string};Body:PublishEventDisruptionBody}>("/events/:eventId/disruption-notices",{
    schema:{params:eventParams,headers:idempotencyHeaders,body:{type:"object",additionalProperties:false,required:["bookingId","sourceBookingNoticeId"],properties:{
      bookingId:{type:"string",pattern:uuidPattern},sourceBookingNoticeId:{type:"string",pattern:uuidPattern},
    }}},
  },(request,reply)=>{
    const principal=registryPrincipal(request);
    const input={eventId:request.params.eventId.toLowerCase(),bookingId:request.body.bookingId.toLowerCase(),sourceBookingNoticeId:request.body.sourceBookingNoticeId.toLowerCase()};
    const scope=[principal.organizationId,input.eventId,principal.membershipId,input.bookingId,input.sourceBookingNoticeId];
    return withCommand(request,reply.header("cache-control","no-store, private"),"event.disruption_notice.publish",input,async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.publish_local_event_disruption($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid) AS result",scope);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },async client=>{await client.query("SELECT eogp.assert_local_disruption_publication($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)",scope);},201);
  });
  server.get<{Params:{eventId:string};Querystring:{offset?:number}}>("/events/:eventId/partner-disruption-publications",{
    schema:{params:eventParams,querystring:{type:"object",additionalProperties:false,properties:{offset:{type:"integer",minimum:0,maximum:100000}}}},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),
    "SELECT eogp.list_event_partner_disruption_publications($1::uuid,$3::uuid,$2::uuid,$4::integer) AS result",[request.params.eventId,request.query.offset??0]));
  type ReceivePartnerDisruptionBody=JsonRequestBody<"/events/{eventId}/partner-disruption-receipts","post">;
  server.post<{Params:{eventId:string};Body:ReceivePartnerDisruptionBody}>("/events/:eventId/partner-disruption-receipts",{
    schema:{params:eventParams,headers:idempotencyHeaders,body:{type:"object",additionalProperties:false,required:["publicationId"],properties:{publicationId:{type:"string",pattern:uuidPattern}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request);const input={eventId:request.params.eventId.toLowerCase(),publicationId:request.body.publicationId.toLowerCase()};
    const scope=[principal.organizationId,input.eventId,principal.membershipId,input.publicationId];
    return withCommand(request,reply.header("cache-control","no-store, private"),"event.disruption_notice.receive",input,async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.receive_partner_disruption($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",scope);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },async client=>{await client.query("SELECT eogp.assert_partner_disruption_receipt($1::uuid,$2::uuid,$3::uuid,$4::uuid)",scope);},201);
  });
  const disruptionResponseParams={type:"object",additionalProperties:false,required:["eventId","noticeId"],properties:{eventId:{type:"string",pattern:uuidPattern},noticeId:{type:"string",pattern:uuidPattern}}} as const;
  server.get<{Params:{eventId:string;noticeId:string};Querystring:{offset?:number}}>("/events/:eventId/disruption-notices/:noticeId/completion-evidence",{
    schema:{params:disruptionResponseParams,querystring:{type:"object",additionalProperties:false,properties:{offset:{type:"integer",minimum:0,maximum:100000}}}},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),
    "SELECT eogp.read_event_disruption_completion($1::uuid,$3::uuid,$2::uuid,$4::uuid,$5::integer) AS result",[request.params.eventId,request.params.noticeId,request.query.offset??0]));
  type DisruptionCompletionBody=JsonRequestBody<"/events/{eventId}/disruption-notices/{noticeId}/completion-evidence","post">;
  server.post<{Params:{eventId:string;noticeId:string};Body:DisruptionCompletionBody}>("/events/:eventId/disruption-notices/:noticeId/completion-evidence",{
    schema:{params:disruptionResponseParams,headers:idempotencyHeaders,body:{type:"object",additionalProperties:false,required:["expectedPlanRevision","decisionId","reviewFingerprint"],properties:{expectedPlanRevision:{type:"integer",minimum:0,maximum:2147483647},decisionId:{type:"string",pattern:uuidPattern},reviewFingerprint:{type:"string",pattern:"^[a-f0-9]{64}$"}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request);const input={eventId:request.params.eventId.toLowerCase(),noticeId:request.params.noticeId.toLowerCase(),body:{...request.body,decisionId:request.body.decisionId.toLowerCase()}};
    const scope=[principal.organizationId,input.eventId,principal.membershipId,input.noticeId];
    return withCommand(request,reply.header("cache-control","no-store, private"),"event.disruption_completion.record",input,async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.record_event_disruption_completion($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::uuid,$7::text) AS result",[...scope,input.body.expectedPlanRevision,input.body.decisionId,input.body.reviewFingerprint]);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },async client=>{await client.query("SELECT eogp.assert_event_disruption_response_permission($1::uuid,$2::uuid,$3::uuid,$4::uuid)",scope);},201);
  });
  server.get<{Params:{eventId:string;noticeId:string};Querystring:{offset?:number}}>("/events/:eventId/disruption-notices/:noticeId/response-plans",{
    schema:{params:disruptionResponseParams,querystring:{type:"object",additionalProperties:false,properties:{offset:{type:"integer",minimum:0,maximum:100000}}}},
  },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),
    "SELECT eogp.list_event_disruption_response_plans($1::uuid,$3::uuid,$2::uuid,$4::uuid,$5::integer) AS result",[request.params.eventId,request.params.noticeId,request.query.offset??0]));
  type DisruptionResponseBody=JsonRequestBody<"/events/{eventId}/disruption-notices/{noticeId}/response-plans","post">;
  server.post<{Params:{eventId:string;noticeId:string};Body:DisruptionResponseBody}>("/events/:eventId/disruption-notices/:noticeId/response-plans",{
    schema:{params:disruptionResponseParams,headers:idempotencyHeaders,body:{type:"object",additionalProperties:false,required:["expectedRevision","resolutionKind"],properties:{expectedRevision:{type:"integer",minimum:0,maximum:2147483646},resolutionKind:{type:"string",enum:["relocate","amend_booking","postpone","cancel_event","unresolved"]}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request);const input={eventId:request.params.eventId.toLowerCase(),noticeId:request.params.noticeId.toLowerCase(),body:request.body};
    const scope=[principal.organizationId,input.eventId,principal.membershipId,input.noticeId];
    return withCommand(request,reply.header("cache-control","no-store, private"),"event.disruption_response.plan",input,async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.record_event_disruption_response_plan($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::text) AS result",[...scope,input.body.expectedRevision,input.body.resolutionKind]);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },async client=>{await client.query("SELECT eogp.assert_event_disruption_response_permission($1::uuid,$2::uuid,$3::uuid,$4::uuid)",scope);},201);
  });

  server.post<{Params:{noticeId:string};Body:Record<string,never>}>("/event-disruption-notices/:noticeId/acknowledge",{
    schema:{params:{type:"object",additionalProperties:false,required:["noticeId"],properties:{noticeId:{type:"string",pattern:uuidPattern}}},headers:idempotencyHeaders,body:{type:"object",additionalProperties:false}},
  },(request,reply)=>{
    const principal=registryPrincipal(request);const noticeId=request.params.noticeId.toLowerCase();const scope=[principal.organizationId,noticeId,principal.membershipId];
    return withCommand(request,reply.header("cache-control","no-store, private"),"event.disruption_notice.acknowledge",{noticeId},async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.acknowledge_event_disruption($1::uuid,$2::uuid,$3::uuid) AS result",scope);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },async client=>{await client.query("SELECT eogp.assert_event_disruption_receipt_permission($1::uuid,$2::uuid,$3::uuid)",scope);},200);
  });

  server.get<{ Params: { eventId: string } }>("/events/:eventId/rsvp-settings", {
    schema: { params: participationEventParams },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request),
    "SELECT eogp.get_event_rsvp_settings($1::uuid,$3::uuid,$2::uuid) AS result", [request.params.eventId]));

  type RsvpSettingsBody = JsonRequestBody<"/events/{eventId}/rsvp-settings", "post">;
  server.post<{ Params: { eventId: string }; Body: RsvpSettingsBody }>("/events/:eventId/rsvp-settings", {
    schema: { params: participationEventParams, headers: idempotencyHeaders, body: {
      type: "object", additionalProperties: false, required: ["expectedRevisionId", "allowedResponses", "responseDeadline", "responseChangeAllowed", "expectedTimezoneName"],
      properties: {
        expectedTimezoneName: { type: "string", minLength: 1, maxLength: 80 },
        expectedRevisionId: { anyOf: [{ type: "string", pattern: uuidPattern }, { type: "null" }] },
        allowedResponses: { type: "array", minItems: 1, maxItems: 3, uniqueItems: true, items: { type: "string", enum: ["accepted", "declined", "tentative"] } },
        responseDeadline: { anyOf: [{ type: "string", format: "date-time" }, { type: "null" }] },
        responseChangeAllowed: { type: "boolean" },
      },
    } },
  }, (request, reply) => {
    const principal = registryPrincipal(request); const { eventId } = request.params;
    return withCommand(request, reply, "event.rsvp_policy.publish", { eventId, ...request.body }, async (client) => {
      const result = await client.query<ResultRow>(
        "SELECT eogp.publish_event_rsvp_settings($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::jsonb,$6::timestamptz,$7::boolean,$8::text) AS result",
        [principal.organizationId,eventId,principal.membershipId,request.body.expectedRevisionId,JSON.stringify(request.body.allowedResponses),request.body.responseDeadline,request.body.responseChangeAllowed,request.body.expectedTimezoneName]);
      return (result.rows[0]?.result ?? {}) as Record<string,unknown>;
    }, (client) => assertEventManagePermission(client, principal, eventId), 200);
  });

  server.post<{ Params: { eventId: string } }>("/events/:eventId/guest-registry/enable", {
    schema: { params: participationEventParams, headers: idempotencyHeaders },
  }, (request, reply) => {
    const principal = registryPrincipal(request);
    const { eventId } = request.params;
    return withCommand(request, reply, "event.guest_registry.enable", { eventId }, async (client) => {
      const result = await client.query<ResultRow>(
        "SELECT eogp.enable_event_guest_registry($1::uuid,$2::uuid,$3::uuid) AS result",
        [principal.organizationId, eventId, principal.membershipId],
      );
      return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
    }, (client) => assertEventManagePermission(client, principal, eventId), 200);
  });

  server.get<{ Params: { organizationId: string } }>("/organizations/:organizationId/events/guest-lists", {
    schema: { params: registryOrgParams },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request, request.params.organizationId),
    "SELECT eogp.list_event_guest_workspaces($1::uuid,$2::uuid) AS result", []));

  function guestImportKey(): Buffer {
    return createHmac("sha256", registryContactKey()).update("eventor:guest-import-csv:v1").digest();
  }

  const guestImportColumn = { type: "integer", minimum: 1, maximum: guestImportMaxColumns };
  const guestImportMapping = {
    type: "object", additionalProperties: false, required: ["firstName", "lastName"],
    properties: { firstName: guestImportColumn, lastName: guestImportColumn, displayName: guestImportColumn, preferredName: guestImportColumn, categoryCode: guestImportColumn },
  };

  type GuestImportReferenceMatch = { source: string; column: number };
  type GuestImportMappingOptions = { mapping?: GuestImportColumnMapping; referenceMatch?: GuestImportReferenceMatch };
  const guestImportMappingProperties = {
    mapping: guestImportMapping,
    referenceMatch: {
      type: "object", additionalProperties: false, required: ["source", "column"],
      properties: { source: { type: "string", pattern: sourceCodePattern }, column: guestImportColumn },
    },
  };
  type StagedImportNames = ImportNames & { sourceReference?: string; categoryCode?: string | null };
  function validateCategoryImportRequest(body: unknown): void {
    if (!body || typeof body !== "object" || Array.isArray(body)) return;
    const record = body as Record<string, unknown>, mapping = record.mapping;
    if (!mapping || typeof mapping !== "object" || Array.isArray(mapping) || !Object.hasOwn(mapping, "categoryCode")) return;
    const choices = mapping as Record<string, unknown>;
    if (Object.keys(choices).some(key => !["firstName", "lastName", "displayName", "preferredName", "categoryCode"].includes(key))
      || Object.values(choices).some(value => typeof value !== "number" || !Number.isInteger(value))
      || Object.keys(record).some(key => !["csv", "xlsx", "sheetIndex", "headerRow", "mapping", "referenceMatch"].includes(key))
      || (record.csv !== undefined && typeof record.csv !== "string") || (record.xlsx !== undefined && typeof record.xlsx !== "string")
      || [record.sheetIndex, record.headerRow].some(value => value !== undefined && (typeof value !== "number" || !Number.isInteger(value)))) {
      throw new ApiError(400, "VALIDATION_FAILED", "Category imports require exact typed column choices.");
    }
    if (record.referenceMatch !== undefined) {
      const reference = record.referenceMatch as Record<string, unknown> | null;
      if (!reference || typeof reference !== "object" || Array.isArray(reference) || Object.keys(reference).length !== 2
        || typeof reference.source !== "string" || typeof reference.column !== "number" || !Number.isInteger(reference.column)) {
        throw new ApiError(400, "VALIDATION_FAILED", "Select an exact typed reference mapping.");
      }
    }
  }
  function categoryImportSession(principal: StaffPrincipal): string {
    if (!principal.sessionId || !isUuid(principal.sessionId)) throw new ApiError(401, "UNAUTHENTICATED", "Sign in again to import guest categories.");
    return principal.sessionId;
  }

  async function readGuestImportSource<T>(read: () => T | Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (error) {
      if (error instanceof GuestImportCsvError) throw new ApiError(422, "GUEST_IMPORT_CSV_INVALID", error.message);
      if (error instanceof GuestImportWorkbookError) throw new ApiError(422, "GUEST_IMPORT_XLSX_INVALID", error.message);
      if (error instanceof GuestImportColumnError) throw new ApiError(422, "GUEST_IMPORT_MAPPING_INVALID", error.message);
      throw error;
    }
  }

  function prepareGuestImport(
    request: FastifyRequest, reply: FastifyReply, eventId: string, source: Buffer | string,
    parseRows: () => GuestImportRow[] | Promise<GuestImportRow[]>, worksheet: { sheetIndex: number; headerRow: number } | undefined,
    { mapping, referenceMatch }: GuestImportMappingOptions,
  ) {
    const principal = registryPrincipal(request);
    const categoryMode = mapping?.categoryCode !== undefined;
    const session = categoryMode ? categoryImportSession(principal) : null;
    const matching = referenceMatch ? { ...referenceMatch, source: referenceMatch.source.toUpperCase() } : undefined;
    if (matching && !mapping) {
      throw new ApiError(422, "GUEST_IMPORT_MAPPING_INVALID", "Map guest name columns and the reference column before matching by reference.");
    }
    const key = guestImportKey();
    if (dependencies.privateFieldEncryptionKey?.length !== 32) {
      throw new ApiError(503, "PRIVATE_FIELD_ENCRYPTION_UNAVAILABLE", "Guest import protection is not configured.");
    }
    const sourceHash = createHash("sha256").update(source).digest("hex");
    const context = { organizationId: principal.organizationId, contactKind: "other" as const };
    const args = [principal.organizationId, eventId, principal.membershipId];
    const authorize = async (client: PoolClient) => {
      await client.query("SELECT eogp.assert_guest_import_permission($1::uuid,$2::uuid,$3::uuid)", args);
      if (categoryMode) await client.query("SELECT eogp.assert_guest_import_category_session($1::uuid,$2::uuid,$3::uuid,NULL::uuid,$4::uuid)", [...args, session]);
      if (matching) await client.query("SELECT eogp.assert_guest_reference_permission($1::uuid,$2::uuid,false)",
        [principal.organizationId, principal.membershipId]);
    };
    return withCommand(request, reply.header("cache-control", "no-store, private"),
      "guest.import.preview", { eventId, sourceHash, ...worksheet, ...(mapping ? { mapping } : {}),
        ...(matching ? { referenceMatch: matching } : {}) }, async (client) => {
        if (worksheet || mapping) await authorize(client);
        const rows = await readGuestImportSource(parseRows);
        const encryptedRows = rows.map(({ rowNumber, source, names, errors, sourceReference, categoryCode }) => {
          const reference = sourceReference && !errors.includes("reference_invalid") ? sourceReference : undefined;
          return {
            rowNumber, errors, ...(categoryMode ? { categoryCode: categoryCode ?? null } : {}), firstName: names.firstName, lastName: names.lastName,
            ...(matching && reference && !errors.length
              ? { referenceFingerprint: sourceReferenceFingerprint(principal.organizationId, matching.source, reference) } : {}),
            sourceCiphertext: encryptContactValue(JSON.stringify(source), key, context).toString("base64"),
            namesCiphertext: encryptContactValue(JSON.stringify({ ...names, ...(reference ? { sourceReference: reference } : {}), ...(categoryMode ? { categoryCode: categoryCode ?? null } : {}) }), key, context)
              .toString("base64"),
          };
        });
        const input = [...args, sourceHash, JSON.stringify(encryptedRows)];
        let result;
        if (categoryMode) {
          result = await client.query<ResultRow>(
            "SELECT eogp.prepare_category_guest_import_preview($1::uuid,$2::uuid,$3::uuid,$4::text,$5::jsonb,$6::jsonb,$7::integer,$8::integer,$9::text,$10::integer,$11::uuid) AS result",
            [...input, JSON.stringify(mapping), worksheet?.sheetIndex ?? null, worksheet?.headerRow ?? null, matching?.source ?? null, matching?.column ?? null, session]);
        } else if (matching) {
          result = await client.query<ResultRow>(
            "SELECT eogp.prepare_reference_guest_import_preview($1::uuid,$2::uuid,$3::uuid,$4::text,$5::jsonb,$6::jsonb,$7::integer,$8::integer,$9::text,$10::integer) AS result",
            [...input, JSON.stringify(mapping), worksheet?.sheetIndex ?? null, worksheet?.headerRow ?? null, matching.source, matching.column]);
        } else if (mapping) {
          result = await client.query<ResultRow>(
            "SELECT eogp.prepare_mapped_guest_import_preview($1::uuid,$2::uuid,$3::uuid,$4::text,$5::jsonb,$6::jsonb,$7::integer,$8::integer) AS result",
            [...input, JSON.stringify(mapping), worksheet?.sheetIndex ?? null, worksheet?.headerRow ?? null]);
        } else if (worksheet) {
          result = await client.query<ResultRow>(
            "SELECT eogp.prepare_guest_import_workbook_preview($1::uuid,$2::uuid,$3::uuid,$4::text,$5::jsonb,$6::integer,$7::integer) AS result",
            [...input, worksheet.sheetIndex, worksheet.headerRow]);
        } else {
          result = await client.query<ResultRow>(
            "SELECT eogp.prepare_guest_import_preview($1::uuid,$2::uuid,$3::uuid,$4::text,$5::jsonb) AS result", input);
        }
        return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
      }, authorize, 201, categoryMode ? authorize : undefined);
  }

  const guestImportCsvField = { type: "string", minLength: 1, maxLength: 65536 };
  server.post<{ Params: { eventId: string }; Body: { csv: string } & GuestImportMappingOptions }>("/events/:eventId/guest-imports", {
    preValidation: async request => { validateCategoryImportRequest(request.body); },
    bodyLimit: 256 * 1024,
    schema: {
      params: participationEventParams, headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false, required: ["csv"],
        properties: { csv: guestImportCsvField, ...guestImportMappingProperties },
      },
    },
  }, (request, reply) => prepareGuestImport(request, reply, request.params.eventId, request.body.csv,
    () => parseGuestImportCsv(request.body.csv, request.body.mapping, request.body.referenceMatch?.column), undefined, request.body));

  server.post<{ Params: { eventId: string }; Body: { csv: string } }>("/events/:eventId/guest-imports/columns", {
    bodyLimit: 256 * 1024,
    schema: {
      params: participationEventParams,
      body: { type: "object", additionalProperties: false, required: ["csv"], properties: { csv: guestImportCsvField } },
    },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request),
    "SELECT eogp.assert_guest_import_permission($1::uuid,$3::uuid,$2::uuid)", [request.params.eventId],
    () => readGuestImportSource(() => ({ columns: inspectGuestCsvColumns(request.body.csv) }))));

  const xlsxField = { type: "string", minLength: 4, maxLength: Math.ceil(guestWorkbookMaxBytes / 3) * 4 };
  const workbookBodyLimit = xlsxField.maxLength + 1024;
  function guestWorkbookBytes(encoded: string): Buffer {
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length > guestWorkbookMaxBytes || bytes.toString("base64") !== encoded) {
      throw new ApiError(422, "GUEST_IMPORT_XLSX_INVALID", "Use a valid XLSX workbook up to 256 KiB.");
    }
    return bytes;
  }

  server.post<{ Params: { eventId: string }; Body: { xlsx: string } }>("/events/:eventId/guest-imports/xlsx/sheets", {
    bodyLimit: workbookBodyLimit,
    schema: {
      params: participationEventParams,
      body: { type: "object", additionalProperties: false, required: ["xlsx"], properties: { xlsx: xlsxField } },
    },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request),
    "SELECT eogp.assert_guest_import_permission($1::uuid,$3::uuid,$2::uuid)", [request.params.eventId],
    () => readGuestImportSource(async () => ({ sheets: await inspectGuestWorkbook(guestWorkbookBytes(request.body.xlsx)) }))));

  type WorkbookPreview = { xlsx: string; sheetIndex: number; headerRow: number };
  const guestWorkbookSourceFields = {
    xlsx: xlsxField,
    sheetIndex: { type: "integer", minimum: 1, maximum: 32 },
    headerRow: { type: "integer", minimum: 1, maximum: guestWorkbookMaxRow - 1 },
  };
  server.post<{ Params: { eventId: string }; Body: WorkbookPreview }>("/events/:eventId/guest-imports/xlsx/columns", {
    bodyLimit: workbookBodyLimit,
    schema: {
      params: participationEventParams,
      body: { type: "object", additionalProperties: false, required: ["xlsx", "sheetIndex", "headerRow"], properties: guestWorkbookSourceFields },
    },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request),
    "SELECT eogp.assert_guest_import_permission($1::uuid,$3::uuid,$2::uuid)", [request.params.eventId],
    () => readGuestImportSource(async () => ({ columns: await inspectGuestWorkbookColumns(
      guestWorkbookBytes(request.body.xlsx), request.body.sheetIndex, request.body.headerRow,
    ) }))));

  server.post<{ Params: { eventId: string }; Body: WorkbookPreview & GuestImportMappingOptions }>("/events/:eventId/guest-imports/xlsx", {
    preValidation: async request => { validateCategoryImportRequest(request.body); },
    bodyLimit: workbookBodyLimit,
    schema: {
      params: participationEventParams, headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false, required: ["xlsx", "sheetIndex", "headerRow"],
        properties: { ...guestWorkbookSourceFields, ...guestImportMappingProperties },
      },
    },
  }, (request, reply) => {
    const { xlsx, sheetIndex, headerRow, mapping, referenceMatch } = request.body;
    const bytes = guestWorkbookBytes(xlsx);
    return prepareGuestImport(request, reply, request.params.eventId, bytes,
      () => parseGuestWorkbook(bytes, sheetIndex, headerRow, mapping, referenceMatch?.column), { sheetIndex, headerRow }, request.body);
  });

  const guestImportBatchParams = {
    ...participationEventParams, required: ["eventId", "batchId"],
    properties: { ...participationEventParams.properties, batchId: { type: "string", pattern: uuidPattern } },
  };
  type GuestImportBatchParams = { eventId: string; batchId: string };
  type ImportMatch = Pick<ImportNames, "displayName" | "preferredName"> & { personId: string; revision: number; name: string };
  const importNameFields = ["firstName", "lastName", "displayName", "preferredName"] as const;
  server.get<{ Params: GuestImportBatchParams }>("/events/:eventId/guest-imports/:batchId", {
    schema: { params: guestImportBatchParams },
  }, (request, reply) => {
    const principal = registryPrincipal(request);
    const key = guestImportKey();
    return withRegistryRead(reply, principal,
      "SELECT eogp.read_guest_import_preview($1::uuid,$3::uuid,$2::uuid,$4::uuid,$5::uuid) AS result",
      [request.params.eventId, request.params.batchId, principal.sessionId ?? null],
      (value) => {
        const preview = value as {
          batchId: string;
          matchingSource: string | null;
          canCreateReferences: boolean;
          categoryMapping?: boolean;
          rows: {
            rowNumber: number; namesCiphertext: string; errors: string[]; duplicateCount: number;
            matches: ImportMatch[];
            updateMatches: (ImportMatch & ImportNames & { onEvent: boolean })[];
          }[];
        };
        return {
          batchId: preview.batchId,
          matchingSource: preview.matchingSource,
          canCreateReferences: preview.canCreateReferences,
          ...(preview.categoryMapping ? { categoryMapping: true } : {}),
          rows: preview.rows.map(({ namesCiphertext, updateMatches, ...row }) => {
            const { sourceReference, categoryCode, ...names } = JSON.parse(decryptContactValue(Buffer.from(namesCiphertext, "base64"), key,
              { organizationId: principal.organizationId, contactKind: "other" })) as StagedImportNames;
            return {
              ...row,
              names,
              ...(sourceReference !== undefined ? { sourceReference } : {}),
              ...(preview.categoryMapping ? { sourceCategoryCode: categoryCode ?? null } : {}),
              updateMatches: updateMatches.flatMap((match) => {
                const changes = importNameFields.flatMap((field) => {
                  const proposed = names[field];
                  return proposed && proposed !== match[field] ? [{ field, current: match[field], proposed }] : [];
                });
                const { personId, revision, name, displayName, preferredName, onEvent } = match;
                return changes.length ? [{ personId, revision, name, displayName, preferredName, onEvent, changes }] : [];
              }),
            };
          }),
        };
      });
  });

  server.get<{ Params: GuestImportBatchParams }>("/events/:eventId/guest-imports/:batchId/report", {
    schema: { params: guestImportBatchParams },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request),
    "SELECT eogp.read_guest_import_report($1::uuid,$3::uuid,$2::uuid,$4::uuid) AS result",
    [request.params.eventId, request.params.batchId]));

  type ImportProfileChoice = { rowNumber: number; personId: string; expectedRevision: number };
  const importProfileChoices = {
    type: "array", maxItems: 500,
    items: {
      type: "object", required: ["rowNumber", "personId", "expectedRevision"], additionalProperties: false,
      properties: {
        rowNumber: { type: "integer", minimum: 2, maximum: guestWorkbookMaxRow },
        personId: { type: "string", pattern: uuidPattern },
        expectedRevision: { type: "integer", minimum: 1, maximum: 2147483647 },
      },
    },
  };
  const normalizeImportChoices = (choices: ImportProfileChoice[] = []) => choices
    .map((choice) => ({ ...choice, personId: choice.personId.toLowerCase() })).sort((left, right) => left.rowNumber - right.rowNumber);
  const importReferenceRowSelection = {
    type: "array", maxItems: 500, uniqueItems: true,
    items: { type: "integer", minimum: 2, maximum: guestWorkbookMaxRow },
  };
  server.post<{ Params: GuestImportBatchParams; Body: { reuse?: ImportProfileChoice[]; updates?: ImportProfileChoice[]; distinctProfileRows?: number[]; newReferenceRows?: number[] } }>("/events/:eventId/guest-imports/:batchId/commit", {
    preValidation(request, _reply, done) {
      if (request.body === undefined) request.body = {};
      done();
    },
    schema: {
      params: guestImportBatchParams,
      headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false,
        properties: {
          distinctProfileRows: importReferenceRowSelection,
          newReferenceRows: importReferenceRowSelection,
          reuse: importProfileChoices,
          updates: importProfileChoices,
        },
      },
    },
  }, (request, reply) => {
    const principal = registryPrincipal(request);
    const { eventId, batchId } = request.params;
    const reuse = normalizeImportChoices(request.body.reuse);
    const updates = normalizeImportChoices(request.body.updates);
    const distinctProfileRows = [...(request.body.distinctProfileRows ?? [])].sort((left, right) => left - right);
    const newReferenceRows = [...(request.body.newReferenceRows ?? [])].sort((left, right) => left - right);
    const selectedProfiles = [...reuse, ...updates];
    const selectedRows = [...distinctProfileRows, ...newReferenceRows, ...selectedProfiles.map(({ rowNumber }) => rowNumber)];
    if (new Set(selectedRows).size !== selectedRows.length ||
        new Set(selectedProfiles.map(({ personId }) => personId)).size !== selectedProfiles.length) {
      throw new ApiError(400, "VALIDATION_FAILED", "Choose one action per row and use each profile only once.");
    }
    const explicitRows = [...distinctProfileRows, ...updates.map(({ rowNumber }) => rowNumber)];
    const args = [principal.organizationId, eventId, principal.membershipId, batchId];
    const key = guestImportKey();
    const commandBody = {
      eventId, batchId, ...(reuse.length ? { reuse } : {}), ...(distinctProfileRows.length ? { distinctProfileRows } : {}),
      ...(updates.length ? { updates } : {}),
      ...(newReferenceRows.length ? { newReferenceRows } : {}),
    };
    const authorize = async (client: PoolClient) => {
      await client.query("SELECT eogp.assert_guest_import_batch_permission($1::uuid,$2::uuid,$3::uuid,$4::uuid)", args);
      await client.query("SELECT eogp.assert_guest_import_category_session($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)", [...args, principal.sessionId ?? null]);
      if (newReferenceRows.length) await client.query("SELECT eogp.assert_guest_reference_permission($1::uuid,$2::uuid,true)", [principal.organizationId, principal.membershipId]);
    };
    return withCommand(request, reply.header("cache-control", "no-store, private"),
      "guest.import.commit", commandBody, async (client) => {
        await client.query("SELECT eogp.assert_guest_import_category_session($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)", [...args, principal.sessionId ?? null]);
        const input = await client.query<ResultRow>(
          "SELECT eogp.guest_import_commit_input($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer[],$6::integer[]) AS result", [...args, explicitRows, newReferenceRows],
        );
        const encrypted = input.rows[0]?.result as { rowNumber: number; namesCiphertext: string }[];
        const stagedReferences = new Map<number, string>();
        const rows = encrypted.map((row) => {
          const { sourceReference, categoryCode: _categoryCode, ...names } = JSON.parse(decryptContactValue(Buffer.from(row.namesCiphertext, "base64"), key,
            { organizationId: principal.organizationId, contactKind: "other" })) as StagedImportNames;
          if (sourceReference !== undefined) stagedReferences.set(row.rowNumber, sourceReference);
          return { ...row, names };
        });
        let referenceCreations: { rowNumber: number; personId?: string; fingerprint?: string; ciphertext?: string }[] = [];
        if (newReferenceRows.length) {
          const scope = await client.query<ResultRow>(
            "SELECT eogp.assert_guest_import_batch_permission($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result", args);
          const source = scope.rows[0]?.result as string | null;
          const organizationId = principal.organizationId;
          referenceCreations = newReferenceRows.map((rowNumber) => {
            const value = stagedReferences.get(rowNumber);
            if (!source || !value) return { rowNumber };
            const personId = randomUUID();
            return {
              rowNumber, personId, fingerprint: sourceReferenceFingerprint(organizationId, source, value),
              ciphertext: encryptContactValue(value, sourceReferenceKey(organizationId, personId, source),
                { organizationId, contactKind: "other" }).toString("base64"),
            };
          });
        }
        const result = await client.query<ResultRow>(
          "SELECT eogp.commit_reviewed_guest_import($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::jsonb,$6::jsonb,$7::integer[],$8::jsonb,$9::jsonb) AS result",
          [...args, JSON.stringify(rows), JSON.stringify(reuse), distinctProfileRows, JSON.stringify(updates), JSON.stringify(referenceCreations)],
        );
        return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
      }, authorize, 200, authorize);
  });

  type GuestListFilter = { status?: "eligible" | "waitlisted" | "withdrawn" | "cancelled" | "ineligible"; category?: string; tagId?: string; groupId?: string };
  type GuestListSearch = GuestListFilter & { query?: string };
  type GuestListPage = GuestListSearch & { offset?: number };
  const guestListFilters = {
    status: { type: "string", enum: ["eligible", "waitlisted", "withdrawn", "cancelled", "ineligible"] },
    category: { type: "string", anyOf: [{ const: "unassigned" }, { pattern: uuidPattern }] },
    tagId: { type: "string", pattern: uuidPattern },
    groupId: { type: "string", pattern: uuidPattern },
  };
  const guestCategoryFilter = (filter?: string) => [filter === "unassigned" ? null : filter ?? null, filter === "unassigned"] as const;
  const guestListOffset = { type: "integer", minimum: 0, maximum: 100000 };
  const guestListSearchFields = { ...guestListFilters, query: { type: "string", maxLength: 200 } };

  const savedViewsPath = "/events/:eventId/guest-saved-views";
  function savedViewKey(principal: StaffPrincipal, eventId: string): Buffer {
    const root = dependencies.privateFieldEncryptionKey;
    if (root?.length !== 32) {
      throw new ApiError(503, "PRIVATE_FIELD_ENCRYPTION_UNAVAILABLE", "Saved view protection is not configured.");
    }
    return createHmac("sha256", root)
      .update(`eventor:guest-saved-view:v1\0${principal.organizationId}\0${principal.membershipId}\0${eventId.toLowerCase()}`)
      .digest();
  }

  const savedViewPayloadKey = (key: Buffer, viewId: string) => createHmac("sha256", key).update(`payload\0${viewId}`).digest();
  server.get<{ Params: { eventId: string } }>(savedViewsPath, { schema: { params: participationEventParams } }, (request, reply) => {
    const principal = registryPrincipal(request);
    const { eventId } = request.params;
    return withRegistryRead(reply, principal,
      "SELECT eogp.list_event_guest_saved_views($1::uuid,$3::uuid,$2::uuid) AS result", [eventId], (value) => {
        const rows = value as { viewId: string; ciphertext: string; status: string | null; category: string | null; tagId?: string; groupId?: string }[];
        if (rows.length === 0) return [];
        const key = savedViewKey(principal, eventId);
        return rows.map(({ ciphertext, ...view }) => {
          const data = JSON.parse(decryptContactValue(Buffer.from(ciphertext, "base64"), savedViewPayloadKey(key, view.viewId),
            { organizationId: principal.organizationId, contactKind: "other" })) as { label: string; query: string };
          return { ...view, label: data.label, query: data.query };
        });
      });
  });

  function withSavedViewCommand(
    request: FastifyRequest, reply: FastifyReply, principal: StaffPrincipal, eventId: string, operation: string,
    input: Record<string, unknown>, query: string, args: unknown[], responseStatus: number,
  ) {
    const scope = [principal.organizationId, eventId, principal.membershipId];
    return withCommand(request, reply.header("cache-control", "no-store, private"), operation, { eventId, ...input }, async (client) => {
      const result = await client.query<ResultRow>(query, [...scope, ...args]);
      return result.rows[0]?.result as Record<string, unknown>;
    }, async (client) => {
      await client.query("SELECT eogp.assert_event_guest_saved_view_access($1::uuid,$2::uuid,$3::uuid)", scope);
    }, responseStatus);
  }

  server.post<{ Params: { eventId: string }; Body: GuestListSearch & { label: string } }>(savedViewsPath, {
    schema: {
      params: participationEventParams, headers: idempotencyHeaders,
      body: { type: "object", additionalProperties: false, required: ["label"],
        properties: { ...guestListSearchFields, label: { type: "string", minLength: 1, maxLength: 80 } } },
    },
  }, (request, reply) => {
    const principal = registryPrincipal(request);
    const { eventId } = request.params;
    const label = request.body.label.trim();
    const query = request.body.query?.trim() ?? "";
    if (!label || /[\p{Cc}\p{Cs}]/u.test(label + query)) {
      throw new ApiError(422, "INVALID_ROSTER_VIEW", "Provide a valid name and search for the saved view.");
    }
    const status = request.body.status ?? null;
    const category = request.body.category?.toLowerCase();
    const tagId = request.body.tagId?.toLowerCase();
    const groupId = request.body.groupId?.toLowerCase();
    const memberships = { ...(tagId ? { tagId } : {}), ...(groupId ? { groupId } : {}) };
    const key = savedViewKey(principal, eventId);
    const viewId = randomUUID();
    const hash = createHmac("sha256", key).update(`label\0${label.normalize("NFC").toLowerCase()}`).digest("hex");
    const ciphertext = encryptContactValue(JSON.stringify({ label, query }), savedViewPayloadKey(key, viewId),
      { organizationId: principal.organizationId, contactKind: "other" });
    return withSavedViewCommand(request, reply, principal, eventId, "guest.roster_view.create", { label, query, status, category: category ?? null, ...memberships },
      "SELECT eogp.save_event_guest_view($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::bytea,$7::text,$8::uuid,$9::boolean,$10::uuid,$11::uuid) AS result",
      [viewId, hash, ciphertext, status, ...guestCategoryFilter(category), tagId ?? null, groupId ?? null], 201);
  });

  server.delete<{ Params: { eventId: string; viewId: string } }>(`${savedViewsPath}/:viewId`, {
    schema: {
      params: {
        ...participationEventParams, required: ["eventId", "viewId"],
        properties: { ...participationEventParams.properties, viewId: { type: "string", pattern: uuidPattern } },
      },
      headers: idempotencyHeaders,
    },
  }, (request, reply) => {
    const { eventId, viewId } = request.params;
    return withSavedViewCommand(request, reply, registryPrincipal(request), eventId, "guest.roster_view.delete", { viewId },
      "SELECT eogp.delete_event_guest_saved_view($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result", [viewId], 200);
  });

  function readEventGuestPage(reply: FastifyReply, principal: StaffPrincipal, eventId: string, filter: GuestListPage) {
    return withRegistryRead(reply, principal,
      `SELECT eogp.read_event_guest_list($1::uuid,$3::uuid,$2::uuid,$4::text,$5::integer,$6::uuid,$7::boolean,$8::text,$9::uuid,$10::uuid)
        || jsonb_build_object('canViewRestrictedTags',eogp.can_view_restricted_guest_tags($1::uuid,$3::uuid,$2::uuid),
          'canViewGuestNotes',eogp.can_view_event_guest_notes($1::uuid,$3::uuid,$2::uuid)) AS result`,
      [eventId, filter.status ?? null, filter.offset ?? 0, ...guestCategoryFilter(filter.category), filter.query ?? null, filter.tagId ?? null, filter.groupId ?? null], (value) => {
        const roster = value as { canViewRelationships: boolean };
        return { ...roster, canViewCustomFields: roster.canViewRelationships };
      });
  }

  function readEventGuestExport(reply: FastifyReply, principal: StaffPrincipal, eventId: string, filter: GuestListSearch) {
    return withRegistryRead(reply, principal,
      "SELECT eogp.read_event_guest_roster_export($1::uuid,$3::uuid,$2::uuid,$4::text,$5::uuid,$6::boolean,$7::text,$8::uuid,$9::uuid) AS result",
      [eventId, filter.status ?? null, ...guestCategoryFilter(filter.category), filter.query ?? null, filter.tagId ?? null, filter.groupId ?? null], (value) => {
        const result = value as { limitExceeded?: boolean };
        if (result.limitExceeded) {
          throw new ApiError(422, "GUEST_ROSTER_EXPORT_LIMIT", "The export exceeds 20,000 guests. Narrow the filters.");
        }
        return result;
      });
  }

  server.get<{ Params: { eventId: string }; Querystring: GuestListFilter & { offset?: number } }>("/events/:eventId/participations", {
    schema: {
      params: participationEventParams,
      querystring: { type: "object", properties: { ...guestListFilters, offset: guestListOffset } },
    },
  }, (request, reply) => readEventGuestPage(reply, registryPrincipal(request), request.params.eventId, request.query));

  server.post<{ Params: { eventId: string }; Body: GuestListPage }>("/events/:eventId/participations/search", {
    schema: {
      params: participationEventParams,
      body: { type: "object", additionalProperties: false, properties: { ...guestListSearchFields, offset: guestListOffset } },
    },
  }, (request, reply) => readEventGuestPage(reply, registryPrincipal(request), request.params.eventId, request.body));

  server.get<{ Params: { eventId: string }; Querystring: GuestListFilter }>("/events/:eventId/participations/export", {
    schema: {
      params: participationEventParams,
      querystring: { type: "object", properties: guestListFilters },
    },
  }, (request, reply) => readEventGuestExport(reply, registryPrincipal(request), request.params.eventId, request.query));

  server.post<{ Params: { eventId: string }; Body: GuestListSearch }>("/events/:eventId/participations/export", {
    schema: {
      params: participationEventParams,
      body: { type: "object", additionalProperties: false, properties: guestListSearchFields },
    },
  }, (request, reply) => readEventGuestExport(reply, registryPrincipal(request), request.params.eventId, request.body));

  server.get<{ Params: { eventId: string } }>("/events/:eventId/guest-categories", {
    schema: { params: participationEventParams },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request),
    "SELECT eogp.list_event_guest_categories($1::uuid,$3::uuid,$2::uuid) AS result", [request.params.eventId]));

  function withGuestListCommand(
    request: FastifyRequest, reply: FastifyReply, eventId: string, operation: string,
    input: Record<string, unknown>, query: string, values: readonly unknown[], statusCode = 200,
    additionalPermission?: string,
  ) {
    const principal = registryPrincipal(request);
    const args = [principal.organizationId, eventId, principal.membershipId];
    return withCommand(request, reply.header("cache-control", "no-store, private"), operation, { eventId, ...input }, async (client) => {
      const result = await client.query<ResultRow>(query, [...args, ...values]);
      return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
    }, async (client) => {
      await client.query("SELECT eogp.assert_staff_event_replay_permission($1::uuid,$2::uuid,$3::uuid,'guest.manage')", args);
      if (additionalPermission) {
        await client.query("SELECT eogp.assert_staff_event_replay_permission($1::uuid,$2::uuid,$3::uuid,$4::text)", [...args, additionalPermission]);
      }
    }, statusCode);
  }

  const guestLabelBody = {
    type: "object", required: ["code", "label"], additionalProperties: false,
    properties: { code: { type: "string", pattern: "^[A-Z0-9][A-Z0-9_-]{0,39}$" }, label: { type: "string", minLength: 1, maxLength: 120 } },
  };

  const eventGuestNotesPath = "/events/:eventId/participations/:participationId/notes";
  const eventGuestNotesParams = {
    ...participationEventParams, required: ["eventId", "participationId"],
    properties: { ...participationEventParams.properties, participationId: { type: "string", pattern: uuidPattern } },
  };
  type EventGuestNotesParams = { eventId: string; participationId: string };
  function eventGuestNoteKey(organizationId: string, eventId: string, participationId: string, noteId: string): Buffer {
    const key = dependencies.privateFieldEncryptionKey;
    if (key?.length !== 32) {
      throw new ApiError(503, "PRIVATE_FIELD_ENCRYPTION_UNAVAILABLE", "Guest note protection is not configured.");
    }
    return createHmac("sha256", key)
      .update(`eventor:guest-note:v1\0${organizationId}\0${eventId.toLowerCase()}\0${participationId.toLowerCase()}\0${noteId.toLowerCase()}`).digest();
  }

  server.get<{ Params: EventGuestNotesParams; Querystring: { offset?: number } }>(eventGuestNotesPath, {
    schema: { params: eventGuestNotesParams, querystring: { type: "object", properties: { offset: guestListOffset } } },
  }, (request, reply) => {
    const principal = registryPrincipal(request);
    const { eventId, participationId } = request.params;
    return withRegistryRead(reply, principal, "SELECT eogp.read_event_guest_notes($1::uuid,$3::uuid,$2::uuid,$4::uuid,$5::integer) AS result",
      [eventId, participationId, request.query.offset ?? 0], (value) => {
        const result = value as {
          canManage: boolean; nextOffset: number | null;
          notes: { noteId: string; createdAt: string; withdrawnAt: string | null; ciphertext: string | null }[];
        };
        return {
          ...result,
          notes: result.notes.map(({ ciphertext, ...note }) => ({
            ...note,
            text: ciphertext ? decryptContactValue(Buffer.from(ciphertext, "base64"),
              eventGuestNoteKey(principal.organizationId, eventId, participationId, note.noteId),
              { organizationId: principal.organizationId, contactKind: "other" }) : null,
          })),
        };
      });
  });

  server.post<{ Params: EventGuestNotesParams; Body: { text: string } }>(eventGuestNotesPath, {
    schema: {
      params: eventGuestNotesParams, headers: idempotencyHeaders,
      body: { type: "object", additionalProperties: false, required: ["text"], properties: { text: { type: "string", minLength: 1, maxLength: 2000 } } },
    },
  }, (request, reply) => {
    const { organizationId } = registryPrincipal(request);
    const { eventId, participationId } = request.params;
    const note = request.body.text.replace(/\r\n?/g, "\n").trim();
    if (!note || /[\p{Cc}\p{Cs}]/u.test(note.replace(/[\t\n]/g, ""))) {
      throw new ApiError(400, "VALIDATION_FAILED", "Enter a valid guest note.");
    }
    const noteId = randomUUID();
    const ciphertext = encryptContactValue(note, eventGuestNoteKey(organizationId, eventId, participationId, noteId), {
      organizationId, contactKind: "other",
    });
    return withGuestListCommand(request, reply, eventId, "guest.note.record", { participationId, note },
      "SELECT eogp.write_event_guest_note($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::bytea) AS result",
      [participationId, noteId, ciphertext], 201, "guest.notes.manage");
  });

  server.post<{ Params: EventGuestNotesParams & { noteId: string } }>(`${eventGuestNotesPath}/:noteId/withdraw`, {
    schema: {
      params: {
        ...eventGuestNotesParams, required: ["eventId", "participationId", "noteId"],
        properties: { ...eventGuestNotesParams.properties, noteId: { type: "string", pattern: uuidPattern } },
      },
      headers: idempotencyHeaders,
    },
  }, (request, reply) => {
    const { eventId, participationId, noteId } = request.params;
    return withGuestListCommand(request, reply, eventId, "guest.note.withdraw", { participationId, noteId },
      "SELECT eogp.write_event_guest_note($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,NULL) AS result",
      [participationId, noteId], 200, "guest.notes.manage");
  });

  type RosterNameBody = JsonRequestBody<"/events/{eventId}/participations/{participationId}/roster-name", "patch">;
  server.patch<{ Params: { eventId: string; participationId: string }; Body: RosterNameBody }>(
    "/events/:eventId/participations/:participationId/roster-name", {
      schema: {
        params: {
          ...participationEventParams, required: ["eventId", "participationId"],
          properties: { ...participationEventParams.properties, participationId: { type: "string", pattern: uuidPattern } },
        },
        headers: idempotencyHeaders,
        body: {
          type: "object", additionalProperties: false, required: ["displayName", "expectedRevision"],
          properties: {
            displayName: { type: ["string", "null"], minLength: 1, maxLength: 250 }, expectedRevision: personRevision,
          },
        },
      },
    }, (request, reply) => {
      const { eventId, participationId } = request.params;
      const { expectedRevision } = request.body;
      const displayName = request.body.displayName?.trim() ?? null;
      if (displayName !== null && (!displayName || /[\p{Cc}\p{Cs}]/u.test(displayName))) {
        throw new ApiError(400, "VALIDATION_FAILED", "Enter a valid roster name or clear the override.");
      }
      if (displayName !== null && dependencies.privateFieldEncryptionKey?.length !== 32) {
        throw new ApiError(503, "PRIVATE_FIELD_ENCRYPTION_UNAVAILABLE", "Roster name request protection is not configured.");
      }
      return withGuestListCommand(request, reply, eventId, "guest.participation.roster_name",
        { participationId, expectedRevision, displayName },
        "SELECT eogp.set_event_guest_roster_name($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::text) AS result",
        [participationId, expectedRevision, displayName]);
    });

  type BulkGuestSelection = { participationId: string; expectedRevision: number }[];
  type BulkCategoryBody = { categoryId: string | null; guests: BulkGuestSelection };
  const bulkGuestSelectionSchema = {
    type: "array", minItems: 1, maxItems: 50,
    items: {
      type: "object", additionalProperties: false, required: ["participationId", "expectedRevision"],
      properties: { participationId: { type: "string", pattern: uuidPattern }, expectedRevision: personRevision },
    },
  };
  const normalizeBulkGuests = (selection: BulkGuestSelection) => selection
    .map(({ participationId, expectedRevision }) => ({ participationId: participationId.toLowerCase(), expectedRevision }))
    .sort((left, right) => left.participationId.localeCompare(right.participationId));
  server.patch<{ Params: { eventId: string }; Body: BulkCategoryBody }>("/events/:eventId/participations/bulk/category", {
    schema: {
      params: participationEventParams, headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false, required: ["categoryId", "guests"],
        properties: {
          categoryId: { type: ["string", "null"], pattern: uuidPattern },
          guests: bulkGuestSelectionSchema,
        },
      },
    },
  }, (request, reply) => {
    const categoryId = request.body.categoryId?.toLowerCase() ?? null;
    const guests = normalizeBulkGuests(request.body.guests);
    return withGuestListCommand(request, reply, request.params.eventId, "guest.participation.bulk_category", { categoryId, guests },
      "SELECT eogp.set_event_guest_bulk_category($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::jsonb) AS result",
      [categoryId, JSON.stringify(guests)]);
  });

  type BulkRosterNameResetBody = JsonRequestBody<"/events/{eventId}/participations/bulk/roster-name-reset", "post">;
  server.post<{ Params: { eventId: string }; Body: BulkRosterNameResetBody }>("/events/:eventId/participations/bulk/roster-name-reset", {
    schema: { params: participationEventParams, headers: idempotencyHeaders,
      body: { type: "object", additionalProperties: false, required: ["guests"], properties: { guests: bulkGuestSelectionSchema } },
    },
  }, (request, reply) => {
    const guests = normalizeBulkGuests(request.body.guests);
    return withGuestListCommand(request, reply, request.params.eventId, "guest.participation.bulk_roster_name_reset", { guests },
      "SELECT eogp.reset_event_guest_bulk_roster_names($1::uuid,$2::uuid,$3::uuid,$4::jsonb) AS result", [JSON.stringify(guests)]);
  });

  type BulkStatusBody = { status: "eligible" | "waitlisted" | "ineligible" | "withdrawn"; guests: BulkGuestSelection };
  server.patch<{ Params: { eventId: string }; Body: BulkStatusBody }>("/events/:eventId/participations/bulk/status", {
    schema: {
      params: participationEventParams, headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false, required: ["status", "guests"],
        properties: {
          status: { type: "string", enum: ["eligible", "waitlisted", "ineligible", "withdrawn"] },
          guests: bulkGuestSelectionSchema,
        },
      },
    },
  }, (request, reply) => {
    const { status } = request.body;
    const guests = normalizeBulkGuests(request.body.guests);
    return withGuestListCommand(request, reply, request.params.eventId, "guest.participation.bulk_status", { status, guests },
      "SELECT eogp.set_event_guest_bulk_status($1::uuid,$2::uuid,$3::uuid,$4::text,$5::jsonb) AS result",
      [status, JSON.stringify(guests)]);
  });

  type BulkGuestTagBody = JsonRequestBody<"/events/{eventId}/participations/bulk/tags", "patch">;
  server.patch<{ Params: { eventId: string }; Body: BulkGuestTagBody }>("/events/:eventId/participations/bulk/tags", {
    schema: {
      params: participationEventParams, headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false, required: ["tagId", "action", "guests"],
        properties: {
          tagId: { type: "string", pattern: uuidPattern },
          action: { type: "string", enum: ["add", "remove"] },
          guests: bulkGuestSelectionSchema,
        },
      },
    },
  }, (request, reply) => {
    const { action } = request.body;
    const tagId = request.body.tagId.toLowerCase();
    const guests = normalizeBulkGuests(request.body.guests);
    return withGuestListCommand(request, reply, request.params.eventId, "guest.participation.bulk_tags", { tagId, action, guests },
      "SELECT eogp.set_event_guest_bulk_tag($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::jsonb) AS result",
      [tagId, action, JSON.stringify(guests)]);
  });

  type BulkGuestGroupBody = JsonRequestBody<"/events/{eventId}/participations/bulk/groups", "patch">;
  server.patch<{ Params: { eventId: string }; Body: BulkGuestGroupBody }>("/events/:eventId/participations/bulk/groups", {
    schema: {
      params: participationEventParams, headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false, required: ["groupId", "action", "guests"],
        properties: {
          groupId: { type: "string", pattern: uuidPattern },
          action: { type: "string", enum: ["add", "remove"] },
          guests: bulkGuestSelectionSchema,
        },
      },
    },
  }, (request, reply) => {
    const { action } = request.body;
    const groupId = request.body.groupId.toLowerCase();
    const guests = normalizeBulkGuests(request.body.guests);
    return withGuestListCommand(request, reply, request.params.eventId, "guest.participation.bulk_groups", { groupId, action, guests },
      "SELECT eogp.set_event_guest_bulk_group($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::jsonb) AS result",
      [groupId, action, JSON.stringify(guests)]);
  });

  type CategoryCreateBody = JsonRequestBody<"/events/{eventId}/guest-categories", "post">;
  server.post<{ Params: { eventId: string }; Body: CategoryCreateBody }>("/events/:eventId/guest-categories", {
    schema: {
      params: participationEventParams, headers: idempotencyHeaders,
      body: guestLabelBody,
    },
  }, (request, reply) => withGuestListCommand(request, reply, request.params.eventId, "guest.category.create", request.body,
    "SELECT eogp.write_event_guest_category($1::uuid,$2::uuid,$3::uuid,NULL,$4::text,$5::text) AS result",
    [request.body.code, request.body.label], 201));

  server.post<{ Params: { eventId: string; categoryId: string } }>("/events/:eventId/guest-categories/:categoryId/retire", {
    schema: {
      params: {
        ...participationEventParams, required: ["eventId", "categoryId"],
        properties: { ...participationEventParams.properties, categoryId: { type: "string", pattern: uuidPattern } },
      },
      headers: idempotencyHeaders,
    },
  }, (request, reply) => withGuestListCommand(request, reply, request.params.eventId, "guest.category.retire",
    { categoryId: request.params.categoryId },
    "SELECT eogp.write_event_guest_category($1::uuid,$2::uuid,$3::uuid,$4::uuid,NULL,NULL) AS result", [request.params.categoryId]));

  type ParticipationCategoryBody = JsonRequestBody<"/events/{eventId}/participations/{participationId}/category", "patch">;
  server.patch<{ Params: { eventId: string; participationId: string }; Body: ParticipationCategoryBody }>(
    "/events/:eventId/participations/:participationId/category", {
      schema: {
        params: {
          ...participationEventParams, required: ["eventId", "participationId"],
          properties: { ...participationEventParams.properties, participationId: { type: "string", pattern: uuidPattern } },
        },
        headers: idempotencyHeaders,
        body: {
          type: "object", required: ["categoryId", "expectedRevision"], additionalProperties: false,
          properties: { categoryId: { type: ["string", "null"], pattern: uuidPattern }, expectedRevision: personRevision },
        },
      },
    }, (request, reply) => withGuestListCommand(request, reply, request.params.eventId, "guest.participation.category",
      { participationId: request.params.participationId, ...request.body },
      "SELECT eogp.set_event_guest_category($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::uuid) AS result",
      [request.params.participationId, request.body.expectedRevision, request.body.categoryId]));

  server.get<{ Params: { eventId: string } }>("/events/:eventId/guest-tags", {
    schema: { params: participationEventParams },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request),
    "SELECT eogp.list_event_guest_tags($1::uuid,$3::uuid,$2::uuid) AS result", [request.params.eventId]));

  server.post<{ Params: { eventId: string }; Body: CategoryCreateBody }>("/events/:eventId/guest-tags", {
    schema: { params: participationEventParams, headers: idempotencyHeaders, body: guestLabelBody },
  }, (request, reply) => withGuestListCommand(request, reply, request.params.eventId, "guest.tag.create", request.body,
    "SELECT eogp.write_event_guest_tag($1::uuid,$2::uuid,$3::uuid,NULL,$4::text,$5::text) AS result",
    [request.body.code, request.body.label], 201));

  server.post<{ Params: { eventId: string; tagId: string } }>("/events/:eventId/guest-tags/:tagId/retire", {
    schema: {
      params: {
        ...participationEventParams, required: ["eventId", "tagId"],
        properties: { ...participationEventParams.properties, tagId: { type: "string", pattern: uuidPattern } },
      },
      headers: idempotencyHeaders,
    },
  }, (request, reply) => withGuestListCommand(request, reply, request.params.eventId, "guest.tag.retire",
    { tagId: request.params.tagId },
    "SELECT eogp.write_event_guest_tag($1::uuid,$2::uuid,$3::uuid,$4::uuid,NULL,NULL) AS result", [request.params.tagId]));

  type ParticipationTagsBody = JsonRequestBody<"/events/{eventId}/participations/{participationId}/tags", "patch">;
  server.patch<{ Params: { eventId: string; participationId: string }; Body: ParticipationTagsBody }>(
    "/events/:eventId/participations/:participationId/tags", {
      schema: {
        params: {
          ...participationEventParams, required: ["eventId", "participationId"],
          properties: { ...participationEventParams.properties, participationId: { type: "string", pattern: uuidPattern } },
        },
        headers: idempotencyHeaders,
        body: {
          type: "object", required: ["tagIds", "expectedRevision"], additionalProperties: false,
          properties: {
            tagIds: { type: "array", uniqueItems: true, maxItems: 1000, items: { type: "string", pattern: uuidPattern } },
            expectedRevision: personRevision,
          },
        },
      },
    }, (request, reply) => {
      const { eventId, participationId } = request.params;
      const { expectedRevision } = request.body;
      const tagIds = request.body.tagIds.map((id) => id.toLowerCase()).sort();
      return withGuestListCommand(request, reply, eventId, "guest.participation.tags", { participationId, expectedRevision, tagIds },
        "SELECT eogp.set_event_guest_tags($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::uuid[]) AS result",
        [participationId, expectedRevision, tagIds]);
    });

  const restrictedTagsPath = "/events/:eventId/restricted-guest-tags";
  function restrictedTagKey(organizationId: string, eventId: string, tagId: string): Buffer {
    const root = dependencies.privateFieldEncryptionKey;
    if (root?.length !== 32) {
      throw new ApiError(503, "PRIVATE_FIELD_ENCRYPTION_UNAVAILABLE", "Restricted tag protection is not configured.");
    }
    return createHmac("sha256", root)
      .update(`eventor:restricted-guest-tag:v1\0${organizationId}\0${eventId.toLowerCase()}\0${tagId.toLowerCase()}`).digest();
  }
  function withRestrictedTagCommand(
    request: FastifyRequest, reply: FastifyReply, eventId: string, operation: string,
    input: Record<string, unknown>, query: string, values: readonly unknown[], status = 200,
  ) {
    const { organizationId, membershipId } = registryPrincipal(request);
    const args = [organizationId, eventId, membershipId];
    return withCommand(request, reply.header("cache-control", "no-store, private"), operation, { eventId, ...input }, async (client) => {
      const result = await client.query<ResultRow>(query, [...args, ...values]);
      return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
    }, async (client) => {
      await client.query(`SELECT eogp.assert_staff_event_replay_permission($1::uuid,$2::uuid,$3::uuid,'guest.manage'),
        eogp.assert_restricted_guest_tag_permission($1::uuid,$2::uuid,$3::uuid,true)`, args);
    }, status);
  }

  server.get<{ Params: { eventId: string }; Querystring: { participationId?: string } }>(restrictedTagsPath, {
    schema: {
      params: participationEventParams,
      querystring: { type: "object", properties: { participationId: { type: "string", pattern: uuidPattern } } },
    },
  }, (request, reply) => {
    const principal = registryPrincipal(request);
    const { eventId } = request.params;
    return withRegistryRead(reply, principal,
      "SELECT eogp.read_restricted_event_guest_tags($1::uuid,$3::uuid,$2::uuid,$4::uuid) AS result",
      [eventId, request.query.participationId ?? null], (value) => {
        const result = value as {
          assignedTagIds: string[]; revision: number | null; canManage: boolean;
          tags: { tagId: string; code: string; retired: boolean; ciphertext: string | null; legacyLabel: string | null }[];
        };
        return {
          ...result,
          tags: result.tags.map(({ ciphertext, legacyLabel, ...tag }) => ({
            ...tag,
            label: ciphertext ? decryptContactValue(Buffer.from(ciphertext, "base64"),
              restrictedTagKey(principal.organizationId, eventId, tag.tagId),
              { organizationId: principal.organizationId, contactKind: "other" }) : legacyLabel,
          })),
        };
      });
  });

  server.post<{ Params: { eventId: string }; Body: { code: string; label: string } }>(restrictedTagsPath, {
    schema: { params: participationEventParams, headers: idempotencyHeaders, body: guestLabelBody },
  }, (request, reply) => {
    const { eventId } = request.params;
    const { organizationId } = registryPrincipal(request);
    const { code } = request.body;
    const label = request.body.label.trim();
    if (!label || /[\p{Cc}\p{Cs}]/u.test(label)) {
      throw new ApiError(400, "VALIDATION_FAILED", "Enter a valid restricted tag name.");
    }
    const tagId = randomUUID();
    const ciphertext = encryptContactValue(label, restrictedTagKey(organizationId, eventId, tagId), {
      organizationId, contactKind: "other",
    });
    return withRestrictedTagCommand(request, reply, eventId, "guest.restricted_tag.create", { code, label },
      "SELECT eogp.write_restricted_event_guest_tag($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::bytea) AS result",
      [tagId, code, ciphertext], 201);
  });

  server.post<{ Params: { eventId: string; tagId: string } }>(`${restrictedTagsPath}/:tagId/retire`, {
    schema: {
      params: {
        ...participationEventParams, required: ["eventId", "tagId"],
        properties: { ...participationEventParams.properties, tagId: { type: "string", pattern: uuidPattern } },
      },
      headers: idempotencyHeaders,
    },
  }, (request, reply) => {
    const { eventId, tagId } = request.params;
    return withRestrictedTagCommand(request, reply, eventId, "guest.restricted_tag.retire", { tagId },
      "SELECT eogp.write_restricted_event_guest_tag($1::uuid,$2::uuid,$3::uuid,$4::uuid,NULL,NULL) AS result", [tagId]);
  });

  server.patch<{
    Params: { eventId: string; participationId: string }; Body: { expectedRevision: number; tagIds: string[] };
  }>("/events/:eventId/participations/:participationId/restricted-tags", {
    schema: {
      params: {
        ...participationEventParams, required: ["eventId", "participationId"],
        properties: { ...participationEventParams.properties, participationId: { type: "string", pattern: uuidPattern } },
      },
      headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false, required: ["expectedRevision", "tagIds"],
        properties: {
          expectedRevision: personRevision,
          tagIds: { type: "array", uniqueItems: true, maxItems: 1000, items: { type: "string", pattern: uuidPattern } },
        },
      },
    },
  }, (request, reply) => {
    const { eventId, participationId } = request.params;
    const { expectedRevision } = request.body;
    const tagIds = request.body.tagIds.map((id) => id.toLowerCase()).sort();
    return withRestrictedTagCommand(request, reply, eventId, "guest.participation.restricted_tags", { participationId, expectedRevision, tagIds },
      "SELECT eogp.set_event_guest_tags($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::uuid[],'restricted') AS result",
      [participationId, expectedRevision, tagIds]);
  });

  server.get<{ Params: { eventId: string } }>("/events/:eventId/guest-groups", {
    schema: { params: participationEventParams },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request),
    "SELECT eogp.list_event_guest_groups($1::uuid,$3::uuid,$2::uuid) AS result", [request.params.eventId]));

  const groupMetadataProperties = {
    label: guestLabelBody.properties.label,
    kind: { type: "string", enum: ["custom", "family", "couple", "delegation", "official_party", "team", "organization"] },
    parentGroupId: { anyOf: [{ type: "string", pattern: uuidPattern }, { type: "null" }] },
    placementPreference: { enum: ["same_table", "same_zone", "nearby", "separate", null] },
    expectedSize: { type: ["integer", "null"], minimum: 1, maximum: 2147483647 },
  };
  type GroupCreateBody = JsonRequestBody<"/events/{eventId}/guest-groups", "post">;
  server.post<{ Params: { eventId: string }; Body: GroupCreateBody }>("/events/:eventId/guest-groups", {
    schema: {
      params: participationEventParams, headers: idempotencyHeaders,
      body: { ...guestLabelBody, properties: { ...guestLabelBody.properties, ...groupMetadataProperties } },
    },
  }, (request, reply) => withGuestListCommand(request, reply, request.params.eventId, "guest.group.create", request.body,
    "SELECT eogp.write_event_guest_group($1::uuid,$2::uuid,$3::uuid,NULL,$4::text,$5::text,$6::text,$7::uuid,$8::text,$9::integer) AS result",
    [request.body.code, request.body.label, request.body.kind ?? "custom", request.body.parentGroupId ?? null,
      request.body.placementPreference ?? null, request.body.expectedSize ?? null], 201));

  const guestGroupParams = {
    ...participationEventParams, required: ["eventId", "groupId"],
    properties: { ...participationEventParams.properties, groupId: { type: "string", pattern: uuidPattern } },
  };
  type GuestGroupParams = { eventId: string; groupId: string };
  type GroupUpdateBody = JsonRequestBody<"/events/{eventId}/guest-groups/{groupId}", "patch">;
  server.patch<{ Params: GuestGroupParams; Body: GroupUpdateBody }>("/events/:eventId/guest-groups/:groupId", {
    schema: {
      params: guestGroupParams, headers: idempotencyHeaders,
      body: {
        type: "object", required: ["label", "parentGroupId", "expectedRevision"], additionalProperties: false,
        properties: { ...groupMetadataProperties, expectedRevision: personRevision },
      },
    },
  }, (request, reply) => {
    const { eventId, groupId } = request.params;
    const { label, kind, parentGroupId, expectedRevision, placementPreference, expectedSize } = request.body;
    return withGuestListCommand(request, reply, eventId, "guest.group.update", { groupId, ...request.body },
      "SELECT eogp.update_event_guest_group($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::text,$7::text,$8::uuid,$9::jsonb) AS result",
      [groupId, expectedRevision, label, kind ?? null, parentGroupId, JSON.stringify({ placementPreference, expectedSize })]);
  });

  server.post<{ Params: GuestGroupParams }>("/events/:eventId/guest-groups/:groupId/retire", {
    schema: { params: guestGroupParams, headers: idempotencyHeaders },
  }, (request, reply) => withGuestListCommand(request, reply, request.params.eventId, "guest.group.retire",
    { groupId: request.params.groupId },
    "SELECT eogp.write_event_guest_group($1::uuid,$2::uuid,$3::uuid,$4::uuid,NULL,NULL) AS result", [request.params.groupId]));

  const groupPlacementRulesPath = "/events/:eventId/guest-group-placement-rules";
  type GroupPlacementRuleBody = JsonRequestBody<"/events/{eventId}/guest-group-placement-rules", "post">;
  server.get<{ Params: { eventId: string } }>(groupPlacementRulesPath, {
    schema: { params: participationEventParams },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request),
    "SELECT eogp.read_guest_group_placement_rules($1::uuid,$3::uuid,$2::uuid) AS result", [request.params.eventId]));

  server.post<{ Params: { eventId: string }; Body: GroupPlacementRuleBody }>(groupPlacementRulesPath, {
    schema: {
      params: participationEventParams, headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false, required: ["firstGroupId", "secondGroupId", "scope", "condition", "priority"],
        properties: {
          firstGroupId: { type: "string", pattern: uuidPattern },
          secondGroupId: { type: "string", pattern: uuidPattern },
          scope: { type: "string", enum: ["table", "zone", "room"] },
          condition: { type: "string", enum: ["together", "apart"] },
          priority: { type: "string", enum: ["required", "preferred"] },
        },
      },
    },
  }, (request, reply) => {
    const [firstGroupId, secondGroupId] = [request.body.firstGroupId.toLowerCase(), request.body.secondGroupId.toLowerCase()].sort();
    const { scope, condition, priority } = request.body;
    return withGuestListCommand(request, reply, request.params.eventId, "guest.group.placement_rule.create",
      { firstGroupId, secondGroupId, scope, condition, priority },
      "SELECT eogp.write_guest_group_placement_rule($1::uuid,$2::uuid,$3::uuid,NULL,$4::uuid,$5::uuid,$6::text,$7::text,$8::text) AS result",
      [firstGroupId, secondGroupId, scope, condition, priority], 201);
  });

  server.post<{ Params: { eventId: string; ruleId: string } }>(`${groupPlacementRulesPath}/:ruleId/retire`, {
    schema: {
      params: {
        ...participationEventParams, required: ["eventId", "ruleId"],
        properties: { ...participationEventParams.properties, ruleId: { type: "string", pattern: uuidPattern } },
      },
      headers: idempotencyHeaders,
    },
  }, (request, reply) => withGuestListCommand(request, reply, request.params.eventId, "guest.group.placement_rule.retire",
    { ruleId: request.params.ruleId },
    "SELECT eogp.write_guest_group_placement_rule($1::uuid,$2::uuid,$3::uuid,$4::uuid,NULL,NULL,NULL,NULL,NULL) AS result",
    [request.params.ruleId]));

  type ParticipationGroupsBody = JsonRequestBody<"/events/{eventId}/participations/{participationId}/groups", "patch">;
  server.patch<{ Params: { eventId: string; participationId: string }; Body: ParticipationGroupsBody }>(
    "/events/:eventId/participations/:participationId/groups", {
      schema: {
        params: {
          ...participationEventParams, required: ["eventId", "participationId"],
          properties: { ...participationEventParams.properties, participationId: { type: "string", pattern: uuidPattern } },
        },
        headers: idempotencyHeaders,
        body: {
          type: "object", required: ["groupIds", "expectedRevision"], additionalProperties: false,
          properties: {
            groupIds: { type: "array", uniqueItems: true, maxItems: 1000, items: { type: "string", pattern: uuidPattern } },
            groupRoles: {
              type: "object", maxProperties: 1000, propertyNames: { pattern: uuidPattern },
              additionalProperties: { type: "string", enum: ["member", "lead", "assistant", "partner", "security_liaison"] },
            },
            expectedRevision: personRevision,
          },
        },
      },
    }, (request, reply) => {
      const { eventId, participationId } = request.params;
      const { expectedRevision } = request.body;
      const groupIds = request.body.groupIds.map((id) => id.toLowerCase()).sort();
      const roleEntries = Object.entries(request.body.groupRoles ?? {});
      const groupRoles = Object.fromEntries(roleEntries.map(([id, role]) => [id.toLowerCase(), role]));
      if (Object.keys(groupRoles).length !== roleEntries.length) {
        throw new ApiError(400, "VALIDATION_FAILED", "Choose at most one role per group.");
      }
      return withGuestListCommand(request, reply, eventId, "guest.participation.groups",
        { participationId, expectedRevision, groupIds, ...(roleEntries.length ? { groupRoles } : {}) },
        "SELECT eogp.set_event_guest_groups($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::uuid[],$7::jsonb) AS result",
        [participationId, expectedRevision, groupIds, JSON.stringify(groupRoles)]);
    });

  server.post<{ Params: { eventId: string }; Body: ParticipationLinkBody }>("/events/:eventId/participations", {
    schema: {
      params: participationEventParams, headers: idempotencyHeaders,
      body: {
        type: "object", required: ["personId"], additionalProperties: false,
        properties: {
          personId: { type: "string", pattern: uuidPattern },
          status: { type: "string", enum: ["eligible", "waitlisted", "ineligible"] },
        },
      },
    },
  }, (request, reply) => {
    const principal = registryPrincipal(request);
    const { eventId } = request.params;
    const { personId, status = "eligible" } = request.body;
    return withCommand(request, reply, "guest.registry.link", { eventId, personId, status }, async (client) => {
      const result = await client.query<ResultRow>(
        "SELECT eogp.link_registry_person_to_event($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text) AS result",
        [principal.organizationId, eventId, principal.membershipId, personId, status],
      );
      return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
    }, async (client) => {
      await client.query("SELECT eogp.assert_event_participation_link_permission($1::uuid,$2::uuid,$3::uuid)",
        [principal.organizationId, eventId, principal.membershipId]);
    });
  });

  const participationPath = "/events/:eventId/participations/:participationId";
  const relationshipsPath = `${participationPath}/relationships`;
  const relationshipParams = {
    ...participationEventParams, required: ["eventId", "participationId"],
    properties: { ...participationEventParams.properties, participationId: { type: "string", pattern: uuidPattern } },
  };
  type RelationshipParams = { eventId: string; participationId: string };

  const fieldDefinitionsPath = "/events/:eventId/guest-custom-fields";
  const fieldValuesPath = `${participationPath}/custom-fields`;
  const fieldTypes = ["text", "integer", "boolean"] as const;
  type FieldType = typeof fieldTypes[number];
  type FieldValue = string | number | boolean | null;

  const validGuestFieldValue = (type: FieldType | undefined, value: unknown): boolean => value === null
    || (type === "text" && typeof value === "string" && value.trim().length > 0
      && [...value].length <= 500 && !/[\p{Cc}\p{Cs}]/u.test(value))
    || (type === "integer" && Number.isSafeInteger(value))
    || (type === "boolean" && typeof value === "boolean");

  function guestFieldKey(eventId: string, participationId: string, fieldId: string): Buffer {
    const key = dependencies.privateFieldEncryptionKey;
    if (key?.length !== 32) {
      throw new ApiError(503, "PRIVATE_FIELD_ENCRYPTION_UNAVAILABLE", "Guest field protection is not configured.");
    }
    return createHmac("sha256", key)
      .update(`eventor:guest-custom-field:v1\0${eventId.toLowerCase()}\0${participationId.toLowerCase()}\0${fieldId.toLowerCase()}`)
      .digest();
  }

  server.get<{ Params: { eventId: string } }>(fieldDefinitionsPath, { schema: { params: participationEventParams } },
    (request, reply) => withRegistryRead(reply, registryPrincipal(request),
      "SELECT eogp.list_event_guest_field_definitions($1::uuid,$3::uuid,$2::uuid) AS result", [request.params.eventId]));

  server.post<{ Params: { eventId: string }; Body: { code: string; label: string; valueType: FieldType } }>(fieldDefinitionsPath, {
    schema: {
      params: participationEventParams, headers: idempotencyHeaders,
      body: {
        ...guestLabelBody, required: [...guestLabelBody.required, "valueType"],
        properties: { ...guestLabelBody.properties, valueType: { type: "string", enum: fieldTypes } },
      },
    },
  }, (request, reply) => withGuestListCommand(request, reply, request.params.eventId, "guest.field.create", request.body,
    "SELECT eogp.write_event_guest_field_definition($1::uuid,$2::uuid,$3::uuid,NULL,$4::text,$5::text,$6::text) AS result",
    [request.body.code, request.body.label, request.body.valueType], 201));

  const fieldIdParam = { type: "string", pattern: uuidPattern };
  server.post<{ Params: { eventId: string; fieldId: string } }>(`${fieldDefinitionsPath}/:fieldId/retire`, {
    schema: {
      params: {
        ...participationEventParams, required: ["eventId", "fieldId"],
        properties: { ...participationEventParams.properties, fieldId: fieldIdParam },
      },
      headers: idempotencyHeaders,
    },
  }, (request, reply) => withGuestListCommand(request, reply, request.params.eventId, "guest.field.retire", { fieldId: request.params.fieldId },
    "SELECT eogp.write_event_guest_field_definition($1::uuid,$2::uuid,$3::uuid,$4::uuid,NULL,NULL,NULL) AS result", [request.params.fieldId]));

  server.get<{ Params: RelationshipParams }>(fieldValuesPath, { schema: { params: relationshipParams } }, (request, reply) => {
    const principal = registryPrincipal(request);
    const { eventId, participationId } = request.params;
    return withRegistryRead(reply, principal,
      "SELECT eogp.read_event_guest_field_values($1::uuid,$3::uuid,$2::uuid,$4::uuid) AS result", [eventId, participationId], (value) => {
        const result = value as { revision: number; fields: { fieldId: string; ciphertext: string | null }[] };
        const context = { organizationId: principal.organizationId, contactKind: "other" } as const;
        return { revision: result.revision, fields: result.fields.map(({ ciphertext, ...field }) => ({
          ...field,
          value: ciphertext === null ? null : JSON.parse(decryptContactValue(
            Buffer.from(ciphertext, "base64"), guestFieldKey(eventId, participationId, field.fieldId), context,
          )) as FieldValue,
        })) };
      });
  });

  server.patch<{ Params: RelationshipParams & { fieldId: string }; Body: { expectedRevision: number; value: unknown } }>(`${fieldValuesPath}/:fieldId`, {
    bodyLimit: 8192,
    schema: {
      params: {
        ...relationshipParams, required: [...relationshipParams.required, "fieldId"],
        properties: { ...relationshipParams.properties, fieldId: fieldIdParam },
      },
      headers: idempotencyHeaders,
      body: { type: "object", additionalProperties: false, required: ["expectedRevision", "value"], properties: { expectedRevision: personRevision, value: {} } },
    },
  }, (request, reply) => {
    const principal = registryPrincipal(request);
    const { eventId, participationId, fieldId } = request.params;
    const { expectedRevision, value } = request.body;
    if (value !== null && typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
      throw new ApiError(422, "GUEST_FIELD_VALUE_INVALID", "The value must be text, a whole number, a boolean, or null.");
    }
    const key = guestFieldKey(eventId, participationId, fieldId);
    const scope = [principal.organizationId, eventId, principal.membershipId];
    return withCommand(request, reply.header("cache-control", "no-store, private"), "guest.field.set",
      { eventId, participationId, fieldId, expectedRevision, value }, async (client) => {
        const definition = await client.query<{ type: FieldType }>(
          "SELECT eogp.read_event_guest_field_type($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS type", [...scope, fieldId]);
        const type = definition.rows[0]?.type;
        if (!validGuestFieldValue(type, value)) throw new ApiError(422, "GUEST_FIELD_VALUE_INVALID", "The value does not match the field type.");
        const ciphertext = value === null ? null : encryptContactValue(JSON.stringify(value), key,
          { organizationId: principal.organizationId, contactKind: "other" });
        const result = await client.query<ResultRow>(
          "SELECT eogp.write_event_guest_field_value($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::integer,$7::text,$8::bytea) AS result",
          [...scope, participationId, fieldId, expectedRevision, type, ciphertext]);
        return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
      }, async (client) => {
        await client.query("SELECT eogp.assert_staff_event_replay_permission($1::uuid,$2::uuid,$3::uuid,'guest.manage')", scope);
      }, 200);
  });

  type BulkFieldBody = JsonRequestBody<"/events/{eventId}/guest-custom-fields/{fieldId}/bulk-values", "patch">;
  server.patch<{Params:{eventId:string;fieldId:string};Body:BulkFieldBody}>("/events/:eventId/guest-custom-fields/:fieldId/bulk-values",{
    bodyLimit:16384,
    preValidation:async request=>{
      const body=request.body as Record<string,unknown>;
      if(Object.keys(request.query??{}).length||body&&typeof body==='object'&&Object.keys(body).some(key=>!['guests','value'].includes(key)))throw new ApiError(400,'VALIDATION_FAILED','Unsupported bulk field fields.');
      if(Array.isArray(body?.guests)&&body.guests.some(guest=>guest&&typeof guest==='object'&&Object.keys(guest).some(key=>!['participationId','expectedRevision'].includes(key))))throw new ApiError(400,'VALIDATION_FAILED','Unsupported guest selection fields.');
    },
    schema:{params:{type:'object',additionalProperties:false,required:['eventId','fieldId'],properties:{eventId:{type:'string',pattern:uuidPattern},fieldId:fieldIdParam}},headers:idempotencyHeaders,
      body:{type:'object',additionalProperties:false,required:['guests','value'],properties:{guests:bulkGuestSelectionSchema,value:{}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request),eventId=request.params.eventId.toLowerCase(),fieldId=request.params.fieldId.toLowerCase();
    if(!principal.sessionId||!isUuid(principal.sessionId))throw new ApiError(401,'UNAUTHENTICATED','Sign in again to edit guest fields.');
    const guests=normalizeBulkGuests(request.body.guests),value=request.body.value;
    if(value!==null&&typeof value!=='string'&&typeof value!=='number'&&typeof value!=='boolean')throw new ApiError(422,'GUEST_FIELD_VALUE_INVALID','The value must be text, a whole number, a boolean, or null.');
    if(new Set(guests.map(guest=>guest.participationId)).size!==guests.length)throw new ApiError(400,'VALIDATION_FAILED','Select each guest once.');
    // Preserve the existing protection-configuration requirement, including clears.
    guestFieldKey(eventId,guests[0]!.participationId,fieldId);
    const scope=[principal.organizationId,eventId,principal.membershipId,principal.sessionId];
    const authorize=async(client:PoolClient)=>{await client.query('SELECT eogp.assert_bulk_guest_field_authority($1::uuid,$2::uuid,$3::uuid,$4::uuid)',scope);};
    return withCommand(request,reply.header('cache-control','no-store, private'),'guest.field.bulk_set',{eventId,fieldId,guests,value},async client=>{
      const prepared=await client.query<{type:FieldType}>('SELECT eogp.prepare_bulk_guest_field_write($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::jsonb,$7::boolean) AS type',[...scope,fieldId,JSON.stringify(guests),value===null]);
      const type=prepared.rows[0]?.type;
      if(!type||!['text','integer','boolean'].includes(type)||!validGuestFieldValue(type,value))throw new ApiError(422,'GUEST_FIELD_VALUE_INVALID','The value does not match the field type.');
      let updatedCount=0;
      for(const guest of guests){
        const ciphertext=value===null?null:encryptContactValue(JSON.stringify(value),guestFieldKey(eventId,guest.participationId,fieldId),{organizationId:principal.organizationId,contactKind:'other'});
        const written=await client.query<ResultRow>('SELECT eogp.write_event_guest_field_value($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::integer,$7::text,$8::bytea) AS result',[principal.organizationId,eventId,principal.membershipId,guest.participationId,fieldId,guest.expectedRevision,type,ciphertext]);
        const result=written.rows[0]?.result as {revision?:number}|undefined;
        if(!result||!Number.isInteger(result.revision))throw new Error('Missing guest field write result');
        if(result.revision!==guest.expectedRevision)updatedCount++;
      }
      return{processedCount:guests.length,updatedCount};
    },authorize,200,async client=>{await client.query('SET CONSTRAINTS ALL IMMEDIATE');await authorize(client);});
  });

  server.get<{ Params: RelationshipParams }>(relationshipsPath, { schema: { params: relationshipParams } },
    (request, reply) => withRegistryRead(reply, registryPrincipal(request),
      "SELECT eogp.read_event_guest_relationships($1::uuid,$3::uuid,$2::uuid,$4::uuid) AS result",
      [request.params.eventId, request.params.participationId]));

  type RelationshipBody = JsonRequestBody<"/events/{eventId}/participations/{participationId}/relationships", "post">;
  server.post<{ Params: RelationshipParams; Body: RelationshipBody }>(relationshipsPath, {
    schema: {
      params: relationshipParams, headers: idempotencyHeaders,
      body: {
        type: "object", additionalProperties: false, required: ["relatedParticipationId", "kind", "directionality"],
        properties: {
          relatedParticipationId: { type: "string", pattern: uuidPattern },
          kind: { type: "string", minLength: 1, maxLength: 80 },
          directionality: { type: "string", enum: ["mutual", "directed"] },
        },
      },
    },
  }, (request, reply) => {
    const { eventId, participationId } = request.params;
    const { relatedParticipationId, kind, directionality } = request.body;
    return withGuestListCommand(request, reply, eventId, "guest.relationship.create", { participationId, ...request.body },
      "SELECT eogp.write_event_guest_relationship($1::uuid,$2::uuid,$3::uuid,$4::uuid,NULL,$5::uuid,$6::text,$7::text) AS result",
      [participationId, relatedParticipationId, kind, directionality], 201);
  });

  server.post<{ Params: RelationshipParams & { relationshipId: string } }>(`${relationshipsPath}/:relationshipId/retire`, {
    schema: {
      params: {
        ...relationshipParams, required: ["eventId", "participationId", "relationshipId"],
        properties: { ...relationshipParams.properties, relationshipId: { type: "string", pattern: uuidPattern } },
      },
      headers: idempotencyHeaders,
    },
  }, (request, reply) => {
    const { eventId, participationId, relationshipId } = request.params;
    return withGuestListCommand(request, reply, eventId, "guest.relationship.retire", { participationId, relationshipId },
      "SELECT eogp.write_event_guest_relationship($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,NULL,NULL,NULL) AS result",
      [participationId, relationshipId]);
  });

  type ParticipationStatusBody = JsonRequestBody<"/events/{eventId}/participations/{participationId}", "patch">;
  server.patch<{ Params: { eventId: string; participationId: string }; Body: ParticipationStatusBody }>(
    "/events/:eventId/participations/:participationId",
    {
      schema: {
        params: {
          ...participationEventParams,
          required: ["eventId", "participationId"],
          properties: { ...participationEventParams.properties, participationId: { type: "string", pattern: uuidPattern } },
        },
        headers: idempotencyHeaders,
        body: {
          type: "object", additionalProperties: false, required: ["status", "expectedRevision"],
          properties: {
            status: { type: "string", enum: ["eligible", "waitlisted", "ineligible", "withdrawn"] },
            expectedRevision: personRevision,
          },
        },
      },
    },
    (request, reply) => {
      const principal = registryPrincipal(request);
      const { eventId, participationId } = request.params;
      const { status, expectedRevision } = request.body;
      return withCommand(request, reply, "guest.participation.status", { eventId, participationId, status, expectedRevision },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.update_guest_participation_status($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::text) AS result",
            [principal.organizationId, eventId, principal.membershipId, participationId, expectedRevision, status],
          );
          return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
        },
        async (client) => {
          await client.query("SELECT eogp.assert_guest_participation_management($1::uuid,$2::uuid,$3::uuid)",
            [principal.organizationId, eventId, principal.membershipId]);
        },
        200);
    },
  );

  server.get<{ Params: { personId: string }; Querystring: { offset?: number } }>("/persons/:personId/history", {
    schema: {
      params: registryPersonParams,
      querystring: { type: "object", properties: { offset: { type: "integer", minimum: 0, maximum: 100000 } } },
    },
  }, (request, reply) => withRegistryRead(reply, registryPrincipal(request),
    "SELECT eogp.read_guest_registry_history($1::uuid,$2::uuid,$3::uuid,$4::integer) AS result",
    [request.params.personId, request.query.offset ?? 0]));

  server.post<{ Params: { organizationId: string }; Body: PersonCreateBody }>(registryPath, {
    schema: {
      params: registryOrgParams, headers: idempotencyHeaders,
      body: { type: "object", required: ["firstName", "lastName"], additionalProperties: false, properties: personNames },
    },
  }, (request, reply) => writeRegistry(request, reply,
    registryPrincipal(request, request.params.organizationId), "create", null, null, request.body));

  server.patch<{ Params: { personId: string }; Body: PersonPatchBody }>("/persons/:personId", {
    schema: {
      params: registryPersonParams, headers: idempotencyHeaders,
      body: {
        type: "object", required: ["expectedRevision"], minProperties: 2, additionalProperties: false,
        properties: { ...personNames, expectedRevision: personRevision },
      },
    },
  }, (request, reply) => {
    const { expectedRevision, ...names } = request.body;
    return writeRegistry(request, reply, registryPrincipal(request), "update", request.params.personId, expectedRevision, names);
  });

  server.post<{ Params: { personId: string }; Body: PersonArchiveBody }>("/persons/:personId/archive", {
    schema: {
      params: registryPersonParams, headers: idempotencyHeaders,
      body: {
        type: "object", required: ["expectedRevision"], additionalProperties: false,
        properties: { expectedRevision: personRevision },
      },
    },
  }, (request, reply) => writeRegistry(request, reply,
    registryPrincipal(request), "archive", request.params.personId, request.body.expectedRevision, {}));

  const organizerEventParams = {
    type: "object",
    required: ["organizationId", "eventId"],
    properties: {
      organizationId: { type: "string", pattern: uuidPattern },
      eventId: { type: "string", pattern: uuidPattern },
    },
  };

  server.get<{ Params: OrganizerEventParams }>(
    organizerEventSessionsPath,
    { schema: { params: organizerEventParams } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const { organizationId, eventId } = request.params;
      if (organizationId !== principal.organizationId) {
        throw new ApiError(403, "ORGANIZATION_SCOPE_MISMATCH", "The requested organization is not available to this session.");
      }
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [organizationId]);
        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.list_organizer_event_sessions($1::uuid,$2::uuid,$3::uuid) AS result",
          [organizationId, eventId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? [] });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{ Params: OrganizerEventParams; Body: CreateOrganizerEventSessionBody }>(
    organizerEventSessionsPath,
    {
      schema: {
        params: organizerEventParams,
        headers: idempotencyHeaders,
        body: {
          type: "object",
          required: ["code", "title"],
          properties: {
            code: { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9_-]{1,79}$" },
            title: { type: "string", minLength: 2, maxLength: 250 },
            startsAt: { type: "string", format: "date-time" },
            endsAt: { type: "string", format: "date-time" },
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const { organizationId, eventId } = request.params;
      if (organizationId !== principal.organizationId) {
        throw new ApiError(403, "ORGANIZATION_SCOPE_MISMATCH", "The requested organization is not available to this session.");
      }
      const { code, title, startsAt, endsAt } = request.body;
      return withCommand(request, reply, "event.session.create", { ...request.body, eventId }, async (client) => {
        const result = await client.query<ResultRow>(
          "SELECT eogp.create_organizer_event_session($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::timestamptz,$7::timestamptz) AS result",
          [organizationId, eventId, principal.membershipId, code, title, startsAt ?? null, endsAt ?? null],
        );
        return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
      }, (client) => assertEventManagePermission(client, principal, eventId));
    },
  );

  server.post<{ Params: OrganizerEventParams; Body: TransitionOrganizerEventBody }>(
    "/organizations/:organizationId/events/:eventId/transition",
    {
      schema: {
        params: organizerEventParams,
        headers: idempotencyHeaders,
        body: {
          type: "object",
          required: ["action", "expectedDetailsRevision", "expectedScheduleRevision"],
          properties: {
            action: { type: "string", enum: ["plan", "submit", "approve", "return_to_planning", "publish", "start", "complete"] },
            expectedDetailsRevision: { type: "integer", minimum: 1, maximum: 2147483647 },
            expectedScheduleRevision: { type: "integer", minimum: 1, maximum: 2147483647 },
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const { organizationId, eventId } = request.params;
      if (organizationId !== principal.organizationId) {
        throw new ApiError(403, "ORGANIZATION_SCOPE_MISMATCH", "The requested organization is not available to this session.");
      }
      const { action, expectedDetailsRevision, expectedScheduleRevision } = request.body;
      return withCommand(
        request, reply, "event.lifecycle.transition", { ...request.body, eventId },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.transition_organizer_event($1::uuid,$2::uuid,$3::uuid,$4::integer,$5::integer,$6::text) AS result",
            [organizationId, eventId, principal.membershipId, expectedDetailsRevision, expectedScheduleRevision, action],
          );
          return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
        },
        (client) => assertEventManagePermission(client, principal, eventId),
        200,
      );
    },
  );

  const organizerEventSessionParams = {
    ...organizerEventParams,
    required: [...organizerEventParams.required, "sessionId"],
    properties: { ...organizerEventParams.properties, sessionId: { type: "string", pattern: uuidPattern } },
  };

  server.patch<{ Params: OrganizerEventSessionParams; Body: UpdateOrganizerEventSessionBody }>(
    `${organizerEventSessionsPath}/:sessionId`,
    {
      schema: {
        params: organizerEventSessionParams,
        headers: idempotencyHeaders,
        body: {
          type: "object",
          required: ["expectedDetailsRevision", "title", "startsAt", "endsAt"],
          properties: {
            expectedDetailsRevision: { type: "integer", minimum: 1, maximum: 2147483647 },
            title: { type: "string", minLength: 2, maxLength: 250 },
            startsAt: { type: ["string", "null"], format: "date-time" },
            endsAt: { type: ["string", "null"], format: "date-time" },
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const { organizationId, eventId, sessionId } = request.params;
      if (organizationId !== principal.organizationId) {
        throw new ApiError(403, "ORGANIZATION_SCOPE_MISMATCH", "The requested organization is not available to this session.");
      }
      const { expectedDetailsRevision, title, startsAt, endsAt } = request.body;
      return withCommand(
        request, reply, "event.session.update", { ...request.body, eventId, sessionId },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.update_organizer_event_session($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::text,$7::timestamptz,$8::timestamptz) AS result",
            [organizationId, eventId, sessionId, principal.membershipId, expectedDetailsRevision, title, startsAt, endsAt],
          );
          return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
        },
        (client) => assertEventManagePermission(client, principal, eventId),
        200,
      );
    },
  );

  server.post<{ Params: OrganizerEventSessionParams; Body: TransitionOrganizerEventSessionBody }>(
    `${organizerEventSessionsPath}/:sessionId/transition`,
    {
      schema: {
        params: organizerEventSessionParams,
        headers: idempotencyHeaders,
        body: {
          type: "object",
          required: ["action", "expectedDetailsRevision", "expectedScheduleRevision"],
          properties: {
            action: { type: "string", enum: ["schedule", "start", "complete", "cancel"] },
            expectedDetailsRevision: { type: "integer", minimum: 1, maximum: 2147483647 },
            expectedScheduleRevision: { type: "integer", minimum: 1, maximum: 2147483647 },
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const { organizationId, eventId, sessionId } = request.params;
      if (organizationId !== principal.organizationId) {
        throw new ApiError(403, "ORGANIZATION_SCOPE_MISMATCH", "The requested organization is not available to this session.");
      }
      const { action, expectedDetailsRevision, expectedScheduleRevision } = request.body;
      return withCommand(
        request, reply, "event.session.lifecycle.transition", { ...request.body, eventId, sessionId },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.transition_organizer_event_session($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::integer,$7::text) AS result",
            [organizationId, eventId, sessionId, principal.membershipId, expectedDetailsRevision, expectedScheduleRevision, action],
          );
          return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
        },
        (client) => assertEventManagePermission(client, principal, eventId),
        200,
      );
    },
  );

  type EventDraftCopyBody = JsonRequestBody<"/organizations/{organizationId}/events/{eventId}/draft-copies", "post">;
  const eventCopySession = (principal: StaffPrincipal): string => {
    if (!principal.sessionId || !isUuid(principal.sessionId)) throw new ApiError(401, "UNAUTHENTICATED", "Sign in again to copy an event.");
    return principal.sessionId;
  };
  server.get<{ Params: OrganizerEventParams }>("/organizations/:organizationId/events/:eventId/draft-copy-context", {
    schema: { params: organizerEventParams },
  }, async (request, reply) => {
    const principal = registryPrincipal(request, request.params.organizationId), session = eventCopySession(principal);
    return withRegistryRead(reply.header("cache-control", "no-store, private"), principal,
      "SELECT eogp.read_event_draft_copy_context($1::uuid,$3::uuid,$2::uuid,$4::uuid) AS result", [request.params.eventId, session]);
  });
  server.post<{ Params: OrganizerEventParams; Body: EventDraftCopyBody }>("/organizations/:organizationId/events/:eventId/draft-copies", {
    preValidation: async request => {
      const value = request.body as Record<string, unknown> | null;
      const strings = ["reviewFingerprint", "eventCode", "title", "startsAt", "endsAt", "timezoneName", "resolution"];
      const allowed = [...strings, "copyDescription", "sessionIds", "reviewed"];
      if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== allowed.length
        || Object.keys(value).some(key => !allowed.includes(key)) || strings.some(key => typeof value[key] !== "string")
        || value.reviewed !== true || typeof value.copyDescription !== "boolean" || !Array.isArray(value.sessionIds)
        || value.sessionIds.some(id => typeof id !== "string")) {
        throw new ApiError(400, "VALIDATION_FAILED", "Explicit event copy review and typed choices are required.");
      }
    },
    schema: { params: organizerEventParams, headers: idempotencyHeaders, body: {
      type: "object", additionalProperties: false,
      required: ["reviewFingerprint", "eventCode", "title", "startsAt", "endsAt", "timezoneName", "copyDescription", "sessionIds", "reviewed", "resolution"],
      properties: {
        reviewFingerprint: { type: "string", pattern: "^[0-9a-f]{64}$" }, eventCode: { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9_-]{1,79}$" },
        title: { type: "string", minLength: 2, maxLength: 250 }, startsAt: { type: "string", format: "date-time" }, endsAt: { type: "string", format: "date-time" },
        timezoneName: { type: "string", minLength: 1, maxLength: 80 }, copyDescription: { type: "boolean" },
        sessionIds: { type: "array", maxItems: 100, uniqueItems: true, items: { type: "string", pattern: uuidPattern } },
        reviewed: { type: "boolean", const: true }, resolution: { type: "string", const: "copy_selected_into_separate_draft" },
      },
    } },
  }, async (request, reply) => {
    const principal = registryPrincipal(request, request.params.organizationId), session = eventCopySession(principal);
    const nonce = request.headers["idempotency-key"] as string, source = request.params.eventId;
    const authorize = async (client: PoolClient) => {
      await client.query("SELECT eogp.read_event_draft_copy_receipt($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text)", [principal.organizationId, source, principal.membershipId, session, nonce]);
    };
    return withCommand(request, reply.header("cache-control", "no-store, private"), "event.draft.copy", { sourceEventId: source, choices: request.body }, async client => {
      const result = await client.query<ResultRow>("SELECT eogp.copy_organizer_event_draft($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::jsonb) AS result", [principal.organizationId, source, principal.membershipId, session, nonce, JSON.stringify(request.body)]);
      return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
    }, authorize, 201, authorize);
  });

  server.get<{ Params: { organizationId: string } }>(
    "/organizations/:organizationId/events",
    { schema: { params: { type: "object", required: ["organizationId"], properties: { organizationId: { type: "string", pattern: uuidPattern } } } } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      if (request.params.organizationId !== principal.organizationId) {
        throw new ApiError(403, "ORGANIZATION_SCOPE_MISMATCH", "The requested organization is not available to this session.");
      }
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);
        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.list_organizer_events($1::uuid,$2::uuid) AS result",
          [principal.organizationId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? [] });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally { client.release(); }
    },
  );

  server.post<{
    Params: { organizationId: string };
    Body: {
      eventCode: string;
      title: string;
      descriptionInternal?: string | null;
      startsAt: string;
      endsAt: string;
      timezoneName: string;
      venueSummary?: Record<string, unknown>;
      scheduleSnapshot?: Record<string, unknown>;
    };
  }>(
    "/organizations/:organizationId/events",
    {
      schema: {
        headers: idempotencyHeaders,
        params: { type: "object", required: ["organizationId"], properties: { organizationId: { type: "string", pattern: uuidPattern } } },
        body: {
          type: "object",
          required: ["eventCode", "title", "startsAt", "endsAt", "timezoneName"],
          properties: {
            eventCode: { type: "string", minLength: 2, maxLength: 80 },
            title: { type: "string", minLength: 2, maxLength: 250 },
            descriptionInternal: { type: ["string", "null"], maxLength: 10000 },
            startsAt: { type: "string", format: "date-time" },
            endsAt: { type: "string", format: "date-time" },
            timezoneName: { type: "string", minLength: 2, maxLength: 80 },
            venueSummary: { type: "object", additionalProperties: true },
            scheduleSnapshot: { type: "object", additionalProperties: true },
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      if (request.params.organizationId !== principal.organizationId) {
        throw new ApiError(403, "ORGANIZATION_SCOPE_MISMATCH", "The requested organization is not available to this session.");
      }
      const idempotencyKey = request.headers["idempotency-key"];
      if (typeof idempotencyKey !== "string") {
        throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "An idempotency key is required.");
      }
      const body = request.body;
      const response = await runIdempotentCommand(
        dependencies,
        principal,
        "event.create",
        idempotencyKey,
        body,
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.create_organizer_event($1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::timestamptz,$7::timestamptz,$8::text,$9::jsonb,$10::jsonb) AS result",
            [
              principal.organizationId, principal.membershipId, body.eventCode, body.title,
              body.descriptionInternal ?? null, body.startsAt, body.endsAt, body.timezoneName,
              body.venueSummary ?? {}, body.scheduleSnapshot ?? {},
            ],
          );
          return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
        },
        async (client) => {
          await assertEventManagePermission(client, principal);
        },
      );
      return reply.code(response.status).send(response.body);
    },
  );

  server.patch<{
    Params: { organizationId: string; eventId: string };
    Body: { expectedDetailsRevision: number; title: string; descriptionInternal?: string | null };
  }>(
    "/organizations/:organizationId/events/:eventId",
    {
      schema: {
        headers: idempotencyHeaders,
        params: {
          type: "object", required: ["organizationId", "eventId"],
          properties: {
            organizationId: { type: "string", pattern: uuidPattern },
            eventId: { type: "string", pattern: uuidPattern },
          },
        },
        body: {
          type: "object", required: ["expectedDetailsRevision", "title"],
          properties: {
            expectedDetailsRevision: { type: "integer", minimum: 1 },
            title: { type: "string", minLength: 2, maxLength: 250 },
            descriptionInternal: { type: ["string", "null"], maxLength: 10000 },
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      if (request.params.organizationId !== principal.organizationId) {
        throw new ApiError(403, "ORGANIZATION_SCOPE_MISMATCH", "The requested organization is not available to this session.");
      }
      const idempotencyKey = request.headers["idempotency-key"];
      if (typeof idempotencyKey !== "string") {
        throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "An idempotency key is required.");
      }
      const body = request.body;
      const response = await runIdempotentCommand(
        dependencies, principal, "event.details.update", idempotencyKey, { eventId: request.params.eventId, ...body },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.update_organizer_event_details($1::uuid,$2::uuid,$3::uuid,$4::integer,$5::text,$6::text) AS result",
            [principal.organizationId, request.params.eventId, principal.membershipId, body.expectedDetailsRevision, body.title, body.descriptionInternal ?? null],
          );
          return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
        },
        async (client) => {
          await assertEventManagePermission(client, principal, request.params.eventId);
        },
        200,
      );
      return reply.code(response.status).send(response.body);
    },
  );

  server.post<{
    Params: { organizationId: string; eventId: string };
    Body: { expectedDetailsRevision: number };
  }>(
    "/organizations/:organizationId/events/:eventId/archive",
    {
      schema: {
        headers: idempotencyHeaders,
        params: {
          type: "object", required: ["organizationId", "eventId"],
          properties: {
            organizationId: { type: "string", pattern: uuidPattern },
            eventId: { type: "string", pattern: uuidPattern },
          },
        },
        body: {
          type: "object", required: ["expectedDetailsRevision"],
          properties: { expectedDetailsRevision: { type: "integer", minimum: 1 } },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      if (request.params.organizationId !== principal.organizationId) {
        throw new ApiError(403, "ORGANIZATION_SCOPE_MISMATCH", "The requested organization is not available to this session.");
      }
      const idempotencyKey = request.headers["idempotency-key"];
      if (typeof idempotencyKey !== "string") {
        throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "An idempotency key is required.");
      }
      const response = await runIdempotentCommand(
        dependencies, principal, "event.archive", idempotencyKey, { eventId: request.params.eventId, ...request.body },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.archive_organizer_event($1::uuid,$2::uuid,$3::uuid,$4::integer) AS result",
            [principal.organizationId, request.params.eventId, principal.membershipId, request.body.expectedDetailsRevision],
          );
          return (result.rows[0]?.result ?? {}) as Record<string, unknown>;
        },
        async (client) => {
          await client.query(
            "SELECT eogp.assert_staff_event_replay_permission($1::uuid,$2::uuid,$3::uuid,'event.manage')",
            [principal.organizationId, request.params.eventId, principal.membershipId],
          );
        },
        200,
      );
      return reply.code(response.status).send(response.body);
    },
  );

  server.get<{ Params: { organizationId: string } }>(
    "/organizations/:organizationId/guest-invitation-events",
    { schema: { params: { type: "object", required: ["organizationId"], properties: { organizationId: { type: "string", pattern: uuidPattern } } } } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      if (request.params.organizationId !== principal.organizationId) {
        throw new ApiError(403, "ORGANIZATION_SCOPE_MISMATCH", "The requested organization is not available to this session.");
      }
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.list_guest_invitation_events($1::uuid,$2::uuid) AS result",
          [principal.organizationId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? [] });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally { client.release(); }
    },
  );

  server.post<{
    Params: { eventId: string; participationId: string };
    Body: {
      response: "accepted" | "declined" | "tentative";
      sourceChannel: "phone" | "in_person" | "email" | "written" | "representative" | "staff_entry" | "other";
      respondentKind: "guest" | "representative" | "staff";
      receivedAt: string;
      invitationId?: string;
      noteRestricted?: string;
      correctionOfResponseId?: string;
      correctionReason?: string;
    };
  }>(
    "/events/:eventId/participations/:participationId/rsvp-records",
    { schema: { params: guestInvitationStaffParams, headers: idempotencyHeaders, body: staffRsvpRecordBody } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const body = request.body;
      if (Boolean(body.correctionOfResponseId) !== Boolean(body.correctionReason)) {
        throw new ApiError(400, "RSVP_CORRECTION_INVALID", "A correction must include both the prior response ID and a reason.");
      }
      const receivedAt = new Date(body.receivedAt);
      if (!Number.isFinite(receivedAt.getTime()) || receivedAt.getTime() > Date.now()) {
        throw new ApiError(422, "RSVP_RECEIVED_AT_INVALID", "The received time must be a valid time in the past or present.");
      }
      let notesCiphertext: Buffer | null = null;
      if (body.noteRestricted) {
        const contactKey = dependencies.contactEncryptionKey;
        if (!contactKey || contactKey.length !== 32) {
          throw new ApiError(503, "CONTACT_ENCRYPTION_UNAVAILABLE", "Restricted RSVP note encryption is not configured.");
        }
        notesCiphertext = encryptContactValue(
          body.noteRestricted, contactKey,
          { organizationId: principal.organizationId, contactKind: "other" },
        );
      }
      return withCommand(
        request, reply, "recordStaffGuestRsvp",
        { eventId: request.params.eventId, participationId: request.params.participationId, ...body },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.record_staff_guest_rsvp($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::text,$8::timestamptz,$9::uuid,$10::bytea,$11::uuid,$12::text) AS result",
            [
              principal.organizationId, request.params.eventId, request.params.participationId,
              principal.membershipId, body.response, body.sourceChannel, body.respondentKind,
              receivedAt, body.invitationId ?? null, notesCiphertext,
              body.correctionOfResponseId ?? null, body.correctionReason ?? null,
            ],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
          await authorizeEventCommandReplay(client, principal, request.params.eventId, "rsvp.record");
          if (body.correctionOfResponseId) {
            await authorizeEventCommandReplay(client, principal, request.params.eventId, "rsvp.correct");
          }
        },
      );
    },
  );

  server.get<{ Params: { eventId: string } }>(
    "/events/:eventId/guest-invitation-participations",
    { schema: { params: eventParams } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.list_guest_invitation_participations($1::uuid,$2::uuid,$3::uuid) AS result",
          [principal.organizationId, request.params.eventId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? [] });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally { client.release(); }
    },
  );

  server.get<{ Params: { eventId: string; participationId: string } }>(
    "/events/:eventId/participations/:participationId/rsvp-history",
    { schema: { params: guestInvitationStaffParams } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);
        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.list_staff_guest_rsvp_history($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",
          [principal.organizationId,request.params.eventId,request.params.participationId,principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? [] });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally { client.release(); }
    },
  );

  server.get<{ Params: { invitationId: string } }>(
    "/invitations/:invitationId/delivery-attempts",
    {
      schema: {
        params: {
          type: "object", required: ["invitationId"],
          properties: { invitationId: { type: "string", pattern: uuidPattern } },
        },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.list_guest_invitation_delivery_attempts($1::uuid,$2::uuid,$3::uuid) AS result",
          [principal.organizationId, request.params.invitationId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? [] });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally { client.release(); }
    },
  );

  server.post<{
    Params: { eventId: string; participationId: string };
    Body: {
      invitationId?: string;
      scheduleRevisionId: string;
      rsvpPolicyRevisionId: string;
      locale?: "bs-BA" | "en";
      expiresAt: string;
      presentationSnapshot: Record<string, unknown>;
    };
  }>(
    "/events/:eventId/participations/:participationId/invitation",
    {
      schema: { params: guestInvitationStaffParams, headers: idempotencyHeaders, body: guestInvitationIssueBody },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const idempotencyKey = request.headers["idempotency-key"];
      if (typeof idempotencyKey !== "string") {
        throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key header is required.");
      }
      const contactKey = dependencies.contactEncryptionKey;
      if (!contactKey || contactKey.length !== 32) {
        throw new ApiError(503, "CONTACT_ENCRYPTION_UNAVAILABLE", "Guest invitation capability encryption is not configured.");
      }
      const sessionId=principal.sessionId;
      if (!sessionId || !isUuid(sessionId)) throw new ApiError(401,"UNAUTHENTICATED","Sign in again to issue guest invitations.");
      const snapshotJson = JSON.stringify(request.body.presentationSnapshot);
      if (Buffer.byteLength(snapshotJson, "utf8") > 32768) {
        throw new ApiError(422, "INVITATION_PRESENTATION_TOO_LARGE", "The invitation presentation snapshot exceeds 32 KiB.");
      }
      const expiresAt = new Date(request.body.expiresAt);
      if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()
          || expiresAt.getTime() > Date.now() + 180 * 24 * 60 * 60 * 1000) {
        throw new ApiError(422, "INVITATION_EXPIRY_INVALID", "Invitation expiry must be within the next 180 days.");
      }
      const capability = createGuestInvitationCapability();
      const capabilityCiphertext = encryptContactValue(
        capability.token, contactKey,
        { organizationId: principal.organizationId, contactKind: "other" },
      );
      const snapshotCiphertext = encryptPrivateText(snapshotJson, dependencies.privateFieldEncryptionKey);
      const authorizeIssue=async(client:PoolClient)=>{
        await client.query("SELECT eogp.assert_guest_invitation_issue_authority($1::uuid,$2::uuid,$3::uuid,$4::uuid)",
          [principal.organizationId,principal.membershipId,sessionId,request.params.eventId]);
      };
      return withCommand(
        request, reply.header("cache-control","no-store, private"),
        request.body.invitationId ? "reissueGuestInvitation" : "issueGuestInvitation",
        { eventId: request.params.eventId, participationId: request.params.participationId, body: request.body },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.issue_guest_invitation($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::text,$9::bytea,$10::text,$11::bytea,$12::timestamptz,$13::text,$14::uuid) AS result",
            [
              principal.organizationId, request.params.eventId, request.params.participationId,
              request.body.invitationId ?? null, principal.membershipId,
              request.body.scheduleRevisionId, request.body.rsvpPolicyRevisionId,
              request.body.locale ?? "bs-BA", snapshotCiphertext, capability.tokenSha256,
              capabilityCiphertext, expiresAt,
              guestInvitationIssuanceIdempotencyDigest(principal.membershipId, request.params.eventId, request.params.participationId, request.body.invitationId ?? null, idempotencyKey),
              sessionId,
            ],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        authorizeIssue,201,async(client)=>{
          await client.query("SET CONSTRAINTS ALL IMMEDIATE");
          await authorizeIssue(client);
        },
      );
    },
  );

  server.post<{ Params: { invitationId: string }; Body: { reasonCode: string } }>(
    "/invitations/:invitationId/revoke",
    {
      schema: { params: guestInvitationParams, headers: idempotencyHeaders, body: guestInvitationRevokeBody },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "revokeGuestInvitation",
        { invitationId: request.params.invitationId, reasonCode: request.body.reasonCode },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.revoke_guest_invitation($1::uuid,$2::uuid,$3::uuid,$4::text) AS result",
            [principal.organizationId, request.params.invitationId, principal.membershipId, request.body.reasonCode],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
          await client.query<ResultRow>(
            "SELECT eogp.list_guest_invitation_delivery_attempts($1::uuid,$2::uuid,$3::uuid) AS result",
            [principal.organizationId, request.params.invitationId, principal.membershipId],
          );
        },
      );
    },
  );

  const getGuestInvitationTokenHash = (request: FastifyRequest): string => {
    const token = request.headers["x-guest-invitation-token"];
    const tokenHash = hashGuestInvitationToken(token);
    if (!tokenHash) {
      throw new ApiError(401, "GUEST_INVITATION_CAPABILITY_REQUIRED", "A valid guest invitation capability is required.");
    }
    return tokenHash;
  };

  const resolveGuestInvitation = async (tokenHash: string): Promise<Record<string, unknown>> => {
    const client = await dependencies.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query<ResultRow>(
        "SELECT eogp.resolve_guest_invitation($1::text) AS result",
        [tokenHash],
      );
      await client.query("COMMIT");
      const data = result.rows[0]?.result as Record<string, unknown> | undefined;
      if (!data) throw new ApiError(404, "GUEST_INVITATION_NOT_FOUND", "The guest invitation was not found.");
      const {
        presentationSnapshotCiphertext,
        ...safeData
      } = data;
      if (typeof presentationSnapshotCiphertext !== "string"
          || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(presentationSnapshotCiphertext)) {
        throw new ApiError(500, "INVITATION_PRESENTATION_MISSING", "The invitation presentation snapshot is unavailable.");
      }
      const snapshotEnvelope = Buffer.from(presentationSnapshotCiphertext, "base64");
      if (snapshotEnvelope.toString("base64") !== presentationSnapshotCiphertext) {
        throw new ApiError(500, "INVITATION_PRESENTATION_INVALID", "The encrypted invitation presentation is invalid.");
      }
      let presentationSnapshot: unknown;
      try {
        presentationSnapshot = JSON.parse(
          decryptPrivateText(snapshotEnvelope, dependencies.privateFieldEncryptionKey),
        ) as unknown;
      } catch (error) {
        if (error instanceof ApiError) throw error;
        throw new ApiError(500, "INVITATION_PRESENTATION_INVALID", "The invitation presentation snapshot is invalid.");
      }
      if (!presentationSnapshot || typeof presentationSnapshot !== "object" || Array.isArray(presentationSnapshot)) {
        throw new ApiError(500, "INVITATION_PRESENTATION_INVALID", "The invitation presentation snapshot is invalid.");
      }
      return { ...safeData, presentationSnapshot };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve the resolution error */ }
      throw databaseError(error);
    } finally {
      client.release();
    }
  };

  const sendGuestPrivateResponse = (
    reply: FastifyReply,
    status: number,
    data: unknown,
  ) => {
    reply.header("Cache-Control", "no-store, private");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("X-Robots-Tag", "noindex, nofollow, noarchive");
    return reply.code(status).send({ data });
  };

  server.get(
    "/guest/invitation/me",
    { schema: { headers: guestInvitationCapabilityHeaders } },
    async (request, reply) => {
      const tokenHash = getGuestInvitationTokenHash(request);
      const resolved = await resolveGuestInvitation(tokenHash);
      const { organizationId: _organizationId, ...data } = resolved;
      return sendGuestPrivateResponse(reply, 200, data);
    },
  );

  server.post<{ Body: { clientContext?: string } }>(
    "/guest/invitation/resolve",
    {
      schema: {
        headers: guestInvitationResolveHeaders,
        body: guestInvitationResolveBody,
      },
    },
    async (request, reply) => {
      const idempotencyKey = request.headers["idempotency-key"];
      if (typeof idempotencyKey !== "string" || idempotencyKey.length < 8 || idempotencyKey.length > 200) {
        throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key header is required.");
      }
      const tokenHash = getGuestInvitationTokenHash(request);
      const resolved = await resolveGuestInvitation(tokenHash);
      const { organizationId: _organizationId, ...data } = resolved;
      return sendGuestPrivateResponse(reply, 200, data);
    },
  );

  server.post<{ Body: { response: "accepted" | "declined" | "tentative"; note?: string } }>(
    "/guest/invitation/me/rsvp",
    {
      schema: {
        headers: guestRsvpHeaders,
        body: guestRsvpBody,
      },
    },
    async (request, reply) => {
      const tokenHash = getGuestInvitationTokenHash(request);
      const idempotencyKey = request.headers["idempotency-key"];
      if (typeof idempotencyKey !== "string" || idempotencyKey.length < 8 || idempotencyKey.length > 200) {
        throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key header is required.");
      }
      const resolved = await resolveGuestInvitation(tokenHash);
      const organizationId = resolved.organizationId;
      if (typeof organizationId !== "string" || !new RegExp(uuidPattern).test(organizationId)) {
        throw new ApiError(500, "GUEST_INVITATION_CONTEXT_INVALID", "The guest invitation context is invalid.");
      }
      let notesCiphertext: Buffer | null = null;
      if (request.body.note?.trim()) {
        const encryptionKey = dependencies.contactEncryptionKey;
        if (!encryptionKey || encryptionKey.length !== 32) {
          throw new ApiError(503, "GUEST_RSVP_ENCRYPTION_UNAVAILABLE", "Guest RSVP note encryption is not configured.");
        }
        notesCiphertext = encryptContactValue(
          request.body.note.trim(),
          encryptionKey,
          { organizationId, contactKind: "other" },
        );
      }
      const idempotencyHash = createHash("sha256").update(idempotencyKey, "utf8").digest("hex");
      const payloadHash = requestHash(
        { response: request.body.response, note: request.body.note?.trim() ?? null },
        dependencies.contactEncryptionKey,
      );
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        const result = await client.query<ResultRow>(
          "SELECT eogp.submit_guest_invitation_rsvp($1::text,$2::text,$3::text,$4::text,$5::bytea) AS result",
          [tokenHash, idempotencyHash, payloadHash, request.body.response, notesCiphertext],
        );
        await client.query("COMMIT");
        const data = result.rows[0]?.result as Record<string, unknown> | undefined;
        if (!data) throw new ApiError(500, "GUEST_RSVP_RESULT_MISSING", "The RSVP response was not recorded.");
        return sendGuestPrivateResponse(reply, 201, data);
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the RSVP error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.get(
    "/guest/invitation/me/rsvp-history",
    { schema: { headers: guestInvitationCapabilityHeaders } },
    async (request, reply) => {
      const tokenHash = getGuestInvitationTokenHash(request);
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_guest_invitation_rsvp_history($1::text) AS result",
          [tokenHash],
        );
        await client.query("COMMIT");
        const data = result.rows[0]?.result;
        if (!Array.isArray(data)) throw new ApiError(500, "GUEST_RSVP_HISTORY_MISSING", "The RSVP history could not be loaded.");
        return sendGuestPrivateResponse(reply, 200, data);
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the history error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{ Params: { revisionId: string }; Body: BookingOfferCreateBody }>(
    "/booking-draft-revisions/:revisionId/offers",
    {
      schema: {
        params: bookingOfferRevisionParams,
        headers: idempotencyHeaders,
        body: bookingOfferCreateBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const body = request.body;
      return withCommand(
        request, reply, "createBookingOffer",
        { revisionId: request.params.revisionId, body },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.save_booking_offer_revision($1::uuid,$2::uuid,$3::uuid,NULL::uuid,$4::uuid,$5::uuid,$6::uuid,$7::text,$8::text,$9::timestamptz,$10::jsonb,$11::jsonb,$12::numeric,$13::text,false) AS result",
            [
              principal.organizationId, request.params.revisionId, principal.membershipId,
              body.priceListRevisionId, body.cancellationPolicyRevisionId, body.approvalPolicyRevisionId,
              body.currency, body.taxBasis, body.validUntil, JSON.stringify(body.lineItems),
              JSON.stringify(body.adjustments ?? []), body.taxAmount, body.internalReason ?? null,
            ],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.post<{ Params: { offerId: string }; Body: BookingOfferSuccessorBody }>(
    "/booking-offers/:offerId/revisions",
    {
      schema: {
        params: bookingOfferParams,
        headers: idempotencyHeaders,
        body: bookingOfferSuccessorBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const body = request.body;
      return withCommand(
        request, reply, "createBookingOfferSuccessorRevision",
        { offerId: request.params.offerId, body },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.save_booking_offer_revision($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::text,$9::text,$10::timestamptz,$11::jsonb,$12::jsonb,$13::numeric,$14::text,$15::boolean) AS result",
            [
              principal.organizationId, body.draftRevisionId, principal.membershipId, request.params.offerId,
              body.priceListRevisionId, body.cancellationPolicyRevisionId, body.approvalPolicyRevisionId,
              body.currency, body.taxBasis, body.validUntil, JSON.stringify(body.lineItems),
              JSON.stringify(body.adjustments ?? []), body.taxAmount, body.internalReason ?? null,
              body.supersedeCurrentOffer ?? false,
            ],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.get<{ Params: { offerId: string } }>(
    "/booking-offers/:offerId",
    { schema: { params: bookingOfferParams } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_booking_offer($1::uuid,$2::uuid,$3::uuid) AS result",
          [principal.organizationId, request.params.offerId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? null });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.get<{
    Params: { offerId: string };
    Querystring: { status?: string; limit?: number; offset?: number };
  }>(
    "/booking-offers/:offerId/email-deliveries",
    { schema: { params: bookingOfferParams, querystring: bookingOfferEmailDeliveryQuery } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const limit = request.query.limit ?? 25;
      const offset = request.query.offset ?? 0;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.list_booking_offer_email_deliveries($1::uuid,$2::uuid,$3::uuid,$4::text,$5::integer,$6::integer) AS result",
          [principal.organizationId,request.params.offerId,principal.membershipId,request.query.status ?? null,limit,offset],
        );
        await client.query("COMMIT");
        const projection = result.rows[0]?.result as {
          items?: unknown[];
          page?: { total?: number };
          counts?: Record<string,number>;
        } | undefined;
        return reply.code(200).send({
          data: projection?.items ?? [],
          meta: { limit,offset,totalCount: projection?.page?.total ?? 0,counts: projection?.counts ?? {} },
        });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{
    Params: { deliveryId: string };
    Body: { resolution: string; reason: string; providerMessageReference?: string };
  }>(
    "/booking-offer-email-deliveries/:deliveryId/reconcile",
    {
      schema: {
        params: { type: "object", required: ["deliveryId"], properties: { deliveryId: { type: "string", pattern: uuidPattern } }, additionalProperties: false },
        headers: idempotencyHeaders,
        body: bookingOfferEmailReconciliationBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(request,reply,"reconcileBookingOfferEmailDelivery",
        { deliveryId:request.params.deliveryId,resolution:request.body.resolution,reason:request.body.reason,
          providerMessageReference:request.body.providerMessageReference ?? null },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.reconcile_booking_offer_email_delivery($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text) AS result",
            [principal.organizationId,request.params.deliveryId,principal.membershipId,
              request.body.resolution,request.body.reason,request.body.providerMessageReference ?? null],
          );
          return result.rows[0]?.result as Record<string,unknown>;
        }, async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.post<{
    Params: { deliveryId: string };
    Body: { reason: string };
  }>(
    "/booking-offer-email-deliveries/:deliveryId/retry",
    {
      schema: {
        params: { type: "object", required: ["deliveryId"], properties: { deliveryId: { type: "string", pattern: uuidPattern } }, additionalProperties: false },
        headers: idempotencyHeaders,
        body: bookingOfferEmailRetryBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(request,reply,"retryBookingOfferEmailDelivery",
        { deliveryId:request.params.deliveryId,reason:request.body.reason },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.retry_booking_offer_email_delivery($1::uuid,$2::uuid,$3::uuid,$4::text) AS result",
            [principal.organizationId,request.params.deliveryId,principal.membershipId,request.body.reason],
          );
          return result.rows[0]?.result as Record<string,unknown>;
        }, async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.post<{ Params: { offerId: string }; Body: Record<string, never> }>(
    "/booking-offers/:offerId/issue",
    {
      schema: {
        params: bookingOfferParams,
        headers: idempotencyHeaders,
        body: bookingOfferIssueBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const capabilityKey = dependencies.bookingCapabilityKey;
      if (!capabilityKey || capabilityKey.length !== 32) {
        throw new ApiError(503, "BOOKING_CAPABILITY_KEY_UNAVAILABLE", "Customer offer capability issuance is not configured.");
      }
      const idempotencyKey = request.headers["idempotency-key"];
      if (typeof idempotencyKey !== "string") {
        throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key header is required.");
      }
      // Deterministic, domain-separated derivation means retries can return the
      // same raw capability without persisting it in the idempotency response.
      const acceptanceToken = createHmac("sha256", capabilityKey)
        .update(JSON.stringify({
          purpose: "eventor:booking-offer-capability:v1",
          organizationId: principal.organizationId,
          membershipId: principal.membershipId,
          offerId: request.params.offerId,
          idempotencyKey,
        }), "utf8")
        .digest("base64url");
      const tokenHash = createHash("sha256").update(acceptanceToken, "utf8").digest("hex");
      const command = await runIdempotentCommand(
        dependencies, principal, "issueBookingOffer", idempotencyKey,
        { offerId: request.params.offerId },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.issue_booking_offer($1::uuid,$2::uuid,$3::uuid,$4::text) AS result",
            [principal.organizationId, request.params.offerId, principal.membershipId, tokenHash],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
          await authorizeBookingCommercialReplay(client, principal, "booking.manage");
        },
      );
      const data = command.body.data as Record<string, unknown>;
      return reply.code(command.status).send({ data: { ...data, acceptanceToken } });
    },
  );

  server.post<{ Params: { offerId: string }; Body: BookingOfferEmailBody }>(
    "/booking-offers/:offerId/email",
    {
      schema: {
        params: bookingOfferParams,
        headers: idempotencyHeaders,
        body: bookingOfferEmailBody,
      },
    },
    async (request, reply) => {
      const encryptionKey = dependencies.contactEncryptionKey;
      if (!encryptionKey || encryptionKey.length !== 32) {
        throw new ApiError(503, "BOOKING_OFFER_DECISION_ENCRYPTION_UNAVAILABLE", "Customer capability encryption is not configured.");
      }
      const token = request.body.acceptanceToken;
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
        throw new ApiError(422, "BOOKING_ACTION_CAPABILITY_INVALID", "A valid customer offer capability is required.");
      }
      const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
      const encryptedToken = encryptContactValue(token, encryptionKey, {
        organizationId: request.staffPrincipal!.organizationId,
        contactKind: "other",
      });
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "queueBookingOfferEmailDelivery",
        { offerId: request.params.offerId, capabilityTokenSha256: tokenHash },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.queue_booking_offer_email_delivery($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::bytea) AS result",
            [
              principal.organizationId, request.params.offerId, principal.membershipId,
              createHash("sha256").update(String(request.headers["idempotency-key"]), "utf8").digest("hex"),
              tokenHash, encryptedToken,
            ],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
      await authorizeBookingCommercialReplay(client, principal, "booking.manage");
    });
    },
  );

  server.post<{
    Params: { inquiryId: string };
  }>(
    "/booking-inquiries/:inquiryId/create-draft",
    {
      schema: {
        params: inquiryParams,
        headers: idempotencyHeaders,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "createBookingDraftFromInquiry",
        { inquiryId: request.params.inquiryId },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.convert_booking_inquiry_to_draft($1::uuid,$2::uuid,$3::uuid) AS result",
            [principal.organizationId, request.params.inquiryId, principal.membershipId],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
          await authorizeBookingInquiryReplay(client, principal, request.params.inquiryId, "canConvert");
        },
      );
    },
  );

  server.get<{ Params: { inquiryId: string } }>(
    "/booking-inquiries/:inquiryId",
    { schema: { params: inquiryParams } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_booking_inquiry($1::uuid,$2::uuid,$3::uuid) AS result",
          [principal.organizationId, request.params.inquiryId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({
          data: decryptInquiryDetail(result.rows[0]?.result, dependencies.contactEncryptionKey, principal.organizationId),
        });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{
    Params: { inquiryId: string };
    Body: { assignedToMembershipId: string | null };
  }>(
    "/booking-inquiries/:inquiryId/assignment",
    {
      schema: {
        params: inquiryParams,
        headers: idempotencyHeaders,
        body: inquiryAssignmentBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "assignBookingInquiry",
        { inquiryId: request.params.inquiryId, assignedToMembershipId: request.body.assignedToMembershipId },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.assign_booking_inquiry($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",
            [principal.organizationId, request.params.inquiryId, principal.membershipId, request.body.assignedToMembershipId],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
          await authorizeBookingInquiryReplay(client, principal, request.params.inquiryId, "canAssign");
        },
      );
    },
  );

  server.post<{
    Params: { inquiryId: string };
    Body: { status: string; reason: string };
  }>(
    "/booking-inquiries/:inquiryId/status",
    {
      schema: {
        params: inquiryParams,
        headers: idempotencyHeaders,
        body: inquiryStatusBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "changeBookingInquiryStatus",
        { inquiryId: request.params.inquiryId, status: request.body.status, reason: request.body.reason },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.change_booking_inquiry_status($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text) AS result",
            [principal.organizationId, request.params.inquiryId, principal.membershipId, request.body.status, request.body.reason],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
          await authorizeBookingInquiryReplay(client, principal, request.params.inquiryId, "canManage");
        },
      );
    },
  );

  server.post<{
    Params: { inquiryId: string };
    Body: { annotation: string };
  }>(
    "/booking-inquiries/:inquiryId/annotations",
    {
      schema: {
        params: inquiryParams,
        headers: idempotencyHeaders,
        body: inquiryAnnotationBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(
        request, reply, "addBookingInquiryAnnotation",
        { inquiryId: request.params.inquiryId, annotation: request.body.annotation },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.add_booking_inquiry_annotation($1::uuid,$2::uuid,$3::uuid,$4::text) AS result",
            [principal.organizationId, request.params.inquiryId, principal.membershipId, request.body.annotation],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        },
        async (client) => {
          await authorizeBookingInquiryReplay(client, principal, request.params.inquiryId, "canAnnotate");
        },
      );
    },
  );

  server.get<{
    Querystring: { status?: string; limit?: number; offset?: number };
  }>(
    "/event-notification-campaigns",
    { schema: { querystring: campaignListQuery } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const limit = request.query.limit ?? 25;
      const offset = request.query.offset ?? 0;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.list_event_notification_campaigns($1::uuid,$2::uuid,$3::text,$4::integer,$5::integer) AS result",
          [principal.organizationId, principal.membershipId, request.query.status ?? null, limit, offset],
        );
        await client.query("COMMIT");
        const projection = result.rows[0]?.result as {
          items?: unknown[];
          page?: { total?: number };
        } | undefined;
        return reply.code(200).send({
          data: projection?.items ?? [],
          meta: { limit, offset, totalCount: projection?.page?.total ?? 0 },
        });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.get<{ Params: { campaignId: string } }>(
    "/event-notification-campaigns/:campaignId",
    { schema: { params: campaignParams } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_event_notification_campaign_progress($1::uuid,$2::uuid,$3::uuid) AS result",
          [principal.organizationId, request.params.campaignId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? null });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.get<{
    Params: { campaignId: string };
    Querystring: { status?: string; limit?: number; offset?: number };
  }>(
    "/event-notification-campaigns/:campaignId/deliveries",
    { schema: { params: campaignParams, querystring: campaignDeliveryQuery } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const limit = request.query.limit ?? 50;
      const offset = request.query.offset ?? 0;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.list_event_notification_campaign_deliveries($1::uuid,$2::uuid,$3::uuid,$4::text,$5::integer,$6::integer) AS result",
          [principal.organizationId, request.params.campaignId, principal.membershipId, request.query.status ?? null, limit, offset],
        );
        await client.query("COMMIT");
        const projection = result.rows[0]?.result as {
          items?: unknown[];
          page?: { total?: number };
          counts?: Record<string, number>;
        } | undefined;
        return reply.code(200).send({
          data: projection?.items ?? [],
          meta: { limit, offset, totalCount: projection?.page?.total ?? 0, counts: projection?.counts ?? {} },
        });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{
    Params: { attemptId: string };
    Body: { resolution: string; reason: string };
  }>(
    "/notification-delivery-attempts/:attemptId/reconcile",
    {
      schema: {
        params: { type: "object", required: ["attemptId"], properties: { attemptId: { type: "string", pattern: uuidPattern } }, additionalProperties: false },
        headers: idempotencyHeaders,
        body: deliveryReconciliationBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(request, reply, "reconcileNotificationDeliveryAttempt",
        { attemptId: request.params.attemptId, resolution: request.body.resolution, reason: request.body.reason },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.reconcile_notification_delivery_attempt($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text) AS result",
            [principal.organizationId, request.params.attemptId, principal.membershipId, request.body.resolution, request.body.reason],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        }, async (client) => {
          await authorizeNotificationDeliveryReplay(client, principal, request.params.attemptId, false);
        });
    },
  );

  server.post<{
    Params: { attemptId: string };
    Body: { reason: string };
  }>(
    "/notification-delivery-attempts/:attemptId/retry",
    {
      schema: {
        params: { type: "object", required: ["attemptId"], properties: { attemptId: { type: "string", pattern: uuidPattern } }, additionalProperties: false },
        headers: idempotencyHeaders,
        body: deliveryRetryBody,
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(request, reply, "retryFailedNotificationDeliveryAttempt",
        { attemptId: request.params.attemptId, reason: request.body.reason },
        async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.retry_failed_notification_delivery_attempt($1::uuid,$2::uuid,$3::uuid,$4::text) AS result",
            [principal.organizationId, request.params.attemptId, principal.membershipId, request.body.reason],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        }, async (client) => {
          await authorizeNotificationDeliveryReplay(client, principal, request.params.attemptId, true);
        });
    },
  );

  server.get<{ Params: { campaignId: string } }>(
    "/event-notification-campaigns/:campaignId/review",
    { schema: { params: campaignParams } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await client.query<ResultRow>(
          "SELECT eogp.get_event_notification_campaign_review($1::uuid,$2::uuid,$3::uuid) AS result",
          [principal.organizationId, request.params.campaignId, principal.membershipId],
        );
        await client.query("COMMIT");
        return reply.code(200).send({ data: result.rows[0]?.result ?? null });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the read error */ }
        throw databaseError(error);
      } finally {
        client.release();
      }
    },
  );

  server.post<{ Params: { campaignId: string }; Body: Record<string, never> }>(
    "/event-notification-campaigns/:campaignId/confirm",
    {
      schema: {
        params: campaignParams,
        headers: idempotencyHeaders,
        body: { type: "object", properties: {}, additionalProperties: false },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(request, reply, "confirmEventNotificationCampaign",
        { campaignId: request.params.campaignId }, async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.confirm_event_notification_campaign($1::uuid,$2::uuid,$3::uuid) AS result",
            [principal.organizationId, request.params.campaignId, principal.membershipId],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        }, async (client) => {
          await authorizeNotificationCampaignSendReplay(client, principal, request.params.campaignId);
        });
    },
  );

  server.post<{ Params: { bookingId: string }; Body: ReservationReleaseBody }>(
    "/bookings/:bookingId/reservations/release",
    {
      schema: {
        params: bookingParams, headers: idempotencyHeaders,
        body: {
          type: "object", required: ["reservationIds", "reason"],
          properties: {
            reservationIds: { type: "array", minItems: 1, uniqueItems: true, items: { type: "string", pattern: uuidPattern } },
            reason: { type: "string", minLength: 3, maxLength: 1000 },
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const body = request.body;
      const principal = request.staffPrincipal!;
      return withCommand(request, reply, "releaseBookingReservations", { bookingId: request.params.bookingId, body }, async (client) => {
        const result = await client.query<ResultRow>(
          "SELECT eogp.release_booking_reservations($1::uuid,$2::uuid,$3::uuid[],$4::uuid,$5::text) AS released_count",
          [principal.organizationId, request.params.bookingId, body.reservationIds, principal.membershipId, body.reason],
        );
        return {
          bookingId: request.params.bookingId,
          releasedCount: Number(result.rows[0]?.released_count ?? 0),
          reservationIds: body.reservationIds,
        };
      }, async (client) => {
        await authorizeBookingReservationReleaseReplay(client, principal, request.params.bookingId);
      });
    },
  );

  for(const [path,query] of [
    ["change-requests","SELECT eogp.list_event_change_requests($1::uuid,$3::uuid,$2::uuid,$4::integer) AS result"],
    ["change-decisions","SELECT eogp.list_event_change_decisions($1::uuid,$3::uuid,$2::uuid,$4::integer) AS result"],
  ] as const){
    server.get<{Params:{eventId:string};Querystring:{offset?:number}}>(`/events/:eventId/${path}`,{
      schema:{params:eventParams,querystring:{type:"object",additionalProperties:false,properties:{offset:{type:"integer",minimum:0,maximum:100000}}}},
    },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),query,[request.params.eventId,request.query.offset??0]));
  }

  const scopedEventChangeParams={type:"object",additionalProperties:false,required:["eventId","requestId"],properties:{eventId:{type:"string",pattern:uuidPattern},requestId:{type:"string",pattern:uuidPattern}}} as const;
  const eventChangeKindQuery={type:"object",additionalProperties:false,required:["changeKind"],properties:{changeKind:{type:"string",enum:["cancel","postpone","reschedule"]}}} as const;
  const decryptEventChangeText=(value:unknown):string|null=>{
    if(value===null)return null;
    if(typeof value!=="string"||!value.match(/^[0-9a-f]+$/)||value.length%2!==0)throw new ApiError(500,"EVENT_CHANGE_EXPLANATION_INVALID","The stored explanation could not be read.");
    if(dependencies.privateFieldEncryptionKey?.length!==32)throw new ApiError(503,"PRIVATE_FIELD_ENCRYPTION_UNAVAILABLE","Private explanations are currently unavailable.");
    try{return decryptPrivateText(Buffer.from(value,"hex"),dependencies.privateFieldEncryptionKey);}catch{throw new ApiError(500,"EVENT_CHANGE_EXPLANATION_INVALID","The stored explanation could not be read.");}
  };
  for(const [path,query] of [
    ["internal-reason","SELECT eogp.read_event_change_private_reason($1::uuid,$3::uuid,$2::uuid,$4::uuid,$5::text) AS result"],
    ["withdrawal","SELECT eogp.read_event_change_withdrawal($1::uuid,$3::uuid,$2::uuid,$4::uuid,$5::text) AS result"],
    ["execution-review","SELECT eogp.read_event_change_execution_review($1::uuid,$3::uuid,$2::uuid,$4::uuid,$5::text) AS result"],
  ] as const){
    server.get<{Params:{eventId:string;requestId:string};Querystring:{changeKind:"cancel"|"postpone"|"reschedule"}}>(`/events/:eventId/change-requests/:requestId/${path}`,{
      schema:{params:scopedEventChangeParams,querystring:eventChangeKindQuery},
    },(request,reply)=>withRegistryRead(reply,registryPrincipal(request),query,[request.params.eventId,request.params.requestId,request.query.changeKind],value=>{
      if(path==="execution-review")return value;
      if(!value||typeof value!=="object"||Array.isArray(value))throw new ApiError(500,"EVENT_CHANGE_EXPLANATION_INVALID","The stored explanation could not be read.");
      const record=value as Record<string,unknown>;
      if(path==="internal-reason")return{changeRequestId:record.changeRequestId,internalReason:decryptEventChangeText(record.internalReasonCiphertextHex)};
      const reason=decryptEventChangeText(record.reasonCiphertextHex);
      if(reason===null)throw new ApiError(500,"EVENT_CHANGE_EXPLANATION_INVALID","The stored explanation could not be read.");
      return{withdrawalId:record.withdrawalId,changeRequestId:record.changeRequestId,previousStatus:record.previousStatus,withdrawnAt:record.withdrawnAt,recordedByDisplayName:record.recordedByDisplayName,reason};
    }));
  }
  type EventChangeWithdrawalBody=JsonRequestBody<"/events/{eventId}/change-requests/{requestId}/withdraw","post">;
  server.post<{Params:{eventId:string;requestId:string};Body:EventChangeWithdrawalBody}>("/events/:eventId/change-requests/:requestId/withdraw",{
    schema:{params:scopedEventChangeParams,headers:idempotencyHeaders,body:{type:"object",additionalProperties:false,required:["changeKind","expectedStatus","reason"],properties:{changeKind:{type:"string",enum:["cancel","postpone","reschedule"]},expectedStatus:{type:"string",enum:["submitted","under_review","approved"]},reason:{type:"string",minLength:3,maxLength:2000}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request);const reason=request.body.reason.trim();
    if(reason.length<3)throw new ApiError(422,"REASON_REQUIRED","Enter a withdrawal explanation.");
    const input={eventId:request.params.eventId.toLowerCase(),requestId:request.params.requestId.toLowerCase(),body:{...request.body,reason}};
    const scope=[principal.organizationId,input.eventId,principal.membershipId,input.requestId,input.body.changeKind];
    const authorize=async(client:PoolClient)=>{await client.query("SELECT eogp.assert_event_change_private_permission($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,true)",scope);};
    return withCommand(request,reply.header("cache-control","no-store, private"),"event.change_request.withdraw",input,async client=>{
      await authorize(client);const cipher=encryptPrivateText(reason,dependencies.privateFieldEncryptionKey);
      const result=await client.query<ResultRow>("SELECT eogp.withdraw_event_change_request($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::bytea) AS result",[...scope,input.body.expectedStatus,cipher]);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },authorize,201);
  });
  type ReviewedEventExecutionBody=JsonRequestBody<"/events/{eventId}/change-requests/{requestId}/execute-reviewed","post">;
  server.post<{Params:{eventId:string;requestId:string};Body:ReviewedEventExecutionBody}>("/events/:eventId/change-requests/:requestId/execute-reviewed",{
    schema:{params:scopedEventChangeParams,headers:idempotencyHeaders,body:{type:"object",additionalProperties:false,required:["changeKind","expectedEventRevision","reviewFingerprint","prepareNotifications"],properties:{changeKind:{type:"string",enum:["cancel","postpone","reschedule"]},expectedEventRevision:{type:"integer",minimum:1,maximum:2147483646},reviewFingerprint:{type:"string",pattern:"^[0-9a-f]{64}$"},prepareNotifications:{type:"boolean"}}}},
  },(request,reply)=>{
    const principal=registryPrincipal(request);const input={eventId:request.params.eventId.toLowerCase(),requestId:request.params.requestId.toLowerCase(),body:request.body};
    const scope=[principal.organizationId,input.eventId,principal.membershipId,input.requestId,input.body.changeKind];
    return withCommand(request,reply.header("cache-control","no-store, private"),"event.change_request.execute_reviewed",input,async client=>{
      const result=await client.query<ResultRow>("SELECT eogp.execute_reviewed_event_change($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::integer,$7::text,$8::boolean) AS result",[...scope,input.body.expectedEventRevision,input.body.reviewFingerprint,input.body.prepareNotifications]);
      return (result.rows[0]?.result??{}) as Record<string,unknown>;
    },async client=>{await client.query("SELECT eogp.assert_event_change_execution_review_permission($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,true)",scope);},201);
  });

  server.post<{ Params: { eventId: string }; Body: EventChangeBody }>(
    "/events/:eventId/change-requests",
    { schema: { params: eventParams, headers: idempotencyHeaders, body: eventChangeBody } },
    async (request, reply) => {
      const body = request.body;
      if (body.changeKind === "reschedule" && !body.replacementSchedule) {
        throw new ApiError(422, "REPLACEMENT_SCHEDULE_REQUIRED", "A reschedule requires a replacement schedule.");
      }
      if (body.changeKind !== "postpone" && body.changeKind !== "reschedule" && body.replacementSchedule) {
        throw new ApiError(422, "UNEXPECTED_REPLACEMENT_SCHEDULE", "A replacement schedule is accepted only for postponement or rescheduling.");
      }
      const encryptedReason = body.reasonInternal
        ? encryptPrivateText(body.reasonInternal, dependencies.privateFieldEncryptionKey) : null;
      const principal = request.staffPrincipal!;
      return withCommand(request, reply, "createEventChangeRequest", { eventId: request.params.eventId, body }, async (client) => {
        const result = await client.query<ResultRow>(
          "SELECT eogp.submit_event_change_request($1::uuid,$2::uuid,$3::uuid,$4::text,$5::integer,$6::text,$7::bytea,$8::text,$9::jsonb) AS result",
          [
            principal.organizationId, request.params.eventId, principal.membershipId,
            body.changeKind, body.expectedEventRevision, body.reasonCode, encryptedReason,
            body.publicMessage ?? null, body.replacementSchedule ? JSON.stringify(body.replacementSchedule) : null,
          ],
        );
        return result.rows[0]?.result as Record<string, unknown>;
      }, async (client) => {
        const permissionCode = body.changeKind === "cancel"
          ? "event.cancellation.initiate" : "event.postponement.manage";
        await authorizeEventCommandReplay(client, principal, request.params.eventId, permissionCode);
      });
    },
  );

  server.post<{ Params: { requestId: string }; Body: EventChangeDecisionBody }>(
    "/event-change-requests/:requestId/approve",
    { schema: { params: requestParams, headers: idempotencyHeaders, body: reasonBody } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(request, reply, "approveEventChangeRequest", { requestId: request.params.requestId, body: request.body }, async (client) => {
        const result = await client.query<ResultRow>(
          "SELECT eogp.decide_event_change_request($1::uuid,$2::uuid,$3::uuid,'approved',$4::text) AS result",
          [principal.organizationId, request.params.requestId, principal.membershipId, request.body.reason],
        );
        return result.rows[0]?.result as Record<string, unknown>;
      }, async (client) => {
        await authorizeEventChangeRequestReplay(client, principal, request.params.requestId, "approve");
      });
    },
  );

  server.post<{ Params: { requestId: string }; Body: EventChangeDecisionBody }>(
    "/event-change-requests/:requestId/reject",
    { schema: { params: requestParams, headers: idempotencyHeaders, body: reasonBody } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(request, reply, "rejectEventChangeRequest", { requestId: request.params.requestId, body: request.body }, async (client) => {
        const result = await client.query<ResultRow>(
          "SELECT eogp.decide_event_change_request($1::uuid,$2::uuid,$3::uuid,'rejected',$4::text) AS result",
          [principal.organizationId, request.params.requestId, principal.membershipId, request.body.reason],
        );
        return result.rows[0]?.result as Record<string, unknown>;
      }, async (client) => {
        await authorizeEventChangeRequestReplay(client, principal, request.params.requestId, "approve");
      });
    },
  );

  server.post<{ Params: { requestId: string }; Body: EventChangeExecutionBody }>(
    "/event-change-requests/:requestId/execute",
    { schema: { params: requestParams, headers: idempotencyHeaders, body: eventExecutionBody } },
    async (request, reply) => {
      const body = request.body;
      const audience = body.campaignAudience;
      const customIds = body.customParticipationIds ?? [];
      if (audience === "custom" && customIds.length === 0) {
        throw new ApiError(422, "CUSTOM_AUDIENCE_REQUIRED", "Select at least one participant for a custom audience.");
      }
      if (audience !== "custom" && customIds.length > 0) {
        throw new ApiError(422, "CUSTOM_AUDIENCE_NOT_ALLOWED", "Participant IDs require the custom audience kind.");
      }
      const principal = request.staffPrincipal!;
      return withCommand(request, reply, "executeEventChangeRequest", { requestId: request.params.requestId, body }, async (client) => {
        const result = await client.query<ResultRow>(
          "SELECT eogp.execute_event_change_request($1::uuid,$2::uuid,$3::uuid,$4::integer,$5::text,$6::boolean,$7::uuid[]) AS result",
          [
            principal.organizationId, request.params.requestId, principal.membershipId,
            body.expectedEventRevision, audience ?? null, body.sendNotifications ?? true, customIds,
          ],
        );
        return result.rows[0]?.result as Record<string, unknown>;
      }, async (client) => {
        await authorizeEventChangeRequestReplay(client, principal, request.params.requestId, "execute");
      });
    },
  );


  server.post<{ Body: EmailDeliveryTestBody }>(
    "/organization/delivery/email/test",
    { schema: { headers: idempotencyHeaders, body: emailDeliveryTestBody } },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      const key = request.headers["idempotency-key"];
      if (typeof key !== "string" || key.length < 8 || key.length > 200) {
        throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "A valid Idempotency-Key header is required.");
      }
      const idempotencyHash = createHash("sha256").update(key, "utf8").digest("hex");
      const recipientHash = createHash("sha256")
        .update(request.body.recipient.trim().toLowerCase(), "utf8").digest("hex");

      const beginClient = await dependencies.pool.connect();
      let begin: Record<string, unknown>;
      try {
        await beginClient.query("BEGIN");
        await beginClient.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await beginClient.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await beginClient.query<ResultRow>(
          "SELECT eogp.begin_organization_email_delivery_test($1::uuid,$2::uuid,$3::text,$4::text) AS result",
          [principal.organizationId, principal.membershipId, idempotencyHash, recipientHash],
        );
        begin = result.rows[0]?.result as Record<string, unknown>;
        await beginClient.query("COMMIT");
      } catch (error) {
        try { await beginClient.query("ROLLBACK"); } catch { /* preserve original error */ }
        throw databaseError(error);
      } finally {
        beginClient.release();
      }

      if (begin.created !== true) {
        const status = begin.status === "succeeded" ? 200 : begin.status === "failed" ? 502 : 202;
        return reply.code(status).send({
          data: {
            requestId: begin.requestId,
            status: begin.status,
            deliveryEnabled: false,
            replayed: true,
          },
        });
      }

      const encryptionKey = dependencies.deliveryCredentialsEncryptionKey;
      if (!encryptionKey || encryptionKey.length !== 32) {
        throw new ApiError(503, "DELIVERY_CREDENTIAL_ENCRYPTION_UNAVAILABLE", "Delivery credential encryption is not configured.");
      }

      let succeeded = false;
      let failureCode = "SMTP_UNKNOWN";
      let messageId: string | null = null;
      try {
        const settings = begin.settings as SmtpSettings;
        const encoded = begin.credentialsCiphertextBase64;
        const credentials = typeof encoded === "string"
          ? decryptDeliveryCredentials(Buffer.from(encoded, "base64"), encryptionKey, {
              organizationId: principal.organizationId,
              channel: "email",
            })
          : null;
        const sent = await sendSmtpTestMessage(
          settings,
          credentials,
          request.body.recipient.trim(),
          dependencies.smtpTransportFactory,
        );
        succeeded = true;
        messageId = sent.messageId;
      } catch (error) {
        failureCode = classifySmtpFailure(error).code;
        request.log.warn({ failureCode }, "Organization SMTP test failed");
      }

      const finishClient = await dependencies.pool.connect();
      let finish: Record<string, unknown>;
      try {
        await finishClient.query("BEGIN");
        await finishClient.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

        await finishClient.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
        const result = await finishClient.query<ResultRow>(
          "SELECT eogp.complete_organization_email_delivery_test($1::uuid,$2::uuid,$3::uuid,$4::boolean,$5::text) AS result",
          [principal.organizationId, principal.membershipId, begin.requestId, succeeded, succeeded ? null : failureCode],
        );
        finish = result.rows[0]?.result as Record<string, unknown>;
        await finishClient.query("COMMIT");
      } catch (error) {
        try { await finishClient.query("ROLLBACK"); } catch { /* preserve original error */ }
        throw databaseError(error);
      } finally {
        finishClient.release();
      }

      if (!succeeded) {
        return reply.code(502).send({
          data: { requestId: begin.requestId, status: "failed", failureCode, deliveryEnabled: false },
        });
      }
      return reply.code(200).send({
        data: { ...finish, messageId, testRecipient: request.body.recipient.trim() },
      });
    },
  );

  server.post<{ Params: { campaignId: string }; Body: Record<string, never> }>(
    "/event-notification-campaigns/:campaignId/cancel",
    {
      schema: {
        params: campaignParams,
        headers: idempotencyHeaders,
        body: { type: "object", properties: {}, additionalProperties: false },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(request, reply, "cancelQueuedEventNotificationCampaign",
        { campaignId: request.params.campaignId }, async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.cancel_queued_event_notification_campaign($1::uuid,$2::uuid,$3::uuid) AS result",
            [principal.organizationId, request.params.campaignId, principal.membershipId],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        }, async (client) => {
          await authorizeNotificationCampaignSendReplay(client, principal, request.params.campaignId);
        });
    },
  );

  server.post<{ Params: { campaignId: string }; Body: Record<string, never> }>(
    "/event-notification-campaigns/:campaignId/queue",
    {
      schema: {
        params: campaignParams,
        headers: idempotencyHeaders,
        body: { type: "object", properties: {}, additionalProperties: false },
      },
    },
    async (request, reply) => {
      const principal = request.staffPrincipal!;
      return withCommand(request, reply, "queueEventNotificationCampaign",
        { campaignId: request.params.campaignId }, async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.queue_event_notification_campaign($1::uuid,$2::uuid,$3::uuid) AS result",
            [principal.organizationId, request.params.campaignId, principal.membershipId],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        }, async (client) => {
          await authorizeNotificationCampaignSendReplay(client, principal, request.params.campaignId);
        });
    },
  );

  server.get("/organization/delivery/email/configuration", async (request, reply) => {
    const principal = request.staffPrincipal!;
    const client = await dependencies.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

      await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
      const result = await client.query<ResultRow>(
        "SELECT eogp.get_organization_email_delivery_config($1::uuid,$2::uuid) AS result",
        [principal.organizationId, principal.membershipId],
      );
      await client.query("COMMIT");
      return reply.code(200).send({ data: result.rows[0]?.result ?? null });
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve the query error */ }
      throw databaseError(error);
    } finally {
      client.release();
    }
  });

  server.post<{ Body: EmailDeliveryConfigBody }>(
    "/organization/delivery/email/configuration",
    { schema: { headers: idempotencyHeaders, body: emailDeliveryConfigBody } },
    async (request, reply) => {
      const body = request.body;
      if (body.credentials && body.authMode !== "password") {
        throw new ApiError(422, "SMTP_CREDENTIALS_NOT_ALLOWED", "Credentials can be supplied only with password authentication.");
      }
      if (body.clearCredentials && body.credentials) {
        throw new ApiError(422, "SMTP_CREDENTIALS_CONFLICT", "Credentials cannot be replaced and cleared together.");
      }
      let encryptedCredentials: Buffer | null = null;
      if (body.credentials) {
        const key = dependencies.deliveryCredentialsEncryptionKey;
        if (!key || key.length !== 32) {
          throw new ApiError(503, "DELIVERY_CREDENTIAL_ENCRYPTION_UNAVAILABLE", "Delivery credential encryption is not configured.");
        }
        encryptedCredentials = encryptDeliveryCredentials(
          body.credentials,
          key,
          { organizationId: request.staffPrincipal!.organizationId, channel: "email" },
        );
      }
      const clearCredentials = body.clearCredentials ?? body.authMode === "none";
      const principal = request.staffPrincipal!;
      return withCommand(
        request,
        reply,
        "configureOrganizationEmailDelivery",
        body,
        async (client) => {
          const settings = {
            host: body.host,
            port: body.port,
            transportSecurity: body.transportSecurity,
            authMode: body.authMode,
            senderEmail: body.senderEmail,
            senderName: body.senderName ?? "",
            replyTo: body.replyTo ?? "",
            connectionTimeoutMs: body.connectionTimeoutMs ?? 15000,
          };
          const result = await client.query<ResultRow>(
            "SELECT eogp.set_organization_email_delivery_config($1::uuid,$2::uuid,$3::jsonb,$4::bytea,$5::boolean,$6::boolean) AS result",
            [
              principal.organizationId,
              principal.membershipId,
              JSON.stringify(settings),
              encryptedCredentials,
              Boolean(body.credentials),
              clearCredentials,
            ],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        }, async (client) => {
          await authorizeOrganizationDeliveryManageReplay(client, principal);
        },
      );
    },
  );

  server.get("/organization/delivery/email/resend-webhook", async (request, reply) => {
    const principal = request.staffPrincipal!;
    const client = await dependencies.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.organization_id',$1,true)", [principal.organizationId]);

      await client.query("SELECT set_config('app.actor_membership_id',$1,true)", [principal.membershipId]);
      const result = await client.query<ResultRow>(
        "SELECT eogp.get_organization_resend_webhook_configuration($1::uuid,$2::uuid) AS result",
        [principal.organizationId, principal.membershipId],
      );
      await client.query("COMMIT");
      const data = result.rows[0]?.result as Record<string, unknown> | undefined;
      const endpointId = typeof data?.endpointId === "string" ? data.endpointId : null;
      return reply.code(200).send({
        data: {
          endpointId,
          configured: data?.configured === true,
          callbackUrl: endpointId && dependencies.publicApiBaseUrl
            ? `${dependencies.publicApiBaseUrl}/webhooks/resend/${endpointId}`
            : null,
          updatedAt: data?.updatedAt ?? null,
        },
      });
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve the original error */ }
      throw databaseError(error);
    } finally {
      client.release();
    }
  });

  server.post<{ Body: Record<string, never> }>(
    "/organization/delivery/email/resend-webhook/prepare",
    {
      schema: {
        headers: idempotencyHeaders,
        body: { type: "object", properties: {}, additionalProperties: false },
      },
    },
    async (request, reply) => {
      if (!dependencies.publicApiBaseUrl) {
        throw new ApiError(503, "PUBLIC_API_URL_NOT_CONFIGURED", "Set EVENTOR_PUBLIC_API_BASE_URL to the externally reachable HTTPS API base URL before configuring provider callbacks.");
      }
      const principal = request.staffPrincipal!;
      const endpointId = randomUUID();
      return withCommand(request, reply, "prepareOrganizationResendWebhook",
        {}, async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.prepare_organization_resend_webhook_endpoint($1::uuid,$2::uuid,$3::uuid) AS result",
            [principal.organizationId, principal.membershipId, endpointId],
          );
          const data = result.rows[0]?.result as Record<string, unknown>;
          return {
            ...data,
            callbackUrl: `${dependencies.publicApiBaseUrl}/webhooks/resend/${endpointId}`,
          };
        }, async (client) => {
          await authorizeOrganizationDeliveryManageReplay(client, principal);
        });
    },
  );

  server.post<{
    Body: { endpointId: string; signingSecret: string };
  }>(
    "/organization/delivery/email/resend-webhook/activate",
    {
      schema: {
        headers: idempotencyHeaders,
        body: resendWebhookActivateBody,
      },
    },
    async (request, reply) => {
      const key = dependencies.deliveryCredentialsEncryptionKey;
      if (!key || key.length !== 32) {
        throw new ApiError(503, "DELIVERY_CREDENTIAL_ENCRYPTION_UNAVAILABLE", "Delivery credential encryption is not configured.");
      }
      const principal = request.staffPrincipal!;
      let encryptedSecret: Buffer;
      try {
        encryptedSecret = encryptDeliveryCredentialBundle(
          { signingSecret: request.body.signingSecret },
          key,
          { organizationId: principal.organizationId, channel: "email" },
        );
      } catch {
        throw new ApiError(422, "RESEND_SIGNING_SECRET_INVALID", "The Resend signing secret is invalid.");
      }
      return withCommand(request, reply, "activateOrganizationResendWebhook",
        request.body, async (client) => {
          const result = await client.query<ResultRow>(
            "SELECT eogp.activate_organization_resend_webhook_endpoint($1::uuid,$2::uuid,$3::uuid,$4::bytea) AS result",
            [principal.organizationId, principal.membershipId, request.body.endpointId, encryptedSecret],
          );
          return result.rows[0]?.result as Record<string, unknown>;
        }, async (client) => {
          await authorizeOrganizationDeliveryManageReplay(client, principal);
        });
    },
  );

  server.post<{ Params: { endpointId: string } }>(
    "/webhooks/resend/:endpointId",
    { schema: { params: resendWebhookParams } },
    async (request, reply) => {
      const rawBody = request.rawJsonBody;
      if (typeof rawBody !== "string" || rawBody.length === 0) {
        return reply.code(400).send({ error: "Invalid webhook body." });
      }
      const svixId = request.headers["svix-id"];
      const svixTimestamp = request.headers["svix-timestamp"];
      const svixSignature = request.headers["svix-signature"];
      if (typeof svixId !== "string" || typeof svixTimestamp !== "string" ||
          typeof svixSignature !== "string") {
        return reply.code(401).send({ error: "Webhook signature is required." });
      }

      const resolver = await dependencies.pool.connect();
      let resolved: Record<string, unknown> | undefined;
      try {
        await resolver.query("BEGIN");
        const lookup = await resolver.query<ResultRow>(
          "SELECT eogp.resolve_organization_resend_webhook_endpoint($1::uuid) AS result",
          [request.params.endpointId],
        );
        resolved = lookup.rows[0]?.result as Record<string, unknown> | undefined;
        await resolver.query("COMMIT");
      } catch (error) {
        try { await resolver.query("ROLLBACK"); } catch { /* preserve the original error */ }
        request.log.error({ err: error }, "Resend webhook endpoint lookup failed");
        return reply.code(503).send({ error: "Webhook endpoint temporarily unavailable." });
      } finally {
        resolver.release();
      }

      const organizationId = typeof resolved?.organizationId === "string"
        ? resolved.organizationId : null;
      const encryptedBase64 = typeof resolved?.signingSecretCiphertextBase64 === "string"
        ? resolved.signingSecretCiphertextBase64 : null;
      if (!organizationId || !encryptedBase64) {
        return reply.code(404).send({ error: "Webhook endpoint not found." });
      }

      const encryptionKey = dependencies.deliveryCredentialsEncryptionKey;
      if (!encryptionKey || encryptionKey.length !== 32) {
        request.log.error("Resend webhook encryption key is unavailable");
        return reply.code(503).send({ error: "Webhook endpoint temporarily unavailable." });
      }
      let signingSecret: string;
      try {
        const credentials = decryptDeliveryCredentialBundle(
          Buffer.from(encryptedBase64, "base64"),
          encryptionKey,
          { organizationId, channel: "email" },
        );
        signingSecret = credentials.signingSecret ?? "";
      } catch {
        request.log.error("Resend webhook signing secret could not be decrypted");
        return reply.code(503).send({ error: "Webhook endpoint temporarily unavailable." });
      }

      if (!verifyResendWebhookSignature({
        payload: rawBody,
        headers: { id: svixId, timestamp: svixTimestamp, signature: svixSignature },
        signingSecret,
      })) {
        return reply.code(401).send({ error: "Invalid webhook signature." });
      }

      const payload = request.body as unknown;
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return reply.code(400).send({ error: "Invalid webhook event." });
      }
      const event = payload as {
        type?: unknown;
        data?: { message_id?: unknown; to?: unknown };
      };
      if (event.type !== "email.delivered" && event.type !== "email.bounced") {
        return reply.code(204).send();
      }
      const messageReference = event.data?.message_id;
      const recipients = event.data?.to;
      if (typeof messageReference !== "string" || messageReference.length < 3 ||
          messageReference.length > 500 || /[\r\n\0]/.test(messageReference) ||
          !Array.isArray(recipients) || recipients.length !== 1 ||
          typeof recipients[0] !== "string" || recipients[0].length < 3 ||
          recipients[0].length > 320) {
        return reply.code(400).send({ error: "Unsupported Resend email event shape." });
      }

      const outcome = event.type === "email.delivered" ? "delivered" : "bounced";
      const payloadHash = createHash("sha256").update(rawBody, "utf8").digest("hex");
      const client = await dependencies.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id',$1,true)", [organizationId]);
        const recorded = await client.query<ResultRow>(
          "SELECT eogp.record_verified_resend_delivery_webhook($1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::text) AS result",
          [organizationId, request.params.endpointId, svixId, messageReference, outcome, payloadHash],
        );
        await client.query("COMMIT");
        const result = recorded.rows[0]?.result as { duplicate?: boolean; status?: string } | undefined;
        return reply.code(200).send({
          received: true,
          duplicate: result?.duplicate === true,
          status: result?.status ?? outcome,
        });
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* preserve the original error */ }
        const code = typeof error === "object" && error !== null && "code" in error
          ? String((error as { code?: unknown }).code ?? "") : "";
        if (code === "P0002") return reply.code(404).send({ error: "Delivery attempt not found." });
        if (code === "55000" || code === "23505" || code === "22023" || code === "42501") {
          return reply.code(409).send({ error: "Webhook event conflicts with the recorded delivery state." });
        }
        request.log.error({ err: error }, "Resend delivery event ingestion failed");
        return reply.code(503).send({ error: "Webhook event could not be stored." });
      } finally {
        client.release();
      }
    },
  );

  registerStaffEnrollmentRoutes(server, dependencies, (status, code, title) => new ApiError(status, code, title));
  registerEventSetupRoutes(server, dependencies, (status, code, title) => new ApiError(status, code, title), withCommand, databaseError);
  registerVenueLayoutRoutes(server, dependencies, (status, code, title) => new ApiError(status, code, title), withCommand, databaseError);
  registerVenueCapacityRoutes(server, dependencies, (status, code, title) => new ApiError(status, code, title), withCommand, databaseError);
  registerEventPlanRoutes(server, dependencies, (status, code, title) => new ApiError(status, code, title), withCommand, databaseError);
  registerManualAllocationRoutes(server, dependencies, (status, code, title) => new ApiError(status, code, title), withCommand, databaseError);
  registerEventChecklistRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),withCommand,databaseError);
  registerTaskAccessRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),withCommand,databaseError);
  registerProductionTimetableRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),withCommand,databaseError);
  registerReadinessRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),withCommand,databaseError);
  registerExternalPrerequisiteRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),withCommand,databaseError);
  registerProductionApprovalRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),withCommand,databaseError);
  registerEventHandoverRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),withCommand,databaseError);
  registerChecklistTemplateRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),withCommand,databaseError);
  registerEventSeriesRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),withCommand,databaseError);
  registerEmailStudioRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),withCommand,databaseError);
  registerOperationalIssueRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),withCommand,databaseError,{
    configured:()=>dependencies.privateFieldEncryptionKey?.length===32,
    encrypt:value=>encryptPrivateText(value,dependencies.privateFieldEncryptionKey),
    decrypt:value=>decryptPrivateText(value,dependencies.privateFieldEncryptionKey),
    fingerprint:value=>requestHash(value,dependencies.privateFieldEncryptionKey),
  });
  registerProductionResourcesRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),withCommand,databaseError);
  registerInternalStaffingRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),withCommand,databaseError);
  registerProductionCueRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),withCommand,databaseError);
  registerProductionDependencyRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),withCommand,databaseError);
  registerAdmissionMonitorRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),databaseError);
  registerOnlineAdmissionRoutes(server,dependencies,(status,code,title)=>new ApiError(status,code,title),async(request,operation,body,command,replay,commit)=>{
    const principal=request.staffPrincipal;if(!principal)throw new ApiError(401,'UNAUTHENTICATED','Sign in again.');
    const key=request.headers['idempotency-key'];if(typeof key!=='string')throw new ApiError(400,'IDEMPOTENCY_KEY_REQUIRED','A valid Idempotency-Key is required.');
    return runIdempotentCommand(dependencies,principal,operation,key,body,command,replay,200,commit);
  },databaseError);
  return server;
}
