import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { EmailDocument } from '../../../packages/contracts/email-document.js';
import { renderSyntheticEmailDocument } from '../src/email-document.js';
import { EmailStudioDeliveryError, prepareStudioSelfTest, studioFailureOutcome, studioMessageId, studioSelfAddress } from '../src/email-studio-delivery.js';
const source: EmailDocument = { schemaVersion: 1, purpose: 'booking_notice', mode: 'rich_email', locale: 'bs-BA', catalogueVersion: 'booking_notice_v1',
  subject: [{ type: 'text', text: 'Synthetic Ž', marks: [] }], preheader: [], plainText: { mode: 'generated' },
  body: [{ type: 'paragraph', id: randomUUID(), align: 'start', content: [{ type: 'field', id: randomUUID(), key: 'booking.startsAt', marks: [] }] }] };
const code = (expected: string) => (error: unknown) => error instanceof EmailStudioDeliveryError && error.code === expected;
test('legacy or incapable adapters cannot silently downgrade a reviewed multipart test', () => {
  assert.throws(() => prepareStudioSelfTest({}, source, renderSyntheticEmailDocument(source).outputDigest, 'self@example.invalid', randomUUID()), code('MULTIPART_UNSUPPORTED'));
});
test('reviewed synthetic MIME alternatives and stable attempt identity remain pinned', () => {
  const render = renderSyntheticEmailDocument(source), attempt = randomUUID();
  const prepared = prepareStudioSelfTest({ supportsMultipartAlternative: true }, source, render.outputDigest, 'Self@example.invalid', attempt);
  assert.equal(prepared.message.to, 'self@example.invalid'); assert.equal(prepared.message.html, render.html);
  assert.equal(prepared.message.text, '15.06.2031 18:00'); assert.equal(prepared.message.subject, 'Synthetic Ž');
  assert.equal(prepared.message.messageId, studioMessageId(attempt)); assert.equal(prepared.render.outputDigest, render.outputDigest);
  assert.deepEqual(prepareStudioSelfTest({ supportsMultipartAlternative: true }, source, render.outputDigest, 'Self@example.invalid', attempt), prepared);
  assert.notEqual(studioMessageId(randomUUID()), prepared.message.messageId);
});
test('a changed renderer manifest or source fails before preparation returns a message', () => {
  const digest = renderSyntheticEmailDocument(source).outputDigest;
  assert.throws(() => prepareStudioSelfTest({ supportsMultipartAlternative: true }, { ...source, locale: 'en' }, digest, 'self@example.invalid', randomUUID()), code('MANIFEST_CHANGED'));
  assert.throws(() => prepareStudioSelfTest({ supportsMultipartAlternative: true }, source, '0'.repeat(64), 'self@example.invalid', randomUUID()), code('MANIFEST_CHANGED'));
});
test('self-address and Message-ID cannot carry alternate recipients or headers', () => {
  for (const address of ['self@example.invalid\r\nBcc: other@example.invalid', 'self@example.invalid,other@example.invalid', 'Name <self@example.invalid>', ' self@example.invalid', 'group:other@example.invalid', 'self(comment)@example.invalid', '"self"@example.invalid', 'self\\other@example.invalid', '', null]) {
    assert.throws(() => studioSelfAddress(address), code('SELF_ADDRESS_INVALID'));
  }
  for (const id of ['<supplied@example.invalid>', randomUUID()+'\r\nBcc: other@example.invalid', '']) assert.throws(() => studioMessageId(id), code('MESSAGE_ID_INVALID'));
});
test('a persisted submission boundary cannot be turned into a known failure by a socket command label', () => {
  for (const failure of [new Error('connection lost'), { code: 'ECONNRESET', command: 'CONN' }, { code: 'ETIMEDOUT' }, null, { responseCode: '550' }]) {
    assert.equal(studioFailureOutcome(failure, true), 'uncertain');
    assert.equal(studioFailureOutcome(failure, false), 'failed');
  }
  for (const responseCode of [421, 450, 550, 554]) assert.equal(studioFailureOutcome({ responseCode }, true), 'failed');
});
