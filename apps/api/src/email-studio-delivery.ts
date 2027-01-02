import type { EmailDocument, EmailRender } from '../../../packages/contracts/email-document.js';
import { renderSyntheticEmailDocument } from './email-document.js';
import type { SmtpTransport } from './smtp-transport.js';

export class EmailStudioDeliveryError extends Error {
  constructor(readonly code: 'MULTIPART_UNSUPPORTED' | 'MANIFEST_CHANGED' | 'SELF_ADDRESS_INVALID' | 'MESSAGE_ID_INVALID') {
    super(code); this.name = 'EmailStudioDeliveryError';
  }
}

/** The destination comes from the current verified account, never template or recipient input. */
export function studioSelfAddress(value: unknown): string {
  if (typeof value !== 'string' || value.length > 254 || value !== value.trim()
    || /[\p{Cc}\p{Cs}\s<>(),;:\[\]"\\]/u.test(value) || !/^[^@]+@[^@]+\.[^@]+$/.test(value)) {
    throw new EmailStudioDeliveryError('SELF_ADDRESS_INVALID');
  }
  return value.toLowerCase();
}

export function studioMessageId(attemptId: string): string {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(attemptId)) throw new EmailStudioDeliveryError('MESSAGE_ID_INVALID');
  // A reserved, non-routable domain: no tenant hostname or personal data in this stable ID.
  return `<eventor-studio-${attemptId}@eventor.invalid>`;
}

/** A socket error's command label cannot prove that the server never accepted DATA. */
export function studioFailureOutcome(error: unknown, submissionBoundaryPersisted: boolean): 'failed' | 'uncertain' {
  if (!submissionBoundaryPersisted) return 'failed';
  const response = typeof error === 'object' && error !== null && 'responseCode' in error ? error.responseCode : undefined;
  // An explicit SMTP negative completion is known rejection. Everything else after the
  // durable boundary is conservative uncertainty, including crashes and missing replies.
  return typeof response === 'number' && Number.isInteger(response) && response >= 400 && response <= 599 ? 'failed' : 'uncertain';
}

/** Pure pre-submission preparation. It performs no network request or delivery-state transition. */
export function prepareStudioSelfTest(
  transport: Pick<SmtpTransport, 'supportsMultipartAlternative'>,
  source: EmailDocument,
  expectedOutputDigest: string,
  verifiedSelfAddress: string,
  attemptId: string,
): { readonly message: { readonly to: string; readonly subject: string; readonly text: string; readonly html: string; readonly messageId: string }; readonly render: EmailRender } {
  if (transport.supportsMultipartAlternative !== true) throw new EmailStudioDeliveryError('MULTIPART_UNSUPPORTED');
  const render = renderSyntheticEmailDocument(source, 'normal');
  if (!/^[a-f0-9]{64}$/.test(expectedOutputDigest) || render.outputDigest !== expectedOutputDigest) throw new EmailStudioDeliveryError('MANIFEST_CHANGED');
  return { message: { to: studioSelfAddress(verifiedSelfAddress), subject: render.subject, text: render.text,
    html: render.html, messageId: studioMessageId(attemptId) }, render };
}
