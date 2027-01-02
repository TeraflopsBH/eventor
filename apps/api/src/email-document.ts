import { createHash, randomUUID } from 'node:crypto';
import type { BookingEmailField, EmailDocument, EmailInline, EmailBlock, EmailRender } from '../../../packages/contracts/email-document.js';

export class EmailDocumentError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'EmailDocumentError'; }
}
function fail(code: string, message: string): never { throw new EmailDocumentError(code, message); }
const fieldDefinitions = {
  'organization.name': { type: 'text', maximum: 250, sample: 'Synthetic event team' },
  'booking.reference': { type: 'text', maximum: 80, sample: 'SYN-BOOKING-001' },
  'booking.title': { type: 'text', maximum: 250, sample: 'Synthetic booking Željeni susret' },
  'booking.startsAt': { type: 'instant', maximum: 40, sample: '2031-06-15T16:00:00Z' },
  'booking.endsAt': { type: 'instant', maximum: 40, sample: '2031-06-15T18:00:00Z' },
  'booking.timezone': { type: 'timeZone', maximum: 80, sample: 'Europe/Sarajevo' },
  'booking.publicVenue': { type: 'text', maximum: 250, sample: 'Synthetic public venue' },
} as const;
export const bookingEmailCatalogue = Object.freeze(Object.entries(fieldDefinitions).map(([key, value]) => Object.freeze({
  key: key as BookingEmailField, type: value.type, maximum: value.maximum, nullable: false,
  purpose: 'booking_notice' as const, channel: 'email' as const, sample: value.sample,
  liveProjectionSupported: false,
})));

