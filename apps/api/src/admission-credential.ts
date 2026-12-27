import { createHash, randomBytes } from "node:crypto";

/** Versioned, opaque pass; deliberately contains no URL or guest identifier. */
export const ADMISSION_CREDENTIAL_PREFIX = "eventor:admission:v1:";
const encodedBytes = 43;
const credentialLength = ADMISSION_CREDENTIAL_PREFIX.length + encodedBytes;

function digest(credential: string): string {
  return createHash("sha256").update(credential, "utf8").digest("hex");
}

/** Raw credential is one-shot output, never a generic command-cache response. */
export function createAdmissionCredential(): { credential: string; tokenSha256: string } {
  const credential = ADMISSION_CREDENTIAL_PREFIX + randomBytes(32).toString("base64url");
  return { credential, tokenSha256: digest(credential) };
}

/** Return only a digest; callers must not log, persist or navigate scanned input. */
export function admissionCredentialDigest(value: unknown): string | null {
  if (typeof value !== "string" || value.length !== credentialLength
    || !value.startsWith(ADMISSION_CREDENTIAL_PREFIX)) return null;
  const token = value.slice(ADMISSION_CREDENTIAL_PREFIX.length);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  // Node's decoder is forgiving; require the exact canonical 32-byte encoding.
  const bytes = Buffer.from(token, "base64url");
  if (bytes.length !== 32 || bytes.toString("base64url") !== token) return null;
  return digest(value);
}
