// Isolated synthetic database acceptance only. No SMTP transport is invoked.
import assert from 'node:assert/strict';
import {randomUUID,createHmac,createCipheriv,randomBytes} from 'node:crypto';
import pg from 'pg';
import {encryptContactValue} from '../dist/src/contact-crypto.js';
import {buildApi} from '../dist/src/server.js';
import {processPendingBookingDisruptionEmails} from '../dist/src/booking-disruption-email-worker.js';
const org='10000000-0000-0000-0000-00000000000a',actor=randomUUID(),user=randomUUID(),role=randomUUID(),booking='f0000000-0000-0000-0000-00000000000a';
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),worker=new pg.Client({connectionString:process.env.WORKER_URL}),runtime=new pg.Client({connectionString:(process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL)});
let previousHead,headReplaced=false,api,apiPool,workerPool;const ownedConfigs=[];
const key=Buffer.alloc(32,49),email=encryptContactValue('synthetic-notice@example.invalid',key,{organizationId:org,contactKind:'email'}),name=encryptContactValue('Synthetic booking contact',key,{organizationId:org,contactKind:'other'}),contact=randomUUID(),config=randomUUID();ownedConfigs.push(config);
const ctx=c=>c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);
const own=async fn=>{await owner.query('BEGIN');try{await ctx(owner);const out=await fn();await owner.query('COMMIT');return out;}catch(e){await owner.query('ROLLBACK');throw e;}};
const work=async(fn)=>{await worker.query('BEGIN');try{await ctx(worker);const out=await fn();await worker.query('COMMIT');return out;}catch(e){await worker.query('ROLLBACK');throw e;}};
const run=async(fn)=>{await runtime.query('BEGIN');try{await ctx(runtime);const out=await fn();await runtime.query('COMMIT');return out;}catch(e){await runtime.query('ROLLBACK');throw e;}};
const claim=()=>work(async()=>(await worker.query('SELECT * FROM eogp.claim_booking_disruption_email($1)',[org])).rows[0]);
const finish=(job,attempt,outcome,failure=null)=>work(async()=>(await worker.query('SELECT eogp.complete_booking_disruption_email($1,$2,$3,$4,$5,$6) AS result',[org,job,attempt,outcome,failure,'synthetic-reference'])).rows[0].result);
const seed=async(existingNotice=null)=>{
 const notice=existingNotice??randomUUID();
 if(!existingNotice)await own(()=>owner.query("INSERT INTO eogp.booking_disruption_notices(id,organization_id,booking_id,notice_code,reason_category,public_summary,operational_summary,issued_by_membership_id) VALUES($1,$2,$3,$4,'synthetic_test','Synthetic public notice','PRIVATE-OPERATIONAL-CANARY',$5)",[notice,org,booking,`CI-${notice}`,actor]));
 const preview=await run(async()=>(await runtime.query("SELECT eogp.preview_booking_disruption_email($1,$2,$3,$4,$5,'bs-BA') AS data",[org,booking,actor,notice,contact])).rows[0].data);
 assert.equal(preview.canQueue,true);assert.ok(!JSON.stringify(preview).includes('PRIVATE-OPERATIONAL-CANARY'));
 const receipt=await run(async()=>(await runtime.query("SELECT eogp.queue_booking_disruption_email($1,$2,$3,$4,$5,'bs-BA',$6) AS data",[org,booking,actor,notice,contact,preview.reviewFingerprint])).rows[0].data);
 assert.ok(!JSON.stringify(receipt).includes('Ciphertext'));assert.ok(!JSON.stringify(receipt).includes('example.invalid'));
 return{job:receipt.deliveryId,notice,preview};
};

