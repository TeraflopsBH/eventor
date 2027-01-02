import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { studioDocument, studioPrivateTables } from './email-studio-fixture.mjs';
import { renderSyntheticEmailDocument } from '../dist/src/email-document.js';

export async function verifyStudioLegacyBoundaries(owner) {
  assert.match((await owner.query('SELECT current_database() name')).rows[0].name, /^eventor_manual_[a-f0-9]{16}$/);
  const org = '22222222-2222-4222-8222-222222222222';
  const member = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb', session = randomUUID(), role = randomUUID(), id = randomUUID();
  async function transaction(operation, runtime = false, rollback = false) {
    await owner.query('BEGIN');
    try {
      await owner.query('SET LOCAL ROLE eventor_owner');
      await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)", [org, member]);
      if (runtime) await owner.query('SET LOCAL ROLE eventor_runtime');
      const result = await operation();
      await owner.query(rollback ? 'ROLLBACK' : 'COMMIT'); return result;
    } catch (error) { await owner.query('ROLLBACK'); throw error; }
  }
  await transaction(async () => {
    const user = (await owner.query('SELECT user_id FROM eogp.organization_memberships WHERE organization_id=$1 AND id=$2', [org, member])).rows[0].user_id;
    await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic legacy boundary author','organization')", [role, org, 'CI-STUDIO-LEGACY-' + role]);
    await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'organization.manage')", [org, role]);
    await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization',$3)", [randomUUID(), org, member, role]);
    await owner.query("INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '1 hour')", [session, user, org, member, randomBytes(32).toString('hex'), randomBytes(32).toString('hex')]);
  });
  const source = studioDocument(), args = [org, member, session];
  const query = async (sql, values) => transaction(async () => (await owner.query(sql, values)).rows[0].result, true);
  await query('SELECT eogp.execute_email_studio_revision($1,$2,$3,$4,$5,$6,$7::jsonb,NULL) result', [...args, id, randomUUID(), 'save', JSON.stringify({ expectedVersion: 0, title: 'Synthetic legacy-reference fence', source, reason: 'Synthetic exact canonical registered source' })]);
  const revision = await transaction(async () => (await owner.query('SELECT notification_revision_id FROM eogp.email_studio_versions WHERE organization_id=$1 AND template_id=$2 AND version=1', [org, id])).rows[0].notification_revision_id);
  const invitation = await transaction(async () => (await owner.query('SELECT to_jsonb(r) value FROM eogp.invitation_revisions r WHERE organization_id=$1 ORDER BY issued_at LIMIT 1', [org])).rows[0].value);
  async function insertInvitation(templateRevision) {
    return transaction(async () => {
      await owner.query("UPDATE eogp.events SET status='scheduled' WHERE organization_id=$1 AND id=$2", [org, invitation.event_id]);
      const next = (await owner.query('SELECT max(revision_number)+1 n FROM eogp.invitation_revisions WHERE organization_id=$1 AND invitation_id=$2', [org, invitation.invitation_id])).rows[0].n;
      const row = { ...invitation, id: randomUUID(), revision_number: next, template_revision_id: templateRevision };
      await owner.query('INSERT INTO eogp.invitation_revisions SELECT (jsonb_populate_record(NULL::eogp.invitation_revisions,$1::jsonb)).*', [JSON.stringify(row)]);
    }, false, true);
  }
  await insertInvitation(null); // All actual legacy lifecycle/FK/revision guards remain enabled.
  await assert.rejects(insertInvitation(revision), { code: '55000' });
  const campaign = await transaction(async () => (await owner.query('SELECT id,template_revision_id FROM eogp.event_notification_campaigns WHERE organization_id=$1 ORDER BY id LIMIT 1', [org])).rows[0]);
  async function updateCampaign(templateRevision) {
    return transaction(() => owner.query('UPDATE eogp.event_notification_campaigns SET template_revision_id=$3 WHERE organization_id=$1 AND id=$2', [org, campaign.id, templateRevision]), false, true);
  }
  await updateCampaign(campaign.template_revision_id);
  await assert.rejects(updateCampaign(revision), { code: '55000' });
  for (const roleName of ['eventor_runtime', 'eventor_auth', 'eventor_worker']) {
    for (const table of [...studioPrivateTables, 'email_studio_test_tenants']) {
      const flags = (await owner.query(`SELECT has_table_privilege($1,'eogp.'||$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') table_access,
        EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=('eogp.'||$2)::regclass AND a.attnum>0 AND NOT a.attisdropped
          AND has_column_privilege($1,a.attrelid,a.attnum,'SELECT,INSERT,UPDATE,REFERENCES')) column_access`, [roleName, table])).rows[0];
      assert.deepEqual(flags, { table_access: false, column_access: false }, roleName + ':' + table);
    }
  }
  // Each new function must have an explicit ACL; PUBLIC never gains execution.
  const publicExecute = await owner.query(`SELECT p.oid::regprocedure::text signature FROM pg_proc p,
    LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.pronamespace='eogp'::regnamespace AND p.proname LIKE '%email_studio%' AND a.grantee=0 AND a.privilege_type='EXECUTE'`);
  assert.deepEqual(publicExecute.rows, []);
  assert.equal(renderSyntheticEmailDocument(source).projectionType, 'synthetic_booking_notice_v1');
  console.log('PASS actual legacy invitation insertion/campaign update controls, registered structured-reference fences, all role/table/column ACLs and no PUBLIC Studio execution');
}
