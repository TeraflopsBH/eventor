import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { buildApi } from '../src/server.js';
const organization = randomUUID(), member = randomUUID(), session = randomUUID(), template = randomUUID(), testId = randomUUID();
const root = `/organizations/${organization}/email-studio`;
const source = { schemaVersion: 1, purpose: 'booking_notice', mode: 'rich_email', locale: 'bs-BA', catalogueVersion: 'booking_notice_v1',
  subject: [{ type: 'text', text: 'Synthetic Ž', marks: [] }], preheader: [], plainText: { mode: 'generated' },
  body: [{ type: 'paragraph', id: randomUUID(), align: 'start', content: [{ type: 'field', id: randomUUID(), key: 'booking.startsAt', marks: [] }] }] };
function fixture(authenticated = true, deliveryReady = false) {
  let connections = 0; const calls: { sql: string; values: unknown[] }[] = [];
  const client = { async query(sql: string, values: unknown[] = []) {
    calls.push({ sql, values });
    return { rows: sql.includes('read_email_studio_context') ? [{ result: { actorMembershipId: member, policy: null, policyChoices: [], verifiedSelfEmail: deliveryReady ? 'self@example.invalid' : null, canManageDelivery: deliveryReady, canTestSend: deliveryReady, smtpConfigured: deliveryReady, legacyTemplateCount: 0 } }]
      : sql.includes('list_email_studio_templates') ? [{ result: { items: [], total: 0, offset: 0 } }] : [] };
  }, release() {} };
  const app = buildApi({ pool: { connect: async () => { connections++; return client; } } as unknown as Pool,
    authenticateStaff: async () => authenticated ? { organizationId: organization, membershipId: member, userId: member, sessionId: session } : null,
    verifyMutationOrigin: async () => true });
  return { app, calls, get connections() { return connections; } };
}
test('Studio rejects executable source, copied actuals and coerced source before SQL', async () => {
  const f = fixture();
  try {
    for (const patch of [{ schemaVersion: '1' }, { purpose: 'invitation' }, { rawHtml: '<img src="https://example.invalid/never-fetch">' },
      { subject: [{ type: 'text', text: 'Header\r\nBcc: other@example.invalid', marks: [] }] },
      { body: [{ type: 'image', src: 'https://example.invalid/never-fetch' }] },
      { subject: [{ type: 'field', id: randomUUID(), key: 'guest.private_notes', marks: [] }] }]) {
      const response = await f.app.inject({ method: 'POST', url: root+'/preview', payload: { source: { ...source, ...patch }, profile: 'normal' } });
      assert.equal(response.statusCode, 400); assert.match(response.headers['cache-control']!, /no-store/);
    }
    assert.equal((await f.app.inject({ method: 'POST', url: root+'/preview', payload: { source, profile: 'normal', actorMembershipId: member } })).statusCode, 400);
    assert.equal(f.connections, 0);
  } finally { await f.app.close(); }
});
test('Studio publication and policy require exact original JSON types and explicit review', async () => {
  const f = fixture(), input = { expectedVersion: 1, reviewFingerprint: 'a'.repeat(64), reviewed: true, reason: 'Synthetic exact review' };
  try {
    for (const patch of [{ expectedVersion: '1' }, { reviewed: 'true' }, { reviewed: 1 }, { manifest: {} }, { actorMembershipId: member }]) {
      assert.equal((await f.app.inject({ method: 'POST', url: root+`/templates/${template}/commands`, payload: { commandId: randomUUID(), action: 'publish', input: { ...input, ...patch } } })).statusCode, 400);
    }
    assert.equal((await f.app.inject({ method: 'POST', url: root+'/policy/commands', payload: { commandId: randomUUID(), input: { ...input, expectedVersion: 0, mode: 'single_operator', acknowledgedPolicy: 'true' } } })).statusCode, 400);
    assert.equal(f.connections, 0);
  } finally { await f.app.close(); }
});
test('Studio self-test cannot accept alternate recipients, provider settings, fabricated outcomes or coerced acknowledgement', async () => {
  const f = fixture(), input = { publicationVersion: 2, reviewExpiresAt: '2031-01-01T10:00:00Z', reviewFingerprint: 'a'.repeat(64), reviewed: true,
    acknowledgedSyntheticSelfOnly: true, acknowledgedUncertainTestIds: [], reason: 'Synthetic explicit self-test' };
  try {
    for (const patch of [{ recipient: 'other@example.invalid' }, { smtp: { host: 'unapproved.example.invalid' } }, { status: 'submitted' },
      { acknowledgedSyntheticSelfOnly: 'true' }, { acknowledgedUncertainTestIds: '' }, { publicationVersion: '2' }, { source }, { reviewExpiresAt: null }]) {
      assert.equal((await f.app.inject({ method: 'POST', url: root+`/templates/${template}/self-tests/${testId}/commands`, payload: { commandId: randomUUID(), input: { ...input, ...patch } } })).statusCode, 400);
    }
    assert.equal(f.connections, 0);
  } finally { await f.app.close(); }
});
test('Studio binds the actual selected session and its synthetic catalogue; no arbitrary data projection', async () => {
  const f = fixture(), anonymous = fixture(false);
  try {
    const context = await f.app.inject({ method: 'GET', url: root+'/context' });
    assert.equal(context.statusCode, 200); assert.match(context.headers['cache-control']!, /no-store/);
    assert.deepEqual(f.calls.find(call => call.sql.includes('read_email_studio_context'))?.values, [organization, member, session]);
    assert.ok(context.json().data.catalogue.every((field: { liveProjectionSupported: boolean }) => field.liveProjectionSupported === false));
    const preview = await f.app.inject({ method: 'POST', url: root+'/preview', payload: { source, profile: 'normal' } });
    assert.equal(preview.statusCode, 200); assert.equal(preview.json().data.render.text, '15.06.2031 18:00');
    const denied = await anonymous.app.inject({ method: 'GET', url: root+'/context' });assert.equal(denied.statusCode,401);assert.match(denied.headers['cache-control']!,/no-store/);assert.equal(anonymous.connections,0);
  } finally { await f.app.close(); await anonymous.app.close(); }
});
test('Studio scope, pagination and framing cannot smuggle authority or bypass required command headers', async () => {
  const f = fixture();
  try {
    for (const query of ['offset=01','offset=0&offset=1','offset=100001','actor='+member]) {
      assert.equal((await f.app.inject({ method: 'GET', url: root+'/templates?'+query })).statusCode, 400);
    }
    assert.equal((await f.app.inject({ method: 'GET', url: root.replace(organization, template)+'/context' })).statusCode, 403);
    assert.equal((await f.app.inject({ method: 'POST', url: root+`/templates/${template}/commands`, payload: { commandId: randomUUID(), action: 'save', input: { expectedVersion: 0, title: 'Synthetic valid draft', source, reason: 'Synthetic save' } } })).statusCode, 400);
    assert.equal(f.connections, 0);
  } finally { await f.app.close(); }
});
test('Studio does not advertise self-test capability when host encryption is unavailable', async () => {
  const f = fixture(true,true);
  try {
    const response = await f.app.inject({ method: 'GET', url: root+'/context' });
    assert.equal(response.statusCode,200);assert.equal(response.json().data.canManageDelivery,true);
    assert.equal(response.json().data.smtpConfigured,true);assert.equal(response.json().data.verifiedSelfEmail,'self@example.invalid');
    assert.equal(response.json().data.canTestSend,false);
  } finally { await f.app.close(); }
});

test('Studio malformed and oversized JSON stays private before SQL validation', async () => {
  const f = fixture();
  try {
    const malformed = await f.app.inject({ method: 'POST', url: root+'/preview', headers: { 'content-type': 'application/json' }, payload: '{broken' });
    assert.equal(malformed.statusCode,400);assert.match(malformed.headers['cache-control']!,/no-store/);
    const oversized = await f.app.inject({ method: 'POST', url: root+'/preview', payload: { source: { body: 'S'.repeat(310*1024) }, profile: 'normal' } });
    assert.equal(oversized.statusCode,413);assert.match(oversized.headers['cache-control']!,/no-store/);assert.equal(f.connections,0);
  } finally { await f.app.close(); }
});
