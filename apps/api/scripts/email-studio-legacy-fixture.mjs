import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { processPendingEmailDeliveries } from '../dist/src/notification-worker.js';

/** Reuse committed canonical predecessor fixtures, never reconstruct old rows. */
export async function prepareStudioLegacyNotifications(env, run) {
  const contactKey = randomBytes(32), deliveryKey = randomBytes(32);
  const extra = { EVENTOR_CONTACT_ENCRYPTION_KEY: contactKey.toString('base64'), EVENTOR_DELIVERY_CREDENTIALS_KEY: deliveryKey.toString('base64') };
  await run('psql',[env.MIGRATOR_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/event_notification_worker_fixture.sql']);
  await run('node',['apps/api/scripts/prepare-notification-worker-fixture.mjs'],extra);
  // This canonical predecessor fixture supplies a real issued revision and
  // retained uncertain attempt, rather than claiming a legacy status row is one.
  await run('psql',[env.MIGRATOR_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/guest_invitation_expired_lease_claim_fixture.sql']);
  await run('psql',[env.WORKER_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/guest_invitation_expired_lease_claim_worker.sql']);
  await run('psql',[env.MIGRATOR_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/guest_invitation_expired_lease_claim_assert.sql']);
  await run('psql',[env.WORKER_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/event_notification_worker_smoke.sql']);
  await run('psql',[env.MIGRATOR_URL,'-X','-v','ON_ERROR_STOP=1','-c','SET ROLE eventor_owner','-f','tests/database/event_notification_worker_result_smoke.sql']);
  await run('psql',[env.RUNTIME_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/event_notification_campaign_confirmation_smoke.sql']);
  const credentials = spawnSync(process.execPath,['apps/api/scripts/generate-ci-delivery-credentials.mjs'],{env:{...env,...extra},encoding:'utf8'});
  assert.equal(credentials.status,0,'Synthetic predecessor credential generation');
  assert.match(credentials.stdout,/^[A-Za-z0-9+/=]+$/);
  await run('psql',[env.RUNTIME_URL,'-X','-v','ON_ERROR_STOP=1','-v','ci_delivery_credentials_ciphertext_base64='+credentials.stdout,'-f','tests/database/organization_delivery_configuration_smoke.sql']);
  return { contactKey, deliveryKey };
}

export async function verifyStudioLegacyPlaintext(env, keys) {
  const worker = new pg.Pool({connectionString:env.WORKER_URL}), submitted=[];
  try {
    const totals = await processPendingEmailDeliveries(worker,keys.contactKey,keys.deliveryKey,1,10,() => ({
      supportsMultipartAlternative:true,
      async verify(){return true;},
      async sendMail(message){submitted.push(message);return{messageId:message.messageId,accepted:[message.to]};},
      close(){},
    }));
    assert.equal(totals.emailSent,1);assert.equal(submitted.length,1);
    assert.equal(Object.hasOwn(submitted[0],'html'),false,'New multipart capability changed a legacy plaintext call');
    assert.equal(submitted[0].subject,'Otkazivanje događaja');assert.equal(submitted[0].text,'Događaj je otkazan.');
    console.log('PASS pre287 issued/confirmed/queued legacy notification processed after upgrade with unchanged plaintext subject/body and stable legacy delivery identity; injected provider only');
  } finally { await worker.end(); }
}