/** Regenerate source, not rendered sample values: typed bindings survive editing. */
export function generateEmailPlainTextAlternative(value: unknown): readonly EmailInline[] {
  const source = validateEmailDocument(value), result: EmailInline[] = [];
  function literal(text: string): EmailInline[] {
    const points = [...text], nodes: EmailInline[] = [];
    for (let index = 0; index < points.length; index += 2000) nodes.push({ type: 'text', text: points.slice(index, index + 2000).join(''), marks: [] });
    return nodes;
  }
  const breaks = (count: number): EmailInline[] => Array.from({ length: count }, () => ({ type: 'hardBreak' as const }));
  function inline(nodes: readonly EmailInline[]): EmailInline[] {
    return nodes.flatMap((node): EmailInline[] => {
      if (node.type === 'hardBreak') return [{ type: 'hardBreak' }];
      const base: EmailInline = node.type === 'field' ? { type: 'field', id: randomUUID(), key: node.key, marks: [] } : { type: 'text', text: node.text, marks: [] };
      const link = node.marks.find(mark => mark.type === 'link');
      return [base, ...(link?.type === 'link' ? literal(' ('+link.href+')') : [])];
    });
  }
  function body(nodes: readonly EmailBlock[]): EmailInline[] {
    return nodes.flatMap((node, index): EmailInline[] => {
      let content: EmailInline[];
      if (node.type === 'horizontalRule') content = literal('---');
      else if (node.type === 'blockquote') {
        content = [...literal('> '), ...body(node.content).flatMap(item => item.type === 'hardBreak' ? [item, ...literal('> ')] : [item])];
      } else if (node.type === 'bulletList' || node.type === 'orderedList') {
        content = node.content.flatMap((item, ordinal) => [...(ordinal ? breaks(1) : []), ...literal(node.type === 'bulletList' ? '- ' : `${ordinal+1}. `), ...body(item.content)]);
      } else content = inline(node.content);
      return [...(index ? breaks(2) : []), ...content];
    });
  }
  result.push(...body(source.body));
  validateEmailDocument({ ...source, plainText: { mode: 'authored', content: result } });
  return result;
}
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
function exact(value: unknown, keys: readonly string[]): asserts value is Record<string, unknown> {
  if (!isObject(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) {
    fail('SOURCE_FIELDS', 'Only the complete documented email source fields are accepted.');
  }
}
function array(value: unknown, maximum: number): asserts value is unknown[] {
  if (!Array.isArray(value) || value.length > maximum) fail('SOURCE_LIMIT', 'Email source exceeds the supported collection bounds.');
}
function text(value: unknown, maximum: number, empty = false): asserts value is string {
  if (typeof value !== 'string' || [...value].length > maximum || (!empty && value.length === 0) || /[\p{Cc}\p{Cs}]/u.test(value)) {
    fail('SOURCE_TEXT', 'Email text must be bounded valid Unicode without control characters.');
  }
}
export function safeEmailLink(value: unknown): string {
  text(value, 2048);
  if (value !== value.trim() || /[\s\\]|%0[ad]/i.test(value)) fail('LINK_INVALID', 'Use a public static HTTPS or simple email link.');
  let url: URL;
  try { url = new URL(value); } catch { return fail('LINK_INVALID', 'Use a public static HTTPS or simple email link.'); }
  if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash && !!url.hostname) return value;
  if (url.protocol === 'mailto:' && !url.search && !url.hash && !/[<>(),;:\[\]"\\]/u.test(value.slice(value.indexOf(':')+1)) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(url.pathname)) return value;
  return fail('LINK_INVALID', 'Use a public static HTTPS or simple email link; query, fragment and credential links are unsupported.');
}

/** Portable bounded source validation; no HTML parsing, I/O, arbitrary traversal or evaluation. */
export function validateEmailDocument(value: unknown): EmailDocument {
  exact(value, ['schemaVersion', 'purpose', 'mode', 'locale', 'catalogueVersion', 'subject', 'preheader', 'body', 'plainText']);
  if (value.schemaVersion !== 1 || value.purpose !== 'booking_notice' || value.mode !== 'rich_email'
    || typeof value.locale !== 'string' || !['bs-BA', 'en'].includes(value.locale) || value.catalogueVersion !== 'booking_notice_v1') {
    fail('SOURCE_VERSION', 'Unsupported email source, purpose, locale or field catalogue.');
  }
  let bytes: number;
  try { bytes = Buffer.byteLength(JSON.stringify(value), 'utf8'); } catch { return fail('SOURCE_FIELDS', 'Email source must be a JSON document.'); }
  if (bytes > 262144) fail('SOURCE_LIMIT', 'Email source exceeds256KiB.');
  const ids = new Set<string>(), markOrder = ['bold', 'italic', 'underline', 'strike', 'link'];
  let nodes = 0, blocks = 0, characters = 0, links = 0;
  function node() { if (++nodes > 2000) fail('SOURCE_LIMIT', 'Email source exceeds2000 nodes.'); }
  function id(value: unknown) {
    if (typeof value !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value) || ids.has(value)) {
      fail('SOURCE_ID', 'Email blocks and typed fields require unique stable lowercase UUIDs.');
    }
    ids.add(value);
  }
  function inline(values: unknown, header: boolean, plain = false) {
    array(values, header ? 30 : 1000);
    for (const item of values) {
      node(); if (!isObject(item)) fail('SOURCE_NODE', 'Unsupported email inline node.');
      if (item.type === 'hardBreak') { exact(item, ['type']); if (header) fail('HEADER_INVALID', 'Email subject/preheader cannot contain line breaks.'); continue; }
      if (item.type === 'text') { exact(item, ['type', 'text', 'marks']); text(item.text, 2000); characters += [...item.text].length; }
      else if (item.type === 'field') {
        exact(item, ['type', 'id', 'key', 'marks']); id(item.id);
        if (typeof item.key !== 'string' || !Object.hasOwn(fieldDefinitions, item.key)) fail('FIELD_UNSUPPORTED', 'Choose a field from the current purpose-specific catalogue.');
      } else fail('SOURCE_NODE', 'Unsupported email inline node.');
      array(item.marks, 5); let previous = -1;
      if ((header || plain) && item.marks.length) fail('HEADER_INVALID', 'Headers and the plain-text alternative cannot contain rich formatting.');
      for (const mark of item.marks) {
        if (!isObject(mark) || typeof mark.type !== 'string') fail('SOURCE_MARK', 'Unsupported email formatting.');
        const rank = markOrder.indexOf(mark.type);
        if (rank < 0 || rank <= previous) fail('SOURCE_MARK', 'Use unique supported formatting in canonical order.');
        previous = rank;
        if (mark.type === 'link') { exact(mark, ['type', 'href']); safeEmailLink(mark.href); if (++links > 20) fail('SOURCE_LIMIT', 'Email source supports at most20 static links.'); }
        else exact(mark, ['type']);
      }
      if (characters > 24000) fail('SOURCE_LIMIT', 'Email source exceeds24000 literal characters.');
    }
  }
  function block(values: unknown, depth: number, inList = false) {
    array(values, 200); if (depth > 8) fail('SOURCE_LIMIT', 'Email nesting exceeds eight levels.');
    for (const item of values) {
      node(); if (++blocks > 200 || !isObject(item)) fail('SOURCE_LIMIT', 'Email source exceeds200 supported blocks.');
      id(item.id);
      if (item.type === 'paragraph' || item.type === 'heading') {
        exact(item, item.type === 'heading' ? ['type', 'id', 'level', 'align', 'content'] : ['type', 'id', 'align', 'content']);
        if (typeof item.align !== 'string' || !['start', 'center', 'end'].includes(item.align) || (item.type === 'heading' && (typeof item.level !== 'number' || ![1, 2, 3].includes(item.level)))) fail('SOURCE_NODE', 'Unsupported email alignment or heading.');
        if (item.type === 'heading' && typeof item.level !== 'number') fail('SOURCE_NODE', 'Heading level must be a number.');
        inline(item.content, false);
      } else if (item.type === 'horizontalRule') exact(item, ['type', 'id']);
      else if (item.type === 'blockquote') { exact(item, ['type', 'id', 'content']); block(item.content, depth + 1); }
      else if (item.type === 'bulletList' || item.type === 'orderedList') {
        exact(item, ['type', 'id', 'content']); array(item.content, 200);
        if (!item.content.length) fail('SOURCE_NODE', 'Email lists need a list item.');
        block(item.content, depth + 1, true);
      } else if (item.type === 'listItem' && inList) {
        exact(item, ['type', 'id', 'content']); array(item.content, 200);
        if (!isObject(item.content[0]) || item.content[0].type !== 'paragraph') fail('SOURCE_NODE', 'A list item starts with a paragraph.');
        block(item.content, depth + 1);
      } else fail('SOURCE_NODE', 'Unsupported email block; images, HTML, tables and executable content are unavailable in this adapter.');
      if (inList && item.type !== 'listItem') fail('SOURCE_NODE', 'Lists accept only list items.');
    }
  }
  inline(value.subject, true); inline(value.preheader, true); block(value.body, 0);
  if (!isObject(value.plainText)) fail('SOURCE_FIELDS', 'Choose a generated or explicitly authored plain-text alternative.');
  if (value.plainText.mode === 'generated') exact(value.plainText, ['mode']);
  else if (value.plainText.mode === 'authored') { exact(value.plainText, ['mode', 'content']); inline(value.plainText.content, false, true); }
  else fail('SOURCE_FIELDS', 'Choose a generated or explicitly authored plain-text alternative.');
  return value as unknown as EmailDocument;
}

const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
function date(value: string, locale: EmailDocument['locale'], zone: string): string {
  const instant = new Date(value); if (!Number.isFinite(instant.getTime())) return fail('FIELD_INVALID', 'A date field is not a valid instant.');
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(instant);
    const p = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return locale === 'bs-BA' ? `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}` : `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
  } catch { return fail('FIELD_INVALID', 'A date field has an unsupported timezone.'); }
}

export function renderSyntheticEmailDocument(input: unknown, profile: EmailRender['profile'] = 'normal'): EmailRender {
  const source = validateEmailDocument(input);
  if (!['normal', 'long', 'missing'].includes(profile)) fail('PROJECTION_INVALID', 'Choose a documented synthetic profile.');
  const used = new Set<BookingEmailField>();
  const values = Object.fromEntries(Object.entries(fieldDefinitions).map(([key, definition]) => [key,
    profile === 'long' && definition.type === 'text' ? 'S' + 'Ž'.repeat(definition.maximum - 1) : definition.sample]));
  if (profile === 'missing') delete values['booking.reference'];
  function resolve(key: BookingEmailField): string {
    used.add(key); const definition = fieldDefinitions[key], value = values[key];
    if (typeof value !== 'string') return fail('FIELD_MISSING', `Required field is unavailable: ${key}`);
    text(value, definition.maximum);
    return definition.type === 'instant' ? date(value, source.locale, values['booking.timezone']!) : value;
  }
  function inline(content: readonly EmailInline[], html: boolean): string {
    return content.map(item => {
      if (item.type === 'hardBreak') return html ? '<br>' : '\n';
      const literal = item.type === 'field' ? resolve(item.key) : item.text;
      let result = html ? escape(literal) : literal;
      for (const mark of item.marks) {
        if (mark.type === 'link') result = html ? `<a href="${escape(mark.href)}" rel="noreferrer noopener">${result}</a>` : `${result} (${mark.href})`;
        else if (html) { const tag = { bold: 'strong', italic: 'em', underline: 'u', strike: 's' }[mark.type]; result = `<${tag}>${result}</${tag}>`; }
      }
      return result;
    }).join('');
  }
  function blocks(content: readonly EmailBlock[], html: boolean): string {
    return content.map(item => {
      if (item.type === 'horizontalRule') return html ? '<hr style="border:0;border-top:1px solid #666;margin:16px 0">' : '---';
      if (item.type === 'blockquote') { const value = blocks(item.content, html); return html ? `<blockquote style="margin:0 0 12px;padding-left:12px;border-left:3px solid #666">${value}</blockquote>` : value.split('\n').map(line => '> ' + line).join('\n'); }
      if (item.type === 'bulletList' || item.type === 'orderedList') {
        const tag = item.type === 'bulletList' ? 'ul' : 'ol';
        const values = item.content.map((entry, index) => html ? `<li>${blocks(entry.content, true)}</li>` : (item.type === 'bulletList' ? '- ' : `${index + 1}. `) + blocks(entry.content, false));
        return html ? `<${tag} style="margin:0 0 12px;padding-left:24px">${values.join('')}</${tag}>` : values.join('\n');
      }
      const value = inline(item.content, html), tag = item.type === 'heading' ? `h${item.level}` : 'p';
      const alignment = item.align === 'end' ? 'right' : item.align === 'center' ? 'center' : 'left';
      return html ? `<${tag} style="margin:0 0 12px;text-align:${alignment}">${value || '<br>'}</${tag}>` : value;
    }).join(html ? '' : '\n\n');
  }
  const subject = inline(source.subject, false), preheader = inline(source.preheader, false);
  if (!subject.trim() || [...subject].length > 300 || Buffer.byteLength(subject) > 1024) fail('SUBJECT_INVALID', 'Rendered subject must be nonempty and within300 characters/1024UTF8 bytes.');
  if ([...preheader].length > 500) fail('PREHEADER_INVALID', 'Rendered preheader exceeds500 characters.');
  const generatedText = blocks(source.body, false).trimEnd();
  const plain = source.plainText.mode === 'generated' ? generatedText : inline(source.plainText.content, false);
  if (!generatedText.trim() || !plain.trim()) fail('BODY_EMPTY', 'A rendered email needs meaningful HTML and plain-text content.');
  const html = `<!doctype html><html lang="${source.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:24px;font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#111;background:#fff">${preheader ? `<div aria-hidden="true" style="display:none;max-height:0;overflow:hidden">${escape(preheader)}</div>` : ''}${blocks(source.body, true)}</body></html>`;
  if (Buffer.byteLength(html) > 262144 || Buffer.byteLength(plain) > 131072) fail('OUTPUT_LIMIT', 'Rendered email exceeds its bounded output size.');
  const usedFields = [...used].sort();
  // This digest binds output/version/projection. Publication separately binds the authoritative stored source and policy.
  const outputDigest = createHash('sha256').update(JSON.stringify(['rich_email_v1', 'booking_notice_v1', 'synthetic_booking_notice_v1', profile, source.locale, subject, preheader, html, plain, usedFields])).digest('hex');
  return { rendererVersion: 'rich_email_v1', catalogueVersion: 'booking_notice_v1', projectionType: 'synthetic_booking_notice_v1', profile,
    locale: source.locale, subject, preheader, html, text: plain, generatedText, plainTextDiffers: plain !== generatedText, usedFields, outputDigest };
}