try{
 await Promise.all([owner.connect(),worker.connect(),runtime.connect()]);await owner.query('SET ROLE eventor_owner');
 await own(async()=>{
  previousHead=(await owner.query("SELECT revision_id,delivery_enabled,updated_at::text AS updated_at FROM eogp.organization_delivery_config_heads WHERE organization_id=$1 AND channel='email'",[org])).rows[0];
  await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic notice sender','active')",[user,`notice-${user}@example.invalid`]);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,org,user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic notice sender','booking')",[role,org,`CI-NOTICE-${role}`]);
  await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.manage')",[org,role]);
  await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES($1,$2,$3,'booking',$4,$2)",[org,actor,role,booking]);
  await owner.query("INSERT INTO eogp.booking_party_contacts(id,organization_id,booking_id,party_role,display_name_ciphertext,email_hash,email_ciphertext) VALUES($1,$2,$3,'organizer',$4,repeat('e',64),$5)",[contact,org,booking,name,email]);
  await owner.query("INSERT INTO eogp.organization_delivery_config_revisions(id,organization_id,channel,revision,provider,settings,created_by_membership_id) SELECT $1,$2,'email',coalesce(max(revision),0)+1,'smtp',$3,$4 FROM eogp.organization_delivery_config_revisions WHERE organization_id=$2 AND channel='email'",[config,org,JSON.stringify({host:'smtp.example.invalid',port:587,transportSecurity:'starttls',authMode:'none',senderEmail:'sender@example.invalid',senderName:'Synthetic provider',connectionTimeoutMs:1000}),actor]);
  await owner.query("INSERT INTO eogp.organization_delivery_config_heads(organization_id,channel,revision_id,delivery_enabled) VALUES($1,'email',$2,true) ON CONFLICT(organization_id,channel) DO UPDATE SET revision_id=EXCLUDED.revision_id,delivery_enabled=true",[org,config]);
 });headReplaced=true;
 await assert.rejects(runtime.query('SELECT * FROM eogp.claim_booking_disruption_email($1)',[org]),e=>e.code==='42501');
 await assert.rejects(runtime.query('SELECT * FROM eogp.booking_disruption_email_deliveries'),e=>e.code==='42501');
 const {job,notice,preview}=await seed();
 await assert.rejects(run(()=>runtime.query("SELECT eogp.queue_booking_disruption_email($1,$2,$3,$4,$5,'bs-BA',$6)",[org,booking,actor,notice,contact,preview.reviewFingerprint])),e=>e.code==='40001');
 const first=await claim();assert.equal(first.delivery_id,job);assert.ok(first.attempt_id);assert.equal(first.message_facts.publicSummary,'Synthetic public notice');assert.ok(!JSON.stringify(first.message_facts).includes('PRIVATE-OPERATIONAL-CANARY'));assert.equal(await claim(),undefined);
 await assert.rejects(finish(job,randomUUID(),'sent'),e=>e.code==='55000');
 const retry=await finish(job,first.attempt_id,'failed','SMTP_4XX');assert.equal(retry.retryScheduled,true);
 await own(async()=>{await owner.query("UPDATE eogp.booking_disruption_email_deliveries SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE organization_id=$1 AND id=$2",[org,job]);await owner.query('SELECT eogp.refresh_booking_disruption_email_queue($1)',[org]);});
 const second=await claim();assert.ok(second.attempt_id!==first.attempt_id);await assert.rejects(finish(job,first.attempt_id,'sent'),e=>e.code==='55000');
 await own(()=>owner.query("UPDATE eogp.booking_disruption_email_deliveries SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE organization_id=$1 AND id=$2",[org,job]));
 assert.equal(await claim(),undefined);await assert.rejects(finish(job,second.attempt_id,'sent'),e=>e.code==='55000');
 await own(async()=>{const row=(await owner.query('SELECT status,attempt_count FROM eogp.booking_disruption_email_deliveries WHERE organization_id=$1 AND id=$2',[org,job])).rows[0];assert.equal(row.status,'uncertain');assert.equal(row.attempt_count,2);assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.booking_disruption_email_results WHERE organization_id=$1 AND delivery_id=$2',[org,job])).rows[0].n,2);});
 await assert.rejects(own(()=>owner.query("UPDATE eogp.booking_disruption_email_deliveries SET public_summary_snapshot='tampered' WHERE organization_id=$1 AND id=$2",[org,job])),e=>e.code==='55000');
 await assert.rejects(own(()=>owner.query('DELETE FROM eogp.booking_disruption_email_results WHERE organization_id=$1 AND delivery_id=$2',[org,job])),e=>e.code==='55000');

 const privateReview=await run(async()=>(await runtime.query('SELECT eogp.read_booking_disruption_email_detail($1,$2,$3,$4) AS data',[org,booking,actor,job])).rows[0].data);
 assert.equal(privateReview.canReconcile,true);assert.equal(privateReview.recipientCiphertext,email.toString('hex'));assert.equal(privateReview.attempts.length,2);
 const reasonKey=createHmac('sha256',Buffer.alloc(32,117)).update('eventor:private-reason-encryption:v1').digest(),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',reasonKey,iv),reasonData=Buffer.concat([cipher.update('Synthetic verification: the provider confirmed no submission.'),cipher.final()]);
 const reason=Buffer.concat([Buffer.from('EV1'),iv,cipher.getAuthTag(),reasonData]);
 await assert.rejects(run(()=>runtime.query("SELECT eogp.reconcile_booking_disruption_email($1,$2,$3,$4,'confirmed_not_sent',$5,$6,NULL)",[org,booking,actor,job,'0'.repeat(64),reason])),e=>e.code==='40001');
 const reconciled=await run(async()=>(await runtime.query("SELECT eogp.reconcile_booking_disruption_email($1,$2,$3,$4,'confirmed_not_sent',$5,$6,NULL) AS data",[org,booking,actor,job,privateReview.reviewFingerprint,reason])).rows[0].data);assert.equal(reconciled.status,'failed');
 const retained=await run(async()=>(await runtime.query('SELECT eogp.read_booking_disruption_email_detail($1,$2,$3,$4) AS data',[org,booking,actor,job])).rows[0].data);assert.equal(retained.reconciliation.outcome,'confirmed_not_sent');assert.equal(retained.canReconcile,false);
 const {job:replacement}=await seed(notice);assert.ok(replacement!==job);const latest=await claim();assert.equal(latest.delivery_id,replacement);await assert.rejects(finish(replacement,second.attempt_id,'sent'),e=>e.code==='55000');const submitted=await finish(replacement,latest.attempt_id,'sent');assert.equal(submitted.status,'sent');assert.equal(submitted.retryScheduled,false);
 const history=await run(async()=>(await runtime.query('SELECT eogp.list_booking_disruption_email_history($1,$2,$3,$4,0) AS data',[org,booking,actor,notice])).rows[0].data);assert.equal(history.deliveries.length,2);assert.equal(history.deliveries[0].deliveryRevision,2);assert.equal(history.deliveries[0].supersedesDeliveryId,job);assert.ok(!JSON.stringify(history).includes('Ciphertext'));
 const finalReview=await run(async()=>(await runtime.query("SELECT eogp.preview_booking_disruption_email($1,$2,$3,$4,$5,'bs-BA') AS data",[org,booking,actor,notice,contact])).rows[0].data);assert.equal(finalReview.canQueue,false);
 await assert.rejects(run(()=>runtime.query("SELECT eogp.queue_booking_disruption_email($1,$2,$3,$4,$5,'bs-BA',$6)",[org,booking,actor,notice,contact,finalReview.reviewFingerprint])),e=>e.code==='55000');
 const {job:blocked}=await seed();await own(()=>owner.query("UPDATE eogp.organization_delivery_config_heads SET delivery_enabled=false WHERE organization_id=$1 AND channel='email'",[org]));assert.equal(await claim(),undefined);
 await own(async()=>{const row=(await owner.query('SELECT status,attempt_count,last_failure_code FROM eogp.booking_disruption_email_deliveries WHERE organization_id=$1 AND id=$2',[org,blocked])).rows[0];assert.equal(row.status,'failed');assert.equal(row.attempt_count,0);assert.equal(row.last_failure_code,'SMTP_DELIVERY_DISABLED');});

 // The API and worker share the exact renderer but never share private output.
 await own(()=>owner.query("UPDATE eogp.organization_delivery_config_heads SET delivery_enabled=true WHERE organization_id=$1 AND channel='email'",[org]));
 apiPool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL,max:4});workerPool=new pg.Pool({connectionString:process.env.WORKER_URL,max:4});
 api=buildApi({pool:apiPool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:user}),verifyMutationOrigin:async()=>true,contactEncryptionKey:key,privateFieldEncryptionKey:Buffer.alloc(32,117)});
 const contacts=await api.inject({method:'GET',url:`/bookings/${booking}/notice-email-contacts`});assert.equal(contacts.statusCode,200,contacts.body);const choice=contacts.json().data.contacts.find(c=>c.contactId===contact);assert.equal(choice.email,'synthetic-notice@example.invalid');assert.equal(choice.displayName,'Synthetic booking contact');assert.ok(!contacts.body.includes('Ciphertext'));
 const apiNotice=async()=>own(async()=>{const id=randomUUID();await owner.query("INSERT INTO eogp.booking_disruption_notices(id,organization_id,booking_id,notice_code,reason_category,public_summary,operational_summary,issued_by_membership_id) VALUES($1,$2,$3,$4,'synthetic_test','Synthetic API public notice','PRIVATE-OPERATIONAL-CANARY',$5)",[id,org,booking,`CI-${id}`,actor]);return id;});
 const dispatch=async()=>{
  const id=await apiNotice(),path=`/bookings/${booking}/disruption-notices/${id}/email-deliveries`;
  const response=await api.inject({method:'POST',url:path+'/preview',payload:{contactId:contact,locale:'bs-BA'}});assert.equal(response.statusCode,200,response.body);const review=response.json().data;assert.equal(review.canQueue,true);assert.ok(review.message);assert.ok(!response.body.includes('Ciphertext'));assert.ok(!response.body.includes('smtp.example.invalid'));assert.ok(!response.body.includes('PRIVATE-OPERATIONAL-CANARY'));
  const mutation={method:'POST',url:path,headers:{'idempotency-key':`synthetic-notice-${randomUUID()}`},payload:{contactId:contact,locale:'bs-BA',reviewFingerprint:review.reviewFingerprint}};
  const first=await api.inject(mutation);assert.equal(first.statusCode,201,first.body);assert.ok(!first.body.includes('example.invalid'));assert.ok(!first.body.includes('Ciphertext'));const again=await api.inject(mutation);assert.equal(again.statusCode,201,again.body);assert.deepEqual(again.json(),first.json());
  return{id,path,review,mutation,receipt:first.json().data};
 };
 const normal=await dispatch();let sends=0;
 const factory=()=>({verify:async()=>true,sendMail:async message=>{sends++;assert.equal(message.to,'synthetic-notice@example.invalid');assert.equal(message.subject,normal.review.message.subject);assert.equal(message.text,normal.review.message.text);return{messageId:'synthetic-SMTP-acceptance',accepted:[message.to]};},close(){}});
 const submittedBatch=await processPendingBookingDisruptionEmails(workerPool,key,Buffer.alloc(32,66),20,100,factory);assert.equal(submittedBatch.submitted,1);assert.equal(sends,1);
 const originalRetry=await api.inject(normal.mutation);assert.equal(originalRetry.statusCode,201,originalRetry.body);assert.deepEqual(originalRetry.json().data,normal.receipt);assert.equal(originalRetry.json().data.status,'queued','cached creation was relabelled as current delivery status');
 const submittedDetail=await api.inject({method:'GET',url:`/bookings/${booking}/notice-email-deliveries/${normal.receipt.deliveryId}`});assert.equal(submittedDetail.statusCode,200,submittedDetail.body);assert.equal(submittedDetail.json().data.delivery.status,'sent');assert.equal(submittedDetail.json().data.message.text,normal.review.message.text);assert.ok(!submittedDetail.body.includes('Ciphertext'));
 const ambiguous=await dispatch();const uncertainBatch=await processPendingBookingDisruptionEmails(workerPool,key,Buffer.alloc(32,66),20,100,()=>({verify:async()=>true,sendMail:async()=>{throw Object.assign(new Error('PRIVATE-SMTP-DIAGNOSTIC'),{code:'ECONNRESET',command:'DATA'});},close(){}}));assert.equal(uncertainBatch.uncertain,1);assert.equal(uncertainBatch.retriesScheduled,0);
 const detailPath=`/bookings/${booking}/notice-email-deliveries/${ambiguous.receipt.deliveryId}`,read=await api.inject({method:'GET',url:detailPath});assert.equal(read.statusCode,200,read.body);assert.equal(read.json().data.canReconcile,true);
 const privateReason='Synthetic verified provider evidence.\nNo submission was accepted.';
 const reconcileMutation={method:'POST',url:detailPath+'/reconcile',headers:{'idempotency-key':`synthetic-reconcile-${randomUUID()}`},payload:{outcome:'confirmed_not_sent',reviewFingerprint:read.json().data.reviewFingerprint,reason:privateReason,providerMessageReference:null}};
 const recorded=await api.inject(reconcileMutation);assert.equal(recorded.statusCode,200,recorded.body);assert.ok(!recorded.body.includes(privateReason));const recordedRetry=await api.inject(reconcileMutation);assert.equal(recordedRetry.statusCode,200,recordedRetry.body);assert.deepEqual(recordedRetry.json(),recorded.json());
 const privateDetail=await api.inject({method:'GET',url:detailPath});assert.equal(privateDetail.statusCode,200,privateDetail.body);assert.equal(privateDetail.json().data.reconciliation.reason,privateReason);assert.ok(!privateDetail.body.includes('Ciphertext'));const publicHistory=await api.inject({method:'GET',url:ambiguous.path});assert.equal(publicHistory.statusCode,200,publicHistory.body);assert.ok(!publicHistory.body.includes(privateReason));assert.ok(!publicHistory.body.includes('example.invalid'));


 // Concurrent confirmations cannot create two deliveries for one cohort.
 const raceId=await apiNotice(),racePath=`/bookings/${booking}/disruption-notices/${raceId}/email-deliveries`;
 const raceReview=(await api.inject({method:'POST',url:racePath+'/preview',payload:{contactId:contact,locale:'en'}})).json().data;
 const raced=await Promise.all([1,2].map(()=>api.inject({method:'POST',url:racePath,headers:{'idempotency-key':`synthetic-cohort-${randomUUID()}`},payload:{contactId:contact,locale:'en',reviewFingerprint:raceReview.reviewFingerprint}})));
 assert.deepEqual(raced.map(r=>r.statusCode).sort(),[201,412]);let raceSends=0;
 await processPendingBookingDisruptionEmails(workerPool,key,Buffer.alloc(32,66),20,100,()=>({verify:async()=>true,sendMail:async message=>{raceSends++;assert.equal(message.text,raceReview.message.text);return{messageId:'synthetic-cohort-submission',accepted:[message.to]};},close(){}}));assert.equal(raceSends,1);
 // Sender/recipient changes after review require another review, without a job.
 const staleId=await apiNotice(),stalePath=`/bookings/${booking}/disruption-notices/${staleId}/email-deliveries`;
 const staleReview=await api.inject({method:'POST',url:stalePath+'/preview',payload:{contactId:contact,locale:'en'}});assert.equal(staleReview.statusCode,200,staleReview.body);
 await own(()=>owner.query("UPDATE eogp.organization_delivery_config_heads SET delivery_enabled=false WHERE organization_id=$1 AND channel='email'",[org]));
 const staleMutation={method:'POST',url:stalePath,headers:{'idempotency-key':`synthetic-stale-${randomUUID()}`},payload:{contactId:contact,locale:'en',reviewFingerprint:staleReview.json().data.reviewFingerprint}};
 assert.equal((await api.inject(staleMutation)).statusCode,412);
 await own(()=>owner.query("UPDATE eogp.organization_delivery_config_heads SET delivery_enabled=true WHERE organization_id=$1 AND channel='email'",[org]));
 const changedEmail=encryptContactValue('changed-notice@example.invalid',key,{organizationId:org,contactKind:'email'});
 await own(()=>owner.query("UPDATE eogp.booking_party_contacts SET email_ciphertext=$3,email_hash=repeat('c',64) WHERE organization_id=$1 AND id=$2",[org,contact,changedEmail]));assert.equal((await api.inject(staleMutation)).statusCode,412);
 await own(async()=>{assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.booking_disruption_email_deliveries WHERE organization_id=$1 AND notice_id=$2',[org,staleId])).rows[0].n,0);await owner.query("UPDATE eogp.booking_party_contacts SET email_ciphertext=$3,email_hash=repeat('e',64) WHERE organization_id=$1 AND id=$2",[org,contact,email]);});
 // A queued destination/configuration is never silently replaced at dispatch.
 const changedRecipient=await dispatch();await own(()=>owner.query("UPDATE eogp.booking_party_contacts SET email_ciphertext=$3,email_hash=repeat('c',64) WHERE organization_id=$1 AND id=$2",[org,contact,changedEmail]));let forbiddenSends=0;
 const forbiddenFactory=()=>({verify:async()=>true,sendMail:async()=>{forbiddenSends++;throw new Error('A changed source must not reach SMTP.');},close(){}});
 assert.equal((await processPendingBookingDisruptionEmails(workerPool,key,Buffer.alloc(32,66),20,100,forbiddenFactory)).attempts,0);assert.equal(forbiddenSends,0);
 const retainedDestination=await api.inject({method:'GET',url:`/bookings/${booking}/notice-email-deliveries/${changedRecipient.receipt.deliveryId}`});assert.equal(retainedDestination.json().data.delivery.failureCode,'BOOKING_CONTACT_CHANGED');assert.equal(retainedDestination.json().data.recipientEmail,'synthetic-notice@example.invalid');assert.equal(retainedDestination.json().data.delivery.attemptCount,0);
 await own(()=>owner.query("UPDATE eogp.booking_party_contacts SET email_ciphertext=$3,email_hash=repeat('e',64) WHERE organization_id=$1 AND id=$2",[org,contact,email]));
 const changedSender=await dispatch(),newConfig=randomUUID();ownedConfigs.push(newConfig);
 await own(async()=>{await owner.query("INSERT INTO eogp.organization_delivery_config_revisions(id,organization_id,channel,revision,provider,settings,created_by_membership_id) SELECT $1,organization_id,channel,(SELECT max(revision)+1 FROM eogp.organization_delivery_config_revisions WHERE organization_id=$2 AND channel='email'),provider,settings||jsonb_build_object('senderName','Synthetic replacement identity'),created_by_membership_id FROM eogp.organization_delivery_config_revisions WHERE organization_id=$2 AND id=$3",[newConfig,org,config]);await owner.query("UPDATE eogp.organization_delivery_config_heads SET revision_id=$2 WHERE organization_id=$1 AND channel='email'",[org,newConfig]);});
 assert.equal((await processPendingBookingDisruptionEmails(workerPool,key,Buffer.alloc(32,66),20,100,forbiddenFactory)).attempts,0);assert.equal(forbiddenSends,0);
 const retainedSender=await api.inject({method:'GET',url:`/bookings/${booking}/notice-email-deliveries/${changedSender.receipt.deliveryId}`});assert.equal(retainedSender.json().data.delivery.failureCode,'SMTP_CONFIGURATION_CHANGED');assert.equal(retainedSender.json().data.message.text,changedSender.review.message.text);
 await own(()=>owner.query("UPDATE eogp.organization_delivery_config_heads SET revision_id=$2,delivery_enabled=true WHERE organization_id=$1 AND channel='email'",[org,config]));
 console.log('PASS notice cohort and stale-source protection: one concurrent dispatch, changed review denies, changed queued recipient/sender blocks SMTP while retaining exact history');

 // Queue insertion and completion must not lose a pending tenant wake-up.
 const indexed=await seed(),indexedClaim=await claim();assert.equal(indexedClaim.delivery_id,indexed.job);
 const pendingNotice=await apiNotice(),pendingReview=await run(async()=>(await runtime.query("SELECT eogp.preview_booking_disruption_email($1,$2,$3,$4,$5,'en') AS data",[org,booking,actor,pendingNotice,contact])).rows[0].data);
 await owner.query('BEGIN');await ctx(owner);await owner.query("SELECT pg_advisory_xact_lock(hashtextextended('booking-disruption-email-index:'||$1,0))",[org]);
 const completion=finish(indexed.job,indexedClaim.attempt_id,'sent').then(value=>({value}),error=>({error}));
 const insertion=run(async()=>(await runtime.query("SELECT eogp.queue_booking_disruption_email($1,$2,$3,$4,$5,'en',$6) AS data",[org,booking,actor,pendingNotice,contact,pendingReview.reviewFingerprint])).rows[0].data).then(value=>({value}),error=>({error}));
 try{let observed=false;for(let n=0;n<150;n++){const blocked=(await apiPool.query('SELECT pg_blocking_pids($1) worker,pg_blocking_pids($2) staff',[worker.processID,runtime.processID])).rows[0];if(blocked.worker.includes(owner.processID)&&blocked.staff.includes(owner.processID)){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(observed,'completion and new queue did not both wait on the tenant-index decision boundary');}finally{await owner.query('COMMIT');}
 const [completed,inserted]=await Promise.all([completion,insertion]);assert.ok(!completed.error,completed.error?.message);assert.ok(!inserted.error,inserted.error?.message);
 const discovered=await worker.query('SELECT organization_id FROM eogp.discover_pending_booking_disruption_email_tenants()');assert.ok(discovered.rows.some(row=>row.organization_id===org),'concurrent completion erased the newly queued tenant wake-up');
 const pendingClaim=await claim();assert.equal(pendingClaim.delivery_id,inserted.value.deliveryId);await finish(pendingClaim.delivery_id,pendingClaim.attempt_id,'failed','SMTP_5XX');
 console.log('PASS observed notice index contention: concurrent completion and queue preserve the pending tenant wake-up');
 // Observe real authorization expiry at both early source and late queue locks.
 // Expiry is wall-clock based; this is separate from simulated worker leases.
 await runtime.query("SET statement_timeout='15s'");
 const waiting=await seed(),uncertainSource=await seed();
 const uncertainClaim=await claim();assert.equal(uncertainClaim.delivery_id,waiting.job);await finish(waiting.job,uncertainClaim.attempt_id,'failed','SMTP_5XX');
 const evidenceClaim=await claim();assert.equal(evidenceClaim.delivery_id,uncertainSource.job);await finish(uncertainSource.job,evidenceClaim.attempt_id,'uncertain','SMTP_UNKNOWN');
 const sourceNotice=await apiNotice();
 const preparedQueue=await run(async()=>(await runtime.query("SELECT eogp.preview_booking_disruption_email($1,$2,$3,$4,$5,'bs-BA') AS data",[org,booking,actor,sourceNotice,contact])).rows[0].data);
 const preparedEvidence=await run(async()=>(await runtime.query('SELECT eogp.read_booking_disruption_email_detail($1,$2,$3,$4) AS data',[org,booking,actor,uncertainSource.job])).rows[0].data);
 const queueCommand={sql:"SELECT eogp.queue_booking_disruption_email($1,$2,$3,$4,$5,'bs-BA',$6)",args:[org,booking,actor,sourceNotice,contact,preparedQueue.reviewFingerprint]};
 const reconcileCommand={sql:"SELECT eogp.reconcile_booking_disruption_email($1,$2,$3,$4,'confirmed_not_sent',$5,$6,NULL)",args:[org,booking,actor,uncertainSource.job,preparedEvidence.reviewFingerprint,reason]};
 const advisory=(noticeId)=>owner.query("SELECT pg_advisory_xact_lock(hashtextextended('booking-disruption-email:'||$1||':'||$2||':'||$3||':'||$4,0))",[org,booking,noticeId,contact]);
 const snapshot=async()=>(await owner.query(`WITH jobs AS(SELECT id FROM eogp.booking_disruption_email_deliveries WHERE organization_id=$1 AND requested_by_membership_id=$2)
 SELECT jsonb_build_object('jobs',(SELECT jsonb_agg(to_jsonb(j) ORDER BY id) FROM eogp.booking_disruption_email_deliveries j WHERE organization_id=$1 AND id IN(SELECT id FROM jobs)),
 'reconciliations',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_disruption_email_reconciliations r WHERE organization_id=$1 AND delivery_id IN(SELECT id FROM jobs)),
 'queue',(SELECT to_jsonb(q) FROM eogp.booking_disruption_email_tenant_queue q WHERE organization_id=$1),
 'audit',(SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM eogp.audit_events a WHERE organization_id=$1 AND actor_membership_id=$2)) AS data`,[org,actor])).rows[0].data;
 const expiryCases=[
  {label:'contact choices after booking wait',command:{sql:'SELECT eogp.list_booking_disruption_email_contacts($1,$2,$3,0)',args:[org,booking,actor]},lock:()=>owner.query('SELECT 1 FROM eogp.booking_records WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,booking])},
  {label:'preview after contact wait',command:{sql:"SELECT eogp.preview_booking_disruption_email($1,$2,$3,$4,$5,'bs-BA')",args:[org,booking,actor,sourceNotice,contact]},lock:()=>owner.query('SELECT 1 FROM eogp.booking_party_contacts WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,contact])},
  {label:'queue after cohort wait',command:queueCommand,lock:()=>advisory(sourceNotice)},
  {label:'queue after SMTP head wait',command:queueCommand,lock:()=>owner.query("SELECT 1 FROM eogp.organization_delivery_config_heads WHERE organization_id=$1 AND channel='email' FOR UPDATE",[org])},
  {label:'private detail after delivery wait',command:{sql:'SELECT eogp.read_booking_disruption_email_detail($1,$2,$3,$4)',args:[org,booking,actor,uncertainSource.job]},lock:()=>owner.query('SELECT 1 FROM eogp.booking_disruption_email_deliveries WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,uncertainSource.job])},
  {label:'reconciliation after cohort wait',command:reconcileCommand,lock:()=>advisory(uncertainSource.notice)},
  {label:'reconciliation after delivery wait',command:reconcileCommand,lock:()=>owner.query('SELECT 1 FROM eogp.booking_disruption_email_deliveries WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,uncertainSource.job])},
  {label:'metadata after notice wait',command:{sql:'SELECT eogp.list_booking_disruption_email_history($1,$2,$3,$4,0)',args:[org,booking,actor,sourceNotice]},lock:()=>owner.query('SELECT 1 FROM eogp.booking_disruption_notices WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,sourceNotice])},
 ];
 // A live sentinel guarantees an existing tenant index row. The tested queue
 // must roll back its already inserted job/audit after waiting on this late row.
 await seed();
 expiryCases.push({label:'queue after late tenant-index wait',command:queueCommand,lock:()=>owner.query('SELECT 1 FROM eogp.booking_disruption_email_tenant_queue WHERE organization_id=$1 FOR UPDATE',[org])});
 for(const item of expiryCases){
  const baseline=await own(async()=>{await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3",[org,actor,role]);return snapshot();});
  await owner.query('BEGIN');await ctx(owner);await item.lock();await runtime.query('BEGIN');await ctx(runtime);const pending=runtime.query(item.command.sql,item.command.args).then(result=>({result}),error=>({error}));
  try{
   let observed=false;for(let n=0;n<150;n++){await apiPool.query('SELECT pg_stat_clear_snapshot()');const state=(await apiPool.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[runtime.processID])).rows[0];if(state?.wait_event_type==='Lock'&&state.blockers.includes(owner.processID)){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(observed,`did not observe ${item.label}`);
   const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,actor,role])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+60));
  }finally{await owner.query('COMMIT');}
  assert.equal((await pending).error?.code,'42501',`expired authority survived ${item.label}`);await runtime.query('ROLLBACK');
  await own(async()=>{assert.deepEqual(await snapshot(),baseline,'denied notice action retained partial delivery/index/reconciliation/audit effects');await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,actor,role]);});
  await runtime.query('BEGIN');await ctx(runtime);await runtime.query(item.command.sql,item.command.args);await runtime.query('ROLLBACK');
  await own(async()=>assert.deepEqual(await snapshot(),baseline,'restored-authority rehearsal was not rolled back'));
  console.log(`PASS observed notice expiry: ${item.label}; current authority succeeds and denied effects roll back`);
 }
 await own(()=>owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,actor,role]));
 assert.equal((await api.inject(normal.mutation)).statusCode,403);assert.equal((await api.inject(reconcileMutation)).statusCode,403);assert.equal((await api.inject({method:'GET',url:detailPath})).statusCode,403);
 console.log('PASS real notice API/worker with fake SMTP: purpose-scoped decrypted contacts, exact reviewed message, one idempotent dispatch, original cached creation, separate current submission evidence, uncertain reconciliation crypto/history, revoked cached/read denial; no real SMTP');
 console.log('PASS private worker queue: scoped ACL, frozen public facts, fenced attempts, bounded transient retry, simulated lease expiry stays uncertain, append-only history, audited uncertain-outcome reconciliation, explicit immutable replacement, no duplicate submitted cohort, current SMTP disable blocks dispatch; no SMTP used');
}finally{
 await Promise.allSettled([owner,worker,runtime].map(c=>c.query('ROLLBACK')));
 try{if(headReplaced)await own(async()=>{
  if(previousHead){const restored=await owner.query("UPDATE eogp.organization_delivery_config_heads SET revision_id=$2,delivery_enabled=$3,updated_at=$4 WHERE organization_id=$1 AND channel='email' AND revision_id=ANY($5::uuid[])",[org,previousHead.revision_id,previousHead.delivery_enabled,previousHead.updated_at,ownedConfigs]);assert.equal(restored.rowCount,1,'synthetic SMTP head changed outside this test; refusing to overwrite it');}
  else {const removed=await owner.query("DELETE FROM eogp.organization_delivery_config_heads WHERE organization_id=$1 AND channel='email' AND revision_id=ANY($2::uuid[])",[org,ownedConfigs]);assert.equal(removed.rowCount,1,'synthetic SMTP head changed outside this test; refusing to delete it');}
  // Remove only this fixture's never-attempted sentinel from pending work.
  await owner.query("UPDATE eogp.booking_disruption_email_deliveries SET status='failed',last_failure_code='TEST_FIXTURE_CLEANUP_NO_SUBMISSION',updated_at=clock_timestamp() WHERE organization_id=$1 AND requested_by_membership_id=$2 AND status='queued' AND attempt_count=0",[org,actor]);
  await owner.query('SELECT eogp.refresh_booking_disruption_email_queue($1)',[org]);
  await owner.query('UPDATE eogp.user_role_grants SET revoked_at=coalesce(revoked_at,clock_timestamp()) WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,actor,role]);
 });}finally{
 await api?.close();await Promise.allSettled([apiPool?.end(),workerPool?.end()]);await Promise.allSettled([owner.end(),worker.end(),runtime.end()]);}
}
