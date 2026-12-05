import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import pg from 'pg';
import argon2 from 'argon2';
import {buildApi} from '../dist/src/server.js';
import {approvalFixtureOrg as org,approvalFixtureTransaction as tx,createApprovalReviewFixture,createApprovalFixtureAudience,grantApprovalFixturePermission,addApprovalFixtureMembership} from './booking-amendment-approval-review-fixture.mjs';
assert.deepEqual(process.argv.slice(2),['--synthetic-only']);
const runtimeUrl=process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL,key=Buffer.alloc(32,88);
assert.ok(runtimeUrl&&process.env.MIGRATOR_URL);
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:runtimeUrl}),observer=new pg.Client({connectionString:process.env.MIGRATOR_URL}),pool=new pg.Pool({connectionString:runtimeUrl});
let source,acting;
const api=buildApi({pool,authenticateStaff:async()=>acting?{organizationId:acting.organizationId??org,membershipId:acting.id,userId:acting.userId}:null,verifyMutationOrigin:async()=>true,privateFieldEncryptionKey:key,contactEncryptionKey:key,bookingCapabilityKey:key});
const path=()=>`/booking-offers/${source.offer}/amendment-approval-review?issueId=${source.issue.issueId}`;
const review=()=>api.inject({method:'GET',url:path()});
const body=(decision='approved')=>({offerRevisionId:source.offerRevision,ruleCode:'commercial-review',decision,reason:'Synthetic exact amendment approval decision'});
const decide=(value=body(),idempotencyKey=randomUUID())=>api.inject({method:'POST',url:`/booking-offers/${source.offer}/approvals`,headers:{'idempotency-key':idempotencyKey},payload:value});
async function addedAuditWait(actor,fallback){
 const hook='ci_approval_review_'+randomUUID().replaceAll('-',''),lock=Math.floor(Math.random()*2147483647);let pending;
 const count=()=>tx(owner,source.creator,async()=>(await owner.query("SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND actor_membership_id=$3 AND action IN('booking.amendment.approval_review.read','booking.amendment.approval_evidence.read')",[org,source.offer,actor.id])).rows[0].n);
 try{
  await tx(owner,source.creator,async()=>{await owner.query(`CREATE FUNCTION eogp.${hook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN PERFORM pg_advisory_xact_lock(24354,${lock});RETURN NEW;END;$$`);await owner.query(`REVOKE ALL ON FUNCTION eogp.${hook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);await owner.query(`CREATE TRIGGER ${hook} BEFORE INSERT ON eogp.audit_events FOR EACH ROW WHEN(NEW.action='booking.amendment.approval_review.read' AND NEW.aggregate_id='${source.offer}'::uuid) EXECUTE FUNCTION eogp.${hook}()`);await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND id=$2",[org,actor.grant]);});
  const before=await count();await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);await owner.query('SELECT pg_advisory_xact_lock(24354,$1)',[lock]);
  pending=tx(runtime,actor.id,async()=>(await runtime.query('SELECT eogp.read_booking_amendment_approval_review($1,$2,$3,$4) data',[org,source.offer,source.issue.issueId,actor.id])).rows[0].data).then(value=>({value}),error=>({error}));
  let observed=false;for(let n=0;n<200;n++){if((await observer.query('SELECT pg_blocking_pids($1) blockers',[runtime.processID])).rows[0].blockers.includes(owner.processID)){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(observed,'Expected observed wrapper audit wait');
  const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[org,actor.grant])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+80));await owner.query('ROLLBACK');const result=await pending;
  if(fallback){assert.ok(result.value);assert.equal(result.value.canApprove,false);assert.ok(result.value.requirements.every(r=>r.canDecide===false));assert.equal(await count(),before+2);}else{assert.equal(result.error?.code,'42501');assert.equal(await count(),before);}
  console.log(`PASS observed added review audit wait: ${fallback?'manager read survives with expired approval actions removed':'sole approval authority expiry rolls back both read audits'}`);
 }finally{await owner.query('ROLLBACK');if(pending)await pending;await runtime.query('ROLLBACK');await tx(owner,source.creator,async()=>{await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[org,actor.grant]);await owner.query(`DROP TRIGGER IF EXISTS ${hook} ON eogp.audit_events`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${hook}()`);});}
}
async function currentLookupRace(){
 const actor=acting.id;let pending;
 const count=()=>tx(owner,source.creator,async()=>(await owner.query("SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND actor_membership_id=$3 AND action IN('booking.amendment.approval_review.read','booking.amendment.approval_evidence.read')",[org,source.offer,actor])).rows[0].n);
 const before=await count();
 try{
  await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,source.creator]);await owner.query('SELECT id FROM eogp.booking_records WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,source.booking]);
  pending=tx(runtime,actor,async()=>(await runtime.query('SELECT eogp.read_booking_amendment_approval_review($1,$2,NULL,$3) data',[org,source.offer,actor])).rows[0].data).then(value=>({value}),error=>({error}));
  let observed=false;for(let n=0;n<200;n++){if((await observer.query('SELECT pg_blocking_pids($1) blockers',[runtime.processID])).rows[0].blockers.includes(owner.processID)){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(observed,'Expected observed current-review booking wait');
  await owner.query("SELECT eogp.save_booking_offer_revision($1,$2,$3,$4,$5,$6,$7,'USD','exclusive',clock_timestamp()+interval '2 days','[{\"itemCode\":\"ROOM\",\"quantity\":1}]','[]',0,'Synthetic concurrent successor review',true)",[org,source.draftRevision,source.creator,source.offer,source.price,source.policy,source.approval]);await owner.query('COMMIT');
  const result=await pending;assert.equal(result.error?.code,'40001');assert.match(result.error?.message??'',/current amendment review changed/);assert.equal(await count(),before);
  console.log('PASS observed current-review booking wait followed by a committed canonical successor; stale default review and both read audits roll back');
 }finally{await owner.query('ROLLBACK');if(pending)await pending;await runtime.query('ROLLBACK');}
}
try{
 await Promise.all([owner,runtime,observer].map(c=>c.connect()));await owner.query('SET ROLE eventor_owner');for(const c of[owner,runtime,observer])await c.query("SET statement_timeout='20s'");
 source=await createApprovalReviewFixture(owner,runtime,{key});acting=source.creatorIdentity;
 let response=await review();assert.equal(response.statusCode,200,response.body);let data=response.json().data;assert.equal(data.canApprove,true);assert.equal(data.isOfferCreator,true);assert.ok(data.requirements.every(r=>r.canDecide===false));
 for(const field of['token','Ciphertext','contactId','Synthetic private approval contact','synthetic-private-approval@example.invalid','Synthetic retained answer'])assert.ok(!response.body.includes(field));
 const readOnlyManager=await createApprovalFixtureAudience(owner,source,'booking.manage');acting=readOnlyManager;const managerView=await review();assert.equal(managerView.statusCode,200);assert.equal(managerView.json().data.canApprove,false);assert.ok(managerView.json().data.requirements.every(r=>r.canDecide===false));assert.equal((await decide()).statusCode,403);
 const approver=await createApprovalFixtureAudience(owner,source,'booking.approve');acting=approver;response=await review();assert.equal(response.statusCode,200,response.body);data=response.json().data;assert.equal(data.canApprove,true);assert.equal(data.isOfferCreator,false);assert.ok(data.requirements.some(r=>r.canDecide));assert.equal(response.headers['cache-control'],'no-store, private');
 await assert.rejects(tx(runtime,approver.id,()=>runtime.query('SELECT eogp.get_booking_draft($1,$2,$3)',[org,source.draft,approver.id])),e=>e.code==='42501');
 acting=source.creatorIdentity;response=await review();assert.equal(response.statusCode,200);assert.equal(response.json().data.canApprove,true);assert.ok(response.json().data.requirements.every(r=>r.canDecide===false));assert.equal((await decide()).statusCode,403);
 acting=approver;await addedAuditWait(approver,false);
 const manager=await createApprovalFixtureAudience(owner,source,'booking.manage'),extra=await grantApprovalFixturePermission(owner,source,manager.id,'booking.approve');await addedAuditWait({...manager,grant:extra.grant},true);
 const rejectedAudience=await createApprovalFixtureAudience(owner,source,'booking.draft.read');acting=rejectedAudience;assert.equal((await review()).statusCode,403);acting=null;assert.equal((await review()).statusCode,401);
 const foreign=await addApprovalFixtureMembership(owner,approver);acting=foreign;assert.equal((await review()).statusCode,404);
 acting=approver;assert.equal((await api.inject({method:'GET',url:path()+'&organizationId='+org})).statusCode,400);
 const originalBody=body(),requestKey=randomUUID(),first=await decide(originalBody,requestKey);assert.equal(first.statusCode,201,first.body);const replay=await decide(originalBody,requestKey);assert.equal(replay.statusCode,201);assert.deepEqual(replay.json().data,first.json().data);assert.equal((await decide({...originalBody,reason:'Synthetic changed reason'},requestKey)).statusCode,409);
 response=await review();assert.equal(response.statusCode,200);assert.equal(response.json().data.requirements[0].approvedCount,1);assert.equal(response.json().data.requirements[0].canDecide,false);
 const accepted=await api.inject({method:'POST',url:`/booking-offers/${source.offer}/accept`,headers:{'x-external-booking-token':source.token,'idempotency-key':randomUUID()},payload:{acceptanceName:'Synthetic amendment customer',amendmentContext:{fingerprint:data.publicFingerprint,locale:'en',reviewedOriginalAndProposed:true}}});assert.equal(accepted.statusCode,201,accepted.body);
 acting=await createApprovalFixtureAudience(owner,source,'booking.approve');response=await review();assert.equal(response.json().data.offerRevisionState,'accepted');assert.equal(response.json().data.requirements[0].canDecide,true);assert.equal((await decide()).statusCode,201);response=await review();assert.equal(response.json().data.requirementsSatisfied,true);
 console.log('PASS actual runtime/HTTP approval-only safe review, manager read-only/creator separation, strict queries, exact canonical replay and approvals before/after customer agreement');
 for(const decision of['rejected','returned_for_changes']){
  source=await createApprovalReviewFixture(owner,runtime,{key});acting=await createApprovalFixtureAudience(owner,source,'booking.approve');assert.equal((await decide(body(decision))).statusCode,201);response=await review();assert.equal(response.json().data.blocked,true);assert.equal(response.json().data.requirements[0].canDecide,false);
  if(decision==='rejected'){
   await currentLookupRace();
   assert.equal((await api.inject({method:'GET',url:`/booking-offers/${source.offer}/amendment-approval-review`})).statusCode,404);response=await review();assert.equal(response.statusCode,200);assert.equal(response.json().data.isLatestOfferRevision,false);assert.ok(response.json().data.requirements.every(r=>r.canDecide===false));
  }
 }
 const other=source;source=await createApprovalReviewFixture(owner,runtime,{key,published:false});assert.equal((await review()).statusCode,404);assert.equal((await api.inject({method:'GET',url:`/booking-offers/${other.offer}/amendment-approval-review?issueId=${source.issue.issueId}`})).statusCode,404);
 const acl=(await owner.query("SELECT has_function_privilege('eventor_runtime','eogp.read_booking_amendment_approval_review(uuid,uuid,uuid,uuid)','EXECUTE') runtime,has_function_privilege('eventor_auth','eogp.read_booking_amendment_approval_review(uuid,uuid,uuid,uuid)','EXECUTE') auth,has_function_privilege('eventor_worker','eogp.read_booking_amendment_approval_review(uuid,uuid,uuid,uuid)','EXECUTE') worker,EXISTS(SELECT 1 FROM pg_proc p,LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='eogp.read_booking_amendment_approval_review(uuid,uuid,uuid,uuid)'::regprocedure AND a.grantee=0 AND a.privilege_type='EXECUTE') public,has_function_privilege('eventor_runtime','eogp.read_booking_amendment_approval_evidence(uuid,uuid,uuid)','EXECUTE') private")).rows[0];assert.deepEqual(acl,{runtime:true,auth:false,worker:false,public:false,private:false});
 console.log('PASS all canonical decisions, retained successor/private/foreign denial and exact wrapper grant with private engine closed');
 if(process.env.EVENTOR_AMENDMENT_APPROVAL_FIXTURE_FILE){
  const fixtures=[],auth=new pg.Client({connectionString:process.env.AUTH_URL});await auth.connect();try{
   for(let n=0;n<2;n++){
    source=await createApprovalReviewFixture(owner,runtime,{key});const one=await createApprovalFixtureAudience(owner,source,'booking.approve'),two=await createApprovalFixtureAudience(owner,source,'booking.approve'),manager=await createApprovalFixtureAudience(owner,source,'booking.manage');
    const foreign=await addApprovalFixtureMembership(owner,one);
    const password=await argon2.hash('CI-only-password-2026',{type:argon2.argon2id});for(const person of[source.creatorIdentity,one,two,manager])await auth.query('UPDATE eogp.users SET password_hash=$1 WHERE id=$2',[password,person.userId]);
    fixtures.push({offerId:source.offer,issueId:source.issue.issueId,bookingId:source.booking,creatorEmail:source.creatorIdentity.email,approverEmail:one.email,secondApproverEmail:two.email,managerEmail:manager.email,organizationId:org,otherOrganizationId:foreign.organizationId});
   }
  }finally{await auth.end();}writeFileSync(process.env.EVENTOR_AMENDMENT_APPROVAL_FIXTURE_FILE,JSON.stringify(fixtures),{mode:0o600});
 }
}finally{await api.close();await pool.end();await Promise.allSettled([owner,runtime,observer].map(c=>c.query('ROLLBACK')));await Promise.allSettled([owner,runtime,observer].map(c=>c.end()));}
