import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { components } from "./generated/openapi.js";
import { decryptContactValue } from "./contact-crypto.js";
import { isUuid } from "./uuid.js";

export const staffInvitationTokenPattern = "^evsi1_[A-Za-z0-9_-]{43}$";
const tokenPattern = new RegExp(staffInvitationTokenPattern);
const digestPattern = /^[0-9a-f]{64}$/;
type Value = Record<string, unknown>;
type Invitation = components["schemas"]["StaffMembershipInvitation"];
type Link = components["schemas"]["StaffMembershipInvitationLink"];

const object = (value: unknown): Value => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Invalid staff invitation projection");
  return value as Value;
};
const text = (value: unknown): string => {
  if (typeof value !== "string" || !value.trim()) throw new TypeError("Invalid staff invitation text");
  return value;
};
const uuid = (value: unknown): string => {
  if (typeof value !== "string" || !isUuid(value)) throw new TypeError("Invalid staff invitation identity");
  return value.toLowerCase();
};
const digest = (value: unknown): string => {
  if (typeof value !== "string" || !digestPattern.test(value)) throw new TypeError("Invalid staff invitation binding");
  return value;
};
const date = (value: unknown): string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new TypeError("Invalid staff invitation date");
  }
  return new Date(value).toISOString();
};
const nullableDate = (value: unknown): string | null => value === null ? null : date(value);
const boolean = (value: unknown): boolean => {
  if (typeof value !== "boolean") throw new TypeError("Invalid staff invitation hint");
  return value;
};
function key32(key: Buffer): void {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new TypeError("Staff invitation key must be exactly 32 bytes");
}
function sameDigest(left: unknown, right: unknown): boolean {
  return timingSafeEqual(Buffer.from(digest(left), "hex"), Buffer.from(digest(right), "hex"));
}

export function normalizeStaffInvitationEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || /[\p{Cc}\p{Cs}]/u.test(email)) {
    throw new TypeError("Enter a valid existing staff account email");
  }
  return email;
}
export function staffInvitationRecipientFingerprint(key: Buffer, organizationId: string, email: string): string {
  key32(key);
  return createHmac("sha256", key).update(`eventor:staff-invitation-recipient:v1\0${uuid(organizationId)}\0${normalizeStaffInvitationEmail(email)}`, "utf8").digest("hex");
}
export function hashStaffInvitationToken(value: unknown): string | null {
  return typeof value === "string" && tokenPattern.test(value) ? createHash("sha256").update(value, "utf8").digest("hex") : null;
}
export interface StaffInvitationTokenContext {
  organizationId: string;
  membershipId: string;
  nonce: string;
  expiresAt: string;
  recipientFingerprint: string;
  replacesInvitationId: string | null;
}
export function deriveStaffInvitationToken(key: Buffer, context: StaffInvitationTokenContext): string {
  key32(key);
  if (context.nonce.length < 8 || context.nonce.length > 200 || /[\p{Cc}\p{Cs}]/u.test(context.nonce)) throw new TypeError("Invalid staff invitation nonce");
  const purposeKey = createHmac("sha256", key).update("eventor:staff-membership-invitation-key:v1", "utf8").digest();
  const meaning = ["eventor:staff-membership-invitation:v1", uuid(context.organizationId), uuid(context.membershipId),
    context.nonce, date(context.expiresAt), digest(context.recipientFingerprint), context.replacesInvitationId === null ? null : uuid(context.replacesInvitationId)];
  return `evsi1_${createHmac("sha256", purposeKey).update(JSON.stringify(meaning), "utf8").digest("base64url")}`;
}

