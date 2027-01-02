import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { productionApprovalFixture } from './production-approval-fixture.mjs';
import { encryptContactValue } from '../dist/src/contact-crypto.js';
import { renderSyntheticEmailDocument } from '../dist/src/email-document.js';

export const studioPrivateTables = ['email_studio_templates','email_studio_policies','email_studio_versions','email_studio_commands','email_studio_test_requests','email_studio_test_events'];
export function studioDocument() {
  return { schemaVersion: 1, purpose: 'booking_notice', mode: 'rich_email', locale: 'bs-BA', catalogueVersion: 'booking_notice_v1',
    subject: [{ type: 'text', text: 'Synthetic booking notice Ž', marks: [] }], preheader: [], plainText: { mode: 'generated' },
    body: [{ type: 'paragraph', id: randomUUID(), align: 'start', content: [
      { type: 'text', text: 'Synthetic date: ', marks: [] }, { type: 'field', id: randomUUID(), key: 'booking.startsAt', marks: [] },
    ] }] };
}

/** Only called inside the nonce-owned acceptance database. No production fixture activation. */
export async function emailStudioFixture(owner, { delivery = true, smtpSettings, contactKey = randomBytes(32), deliveryKey = randomBytes(32) } = {}) {
  assert.match((await owner.query('SELECT current_database() name')).rows[0].name, /^eventor_manual_[a-f0-9]{16}$/);
  const f = await productionApprovalFixture(owner), reviewerRole = randomUUID(), reviewerGrant = randomUUID();
  const settings = smtpSettings ?? { host: '127.0.0.1', port: 9, transportSecurity: 'implicit_tls', authMode: 'none',
    senderEmail: 'synthetic-studio@example.invalid', senderName: 'Synthetic Studio Ž', connectionTimeoutMs: 2000 };
  await f.owner(async () => {
    await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic Studio reviewer','organization')", [reviewerRole,f.org,'CI-STUDIO-'+reviewerRole]);
    await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'organization.manage')", [f.org,reviewerRole]);
    await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization',$5)", [reviewerGrant,f.org,f.actors.replacement.member,reviewerRole,f.actors.preparer.member]);
    if (delivery) {
      await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'organization.delivery.manage')", [f.org,f.actors.preparer.role]);
      await owner.query("UPDATE eogp.users u SET email_verified_at=clock_timestamp() FROM eogp.organization_memberships m WHERE m.organization_id=$1 AND m.id=$2 AND u.id=m.user_id", [f.org,f.actors.preparer.member]);
      const config = randomUUID();
      await owner.query("INSERT INTO eogp.organization_delivery_config_revisions(id,organization_id,channel,revision,provider,settings,created_by_membership_id) VALUES($1,$2,'email',1,'smtp',$3::jsonb,$4)", [config,f.org,JSON.stringify(settings),f.actors.preparer.member]);
      await owner.query("INSERT INTO eogp.organization_delivery_config_heads(organization_id,channel,revision_id,delivery_enabled) VALUES($1,'email',$2,false)", [f.org,config]);
    }
  });
  const args = (key = 'preparer') => [f.org,f.actors[key].member,f.actors[key].session];
  const context = (key = 'preparer') => f.call(key,'SELECT eogp.read_email_studio_context($1,$2,$3) result',args(key));
  const read = (id, key = 'preparer', offset = 0, version = null) => f.call(key,'SELECT eogp.read_email_studio_template($1,$2,$3,$4,$5,$6) result',[...args(key),id,offset,version]);
  const list = (key = 'preparer', offset = 0) => f.call(key,'SELECT eogp.list_email_studio_templates($1,$2,$3,$4) result',[...args(key),offset]);
  async function configure(mode, key = 'preparer', commandId = randomUUID()) {
    const current = await context(key);
    const input = { expectedVersion: current.policy?.version ?? 0, mode,
      reviewFingerprint: current.policyChoices.find(choice => choice.mode === mode).reviewFingerprint,
      reviewed: true, acknowledgedPolicy: true, reason: 'Synthetic explicitly reviewed publication policy' };
    return f.call(key,'SELECT eogp.configure_email_studio_policy($1,$2,$3,$4,$5::jsonb) result',[...args(key),commandId,JSON.stringify(input)]);
  }
  const command = (id, action, input, key = 'preparer', commandId = randomUUID(), manifest = null) => f.call(key,
    'SELECT eogp.execute_email_studio_revision($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) result',
    [...args(key),id,commandId,action,JSON.stringify(input),manifest && JSON.stringify(manifest)]);
  const review = (id, version, manifest, key = 'preparer') => f.call(key,
    'SELECT eogp.prepare_email_studio_review($1,$2,$3,$4,$5,$6::jsonb) result',[...args(key),id,version,manifest && JSON.stringify(manifest)]);
  async function action(id, kind, key = 'preparer', commandId = randomUUID()) {
    const current = await read(id,key), manifest = kind === 'retire' ? null : renderSyntheticEmailDocument(current.source);
    const prepared = await review(id,current.headVersion,manifest,key);
    return command(id,kind,{ expectedVersion: current.headVersion, reviewFingerprint: prepared.reviewFingerprint, reviewed: true, reason: 'Synthetic exact '+kind },key,commandId,manifest);
  }
  async function publish(source = studioDocument(), id = randomUUID()) {
    const saved = await command(id,'save',{ expectedVersion: 0, title: 'Synthetic complete Studio source', source, reason: 'Synthetic initial source' });
    if (!(await context()).policy) await configure('single_operator');
    const published = await action(id,'publish');
    return { id, source, saved, published, manifest: renderSyntheticEmailDocument(source) };
  }
  const testHistory = (key = 'preparer', offset = 0) => f.call(key,'SELECT eogp.read_email_studio_self_tests($1,$2,$3,$4) result',[...args(key),offset]);
  const testReview = (id, version, key = 'preparer') => f.call(key,'SELECT eogp.prepare_email_studio_self_test($1,$2,$3,$4,$5) result',[...args(key),id,version]);
  async function queue(id, version, { key = 'preparer', testId = randomUUID(), commandId = randomUUID(), prepared, input, ciphertext, digest, manifest } = {}) {
    if (!input && !prepared) prepared = await testReview(id,version,key);
    input ??= { publicationVersion: version, reviewExpiresAt: prepared.reviewExpiresAt, reviewFingerprint: prepared.reviewFingerprint,
      reviewed: true, acknowledgedSyntheticSelfOnly: true, acknowledgedUncertainTestIds: prepared.unacknowledgedUncertainTestIds,
      reason: 'Synthetic separately reviewed verified-self test' };
    const email = f.actors[key].email.toLowerCase();
    ciphertext ??= encryptContactValue(email,contactKey,{ organizationId: f.org, contactKind: 'email' });
    digest ??= createHash('sha256').update(email).digest('hex');
    manifest ??= renderSyntheticEmailDocument((await read(id,key,0,version)).source);
    const result = await f.call(key,'SELECT eogp.queue_email_studio_self_test($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10::jsonb) result',
      [...args(key),id,testId,commandId,JSON.stringify(input),ciphertext,digest,JSON.stringify(manifest)]);
    return { testId, commandId, input, result, ciphertext, digest, manifest };
  }
  const cancel = (testId, key = 'preparer', commandId = randomUUID()) => f.call(key,'SELECT eogp.cancel_email_studio_self_test($1,$2,$3,$4,$5,$6::jsonb) result',
    [...args(key),testId,commandId,JSON.stringify({ reviewed: true, reason: 'Synthetic cancellation before submission' })]);
  async function effects() {
    return f.owner(async () => {
      const result = {};
      for (const table of [...studioPrivateTables,'notification_templates','notification_template_revisions','organization_delivery_config_heads','organization_delivery_config_revisions','audit_events','outbox_events']) {
        result[table] = (await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') value FROM eogp.${table} t WHERE organization_id=$1`,[f.org])).rows[0].value;
      }
      result.queue = (await owner.query('SELECT * FROM eogp.email_studio_test_tenants WHERE organization_id=$1',[f.org])).rows;
      return result;
    });
  }
  return { ...f, studioArgs: args, studioContext: context, studioRead: read, studioList: list, studioConfigure: configure,
    studioCommand: command, studioReview: review, studioAction: action, studioPublish: publish, studioTestReview: testReview,
    studioQueue: queue, studioCancel: cancel, studioTestHistory: testHistory, studioEffects: effects,
    reviewerRole, reviewerGrant, contactKey, deliveryKey, smtpSettings: settings };
}
