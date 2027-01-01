import test from 'node:test';
import assert from 'node:assert/strict';
import type { Pool } from 'pg';
import { buildApi } from '../src/server.js';
const organization = '10000000-0000-4000-8000-000000000001';
const member = '10000000-0000-4000-8000-000000000002', session = '10000000-0000-4000-8000-000000000003';
const series = '10000000-0000-4000-8000-000000000004', root = `/organizations/${organization}/event-series`;
const configuration = { title: 'Synthetic recurrence', timezoneName: 'Europe/Sarajevo', startsAtLocal: '2027-10-31T02:30',
  frequency: 'weekly', interval: 1, count: 3, durationSeconds: 3600, exclusions: [], overrides: [] };
function fixture(authenticated = true) {
  let connections = 0; const calls: { sql: string; values: unknown[] }[] = [];
  const client = { async query(sql: string, values: unknown[] = []) { calls.push({ sql, values }); return { rows: sql.includes('list_event_series') ? [{ result: { series: [], nextOffset: null } }] : [] }; }, release() {} };
  const app = buildApi({ pool: { connect: async () => { connections++; return client; } } as unknown as Pool,
    authenticateStaff: async () => authenticated ? { organizationId: organization, membershipId: member, userId: member, sessionId: session } : null,
    verifyMutationOrigin: async () => true });
  return { app, calls, get connections() { return connections; } };
}
test('series rejects coerced recurrence, copied actuals and forged identities before SQL', async () => {
  const f = fixture();
  try {
    for (const patch of [{ count: '3' }, { count: null }, { frequency: 'arbitrary-command' }, { guests: [] },
      { count: 101 }, { overrides: [{ ordinal: 1, startsAtLocal: '2027-10-31T02:30', title: 'Bad', durationSeconds: '60' }] }]) {
      const response = await f.app.inject({ method: 'POST', url: root + '/' + series + '/preview', payload: { configuration: { ...configuration, ...patch }, choices: [] } });
      assert.equal(response.statusCode, 400);
    }
    assert.equal((await f.app.inject({ method: 'POST', url: root + '/' + series + '/preview', payload: { configuration, choices: [], actorMembershipId: member } })).statusCode, 400);
    assert.equal(f.connections, 0);
  } finally { await f.app.close(); }
});
test('series commands reject synthetic child receipts and coerced review flags before SQL', async () => {
  const f = fixture();
  const input = { configuration, choices: [{ ordinal: 1, startsAt: '2027-10-31T00:30:00Z' }], expectedVersion: 0,
    sourceFingerprint: 'a'.repeat(64), reviewFingerprint: 'b'.repeat(64), reviewed: true, acknowledgedIndependentDrafts: true, reason: 'Synthetic review' };
  try {
    for (const patch of [{ reviewed: 'true' }, { expectedVersion: '0' }, { created: [{ eventId: series }] }, { acknowledgedIndependentDrafts: 1 }]) {
      assert.equal((await f.app.inject({ method: 'POST', url: root + '/' + series + '/commands', payload: { commandId: series, input: { ...input, ...patch } } })).statusCode, 400);
    }
    assert.equal(f.connections, 0);
  } finally { await f.app.close(); }
});
test('series scope and query framing cannot be supplied by a caller', async () => {
  const f = fixture();
  try {
    for (const url of [root + '?offset=01', root + '?offset=0&offset=1', root + '?offset=100001', root + '?actor=' + member]) {
      assert.equal((await f.app.inject({ method: 'GET', url })).statusCode, 400);
    }
    assert.equal((await f.app.inject({ method: 'GET', url: root.replace(organization, series) })).statusCode, 403);
    assert.equal(f.connections, 0);
  } finally { await f.app.close(); }
});
test('series reads bind the actual selected session and require authentication', async () => {
  const f = fixture(), anonymous = fixture(false);
  try {
    const response = await f.app.inject({ method: 'GET', url: root });
    assert.equal(response.statusCode, 200); assert.match(response.headers['cache-control']!, /no-store/);
    assert.deepEqual(f.calls.find(call => call.sql.includes('list_event_series'))?.values, [organization, member, session, 0]);
    assert.equal((await anonymous.app.inject({ method: 'GET', url: root })).statusCode, 401);
    assert.equal(anonymous.connections, 0);
  } finally { await f.app.close(); await anonymous.app.close(); }
});
