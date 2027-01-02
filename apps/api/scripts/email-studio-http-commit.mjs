import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { studioDocument } from './email-studio-fixture.mjs';

/** A fixture-only deferred wait precedes the real command guard at COMMIT. */
export async function verifyStudioHttpCommit({ owner, env, f, login, send, root }) {
  await login('preparer');
  const controller = new pg.Client({ connectionString: env.ADMIN_URL });
  const lock = randomBytes(6).readUIntBE(0, 6).toString();
  const name = 'ci_studio_commit_' + randomBytes(8).toString('hex');
  const key = randomUUID(), id = randomUUID();
  let installed = false, held = false, outcome;
  await controller.connect();
  try {
    await f.owner(async () => {
      // Only the newly authenticated session is finite; no production timing changes.
      const sessions = (await owner.query(`SELECT id FROM eogp.user_sessions WHERE organization_id=$1 AND membership_id=$2
        AND revoked_at IS NULL AND id<>$3 ORDER BY created_at DESC LIMIT 1`, [f.org, f.actors.preparer.member, f.actors.preparer.session])).rows;
      assert.equal(sessions.length, 1);
      await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '4 seconds' WHERE id=$1", [sessions[0].id]);
      await owner.query(`CREATE FUNCTION eogp.${name}() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
        PERFORM pg_advisory_xact_lock(${lock}::bigint);RETURN NULL;END$$`);
      await owner.query(`CREATE CONSTRAINT TRIGGER ${name} AFTER INSERT ON eogp.idempotency_records
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
        WHEN(NEW.organization_id='${f.org}'::uuid AND NEW.operation_id='email.studio.revision') EXECUTE FUNCTION eogp.${name}()`);
    });
    installed = true;
    const before = await f.studioEffects();
    await controller.query('SELECT pg_advisory_lock($1::bigint)', [lock]); held = true;
    outcome = send('preparer', root + '/templates/' + id + '/commands', {
      method: 'POST', idempotency: key, expected: 403,
      body: { commandId: randomUUID(), action: 'save', input: { expectedVersion: 0, title: 'Synthetic HTTP final commit expiry', source: studioDocument(), reason: 'Synthetic deferred authority regression' } },
    }).then(value => ({ value }), error => ({ error }));
    const deadline = Date.now() + 10000;
    for (;;) {
      const blocked = (await owner.query(`SELECT query FROM pg_stat_activity WHERE datname=current_database()
        AND usename='eventor_runtime' AND wait_event_type='Lock'`)).rows;
      if (blocked.length) {
        assert.ok(blocked.some(row => row.query.trim().toUpperCase() === 'COMMIT'),
          'Deferred completion was consumed before actual COMMIT: ' + blocked.map(row => row.query).join(', '));
        break;
      }
      if (Date.now() > deadline) throw Error('Actual HTTP COMMIT contention was not observed');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    // Finite fixture authority expires naturally while the database is in COMMIT.
    for (;;) {
      const remaining = await f.owner(async () => Number((await owner.query(`SELECT greatest(0,extract(epoch FROM max(expires_at)-clock_timestamp())*1000) remaining
        FROM eogp.user_sessions WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL AND id<>$3`, [f.org, f.actors.preparer.member, f.actors.preparer.session])).rows[0].remaining));
      if (!remaining) break;
      await new Promise(resolve => setTimeout(resolve, Math.min(1000, Math.ceil(remaining) + 50)));
    }
    await controller.query('SELECT pg_advisory_unlock($1::bigint)', [lock]); held = false;
    const result = await outcome; if (result.error) throw result.error;
    assert.deepEqual(await f.studioEffects(), before);
    await f.owner(async () => assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.idempotency_records WHERE organization_id=$1 AND idempotency_key=$2', [f.org, key])).rows[0].n, 0));
    console.log('PASS actual HTTP backend observed blocked in COMMIT: natural session expiry rolls back canonical/source/command/audit/outbox/cache and returns403');
  } finally {
    if (held) await controller.query('SELECT pg_advisory_unlock($1::bigint)', [lock]);
    if (outcome) await outcome;
    if (installed) await f.owner(async () => {
      await owner.query(`DROP TRIGGER ${name} ON eogp.idempotency_records`);
      await owner.query(`DROP FUNCTION eogp.${name}()`);
    });
    await controller.end();
  }
}