export function projectStaffInvitation(value: unknown, organizationId: string): Invitation {
  const source = object(value);
  const result: Invitation = {
    invitationId: uuid(source.invitationId), organizationId: uuid(source.organizationId),
    issuedAt: date(source.issuedAt), expiresAt: date(source.expiresAt), revokedAt: nullableDate(source.revokedAt), acceptedAt: nullableDate(source.acceptedAt),
    acceptedMembershipId: source.acceptedMembershipId === null ? null : uuid(source.acceptedMembershipId),
    canRecover: boolean(source.canRecover), canRevoke: boolean(source.canRevoke), canReplace: boolean(source.canReplace),
  };
  if (result.organizationId !== uuid(organizationId) || Date.parse(result.expiresAt) <= Date.parse(result.issuedAt)
    || (result.acceptedAt === null) !== (result.acceptedMembershipId === null)
    || (result.acceptedAt !== null && (result.revokedAt !== null || result.canRecover || result.canRevoke || result.canReplace
      || Date.parse(result.acceptedAt) < Date.parse(result.issuedAt) || Date.parse(result.acceptedAt) >= Date.parse(result.expiresAt)))
    || (result.revokedAt !== null && (result.canRecover || result.canRevoke || Date.parse(result.revokedAt) < Date.parse(result.issuedAt)))) {
    throw new TypeError("Invalid staff invitation lifecycle projection");
  }
  return result;
}
export function staffInvitationRecipientEmail(value: unknown, organizationId: string, key: Buffer): string {
  const source = object(value), encoded = text(source.recipientCiphertext);
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.toString("base64") !== encoded) throw new TypeError("Invalid staff invitation contact envelope");
  const email = normalizeStaffInvitationEmail(decryptContactValue(bytes, key, { organizationId: uuid(organizationId), contactKind: "email" }));
  if (!sameDigest(source.recipientFingerprint, staffInvitationRecipientFingerprint(key, organizationId, email))) throw new TypeError("Staff invitation contact binding changed");
  return email;
}
export function projectStaffInvitationList(value: unknown, organizationId: string, key: Buffer): components["schemas"]["StaffMembershipInvitationList"] {
  const source = object(value);
  if (!Array.isArray(source.invitations) || source.invitations.length > 50 || (source.nextOffset !== null
    && (typeof source.nextOffset !== "number" || !Number.isInteger(source.nextOffset) || source.nextOffset < 0 || source.nextOffset > 100000))) throw new TypeError("Invalid staff invitation page");
  return { organizationId: uuid(organizationId), nextOffset: source.nextOffset as number | null,
    invitations: source.invitations.map(entry => ({ ...projectStaffInvitation(entry, organizationId), recipientEmail: staffInvitationRecipientEmail(entry, organizationId, key) })) };
}
export class StaffInvitationKeyMismatch extends Error {
  constructor() { super("The recorded staff invitation link cannot be recovered with this key"); this.name = "StaffInvitationKeyMismatch"; }
}
export function recoverStaffInvitationLink(value: unknown, capabilityKey: Buffer, contactKey: Buffer,
  context: { organizationId: string; membershipId: string; invitationId: string }): Link {
  const source = object(value), invitation = projectStaffInvitation(source, context.organizationId);
  if (invitation.invitationId !== uuid(context.invitationId) || !invitation.canRecover) throw new TypeError("Staff invitation recovery scope changed");
  const invitationToken = deriveStaffInvitationToken(capabilityKey, {
    ...context, nonce: text(source.derivationNonce), expiresAt: invitation.expiresAt, recipientFingerprint: digest(source.recipientFingerprint),
    replacesInvitationId: source.replacesInvitationId === null ? null : uuid(source.replacesInvitationId),
  });
  if (!sameDigest(source.tokenSha256, hashStaffInvitationToken(invitationToken))) throw new StaffInvitationKeyMismatch();
  return { ...invitation, recipientEmail: staffInvitationRecipientEmail(source, context.organizationId, contactKey), invitationToken };
}
export function projectStaffInvitationReview(value: unknown, tokenHash: string, contactKey: Buffer): components["schemas"]["StaffMembershipInvitationReview"] {
  const source = object(value);
  if (!sameDigest(source._tokenSha256, tokenHash)) throw new TypeError("Staff invitation review credential changed");
  const organizationId = uuid(source.organizationId);
  return { invitationId: uuid(source.invitationId), organizationId, organizationName: text(source.organizationName),
    recipientEmail: staffInvitationRecipientEmail(source, organizationId, contactKey), expiresAt: date(source.expiresAt), reviewFingerprint: digest(source.reviewFingerprint) };
}
export function projectStaffInvitationAcceptance(value: unknown, context: { tokenHash: string; reviewFingerprint: string; nonce: string }): components["schemas"]["StaffMembershipInvitationAcceptance"] {
  const source = object(value);
  if (!sameDigest(source._tokenSha256, context.tokenHash) || !sameDigest(source._reviewFingerprint, context.reviewFingerprint)
    || source._acceptanceNonce !== context.nonce) throw new TypeError("Staff invitation acceptance meaning changed");
  return { invitationId: uuid(source.invitationId), organizationId: uuid(source.organizationId), organizationName: text(source.organizationName),
    membershipId: uuid(source.membershipId), acceptedAt: date(source.acceptedAt) };
}
