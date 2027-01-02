import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { EmailDocumentError, generateEmailPlainTextAlternative, renderSyntheticEmailDocument, safeEmailLink, validateEmailDocument } from '../src/email-document.js';
import type { EmailDocument, EmailInline, EmailBlock } from '../../../packages/contracts/email-document.js';
const text = (value: string): Extract<EmailInline, { type: 'text' }> => ({ type: 'text', text: value, marks: [] });
const paragraph = (content: readonly EmailInline[]): EmailBlock => ({ type: 'paragraph', id: randomUUID(), align: 'start', content });
const field = (key: 'organization.name' | 'booking.reference' | 'booking.startsAt'): Extract<EmailInline, { type: 'field' }> => ({ type: 'field', id: randomUUID(), key, marks: [] });
const document = (patch: Partial<EmailDocument> = {}): EmailDocument => ({ schemaVersion: 1, purpose: 'booking_notice', mode: 'rich_email',
  locale: 'bs-BA', catalogueVersion: 'booking_notice_v1', subject: [text('Synthetic booking notice')], preheader: [],
  body: [paragraph([text('Željeni susret: '), field('booking.reference'), text(' — '), field('booking.startsAt')])], plainText: { mode: 'generated' }, ...patch });
const code = (expected: string) => (error: unknown) => error instanceof EmailDocumentError && error.code === expected;

