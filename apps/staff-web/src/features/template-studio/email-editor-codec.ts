import type { JSONContent } from '@tiptap/core';
import type { BookingEmailField, EmailBlock, EmailInline, EmailMark } from '../../../../../packages/contracts/email-document.js';

const fields: readonly BookingEmailField[] = ['organization.name', 'booking.reference', 'booking.title', 'booking.startsAt', 'booking.endsAt', 'booking.timezone', 'booking.publicVenue'];
const markOrder = ['bold', 'italic', 'underline', 'strike', 'link'];
const invalid = (): never => { throw new TypeError('The editor contains unsupported content. Keep the current saved revision and review the diagnostics.'); };
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
function attributes(node: JSONContent, allowed: readonly string[]): Record<string, unknown> {
  const value: unknown = node.attrs ?? {};
  if (!object(value) || Object.keys(value).some(key => !allowed.includes(key))) return invalid();
  return value;
}
function identity(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)) return invalid();
  return value;
}
export function publicEditorLink(value: string): string {
  if (value !== value.trim() || value.length > 2048 || /[\s\p{Cc}\p{Cs}\\]|%0[ad]/iu.test(value)) return invalid();
  let url: URL; try { url = new URL(value); } catch { return invalid(); }
  if (url.protocol === 'https:' && url.hostname && !url.username && !url.password && !url.search && !url.hash) return value;
  if (url.protocol === 'mailto:' && !url.search && !url.hash && !/[<>(),;:\[\]"\\]/u.test(value.slice(value.indexOf(':')+1)) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(url.pathname)) return value;
  return invalid();
}
function editorMarks(values: readonly EmailMark[]): NonNullable<JSONContent['marks']> {
  return values.map(mark => mark.type === 'link' ? { type: 'link', attrs: { href: publicEditorLink(mark.href) } } : { type: mark.type });
}
function portableMarks(values: JSONContent['marks']): EmailMark[] {
  const seen = new Set<string>();
  return (values ?? []).map((mark): EmailMark => {
    if (!markOrder.includes(mark.type) || seen.has(mark.type)) return invalid();
    seen.add(mark.type);
    if (mark.type === 'link') {
      const value = attributes({ attrs: mark.attrs }, ['href']);
      if (typeof value.href !== 'string') return invalid();
      return { type: 'link', href: publicEditorLink(value.href) };
    }
    if (mark.attrs && Object.keys(mark.attrs).length) return invalid();
    return { type: mark.type as 'bold' | 'italic' | 'underline' | 'strike' };
  }).sort((a, b) => markOrder.indexOf(a.type) - markOrder.indexOf(b.type));
}
function editorInline(values: readonly EmailInline[]): JSONContent[] {
  return values.map(value => {
    if (value.type === 'hardBreak') return { type: 'hardBreak' };
    if (value.type === 'field') return { type: 'emailField', attrs: { id: value.id, key: value.key }, marks: editorMarks(value.marks) };
    return { type: 'text', text: value.text, marks: editorMarks(value.marks) };
  });
}
function portableInline(values: readonly JSONContent[], header: boolean, plain = false): EmailInline[] {
  return values.map(value => {
    if (value.type === 'hardBreak') { attributes(value, []); if (header || value.marks?.length) return invalid(); return { type: 'hardBreak' }; }
    const marks = portableMarks(value.marks);
    if ((header || plain) && marks.length) return invalid();
    if (value.type === 'emailField') {
      const attrs = attributes(value, ['id', 'key']);
      if (typeof attrs.key !== 'string' || !fields.includes(attrs.key as BookingEmailField) || value.content?.length) return invalid();
      return { type: 'field', id: identity(attrs.id), key: attrs.key as BookingEmailField, marks };
    }
    if (value.type !== 'text' || typeof value.text !== 'string' || !value.text || /[\p{Cc}\p{Cs}]/u.test(value.text)) return invalid();
    attributes(value, []);
    return { type: 'text', text: value.text, marks };
  });
}
function editorBlock(value: EmailBlock): JSONContent {
  if (value.type === 'horizontalRule') return { type: value.type, attrs: { id: value.id } };
  if (value.type === 'paragraph' || value.type === 'heading') return { type: value.type,
    attrs: { id: value.id, align: value.align, ...(value.type === 'heading' ? { level: value.level } : {}) }, content: editorInline(value.content) };
  if (value.type === 'blockquote') return { type: value.type, attrs: { id: value.id }, content: value.content.map(editorBlock) };
  return { type: value.type, attrs: { id: value.id, ...(value.type === 'orderedList' ? { start: 1 } : {}) },
    content: value.content.map(item => ({ type: 'listItem', attrs: { id: item.id }, content: item.content.map(editorBlock) })) };
}
export function emailBodyToEditor(value: readonly EmailBlock[]): JSONContent { return { type: 'doc', content: value.map(editorBlock) }; }
export function emailBodyFromEditor(value: JSONContent): EmailBlock[] {
  if (value.type !== 'doc' || !Array.isArray(value.content)) return invalid();
  const ids = new Set<string>(); let count = 0;
  function block(node: JSONContent, depth: number): EmailBlock {
    if (++count > 200 || depth > 8) return invalid();
    const attrs = attributes(node, node.type === 'orderedList' ? ['id', 'start', 'type'] : node.type === 'heading' ? ['id', 'align', 'level'] : node.type === 'paragraph' ? ['id', 'align'] : ['id']);
    const id = identity(attrs.id); if (ids.has(id)) return invalid(); ids.add(id);
    if (node.type === 'horizontalRule') return { type: 'horizontalRule', id };
    if (node.type === 'paragraph' || node.type === 'heading') {
      const align = attrs.align ?? 'start'; if (align !== 'start' && align !== 'center' && align !== 'end') return invalid();
      const content = portableInline(node.content ?? [], false);
      if (node.type === 'paragraph') return { type: 'paragraph', id, align, content };
      const level = attrs.level; if (level !== 1 && level !== 2 && level !== 3) return invalid();
      return { type: 'heading', id, level, align, content };
    }
    if (node.type === 'blockquote') return { type: 'blockquote', id, content: (node.content ?? []).map(child => block(child, depth + 1)) };
    if (node.type === 'bulletList' || node.type === 'orderedList') {
      if ((attrs.start !== undefined && attrs.start !== 1) || (attrs.type !== undefined && attrs.type !== null)) return invalid();
      const content = (node.content ?? []).map(item => {
        const itemAttrs = attributes(item, ['id']), itemId = identity(itemAttrs.id);
        if (item.type !== 'listItem' || ids.has(itemId) || !item.content?.length || item.content[0]?.type !== 'paragraph') return invalid();
        ids.add(itemId); if (++count > 200) return invalid();
        return { type: 'listItem' as const, id: itemId, content: item.content.map(child => block(child, depth + 1)) };
      });
      return { type: node.type, id, content };
    }
    return invalid();
  }
  return value.content.map(node => block(node, 0));
}
export function emailInlineToEditor(value: readonly EmailInline[], multiline = false): JSONContent {
  if (!multiline && value.some(node => node.type === 'hardBreak')) return invalid();
  return { type: 'doc', content: [{ type: 'paragraph', content: editorInline(value) }] };
}
export function emailInlineFromEditor(value: JSONContent, multiline = false): EmailInline[] {
  if (value.type !== 'doc' || !value.content?.length || (!multiline && value.content.length !== 1)) return invalid();
  const result: EmailInline[] = [];
  for (const [index, node] of value.content.entries()) {
    if (node.type !== 'paragraph') return invalid();
    if (index > 0) result.push({ type: 'hardBreak' });
    result.push(...portableInline(node.content ?? [], !multiline, multiline));
  }
  return result;
}
export function stableEmailValue(value: unknown): string {
  function stable(item: unknown): unknown {
    if (Array.isArray(item)) return item.map(stable);
    if (object(item)) return Object.fromEntries(Object.keys(item).sort().map(key => [key, stable(item[key])]));
    return item;
  }
  return JSON.stringify(stable(value));
}
