import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { emailStudioFixture } from './email-studio-fixture.mjs';
import { processPendingEmailStudioTests } from '../dist/src/email-studio-email-worker.js';
import { encryptContactValue } from '../dist/src/contact-crypto.js';

async function workerTransaction(pool, org, operation) {
  const client=await pool.connect();
  try { await client.query('BEGIN');await client.query("SELECT set_config('app.organization_id',$1,true)",[org]);const result=await operation(client);await client.query('COMMIT');return result; }
  catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
}
async function waitForDatabaseTime(owner, deadline) {
  for (;;) {
    const now=Number((await owner.query('SELECT extract(epoch FROM clock_timestamp())*1000 value')).rows[0].value), remaining=deadline.getTime()-now;
    if(remaining<=0)return;
    await new Promise(resolve=>setTimeout(resolve,Math.min(30000,Math.ceil(remaining)+100)));
  }
}

/** Real worker login/SQL boundaries, with deterministic injected-provider failures. */
export async function verifyEmailStudioDelivery(owner, env) {
  const pool=new pg.Pool({connectionString:env.WORKER_URL,max:4});
  assert.match((await pool.query('SELECT current_database() name')).rows[0].name,/^eventor_manual_[a-f0-9]{16}$/);
  const job=(f,test)=>f.owner(async()=>(await owner.query('SELECT * FROM eogp.email_studio_test_requests WHERE organization_id=$1 AND id=$2',[f.org,test])).rows[0]);
  const claim=f=>workerTransaction(pool,f.org,async c=>(await c.query('SELECT * FROM eogp.claim_email_studio_self_test($1)',[f.org])).rows[0]);
  const begin=(f,row)=>workerTransaction(pool,f.org,async c=>(await c.query('SELECT eogp.begin_email_studio_submission($1,$2,$3,$4,$5,$6) result',[f.org,row.test_id,row.attempt_id,row.output_digest,row.recipient_sha256,row.message_id])).rows[0].result);
  const complete=(f,row,outcome,failure)=>workerTransaction(pool,f.org,async c=>(await c.query('SELECT eogp.complete_email_studio_self_test($1,$2,$3,$4,$5) result',[f.org,row.test_id,row.attempt_id,outcome,failure])).rows[0].result);
  async function prepared(){const f=await emailStudioFixture(owner),publication=await f.studioPublish();return{f,publication};}
  try {
    {
      const {f,publication}=await prepared(),request=await f.studioQueue(publication.id,2);let bytes=0;
      const totals=await processPendingEmailStudioTests(pool,f.contactKey,f.deliveryKey,20,100,()=>({supportsMultipartAlternative:true,async verify(){throw Error('No pre-boundary verification connection');},async sendMail(message){
        const stored=await job(f,request.testId);assert.equal(stored.status,'submitting');assert.ok(stored.submission_boundary_at);assert.equal(message.to,f.actors.preparer.email.toLowerCase());assert.equal(createHash('sha256').update(message.to).digest('hex'),stored.recipient_sha256);
        bytes++;return{messageId:message.messageId,accepted:[message.to]};},close(){}}));
      assert.equal(totals.submitted,1);assert.equal(bytes,1);assert.equal((await job(f,request.testId)).status,'submitted');
      await processPendingEmailStudioTests(pool,f.contactKey,f.deliveryKey,20,100,()=>{throw Error('Completed test was claimed again');});
      const receipt=await f.studioQueue(publication.id,2,{testId:request.testId,commandId:request.commandId,input:request.input,ciphertext:request.ciphertext,digest:request.digest,manifest:request.manifest});assert.equal(receipt.result.createdNow,false);assert.deepEqual(receipt.result.receipt,request.result.receipt);
    }
    {
      const {f,publication}=await prepared(),request=await f.studioQueue(publication.id,2);let bytes=0;
      const totals=await processPendingEmailStudioTests(pool,f.contactKey,f.deliveryKey,20,100,()=>({supportsMultipartAlternative:true,async verify(){return true;},async sendMail(){bytes++;throw Object.assign(Error('Synthetic lost DATA reply'),{code:'ECONNRESET',command:'CONN'});},close(){}}));
      assert.equal(totals.uncertain,1);assert.equal(bytes,1);assert.equal((await job(f,request.testId)).status,'uncertain');
      await processPendingEmailStudioTests(pool,f.contactKey,f.deliveryKey,20,100,()=>{throw Error('Uncertain test was automatically resent');});
      const review=await f.studioTestReview(publication.id,2),input={...request.input,reviewExpiresAt:review.reviewExpiresAt,reviewFingerprint:review.reviewFingerprint,acknowledgedUncertainTestIds:[]};
      const before=await f.studioEffects();await assert.rejects(f.studioQueue(publication.id,2,{prepared:review,input}),{code:'P2871'});assert.deepEqual(await f.studioEffects(),before);
      const next=await f.studioQueue(publication.id,2);assert.notEqual(next.result.receipt.attemptId,request.result.receipt.attemptId);assert.deepEqual(next.result.receipt.acknowledgedUncertainTestIds,[request.testId]);
      assert.equal((await job(f,request.testId)).status,'uncertain');assert.ok((await job(f,request.testId)).uncertainty_acknowledged_at);
      await f.studioCancel(next.testId);assert.equal((await job(f,next.testId)).status,'cancelled');
    }
    for(const invalid of ['incapable','wrong-recipient','wrong-key']) {
      const {f,publication}=await prepared(),options=invalid==='wrong-recipient'?{ciphertext:encryptContactValue('other@example.invalid',f.contactKey,{organizationId:f.org,contactKind:'email'})}:{};
      const request=await f.studioQueue(publication.id,2,options);let calls=0;
      const totals=await processPendingEmailStudioTests(pool,invalid==='wrong-key'?randomBytes(32):f.contactKey,f.deliveryKey,20,100,()=>({
        ...(invalid==='incapable'?{}:{supportsMultipartAlternative:true}),async verify(){return true;},async sendMail(){calls++;throw Error('Invalid self-test reached SMTP');},close(){}}));
      assert.equal(totals.failed,1);assert.equal(calls,0);const stored=await job(f,request.testId);assert.equal(stored.submission_boundary_at,null);
      assert.equal(stored.last_failure_code,invalid==='incapable'?'MULTIPART_UNSUPPORTED':invalid==='wrong-recipient'?'SELF_ADDRESS_INVALID':'CONTACT_CIPHERTEXT_INVALID');
    }
    {
      const {f,publication}=await prepared(),request=await f.studioQueue(publication.id,2);let sends=0;
      await f.studioCommand(publication.id,'save',{expectedVersion:2,title:'Synthetic later unpublished draft',source:publication.source,reason:'Synthetic independent draft must not alter published bytes'});
      const totals=await processPendingEmailStudioTests(pool,f.contactKey,f.deliveryKey,20,100,()=>({supportsMultipartAlternative:true,async verify(){return true;},async sendMail(message){sends++;assert.equal(message.html,publication.manifest.html);return{messageId:message.messageId,accepted:[message.to]};},close(){}}));
      assert.equal(totals.submitted,1);assert.equal(sends,1);assert.equal((await job(f,request.testId)).status,'submitted');
    }
    for(const change of ['publication','retirement','grant','self-address','configuration']) {
      const {f,publication}=await prepared(),request=await f.studioQueue(publication.id,2);let sends=0;
      if(change==='publication'){await f.studioCommand(publication.id,'save',{expectedVersion:2,title:'Synthetic replacement publication',source:publication.source,reason:'Synthetic new reviewed source'});await f.studioAction(publication.id,'publish');}
      if(change==='retirement')await f.studioAction(publication.id,'retire');
      if(change==='grant')await f.owner(()=>owner.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='organization.delivery.manage'",[f.org,f.actors.preparer.role]));
      if(change==='self-address')await f.owner(()=>owner.query("UPDATE eogp.users u SET email=$3 FROM eogp.organization_memberships m WHERE m.organization_id=$1 AND m.id=$2 AND u.id=m.user_id",[f.org,f.actors.preparer.member,'changed-'+randomUUID()+'@example.invalid']));
      if(change==='configuration')await f.owner(async()=>{const cfg=randomUUID();await owner.query("INSERT INTO eogp.organization_delivery_config_revisions(id,organization_id,channel,revision,provider,settings,created_by_membership_id) VALUES($1,$2,'email',2,'smtp',$3::jsonb,$4)",[cfg,f.org,JSON.stringify(f.smtpSettings),f.actors.preparer.member]);await owner.query("UPDATE eogp.organization_delivery_config_heads SET revision_id=$2 WHERE organization_id=$1 AND channel='email'",[f.org,cfg]);});
      await processPendingEmailStudioTests(pool,f.contactKey,f.deliveryKey,20,100,()=>{sends++;throw Error('Changed self-test reached provider');});
      assert.equal(sends,0);assert.equal((await job(f,request.testId)).status,'failed');assert.equal((await job(f,request.testId)).submission_boundary_at,null);
    }
    {
      const {f,publication}=await prepared(),request=await f.studioQueue(publication.id,2);
      const totals=await processPendingEmailStudioTests(pool,f.contactKey,f.deliveryKey,20,100,()=>({supportsMultipartAlternative:true,async verify(){return true;},async sendMail(message){
        await f.owner(()=>owner.query('UPDATE eogp.user_sessions SET revoked_at=clock_timestamp() WHERE id=$1',[f.actors.preparer.session]));return{messageId:message.messageId,accepted:[message.to]};},close(){}}));
      assert.equal(totals.submitted,1);assert.equal((await job(f,request.testId)).status,'submitted','Later logout erased accepted SMTP evidence');
      await assert.rejects(f.studioTestHistory(),{code:'42501'});
    }
    {
      const {f,publication}=await prepared(),request=await f.studioQueue(publication.id,2),claimed=await claim(f);
      assert.equal(claimed.test_id,request.testId);await f.studioCancel(request.testId);
      const before=await f.studioEffects();await assert.rejects(begin(f,claimed),{code:'P2871'});assert.deepEqual(await f.studioEffects(),before);
      const next=await f.studioQueue(publication.id,2),nextClaim=await claim(f);await begin(f,nextClaim);
      await assert.rejects(f.studioCancel(next.testId),{code:'P2871'});
      await complete(f,nextClaim,'failed','WORKER_STOPPED');
    }
    console.log('PASS real worker-role committed-before-bytes, original queue receipts, conservative uncertainty/no resend, explicit new intent, cancellation fence, incapable adapter/ciphertext/key/source/config/address/grant rejection and accepted evidence after logout');

    // Keep production waits intact: actual two-minute leases and five-minute
    // review/queue deadlines elapse on the database clock, without time edits.
    const claimedCase=await prepared(),claimRequest=await claimedCase.f.studioQueue(claimedCase.publication.id,2),claimed=await claim(claimedCase.f);
    const submittingCase=await prepared(),submittingRequest=await submittingCase.f.studioQueue(submittingCase.publication.id,2),submitting=await claim(submittingCase.f);await begin(submittingCase.f,submitting);
    const queuedCase=await prepared(),queuedRequest=await queuedCase.f.studioQueue(queuedCase.publication.id,2);
    const expiredReviewCase=await prepared(),oldReview=await expiredReviewCase.f.studioTestReview(expiredReviewCase.publication.id,2);
    const claimRow=await job(claimedCase.f,claimRequest.testId),submissionRow=await job(submittingCase.f,submittingRequest.testId);
    for(const[f,row]of[[claimedCase.f,claimRow],[submittingCase.f,submissionRow]]) {
      const claimedAt=await f.owner(async()=>(await owner.query("SELECT recorded_at FROM eogp.email_studio_test_events WHERE organization_id=$1 AND test_id=$2 AND kind='claimed'",[f.org,row.id])).rows[0].recorded_at);
      assert.ok(row.lease_expires_at.getTime()-claimedAt.getTime()>=119000,'Production two-minute claim lease was shortened');
    }
    console.log('WAIT actual two-minute claim/submission expiry and five-minute queued/review expiry; no test timeouts or production durations reduced');
    await waitForDatabaseTime(owner,new Date(Math.max(claimRow.lease_expires_at.getTime(),submissionRow.lease_expires_at.getTime())+100));
    assert.equal(await claim(claimedCase.f),undefined);assert.equal((await job(claimedCase.f,claimRequest.testId)).status,'failed');
    assert.equal(await claim(submittingCase.f),undefined);assert.equal((await job(submittingCase.f,submittingRequest.testId)).status,'uncertain');
    const late=await complete(submittingCase.f,submitting,'submitted',null);assert.equal(late.receipt.kind,'late_completion');assert.equal(late.receipt.observedOutcome,'submitted');assert.equal(late.receipt.status,'uncertain');
    assert.deepEqual(await complete(submittingCase.f,submitting,'submitted',null),{createdNow:false,receipt:late.receipt,retryScheduled:false});
    const queueRow=await job(queuedCase.f,queuedRequest.testId);
    await waitForDatabaseTime(owner,new Date(Math.max(queueRow.expires_at.getTime(),new Date(oldReview.reviewExpiresAt).getTime())+100));
    assert.equal(await claim(queuedCase.f),undefined);const expired=await job(queuedCase.f,queuedRequest.testId);assert.equal(expired.status,'failed');assert.equal(expired.last_failure_code,'REQUEST_EXPIRED');assert.equal(expired.submission_boundary_at,null);
    const before=await expiredReviewCase.f.studioEffects();await assert.rejects(expiredReviewCase.f.studioQueue(expiredReviewCase.publication.id,2,{prepared:oldReview}),{code:'P2871'});assert.deepEqual(await expiredReviewCase.f.studioEffects(),before);
    await processPendingEmailStudioTests(pool,queuedCase.f.contactKey,queuedCase.f.deliveryKey,20,100,()=>{throw Error('Expired/crashed test was automatically retried');});
    console.log('PASS natural production-length lease/review/queue expiry, pre-boundary crash failure, post-boundary crash uncertainty, idempotent late evidence and no automatic retry');
  } finally { await pool.end(); }
}
