import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { emailStudioFixture } from './email-studio-fixture.mjs';

/** Prove the explicit discovery exception cannot hide fields or grants. */
export async function verifyStudioAuthInventory(owner) {
  assert.match((await owner.query('SELECT current_database() name')).rows[0].name, /^eventor_manual_[a-f0-9]{16}$/);
  // The inherited smoke requires at least five visible organizations.
  // Its predecessor seed supplies two; own three explicit independent tenants.
  for (let index = 0; index < 3; index++) await emailStudioFixture(owner, { delivery: false });
  const smoke = (await readFile('tests/database/auth_role_smoke.sql', 'utf8')).split('\n').filter(line => !line.startsWith('\\')).join('\n');
  for (const mutation of [
    'ALTER TABLE eogp.email_studio_test_tenants ADD COLUMN ci_forbidden_contact text',
    'GRANT SELECT ON eogp.email_studio_test_tenants TO eventor_runtime',
    'GRANT SELECT(organization_id) ON eogp.email_studio_test_tenants TO eventor_auth',
    'REVOKE EXECUTE ON FUNCTION eogp.discover_pending_email_studio_test_tenants() FROM eventor_worker',
    'GRANT EXECUTE ON FUNCTION eogp.discover_pending_email_studio_test_tenants() TO PUBLIC',
  ]) {
    await owner.query('BEGIN');
    try {
      await owner.query('SET LOCAL ROLE eventor_owner');
      await owner.query(mutation);
      await owner.query('SET LOCAL ROLE eventor_auth');
      await assert.rejects(owner.query(smoke), error => error.code === 'P0001', 'Authentication smoke accepted: ' + mutation);
    } finally { await owner.query('ROLLBACK'); }
  }
  await owner.query('BEGIN');
  try { await owner.query('SET LOCAL ROLE eventor_auth'); await owner.query(smoke); }
  finally { await owner.query('ROLLBACK'); }
  console.log('PASS full authentication smoke rejects added queue fields, direct table/column grants, missing worker authority and PUBLIC execution; rollback restores the valid closed inventory');
}
