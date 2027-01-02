import { createHash } from 'node:crypto';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type { EmailDocument } from '../../../packages/contracts/email-document.js';
import { decryptContactValue } from './contact-crypto.js';
import { decryptDeliveryCredentials } from './delivery-credentials-crypto.js';
import { EmailStudioDeliveryError, prepareStudioSelfTest, studioFailureOutcome, studioSelfAddress } from './email-studio-delivery.js';
import { classifySmtpFailure, createSmtpTransport, type SmtpSettings, type SmtpTransportFactory } from './smtp-transport.js';

interface Job extends QueryResultRow {
  test_id: string; attempt_id: string; recipient_ciphertext: Buffer; recipient_sha256: string;
  credentials_ciphertext: Buffer | null; smtp_settings: SmtpSettings; source_document: EmailDocument;
  output_digest: string; message_id: string;
}
export interface EmailStudioTestTotals {
  tenantsVisited: number; attempts: number; submitted: number; failed: number; uncertain: number;
}
async function inTenant<T>(pool: Pool, organizationId: string, operation: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.organization_id',$1,true)", [organizationId]);
    const result = await operation(client);
    // The deferred submission guard runs here. No transport call may precede
    // this successful commit, including when a database reply is lost.
    await client.query('COMMIT');
    return result;
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
  finally { client.release(); }
}

/** Purpose adapter in the existing notification worker; never a second daemon or retry engine. */
export async function processPendingEmailStudioTests(
  pool: Pool, contactKey: Buffer, deliveryKey: Buffer, batchSize = 20, maxTenants = 100,
  factory: SmtpTransportFactory = createSmtpTransport, shouldStop: () => boolean = () => false,
): Promise<EmailStudioTestTotals> {
  if (!Buffer.isBuffer(contactKey) || contactKey.length !== 32 || !Buffer.isBuffer(deliveryKey) || deliveryKey.length !== 32) {
    throw new TypeError('Studio self-tests require separate32-byte contact and delivery keys.');
  }
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100 || !Number.isInteger(maxTenants) || maxTenants < 1 || maxTenants > 1000) {
    throw new RangeError('Invalid Studio self-test batch limits.');
  }
  const totals: EmailStudioTestTotals = { tenantsVisited: 0, attempts: 0, submitted: 0, failed: 0, uncertain: 0 };
  if (shouldStop()) return totals;
  const tenants = await pool.query<{ organization_id: string }>('SELECT organization_id FROM eogp.discover_pending_email_studio_test_tenants()');
  for (const tenant of tenants.rows.slice(0, maxTenants)) {
    if (shouldStop()) break;
    totals.tenantsVisited++;
    for (let index = 0; index < batchSize && !shouldStop(); index++) {
      const job = await inTenant(pool, tenant.organization_id, async client => (await client.query<Job>(
        'SELECT * FROM eogp.claim_email_studio_self_test($1::uuid)', [tenant.organization_id],
      )).rows[0]);
      if (!job) break;
      let transport: ReturnType<SmtpTransportFactory> | undefined;
      let boundaryPersisted = false, outcome: 'submitted' | 'failed' | 'uncertain' = 'failed', failure: string | null = null;
      let stage: 'contact' | 'credentials' | 'template' | 'authority' | 'smtp' = 'contact';
      try {
        const destination = studioSelfAddress(decryptContactValue(job.recipient_ciphertext, contactKey, { organizationId: tenant.organization_id, contactKind: 'email' }));
        const recipientDigest = createHash('sha256').update(destination).digest('hex');
        if (recipientDigest !== job.recipient_sha256) throw new EmailStudioDeliveryError('SELF_ADDRESS_INVALID');
        stage = 'credentials';
        const credentials = job.credentials_ciphertext ? decryptDeliveryCredentials(job.credentials_ciphertext, deliveryKey, { organizationId: tenant.organization_id, channel: 'email' }) : null;
        stage = 'template';
        transport = factory(job.smtp_settings, credentials);
        const prepared = prepareStudioSelfTest(transport, job.source_document, job.output_digest, destination, job.attempt_id);
        if (prepared.message.messageId !== job.message_id) throw new EmailStudioDeliveryError('MESSAGE_ID_INVALID');
        if (shouldStop()) { failure = 'WORKER_STOPPED'; }
        else {
          stage = 'authority';
          const boundary = await inTenant(pool, tenant.organization_id, async client => (await client.query<{ result: { submissionBoundaryRecorded: boolean } }>(
            'SELECT eogp.begin_email_studio_submission($1,$2,$3,$4,$5,$6) result',
            [tenant.organization_id, job.test_id, job.attempt_id, prepared.render.outputDigest, recipientDigest, prepared.message.messageId],
          )).rows[0]?.result);
          if (boundary?.submissionBoundaryRecorded !== true) throw new Error('Submission boundary was not confirmed.');
          boundaryPersisted = true; stage = 'smtp';
          const sent = await transport.sendMail(prepared.message);
          if (Array.isArray(sent.accepted) && sent.accepted.length === 1 && typeof sent.accepted[0] === 'string'
            && sent.accepted[0].toLowerCase() === destination && sent.messageId === prepared.message.messageId) outcome = 'submitted';
          else { outcome = 'uncertain'; failure = 'SMTP_UNKNOWN'; }
        }
      } catch (error) {
        outcome = studioFailureOutcome(error, boundaryPersisted);
        failure = error instanceof EmailStudioDeliveryError ? error.code
          : stage === 'contact' ? 'CONTACT_CIPHERTEXT_INVALID'
          : stage === 'credentials' ? 'DELIVERY_CREDENTIALS_INVALID'
          : stage === 'template' ? 'MANIFEST_CHANGED'
          : stage === 'authority' ? 'AUTHORITY_CHANGED' : classifySmtpFailure(error).code;
      } finally { try { transport?.close(); } catch { /* Closing cannot erase submission evidence. */ } }
      await inTenant(pool, tenant.organization_id, client => client.query(
        'SELECT eogp.complete_email_studio_self_test($1,$2,$3,$4,$5) result',
        [tenant.organization_id, job.test_id, job.attempt_id, outcome, failure],
      ));
      totals.attempts++;
      if (outcome === 'submitted') totals.submitted++;
      else if (outcome === 'uncertain') totals.uncertain++;
      else totals.failed++;
    }
  }
  return totals;
}
