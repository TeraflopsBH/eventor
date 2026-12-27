import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {admissionFixture} from './admission-fixture.mjs';
import pg from 'pg';

export async function verifyAdmissionOnlineCore(owner,env){
 const f=await admissionFixture(owner,{live:true}),{org,eventId,sessionId,members,startsAt,endsAt}=f;
 const supervisor=members.supervisor,issuer=members.issuer,gate=members.gate;
 const deviceDigest=createHash('sha256').update(randomBytes(32)).digest('hex');
 const passDigest=createHash('sha256').update(randomBytes(32)).digest('hex');
 async function tx(actor,fn){await owner.query('BEGIN');try{
  await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor.member]);
  const result=await fn();await owner.query('COMMIT');return result;
 }catch(error){await owner.query('ROLLBACK');throw error;}}
 const expiry=new Date(Date.now()+25*60_000).toISOString();
 const purpose=async(actor,type,actions)=>tx(supervisor,async()=>(await owner.query('SELECT eogp.assign_admission_purpose($1,$2,$3,$4,$5,$6,$7,$8,$9::text[],$10) result',[org,supervisor.member,supervisor.session,eventId,sessionId,randomUUID(),actor.member,type,actions,expiry])).rows[0].result.receipt.purposeId);
 const gatePurpose=await purpose(gate,'gate_operator',['validate','arrive']),issuerPurpose=await purpose(issuer,'pass_issuer',['issue','revoke','replace']);
 const execute=(actor,kind,body,generated=null,command=randomUUID(),device=deviceDigest)=>tx(actor,async()=>(await owner.query('SELECT eogp.execute_online_admission($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10) result',[org,actor.member,actor.session,eventId,sessionId,command,kind,JSON.stringify(body),device,generated])).rows[0].result);
 const station=(await execute(supervisor,'station.configure',{stationId:null,expectedRevision:0,name:'Synthetic online gate',opensAt:startsAt,closesAt:endsAt,operatorPurposeIds:[gatePurpose],acknowledgedLeaseIds:[],validationLimitPerMinute:120,reason:'Synthetic reviewed online gate',enabled:true,confirmed:true})).receipt;
 const device=(await execute(supervisor,'device.enroll',{stationId:station.stationId,expectedRevision:station.revision,label:'Synthetic gate device',expiresAt:endsAt,confirmed:true},deviceDigest)).receipt;
 const leaseBody={stationId:station.stationId,deviceId:device.deviceId,purposeId:gatePurpose,expectedPreviousLeaseId:null,durationSeconds:900};
 const lease=(await execute(gate,'lease.open',leaseBody)).receipt;
 assert.ok(new Date(lease.expiresAt).getTime()<=Date.now()+15*60_000);
 await assert.rejects(execute(issuer,'lease.open',{...leaseBody,purposeId:issuerPurpose}),error=>error.code==='42501');
 const person=randomUUID(),participation=randomUUID();
 await tx(supervisor,async()=>{
  await owner.query("INSERT INTO eogp.persons(id,organization_id,first_name,last_name,display_name,created_by_membership_id) VALUES($1,$2,'Synthetic','Online admission','Synthetic online guest',$3)",[person,org,supervisor.member]);
  await owner.query("INSERT INTO eogp.event_participations(id,organization_id,event_id,person_id,participation_code,status,added_by_membership_id,person_identity_snapshot) VALUES($1,$2,$3,$4,'SYN-ONLINE','eligible',$5,$6::jsonb)",[participation,org,eventId,person,supervisor.member,JSON.stringify({firstName:'Synthetic',lastName:'Online admission',displayName:'Synthetic online guest'})]);
  // Fixture-only recent proof: a new session row, never rewrite existing proof.
  const session=randomUUID();await owner.query("INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at,authenticated_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '1 hour',statement_timestamp())",[session,issuer.user,org,issuer.member,...[0,1].map(()=>createHash('sha256').update(randomBytes(32)).digest('hex'))]);issuer.session=session;
 });
 const issueBody={purposeId:issuerPurpose,participationId:participation,expectedCredentialId:null,validFrom:startsAt,expiresAt:endsAt,reason:'Synthetic explicit pass issue',confirmed:true};
 const issueCommand=randomUUID(),issued=await execute(issuer,'pass.issue',issueBody,passDigest,issueCommand);
 assert.equal(issued.createdNow,true);assert.equal((await execute(issuer,'pass.issue',issueBody,createHash('sha256').update(randomBytes(32)).digest('hex'),issueCommand)).createdNow,false);
 await assert.rejects(execute(gate,'pass.issue',{...issueBody,purposeId:gatePurpose},passDigest),error=>error.code==='42501');
 const validate=(digest=passDigest,request=randomUUID())=>tx(gate,async()=>(await owner.query('SELECT eogp.validate_online_admission($1,$2,$3,$4,$5,$6,$7,$8,$9) result',[org,gate.member,gate.session,eventId,sessionId,lease.leaseId,deviceDigest,request,digest])).rows[0].result);
 const review=await validate();assert.equal(review.outcome,'ready');assert.equal(review.guestName,'Synthetic online guest');
 assert.equal((await owner.query('SELECT count(*)::integer count FROM eogp.attendance_records WHERE organization_id=$1',[org])).rows[0].count,0);
 const arriveBody={leaseId:lease.leaseId,reviewId:review.reviewId,confirmed:true},arriveCommand=randomUUID();
 // Two physical gates and a simultaneous retry use independent actual runtime
 // connections. Observe the wait; do not infer concurrency from Promise timing.
 const gate2Purpose=await purpose(issuer,'gate_operator',['validate','arrive']);
 const station2=(await execute(supervisor,'station.configure',{stationId:null,expectedRevision:0,name:'Synthetic second gate',opensAt:startsAt,closesAt:endsAt,operatorPurposeIds:[gate2Purpose],acknowledgedLeaseIds:[],validationLimitPerMinute:120,reason:'Synthetic independent second gate',enabled:true,confirmed:true})).receipt;
 const digest2=createHash('sha256').update(randomBytes(32)).digest('hex');
 const device2=(await execute(supervisor,'device.enroll',{stationId:station2.stationId,expectedRevision:1,label:'Synthetic second scanner',expiresAt:endsAt,confirmed:true},digest2)).receipt;
 const lease2=(await execute(issuer,'lease.open',{stationId:station2.stationId,deviceId:device2.deviceId,purposeId:gate2Purpose,expectedPreviousLeaseId:null,durationSeconds:900},null,randomUUID(),digest2)).receipt;
 const review2=await tx(issuer,async()=>(await owner.query('SELECT eogp.validate_online_admission($1,$2,$3,$4,$5,$6,$7,$8,$9) result',[org,issuer.member,issuer.session,eventId,sessionId,lease2.leaseId,digest2,randomUUID(),passDigest])).rows[0].result);
 assert.equal(review2.outcome,'ready');
 const clients=[];
 let arrival;
 try{
  async function open(actor){const c=new pg.Client({connectionString:env.RUNTIME_URL});await c.connect();clients.push(c);c.pid=(await c.query('SELECT pg_backend_pid() id')).rows[0].id;
   await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='10s'");await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor.member]);return c;}
  const first=await open(gate),second=await open(issuer),retry=await open(gate);
  const arrive=(c,actor,body,command,digest)=>c.query("SELECT eogp.execute_online_admission($1,$2,$3,$4,$5,$6,'gate.arrive',$7::jsonb,$8,NULL) result",[org,actor.member,actor.session,eventId,sessionId,command,JSON.stringify(body),digest]).then(r=>({value:r.rows[0].result}),error=>({error}));
  const firstResult=await arrive(first,gate,arriveBody,arriveCommand,deviceDigest);assert.ok(!firstResult.error,firstResult.error?.message);arrival=firstResult.value;assert.equal(arrival.receipt.disposition,'accepted');
  const other=arrive(second,issuer,{leaseId:lease2.leaseId,reviewId:review2.reviewId,confirmed:true},randomUUID(),digest2).then(async result=>{await second.query(result.error?'ROLLBACK':'COMMIT');return result;});
  const repeated=arrive(retry,gate,arriveBody,arriveCommand,deviceDigest).then(async result=>{await retry.query(result.error?'ROLLBACK':'COMMIT');return result;});
  for(const waiter of [second,retry]){const deadline=Date.now()+8000;let seen=false;while(Date.now()<deadline){const r=(await owner.query('SELECT pg_blocking_pids($1) ids',[waiter.pid])).rows[0];if(r.ids.includes(first.pid)){seen=true;break;}await new Promise(resolve=>setTimeout(resolve,10));}assert.ok(seen,'Actual gate serialization was not observed');}
  assert.equal((await owner.query('SELECT count(*)::integer count FROM eogp.attendance_records WHERE organization_id=$1',[org])).rows[0].count,0);
  await first.query('COMMIT');const duplicate=await other,identical=await repeated;
  assert.ok(!duplicate.error,duplicate.error?.message);assert.ok(!identical.error,identical.error?.message);
  assert.equal(duplicate.value.receipt.disposition,'duplicate');assert.equal(identical.value.createdNow,false);assert.deepEqual(identical.value.receipt,arrival.receipt);

 }finally{for(const c of clients){await c.query('ROLLBACK').catch(()=>{});await c.end();}}
 console.log('PASS observed two independent runtime gates and identical in-flight retry: one arrival, one duplicate, original receipt, no uncommitted acceptance');

 assert.equal((await execute(gate,'gate.arrive',arriveBody,null,arriveCommand)).createdNow,false);
 const duplicateReview=await validate();assert.equal(duplicateReview.outcome,'duplicate');
 assert.equal((await execute(gate,'gate.arrive',{...arriveBody,reviewId:duplicateReview.reviewId})).receipt.disposition,'duplicate');
 assert.equal((await owner.query('SELECT count(*)::integer count FROM eogp.attendance_records WHERE organization_id=$1',[org])).rows[0].count,1);
 assert.equal((await validate(createHash('sha256').update(randomBytes(32)).digest('hex'))).outcome,'invalid');
 const replacementDigest=createHash('sha256').update(randomBytes(32)).digest('hex');
 const replacement=await execute(issuer,'pass.replace',{...issueBody,expectedCredentialId:issued.receipt.credentialId,reason:'Synthetic replacement after lost output'},replacementDigest);
 assert.ok(replacement.receipt.credentialId!==issued.receipt.credentialId);assert.equal((await validate()).outcome,'invalid');
 assert.equal((await validate(replacementDigest)).outcome,'duplicate');
 await execute(issuer,'pass.revoke',{purposeId:issuerPurpose,participationId:participation,expectedCredentialId:replacement.receipt.credentialId,reason:'Synthetic pass revoked',confirmed:true});
 assert.equal((await validate(replacementDigest)).outcome,'invalid');
 await execute(supervisor,'device.revoke',{deviceId:device.deviceId,reason:'Synthetic device lost',confirmed:true});
 await assert.rejects(validate(),error=>error.code==='42501');
 assert.equal((await owner.query('SELECT count(*)::integer count FROM eogp.attendance_records WHERE organization_id=$1',[org])).rows[0].count,1);
 // Exercise the CURRENT canonical reviewed cancellation commands, rather than
 // simulating cancellation with a raw event UPDATE. Suppression must still
 // revoke new credentials without rewriting recorded arrival/history.
 const finalPass=await execute(issuer,'pass.issue',{...issueBody,reason:'Synthetic pass before canonical cancellation'},createHash('sha256').update(randomBytes(32)).digest('hex'));
 await tx(supervisor,async()=>{
  for(const code of ['event.cancellation.initiate','event.cancellation.execute','event.cancellation.preview'])await owner.query('INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,$3)',[org,supervisor.role,code]);
  await owner.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'event.cancellation.approve')",[org,members.unqualified.role]);
 });
 const change=await tx(supervisor,async()=>(await owner.query("SELECT eogp.submit_event_change_request($1,$2,$3,'cancel',1,'synthetic_admission_cancellation',NULL,NULL,NULL) result",[org,eventId,supervisor.member])).rows[0].result);
 await tx(members.unqualified,()=>owner.query("SELECT eogp.decide_event_change_request($1,$2,$3,'approved','Synthetic independent cancellation decision')",[org,change.changeRequestId,members.unqualified.member]));
 const cancellationReview=await tx(supervisor,async()=>(await owner.query("SELECT eogp.read_event_change_execution_review($1,$2,$3,$4,'cancel') result",[org,eventId,supervisor.member,change.changeRequestId])).rows[0].result);
 await tx(supervisor,()=>owner.query("SELECT eogp.execute_reviewed_event_change($1,$2,$3,$4,'cancel',1,$5,false)",[org,eventId,supervisor.member,change.changeRequestId,cancellationReview.reviewFingerprint]));
 assert.equal((await owner.query('SELECT status FROM eogp.admission_credentials WHERE organization_id=$1 AND id=$2',[org,finalPass.receipt.credentialId])).rows[0].status,'revoked');
 assert.equal((await owner.query('SELECT count(*)::integer count FROM eogp.attendance_records WHERE organization_id=$1',[org])).rows[0].count,1);
 await assert.rejects(validate(),error=>['42501','55000'].includes(error.code));
 console.log('PASS canonical independently approved/reviewed cancellation revokes new pass and preserves original arrival/credential/history facts');
 console.log('PASS synthetic online station/device/lease, explicit pass issue/replacement/revoke, validation without attendance, explicit accepted/duplicate arrival, original replay and revoked-device refusal');
 return f;
}
