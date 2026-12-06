import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { components } from "./generated/openapi.js";
import { isUuid } from "./uuid.js";

export type PartnerIntroduction = components["schemas"]["PartnerIntroduction"];
export type PartnerIntroductionIntent = components["schemas"]["PartnerIntroductionProposalIntent"];
export const partnerIntroductionTokenPattern = "^evpi1_[A-Za-z0-9_-]{43}$";
const tokenPattern = new RegExp(partnerIntroductionTokenPattern);
const digestPattern = /^[a-f0-9]{64}$/;
type ObjectValue = Record<string, unknown>;

function object(value: unknown): ObjectValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Invalid partner introduction projection");
  return value as ObjectValue;
}
function text(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new TypeError("Invalid partner introduction text");
  return value;
}
function uuid(value: unknown): string {
  if (typeof value !== "string" || !isUuid(value)) throw new TypeError("Invalid partner introduction identity");
  return value.toLowerCase();
}
function date(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new TypeError("Invalid partner introduction date");
  }
  return new Date(value).toISOString();
}
function nullableDate(value: unknown): string | null { return value === null ? null : date(value); }
function nullableText(value: unknown): string | null { return value === null ? null : text(value); }
function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw new TypeError("Invalid partner introduction hint");
  return value;
}

export function hashPartnerIntroductionToken(value: unknown): string | null {
  return typeof value === "string" && tokenPattern.test(value) ? createHash("sha256").update(value, "utf8").digest("hex") : null;
}

export function derivePartnerIntroductionToken(key: Buffer, context: { organizationId: string; membershipId: string; expiresAt: string; nonce: string }): string {
  if (key.length !== 32 || context.nonce.length < 8 || context.nonce.length > 200 || /[\p{Cc}\p{Cs}]/u.test(context.nonce)) throw new TypeError("Invalid partner introduction derivation");
  const meaning = { purpose: "eventor:partner-introduction:v1", organizationId: uuid(context.organizationId), membershipId: uuid(context.membershipId), expiresAt: date(context.expiresAt), nonce: context.nonce };
  return "evpi1_" + createHmac("sha256", key).update(JSON.stringify(meaning), "utf8").digest("base64url");
}

export function projectPartnerIntroduction(value: unknown): PartnerIntroduction {
  const source = object(value);
  const result = {
    introductionId: uuid(source.introductionId), organizationId: uuid(source.organizationId), capturedName: text(source.capturedName),
    issuedAt: date(source.issuedAt), expiresAt: date(source.expiresAt), revokedAt: nullableDate(source.revokedAt),
    canRecover: boolean(source.canRecover), canRevoke: boolean(source.canRevoke),
  };
  if (result.expiresAt <= result.issuedAt || (result.revokedAt !== null && result.revokedAt < result.issuedAt)) throw new TypeError("Invalid retained introduction chronology");
  return result;
}

export function projectPartnerIntroductionList(value: unknown, organizationId: string) {
  const source = object(value);
  if (uuid(source.organizationId) !== organizationId || !Array.isArray(source.introductions) || source.introductions.length > 50 ||
      (source.nextOffset !== null && (typeof source.nextOffset !== "number" || !Number.isInteger(source.nextOffset) || source.nextOffset < 0 || source.nextOffset > 100050))) {
    throw new TypeError("Invalid partner introduction list scope");
  }
  const introductions = source.introductions.map(projectPartnerIntroduction);
  if (introductions.some(item => item.organizationId !== organizationId)) throw new TypeError("Invalid partner introduction list party");
  return { organizationId, introductions, nextOffset: source.nextOffset as number | null };
}

export function recoverPartnerIntroductionLink(value: unknown, key: Buffer, context: { organizationId: string; membershipId: string; introductionId: string }) {
  const source = object(value), receipt = projectPartnerIntroduction(source.receipt), nonce = text(source.derivationNonce);
  if (receipt.organizationId !== context.organizationId || receipt.introductionId !== context.introductionId || !receipt.canRecover ||
      typeof source.expectedTokenHash !== "string" || !digestPattern.test(source.expectedTokenHash)) throw new TypeError("Invalid partner introduction recovery scope");
  const introductionToken = derivePartnerIntroductionToken(key, { ...context, expiresAt: receipt.expiresAt, nonce });
  const actual = hashPartnerIntroductionToken(introductionToken)!;
  if (!timingSafeEqual(Buffer.from(actual, "hex"), Buffer.from(source.expectedTokenHash, "hex"))) throw new TypeError("Partner introduction derivation mismatch");
  return { link: { ...receipt, introductionToken }, tokenHash: actual };
}

