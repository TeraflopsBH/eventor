import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import pg from 'pg';
import { preview } from '../../staff-web/node_modules/vite/dist/node/index.js';
import { buildApi } from '../dist/src/server.js';
import { processPendingEmailStudioTests } from '../dist/src/email-studio-email-worker.js';
import { PostgresStaffSessionAuth } from '../dist/src/session-auth.js';
import { emailStudioFixture } from './email-studio-fixture.mjs';
import { ownedSmtpFixture } from './email-studio-smtp-fixture.mjs';

/** Owner stays in this host process; the browser receives only the worker role. */
export async function verifyEmailStudioBrowsers({ owner, env, certificateDirectory }) {
  const database = (await owner.query('SELECT current_database() name')).rows[0].name;
  assert.match(database, /^eventor_manual_[a-f0-9]{16}$/);
  const fixtures = [], boundaries = new Set(), contactKey = randomBytes(32), deliveryKey = randomBytes(32);
  const smtp = await ownedSmtpFixture(certificateDirectory, async () => {
    const rows = [];
    for (const f of fixtures) await f.owner(async () => {
      rows.push(...(await owner.query("SELECT attempt_id,submission_boundary_at FROM eogp.email_studio_test_requests WHERE organization_id=$1 AND status='submitting'", [f.org])).rows);
    });
    assert.equal(rows.length, 1, 'SMTP must observe exactly one committed submission');
    assert.ok(rows[0].submission_boundary_at);
    boundaries.add(rows[0].attempt_id);
  });
  const pool = new pg.Pool({ connectionString: env.RUNTIME_URL });
  const authPool = new pg.Pool({ connectionString: env.AUTH_URL });
  const origin = 'http://localhost:4175';
  const auth = new PostgresStaffSessionAuth(authPool, { allowedOrigins: [origin], fingerprintKey: randomBytes(32) });
  let app, front;
  try {
    for (let i = 0; i < 4; i++) fixtures.push(await emailStudioFixture(owner, {
      contactKey, deliveryKey,
      smtpSettings: { host: '127.0.0.1', port: smtp.port, transportSecurity: 'implicit_tls', authMode: 'none',
        senderEmail: 'sender@example.invalid', senderName: 'Synthetic Studio Ž', connectionTimeoutMs: 3000 },
    }));
    app = buildApi({ pool, privateFieldEncryptionKey: randomBytes(32), contactEncryptionKey: contactKey, deliveryCredentialsEncryptionKey: deliveryKey,
      authenticateStaff: r => auth.authenticateStaff(r), verifyMutationOrigin: (r, p) => auth.verifyMutationOrigin(r, p),
      verifyLoginOrigin: r => auth.verifyLoginOrigin(r), createStaffSession: (r, b) => auth.createStaffSession(r, b),
      getCurrentPrincipal: p => auth.getCurrentPrincipal(p), revokeStaffSession: p => auth.revokeStaffSession(p),
      updateUserLocale: (p, l) => auth.updateUserLocale(p, l), switchStaffOrganization: (r, p, o) => auth.switchStaffOrganization(r, p, o) });
    const apiBase = await app.listen({ host: '127.0.0.1', port: 0 });
    front = await preview({ root: process.cwd() + '/apps/staff-web', configFile: false, build: { outDir: 'dist' },
      preview: { host: '127.0.0.1', port: 4175, strictPort: true, proxy: { '/api': { target: apiBase, changeOrigin: true, rewrite: p => p.replace(/^\/api/, '') } } } });
    const host = new pg.Client({ connectionString: env.WORKER_URL }).connectionParameters.host;
    // Never hand inherited database credentials to the browser child.
    const childEnv = Object.fromEntries(Object.entries(process.env).filter(([key, value]) => !/^(?:postgres|postgresql):\/\//.test(value) && !/(?:ENCRYPTION|CREDENTIALS)_KEY/.test(key)));
    Object.assign(childEnv, {
      EVENTOR_EMAIL_STUDIO_BROWSER_FIXTURES: JSON.stringify(fixtures.map(f => ({ org: f.org, actors: f.actors, password: f.password }))),
      EVENTOR_EMAIL_STUDIO_BROWSER_BASE_URL: origin, EVENTOR_EMAIL_STUDIO_WORKER_URL: env.WORKER_URL,
      EVENTOR_EMAIL_STUDIO_OWNED_DATABASE: database, EVENTOR_EMAIL_STUDIO_CONTACT_KEY: contactKey.toString('base64'),
      EVENTOR_EMAIL_STUDIO_DELIVERY_KEY: deliveryKey.toString('base64'), NODE_EXTRA_CA_CERTS: certificateDirectory + '/cert.pem',
      EVENTOR_EMAIL_STUDIO_BROWSER_NATIVE: host?.startsWith('/') ? '1' : '0',
    });
    await new Promise((resolve, reject) => {
      const child = spawn('bash', ['scripts/dev/run-browser-smoke.sh', 'email-studio'], { env: childEnv, stdio: 'inherit' });
      const timer = setTimeout(() => child.kill('SIGTERM'), 600000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(Error('Studio browser exited ' + code)); });
    });
    assert.equal(smtp.messages.length, 4);
    assert.equal(boundaries.size, 4);
    for (const [index, f] of fixtures.entries()) await f.owner(async () => {
      const rows = (await owner.query(`SELECT r.status,r.attempt_id,v.render_manifest FROM eogp.email_studio_test_requests r
        JOIN eogp.email_studio_versions v ON v.organization_id=r.organization_id AND v.template_id=r.template_id AND v.version=r.publication_version
        WHERE r.organization_id=$1 ORDER BY r.created_at`, [f.org])).rows;
      assert.equal(rows.length, 1); assert.equal(rows[0].status, 'submitted');
      const row = rows[0], captured = smtp.messages[index];
      assert.ok(boundaries.has(row.attempt_id));
      assert.deepEqual(captured.to, ['<' + f.actors.preparer.email.toLowerCase() + '>']);
      const parsed = spawnSync('python3', ['-c', `import sys,json,email.policy
from email.parser import BytesParser
v=json.load(sys.stdin)
m=BytesParser(policy=email.policy.default).parsebytes(v['raw'].encode())
assert m.get_content_type()=='multipart/alternative'
p=list(m.iter_parts())
assert [x.get_content_type() for x in p]==['text/plain','text/html']
assert p[0].get_content()==v['text']
assert p[1].get_content()==v['html']
assert m['Subject']==v['subject']
assert str(m['Message-ID']).strip()==v['messageId']
`], { input: JSON.stringify({ raw: captured.raw, ...row.render_manifest, messageId: '<eventor-studio-' + row.attempt_id + '@eventor.invalid>' }), encoding: 'utf8' });
      assert.equal(parsed.status, 0, parsed.stderr);
      assert.equal((await owner.query("SELECT delivery_enabled FROM eogp.organization_delivery_config_heads WHERE organization_id=$1 AND channel='email'", [f.org])).rows[0].delivery_enabled, false);
      const versions = (await owner.query('SELECT staff_session_id FROM eogp.email_studio_versions WHERE organization_id=$1', [f.org])).rows;
      assert.ok(versions.every(v => !Object.values(f.actors).some(actor => actor.session === v.staff_session_id)));
    });
    console.log('PASS four EN/BS × Chromium/Firefox real TLS captures: committed-before-MAIL boundary, independent exact MIME parsing, fresh real sessions, unchanged disabled SMTP configuration');
    const uncertain = await emailStudioFixture(owner, { contactKey, deliveryKey, smtpSettings: fixtures[0].smtpSettings });
    fixtures.push(uncertain);
    const publication = await uncertain.studioPublish();
    const request = await uncertain.studioQueue(publication.id,2);
    const worker = new pg.Pool({connectionString:env.WORKER_URL});
    try {
      smtp.setDropReply(true);
      const totals=await processPendingEmailStudioTests(worker,contactKey,deliveryKey);
      assert.equal(totals.uncertain,1,JSON.stringify(totals));
      assert.equal(smtp.messages.length,5,'Receiver must capture the complete DATA before dropping its reply');
      const uncertainRow=await uncertain.owner(async()=>(await owner.query('SELECT status,submission_boundary_at FROM eogp.email_studio_test_requests WHERE organization_id=$1 AND id=$2',[uncertain.org,request.testId])).rows[0]);
      assert.equal(uncertainRow.status,'uncertain');assert.ok(uncertainRow.submission_boundary_at);
      assert.equal((await processPendingEmailStudioTests(worker,contactKey,deliveryKey)).attempts,0);
      assert.equal(smtp.messages.length,5,'Uncertain real SMTP submission was resent automatically');
      assert.deepEqual(smtp.messages[4].to,['<'+uncertain.actors.preparer.email.toLowerCase()+'>']);
      console.log('PASS actual TLS disconnect after complete DATA records uncertainty, retains the committed boundary and never automatically resends');
    } finally {await worker.end();}

  } finally {
    if (front) await new Promise(resolve => front.httpServer.close(resolve));
    if (app) await app.close();
    await pool.end(); await authPool.end(); await smtp.close();
  }
}
