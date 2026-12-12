import assert from "node:assert/strict";
import test from "node:test";
import { encryptContactValue } from "../src/contact-crypto.js";
import { derivePartnerIntroductionToken } from "../src/partner-introductions.js";
import { deriveStaffInvitationToken, hashStaffInvitationToken, normalizeStaffInvitationEmail, projectStaffInvitation,
  projectStaffInvitationAcceptance, projectStaffInvitationList, projectStaffInvitationReview, recoverStaffInvitationLink,
  StaffInvitationKeyMismatch, staffInvitationRecipientFingerprint } from "../src/staff-invitations.js";

const rootKey = Buffer.alloc(32, 21), contactKey = Buffer.alloc(32, 22);
const organizationId = "11111111-1111-4111-8111-111111111111", membershipId = "22222222-2222-4222-8222-222222222222";
const invitationId = "33333333-3333-4333-8333-333333333333", acceptedMembership = "44444444-4444-4444-8444-444444444444";
const email = "employee@example.invalid", expiresAt = "2032-05-01T12:00:00.000Z";
const recipientFingerprint = staffInvitationRecipientFingerprint(contactKey, organizationId, email);
const context = { organizationId, membershipId, nonce: "synthetic-staff-nonce", expiresAt, recipientFingerprint, replacesInvitationId: null };
const token = deriveStaffInvitationToken(rootKey, context), tokenHash = hashStaffInvitationToken(token)!;
const metadata = { invitationId, organizationId, issuedAt: "2032-04-30T12:00:00.000Z", expiresAt,
  revokedAt: null, acceptedAt: null, acceptedMembershipId: null, canRecover: true, canRevoke: true, canReplace: true };
const material = { ...metadata, recipientFingerprint, recipientCiphertext: encryptContactValue(email, contactKey, { organizationId, contactKind: "email" }).toString("base64"),
  derivationNonce: context.nonce, tokenSha256: tokenHash, replacesInvitationId: null, recipient_user_id: "must-not-be-projected" };

test("staff links bind exact scope and recipient intent with an independent purpose", () => {
  assert.equal(normalizeStaffInvitationEmail("  Employee@Example.Invalid  "), email);
  assert.equal(deriveStaffInvitationToken(rootKey, { ...context, expiresAt: "2032-05-01T14:00:00+02:00" }), token);
  for (const changed of [{ nonce: "different-staff-nonce" }, { membershipId: acceptedMembership }, { organizationId: invitationId },
    { expiresAt: "2032-05-02T12:00:00.000Z" }, { recipientFingerprint: "0".repeat(64) }, { replacesInvitationId: invitationId }]) {
    assert.notEqual(deriveStaffInvitationToken(rootKey, { ...context, ...changed }), token);
  }
  const partner = derivePartnerIntroductionToken(rootKey, context);
  assert.notEqual(partner.slice(6), token.slice(6));
  assert.equal(hashStaffInvitationToken(partner), null);
  assert.equal(hashStaffInvitationToken(`${token} `), null);
  assert.throws(() => normalizeStaffInvitationEmail("not an email"));
});

test("staff recovery reproduces the original credential and rejects a rotated key", () => {
  const link = recoverStaffInvitationLink(material, rootKey, contactKey, { organizationId, membershipId, invitationId });
  assert.equal(link.invitationToken, token); assert.equal(link.recipientEmail, email);
  assert.throws(() => recoverStaffInvitationLink(material, Buffer.alloc(32, 23), contactKey, { organizationId, membershipId, invitationId }), StaffInvitationKeyMismatch);
  assert.throws(() => recoverStaffInvitationLink(material, rootKey, contactKey, { organizationId, membershipId, invitationId: acceptedMembership }));
  assert.throws(() => recoverStaffInvitationLink(material, rootKey, Buffer.alloc(32, 24), { organizationId, membershipId, invitationId }));
});

test("staff projections disclose only authored contact data in the authorized scope", () => {
  const result = projectStaffInvitationList({ invitations: [material], nextOffset: null }, organizationId, contactKey);
  assert.deepEqual(result.invitations, [{ ...metadata, recipientEmail: email }]);
  for (const secret of [material.recipientCiphertext, material.recipientFingerprint, tokenHash, context.nonce, material.recipient_user_id]) {
    assert.ok(!JSON.stringify(result).includes(secret));
  }
  assert.throws(() => projectStaffInvitation(material, acceptedMembership));
  assert.throws(() => projectStaffInvitation({ ...metadata, acceptedAt: "2032-05-01T10:00:00Z" }, organizationId));
  assert.throws(() => projectStaffInvitationList({ invitations: [{ ...material, recipientFingerprint: "0".repeat(64) }], nextOffset: null }, organizationId, contactKey));
  assert.throws(() => projectStaffInvitationList({ invitations: Array(51).fill(material), nextOffset: null }, organizationId, contactKey));
});

test("recipient projections verify credential, review and original submission bindings", () => {
  const review = { ...material, _tokenSha256: tokenHash, organizationName: "Synthetic organization", reviewFingerprint: "a".repeat(64) };
  const projected = projectStaffInvitationReview(review, tokenHash, contactKey);
  assert.equal(projected.recipientEmail, email);
  assert.ok(!("_tokenSha256" in projected));
  assert.throws(() => projectStaffInvitationReview(review, "0".repeat(64), contactKey));
  const nonce = "synthetic-acceptance-nonce", receipt = { invitationId, organizationId, organizationName: "Synthetic organization",
    membershipId: acceptedMembership, acceptedAt: "2032-05-01T10:00:00Z", _tokenSha256: tokenHash, _reviewFingerprint: review.reviewFingerprint, _acceptanceNonce: nonce };
  assert.deepEqual(projectStaffInvitationAcceptance(receipt, { tokenHash, reviewFingerprint: review.reviewFingerprint, nonce }),
    { invitationId, organizationId, organizationName: receipt.organizationName, membershipId: acceptedMembership, acceptedAt: "2032-05-01T10:00:00.000Z" });
  assert.throws(() => projectStaffInvitationAcceptance(receipt, { tokenHash, reviewFingerprint: review.reviewFingerprint, nonce: "another-submission" }));
});