test('rich email compiles typed synthetic data, Bosnian dates, diacritics and matching plaintext', () => {
  const result = renderSyntheticEmailDocument(document());
  assert.equal(result.subject, 'Synthetic booking notice'); assert.match(result.html, /lang="bs-BA"/);
  assert.match(result.html, /Željeni susret: SYN-BOOKING-001 — 15\.06\.2031 18:00/);
  assert.equal(result.text, 'Željeni susret: SYN-BOOKING-001 — 15.06.2031 18:00');
  assert.equal(result.plainTextDiffers, false); assert.deepEqual(result.usedFields, ['booking.reference', 'booking.startsAt']);
  assert.equal(result.projectionType, 'synthetic_booking_notice_v1'); assert.match(result.outputDigest, /^[a-f0-9]{64}$/);
});
test('source and output remain deterministic and independently localized', () => {
  const source = document(); assert.deepEqual(renderSyntheticEmailDocument(source), renderSyntheticEmailDocument(source));
  const en = renderSyntheticEmailDocument({ ...source, locale: 'en' }); assert.match(en.text, /2031-06-15 18:00/);
  assert.notEqual(en.outputDigest, renderSyntheticEmailDocument(source).outputDigest);
  const before = JSON.stringify(source); validateEmailDocument(source); assert.equal(JSON.stringify(source), before);
});
test('literal markup and double braces remain escaped text, not a template language', () => {
  const source = document({ body: [paragraph([text('<script>literal & "quoted"</script> {{booking.reference}}')])] });
  const result = renderSyntheticEmailDocument(source);
  assert.ok(!result.html.includes('<script>')); assert.match(result.html, /&lt;script&gt;literal &amp; &quot;quoted&quot;&lt;\/script&gt;/);
  assert.match(result.html, /\{\{booking.reference\}\}/); assert.deepEqual(result.usedFields, []);
  assert.equal(result.text, '<script>literal & "quoted"</script> {{booking.reference}}');
});
test('closed source rejects executable/imported structures, undeclared fields and coercion', () => {
  for (const patch of [{ schemaVersion: '1' }, { purpose: 'invitation' }, { locale: {} }, { html: '<p>raw</p>' },
    { body: [{ type: 'image', id: randomUUID(), src: 'https://example.invalid/image.png' }] },
    { body: [{ type: 'paragraph', id: randomUUID(), align: 'start', style: 'unapproved', content: [] }] },
    { body: [paragraph([{ type: 'field', id: randomUUID(), key: 'guest.private_notes', marks: [] } as unknown as EmailInline])] },
    { body: [paragraph([{ type: 'field', id: randomUUID(), key: '__proto__', marks: [] } as unknown as EmailInline])] }]) {
    assert.throws(() => validateEmailDocument({ ...document(), ...patch }), error => error instanceof EmailDocumentError);
  }
});
test('headers reject line breaks and formatting; empty drafts cannot be rendered for publication', () => {
  assert.throws(() => validateEmailDocument({ ...document(), subject: [{ type: 'hardBreak' }] }), code('HEADER_INVALID'));
  assert.throws(() => validateEmailDocument(document({ subject: [text('Synthetic\r\nheader')] })), code('SOURCE_TEXT'));
  assert.throws(() => validateEmailDocument(document({ subject: [{ type: 'text', text: 'Synthetic', marks: [{ type: 'bold' }] }] })), code('HEADER_INVALID'));
  assert.throws(() => renderSyntheticEmailDocument(document({ subject: [] })), code('SUBJECT_INVALID'));
  assert.throws(() => renderSyntheticEmailDocument(document({ body: [paragraph([])] })), code('BODY_EMPTY'));
});
test('static links compile visibly in both alternatives and reject unsafe or credential-bearing forms', () => {
  const source = document({ body: [paragraph([{ type: 'text', text: 'Public information', marks: [{ type: 'bold' }, { type: 'link', href: 'https://example.invalid/information' }] }])] });
  const rendered = renderSyntheticEmailDocument(source); assert.match(rendered.html, /<a href="https:\/\/example.invalid\/information"/);
  assert.equal(rendered.text, 'Public information (https://example.invalid/information)');
  assert.equal(safeEmailLink('mailto:team@example.invalid'), 'mailto:team@example.invalid');
  assert.equal(safeEmailLink('HTTPS://EXAMPLE.invalid/info'), 'HTTPS://EXAMPLE.invalid/info');
  assert.equal(safeEmailLink('MAILTO:team@example.invalid'), 'MAILTO:team@example.invalid');
  for (const href of ['https://example.invalid/\\path','mailto:group:team@example.invalid','mailto:"team"@example.invalid']) assert.throws(() => safeEmailLink(href), code('LINK_INVALID'));
  for (const href of ['javascript:invalid', 'data:text/html,invalid', 'http://example.invalid/', 'https://user:password@example.invalid/',
    'https://example.invalid/?token=sample', 'https://example.invalid/#sample', 'mailto:team@example.invalid?subject=unapproved', ' https://example.invalid/']) {
    assert.throws(() => safeEmailLink(href), code('LINK_INVALID'));
  }
});
test('lists, heading, quote, rule, line break and canonical formatting preserve text semantics', () => {
  const source = document({ body: [
    { type: 'heading', id: randomUUID(), level: 2, align: 'center', content: [text('Synthetic heading')] },
    { type: 'bulletList', id: randomUUID(), content: [{ type: 'listItem', id: randomUUID(), content: [paragraph([text('First'), { type: 'hardBreak' }, text('Continuation')])] }] },
    { type: 'blockquote', id: randomUUID(), content: [paragraph([text('Synthetic quote')])] },
    { type: 'horizontalRule', id: randomUUID() },
  ] });
  const result = renderSyntheticEmailDocument(source); assert.match(result.html, /<h2/); assert.match(result.html, /<ul/); assert.match(result.html, /<blockquote/); assert.match(result.html, /<hr /);
  assert.match(result.text, /- First\nContinuation/); assert.match(result.text, /> Synthetic quote/);
});
test('manual alternative is explicitly different and still uses typed fields without formatting', () => {
  const result = renderSyntheticEmailDocument(document({ plainText: { mode: 'authored', content: [text('Synthetic alternative '), field('booking.reference')] } }));
  assert.equal(result.plainTextDiffers, true); assert.equal(result.text, 'Synthetic alternative SYN-BOOKING-001'); assert.match(result.generatedText, /Željeni/);
  assert.throws(() => validateEmailDocument(document({ plainText: { mode: 'authored', content: [{ type: 'text', text: 'Styled', marks: [{ type: 'italic' }] }] } })), code('HEADER_INVALID'));
});
test('missing and worst-case values fail visibly instead of clipping or substituting', () => {
  assert.throws(() => renderSyntheticEmailDocument(document(), 'missing'), code('FIELD_MISSING'));
  const source = document({ subject: [field('organization.name'), text(' / '), field('organization.name')] });
  assert.throws(() => renderSyntheticEmailDocument(source, 'long'), code('SUBJECT_INVALID'));
  const normal = renderSyntheticEmailDocument(document(), 'long'); assert.match(normal.text, /SŽ/);
});
test('stable IDs, bounded node depth and bounded source size reject unsafe expansion', () => {
  const block = paragraph([text('Synthetic')]); assert.throws(() => validateEmailDocument(document({ body: [block, block] })), code('SOURCE_ID'));
  assert.throws(() => validateEmailDocument(document({ body: Array.from({ length: 201 }, () => paragraph([text('Synthetic')])) })), code('SOURCE_LIMIT'));
  let nested: EmailBlock = paragraph([text('Synthetic')]);
  for (let index = 0; index < 10; index++) nested = { type: 'blockquote', id: randomUUID(), content: [nested] };
  assert.throws(() => validateEmailDocument(document({ body: [nested] })), code('SOURCE_LIMIT'));
  assert.throws(() => validateEmailDocument(document({ body: [paragraph([text('S'.repeat(2001))])] })), code('SOURCE_TEXT'));
});
test('plain-text regeneration preserves typed fields with fresh IDs instead of materializing synthetic values', () => {
  const source = document(), before = JSON.stringify(source), content = generateEmailPlainTextAlternative(source);
  const generated = renderSyntheticEmailDocument(source);
  const authored = renderSyntheticEmailDocument({ ...source, plainText: { mode: 'authored', content } });
  assert.equal(authored.text, generated.generatedText); assert.equal(authored.plainTextDiffers, false);
  assert.equal(JSON.stringify(source), before); assert.ok(!JSON.stringify(content).includes('SYN-BOOKING-001'));
  const bodyIds = new Set(source.body.flatMap(block => block.type === 'paragraph' ? block.content.filter(node => node.type === 'field').map(node => node.id) : []));
  const fields = content.filter(node => node.type === 'field'); assert.equal(fields.length, 2);
  assert.ok(fields.every(node => !bodyIds.has(node.id)));
  assert.notDeepEqual(generateEmailPlainTextAlternative(source), content);
});
test('regenerated list, quote, rule and static-link semantics match generated plain text across synthetic profiles', () => {
  const source = document({ body: [
    { type: 'blockquote', id: randomUUID(), content: [paragraph([text('Synthetic quote'), { type: 'hardBreak' }, field('booking.reference')]), paragraph([text('Ž 😀')])] },
    { type: 'orderedList', id: randomUUID(), content: [{ type: 'listItem', id: randomUUID(), content: [paragraph([field('booking.startsAt')])]},
      { type: 'listItem', id: randomUUID(), content: [paragraph([{ type: 'text', text: 'Public info', marks: [{ type: 'link', href: 'https://example.invalid/information' }] }])]}] },
    { type: 'horizontalRule', id: randomUUID() },
  ] });
  const content = generateEmailPlainTextAlternative(source);
  for (const profile of ['normal','long'] as const) {
    assert.equal(renderSyntheticEmailDocument({ ...source, plainText: { mode: 'authored', content } }, profile).text, renderSyntheticEmailDocument(source, profile).generatedText);
  }
  assert.equal(content.some(node => node.type !== 'hardBreak' && node.marks.length > 0), false);
  assert.ok(JSON.stringify(content).includes('https://example.invalid/information'));
});
