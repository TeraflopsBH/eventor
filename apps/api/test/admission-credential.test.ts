import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { ADMISSION_CREDENTIAL_PREFIX, admissionCredentialDigest, createAdmissionCredential } from "../src/admission-credential.js";

test("opaque versioned admission output round-trips to its digest without identity fields", () => {
  const generated = createAdmissionCredential();
  assert.ok(generated.credential.startsWith(ADMISSION_CREDENTIAL_PREFIX));
  assert.equal(generated.credential.length, ADMISSION_CREDENTIAL_PREFIX.length + 43);
  assert.match(generated.tokenSha256, /^[a-f0-9]{64}$/);
  // Redacted comparisons: a failing test must never print generated credentials.
  assert.ok(admissionCredentialDigest(generated.credential) === generated.tokenSha256);
  assert.ok(generated.tokenSha256 === createHash("sha256").update(generated.credential).digest("hex"));
  const second = createAdmissionCredential();
  assert.ok(second.credential !== generated.credential);
  assert.ok(second.tokenSha256 !== generated.tokenSha256);
});

test("admission parser refuses URLs, wrong-purpose/version, noncanonical base64 and unbounded or decorated input", () => {
  const valid = ADMISSION_CREDENTIAL_PREFIX + "A".repeat(43); // Non-live synthetic parser fixture.
  assert.ok(admissionCredentialDigest(valid));
  for (const value of [undefined, null, {}, [], 1, "", "A".repeat(1_000_000),
    "https://example.invalid/" + valid, "eventor:portal:v1:" + "A".repeat(43),
    "eventor:admission:v2:" + "A".repeat(43), " " + valid, valid + "\r\n",
    valid + "=", valid.slice(0, -1), valid.slice(0, -1) + "+", valid.slice(0, -1) + "/",
    valid.slice(0, -1) + "B", valid.slice(0, -1) + "\u0000", valid.toUpperCase()]) {
    assert.equal(admissionCredentialDigest(value), null);
  }
});