export function projectBookingPartnerIntroductionReview(value: unknown, context: { organizationId: string; bookingId: string; intent: PartnerIntroductionIntent }): components["schemas"]["BookingPartnerIntroductionReview"] {
  const source = object(value), intent = context.intent;
  const actions = intent.proposalKind === "booking_link" ? ["booking.event.link"] : ["booking.disruption.read"];
  if (uuid(source.bookingId) !== context.bookingId || uuid(source.recipientOrganizationId) === context.organizationId || source.proposalKind !== intent.proposalKind ||
      source.purpose !== intent.purpose || date(source.validFrom) !== intent.validFrom || nullableDate(source.validUntil) !== intent.validUntil ||
      !Array.isArray(source.allowedActions) || source.allowedActions.length !== 1 || source.allowedActions[0] !== actions[0] ||
      typeof source.reviewFingerprint !== "string" || !digestPattern.test(source.reviewFingerprint)) throw new TypeError("Invalid partner introduction proposal meaning");
  return {
    introductionId: uuid(source.introductionId), recipientOrganizationId: uuid(source.recipientOrganizationId), recipientDisplayName: text(source.recipientDisplayName),
    sharedAt: date(source.sharedAt), expiresAt: date(source.expiresAt), bookingId: context.bookingId, bookingCode: text(source.bookingCode),
    proposalKind: intent.proposalKind, purpose: intent.purpose, validFrom: intent.validFrom, validUntil: intent.validUntil,
    allowedActions: actions as ["booking.event.link"] | ["booking.disruption.read"], reviewFingerprint: source.reviewFingerprint,
  };
}

export function projectIntroducedCollaborationReceipt(value: unknown, context: { organizationId: string; bookingId: string; intent: PartnerIntroductionIntent }) {
  const source = object(value), intent = context.intent;
  const expectedAction = intent.proposalKind === "booking_link" ? "booking.event.link" : "booking.disruption.read";
  const status = source.status;
  if (typeof source._freshEffect !== "boolean" || uuid(source.grantorOrganizationId) !== context.organizationId || uuid(source.granteeOrganizationId) === context.organizationId ||
      source.scopeKind !== "booking" || uuid(source.bookingId) !== context.bookingId || source.venueId !== null || source.spaceId !== null ||
      source.purpose !== intent.purpose || date(source.validFrom) !== intent.validFrom || nullableDate(source.validUntil) !== intent.validUntil ||
      !Array.isArray(source.allowedActions) || source.allowedActions.length !== 1 || source.allowedActions[0] !== expectedAction ||
      (status !== "proposed" && status !== "active" && status !== "expired" && status !== "revoked" && status !== "declined")) {
    throw new TypeError("Invalid introduced collaboration receipt");
  }
  const introduced = object(source.granteeIntroduction);
  const receipt: components["schemas"]["StaffCollaborationGrant"] = {
    grantId: uuid(source.grantId), grantorOrganizationId: context.organizationId, granteeOrganizationId: uuid(source.granteeOrganizationId),
    grantorDisplayName: nullableText(source.grantorDisplayName), granteeDisplayName: nullableText(source.granteeDisplayName),
    granteeIntroduction: { displayName: text(introduced.displayName), sharedAt: date(introduced.sharedAt) },
    canAccept: boolean(source.canAccept), canRevoke: boolean(source.canRevoke), scopeKind: "booking", venueId: null, spaceId: null, bookingId: context.bookingId,
    purpose: intent.purpose, allowedActions: [expectedAction], status, validFrom: intent.validFrom, validUntil: intent.validUntil,
    effective: boolean(source.effective), acceptedAt: nullableDate(source.acceptedAt), revokedAt: nullableDate(source.revokedAt), createdAt: date(source.createdAt),
  };
  return { freshEffect: source._freshEffect, receipt };
}
