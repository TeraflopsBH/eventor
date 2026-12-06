// Complete supported fulfillment with real runtime SQL and HTTP command cache.
// Run only in an isolated, disposable, already migrated synthetic database.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
import {approvalFixtureOrg as org,approvalFixtureTransaction as tx,createApprovalReviewFixture,createApprovalFixtureAudience} from './booking-amendment-approval-review-fixture.mjs';
assert.deepEqual(process.argv.slice(2),['--synthetic-only']);
const key=Buffer.alloc(32,88),owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME}),pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME,max:3});
let app;const apiPids=new Set();pool.on('connect',client=>apiPids.add(client.processID));
async function agreed(options={}){
 const s=await createApprovalReviewFixture(owner,runtime,{key,...options});
 const evidence=await tx(owner,s.creator,async()=>(await owner.query('SELECT eogp.read_booking_amendment_approval_evidence($1,$2,$3) data',[org,s.issue.issueId,s.creator])).rows[0].data);
 for(const rule of evidence.approvalRequirements)for(let n=0;n<rule.requiredApprovals;n++){
  const a=await createApprovalFixtureAudience(owner,s,'booking.approve');
  await tx(runtime,a.id,()=>runtime.query("SELECT eogp.decide_booking_offer_approval($1,$2,$3,$4,$5,'approved','Synthetic independent agreement review')",[org,s.offer,s.offerRevision,a.id,rule.code]));
 }
 const view=await tx(runtime,null,async()=>(await runtime.query("SELECT eogp.get_public_booking_offer_with_agreement_context($1,$2,'amendment-v1') data",[s.offer,s.hash])).rows[0].data);
 await tx(runtime,null,()=>runtime.query("SELECT eogp.decide_booking_offer_with_agreement_context($1,$2,'accepted',$3,$4,NULL,NULL,NULL,NULL,$5)",[s.offer,s.hash,randomBytes(32).toString('hex'),randomBytes(32).toString('hex'),{fingerprint:view.amendmentContext.fingerprint,locale:'bs-BA',reviewedOriginalAndProposed:true}]));
 return s;
}
async function permission(s,actor,permissions){
 await tx(owner,s.creator,async()=>{
  const role=randomUUID();await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic cancellation fulfillment audience','organization')",[role,org,'CI-APPLY-'+role]);
  for(const permission of permissions)await owner.query('INSERT INTO eogp.role_permissions VALUES($1,$2,$3)',[org,role,permission]);
  await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization',$5)",[randomUUID(),org,actor,role,s.creator]);
 });
}
const original=async s=>tx(owner,s.creator,async()=>(await owner.query('SELECT to_jsonb(s) data FROM eogp.booking_confirmed_snapshots s WHERE organization_id=$1 AND booking_id=$2',[org,s.booking])).rows[0].data);
try{
 await owner.connect();await runtime.connect();await owner.query('SET ROLE eventor_owner');
 const database=(await owner.query('SELECT current_database() name')).rows[0].name;assert.ok(/^eventor_fulfillment246_/.test(database)||(process.env.CI==='true'&&database==='eventor'),'use a disposable fulfillment database or the isolated CI database');
 await owner.query("SELECT set_config('app.organization_id',$1,false)",[org]);
 assert.equal((await owner.query("SELECT count(*)>0 AND coalesce(bool_and(slug ~ '^ci[-_]'),false) synthetic FROM eogp.organizations")).rows[0].synthetic,true);
 assert.equal((await owner.query('SELECT max(version::integer) n FROM eogp.schema_migrations')).rows[0].n,246);
 for(const role of ['eventor_runtime','eventor_auth','eventor_worker']){
  assert.equal((await owner.query("SELECT has_table_privilege($1,'eogp.booking_amendment_effects','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') allowed",[role])).rows[0].allowed,false);
  assert.equal((await owner.query("SELECT has_function_privilege($1,'eogp.apply_booking_amendment_engine(uuid,uuid,uuid,integer,text,text,interval)','EXECUTE') allowed",[role])).rows[0].allowed,false);
 }
 for(const scenario of ['ordinary','overlap','date_expiry']){
  const overlap=scenario==='overlap',expireDate=scenario==='date_expiry';
  const s=await agreed(expireDate?{sourceSeconds:6}:overlap?{targetSeconds:10*86400+3600}:{}),before=await original(s),confirmer=await createApprovalFixtureAudience(owner,s,'booking.confirm'),manager=await createApprovalFixtureAudience(owner,s,'booking.manage');
  let actor=confirmer.id;
  app=buildApi({pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:confirmer.userId}),verifyMutationOrigin:async()=>true,privateFieldEncryptionKey:key});
  const url=`/booking-offers/${s.offer}/amendment-fulfillment`,get=()=>app.inject({method:'GET',url:url+'?issueId='+s.issue.issueId});
  actor=manager.id;assert.equal((await get()).statusCode,403,'manager acquired fresh confirmation authority');actor=confirmer.id;
  const response=await get();assert.equal(response.statusCode,200,response.body);const review=response.json().data;assert.equal(review.canApply,true);assert.equal(review.appliedReceipt,null);assert.equal(review.createsHold,false);
  await permission(s,confirmer.id,['booking.cancellation.request','booking.cancellation.review','booking.cancellation.approve','booking.cancellation.execute']);
  await tx(owner,s.creator,()=>owner.query("UPDATE eogp.booking_party_contacts SET authorized_actions=ARRAY['booking_cancellation_request','booking_cancellation_status']::text[] WHERE organization_id=$1 AND id=$2",[org,s.contact]));
  const issueCancellationLink=async()=>{
   const token=randomBytes(32).toString('hex');
   const issued=await tx(runtime,s.creator,async()=>(await runtime.query("SELECT eogp.issue_external_booking_action_capability($1,$2,$3,$4,'booking_cancellation_request',$5,clock_timestamp()+interval '1 hour',1) data",[org,s.booking,s.contact,s.creator,token])).rows[0].data);
   return{token,capabilityId:issued.capabilityId,key:randomBytes(32).toString('hex'),payload:randomBytes(32).toString('hex'),statusToken:randomBytes(32).toString('hex')};
  };
  const originalRequestLink=await issueCancellationLink();
  const oldRequest=await tx(runtime,null,async()=>(await runtime.query("SELECT eogp.submit_external_booking_cancellation_request($1,$2,$3,'schedule_change',NULL,$4) data",[originalRequestLink.token,originalRequestLink.key,originalRequestLink.payload,originalRequestLink.statusToken])).rows[0].data);
  const originalStatus=()=>tx(runtime,null,async()=>(await runtime.query('SELECT eogp.get_external_booking_cancellation_request_status($1,$2) data',[originalRequestLink.statusToken,oldRequest.requestId])).rows[0].data);assert.equal((await originalStatus()).status,'submitted');
  const oldLink=await issueCancellationLink();

  const body={issueId:s.issue.issueId,expectedBookingRevision:review.bookingRevision,reviewFingerprint:review.reviewFingerprint,reviewedTerms:true},headers={'idempotency-key':randomUUID()};
  const send=()=>app.inject({method:'POST',url,headers,payload:body});
  // A failure at canonical response storage must restore every physical and
  // commercial row, the command cache, audit and outbox, then allow same-key retry.
  const snapshot=()=>tx(owner,s.creator,async()=>{
   const value={};
   for(const table of ['booking_records','booking_confirmed_snapshots','booking_commercial_source_versions','booking_commercial_source_heads','venue_space_time_blocks','resource_reservations','booking_amendment_effects']){
    const bookingColumn=table==='booking_records'?'id':'booking_id';
    value[table]=(await owner.query(`SELECT to_jsonb(r) data FROM eogp.${table} r WHERE organization_id=$1 AND ${bookingColumn}=$2 ORDER BY to_jsonb(r)::text`,[org,s.booking])).rows;
   }
   value.outbox=(await owner.query('SELECT to_jsonb(r) data FROM eogp.outbox_events r WHERE organization_id=$1 AND aggregate_id IN ($2,$3) ORDER BY id',[org,s.booking,s.offer])).rows;
   value.audit=(await owner.query('SELECT to_jsonb(r) data FROM eogp.audit_events r WHERE organization_id=$1 AND aggregate_id IN ($2,$3) ORDER BY id',[org,s.booking,s.offer])).rows;
   value.cache=(await owner.query("SELECT to_jsonb(r) data FROM eogp.idempotency_records r WHERE organization_id=$1 AND principal_id=$2 AND operation_id='fulfillBookingAmendment' ORDER BY id",[org,confirmer.id])).rows;
   return value;
  });
  if(expireDate){
   const dateHook='ci_fulfillment_date_'+randomBytes(8).toString('hex'),lock=Math.floor(Math.random()*2147483647),beforeWait=await snapshot();let pending;
   const observer=new pg.Client({connectionString:process.env.MIGRATOR_URL});await observer.connect();
   try{
    await owner.query(`CREATE FUNCTION eogp.${dateHook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $hook$ BEGIN PERFORM pg_advisory_xact_lock(24665,${lock});RETURN NEW;END;$hook$`);
    await owner.query(`REVOKE ALL ON FUNCTION eogp.${dateHook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
    await owner.query(`CREATE TRIGGER ${dateHook} BEFORE UPDATE OF response_body ON eogp.idempotency_records FOR EACH ROW WHEN(NEW.operation_id='fulfillBookingAmendment' AND NEW.principal_id='${confirmer.id}'::uuid) EXECUTE FUNCTION eogp.${dateHook}()`);
    await owner.query('BEGIN');await owner.query('SELECT pg_advisory_xact_lock(24665,$1)',[lock]);pending=send();
    let observed=false;for(let n=0;n<200;n++){for(const pid of apiPids)if((await observer.query('SELECT pg_blocking_pids($1) blockers',[pid])).rows[0].blockers.includes(owner.processID)){observed=true;break;}if(observed)break;await new Promise(resolve=>setTimeout(resolve,20));}
    assert.ok(observed,'expected a final response-storage wait with a fully prepared replacement');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);
    const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM source_reference_starts_at-clock_timestamp())*1000)::float8 ms FROM eogp.booking_date_change_requests WHERE organization_id=$1 AND id=$2',[org,s.request])).rows[0].ms;
    await new Promise(resolve=>setTimeout(resolve,ms+80));await owner.query('ROLLBACK');const denied=await pending;assert.equal(denied.statusCode,409,denied.body);assert.deepEqual(await snapshot(),beforeWait,'source date expiry at response storage committed partial replacement');
   }finally{await owner.query('ROLLBACK');if(pending)await pending;await observer.end();await owner.query(`DROP TRIGGER IF EXISTS ${dateHook} ON eogp.idempotency_records`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${dateHook}()`);}
   await app.close();app=null;console.log('PASS actual final response-storage wait: natural original-source date expiry restores all original/commercial/cache/audit/outbox facts');continue;
  }
  // A real competing occupancy after final review prevents replacement and
  // leaves original protection intact. Use the target-only final minute so
  // the self-overlap case also exercises a valid external conflict.
  const maintenance=randomUUID(),maintenanceBlock=randomUUID();
  await tx(owner,s.creator,async()=>{
   const target=(await owner.query(`SELECT block.venue_space_id,block.ends_at+(request.proposed_reference_starts_at-request.source_reference_starts_at) ends_at
    FROM eogp.venue_space_time_blocks block JOIN eogp.booking_date_change_requests request ON request.organization_id=block.organization_id AND request.booking_id=block.booking_id AND request.id=$3
    WHERE block.organization_id=$1 AND block.booking_id=$2 AND block.status='confirmed' ORDER BY block.ends_at DESC LIMIT 1`,[org,s.booking,s.request])).rows[0];
   await owner.query("INSERT INTO eogp.maintenance_windows(id,organization_id,venue_space_id,starts_at,ends_at,reason_code) VALUES($1,$2,$3,$4::timestamptz-interval '1 minute',$4,'synthetic_conflict')",[maintenance,org,target.venue_space_id,target.ends_at]);
   await owner.query("INSERT INTO eogp.venue_space_time_blocks(id,organization_id,venue_space_id,maintenance_window_id,reservation_kind,status,starts_at,ends_at,idempotency_key,actor_membership_id) VALUES($1,$2,$3,$4,'maintenance','blocked',$5::timestamptz-interval '1 minute',$5,$1::uuid::text,$6)",[maintenanceBlock,org,target.venue_space_id,maintenance,target.ends_at,s.creator]);
  });
  const beforeConflict=await snapshot();
  try{const conflict=await send();assert.equal(conflict.statusCode,412,conflict.body);assert.deepEqual(await snapshot(),beforeConflict,'late competing target occupancy released original protection');}
  finally{await tx(owner,s.creator,async()=>{await owner.query("UPDATE eogp.venue_space_time_blocks SET status='released' WHERE organization_id=$1 AND id=$2",[org,maintenanceBlock]);await owner.query("UPDATE eogp.maintenance_windows SET status='cancelled' WHERE organization_id=$1 AND id=$2",[org,maintenance]);});}
  if(!overlap){
   const holdHook='ci_fulfillment_hold_'+randomBytes(8).toString('hex'),lock=Math.floor(Math.random()*2147483647),beforeWait=await snapshot();let pending;
   const writer=new pg.Client({connectionString:process.env.MIGRATOR_URL}),observer=new pg.Client({connectionString:process.env.MIGRATOR_URL});await writer.connect();writer.on('error',()=>{});await observer.connect();await writer.query('SET ROLE eventor_owner');
   try{
    await owner.query(`CREATE FUNCTION eogp.${holdHook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $hook$ BEGIN PERFORM pg_advisory_xact_lock(24664,${lock});RETURN NEW;END;$hook$`);
    await owner.query(`REVOKE ALL ON FUNCTION eogp.${holdHook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
    await owner.query(`CREATE TRIGGER ${holdHook} BEFORE INSERT ON eogp.audit_events FOR EACH ROW WHEN(NEW.action='booking.amendment.replacement_held' AND NEW.aggregate_id='${s.booking}'::uuid) EXECUTE FUNCTION eogp.${holdHook}()`);
    await owner.query('BEGIN');await owner.query('SELECT pg_advisory_xact_lock(24664,$1)',[lock]);
    pending=tx(writer,confirmer.id,()=>writer.query("SELECT eogp.apply_booking_amendment_engine($1,$2,$3,$4,$5,$6,interval '1 second')",[org,s.issue.issueId,confirmer.id,review.bookingRevision,review.reviewFingerprint,randomBytes(32).toString('hex')])).then(value=>({value}),error=>({error}));
    let observed=false;for(let n=0;n<200;n++){if((await observer.query('SELECT pg_blocking_pids($1) blockers',[writer.processID])).rows[0].blockers.includes(owner.processID)){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}
    assert.ok(observed,'expected an actual post-hold/pre-conversion wait');await new Promise(resolve=>setTimeout(resolve,1100));await owner.query('ROLLBACK');
    const outcome=await pending;assert.equal(outcome.error?.code,'23P01');assert.deepEqual(await snapshot(),beforeWait,'natural replacement hold expiry left partial release or new holds');
    // Interrupt only this test's registered backend after genuine target holds
    // exist and before conversion. No other session is eligible for termination.
    await owner.query('BEGIN');await owner.query('SELECT pg_advisory_xact_lock(24664,$1)',[lock]);
    pending=tx(writer,confirmer.id,()=>writer.query("SELECT eogp.apply_booking_amendment_engine($1,$2,$3,$4,$5,$6,interval '5 minutes')",[org,s.issue.issueId,confirmer.id,review.bookingRevision,review.reviewFingerprint,randomBytes(32).toString('hex')])).then(value=>({value}),error=>({error}));
    observed=false;for(let n=0;n<200;n++){if((await observer.query('SELECT pg_blocking_pids($1) blockers',[writer.processID])).rows[0].blockers.includes(owner.processID)){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}
    assert.ok(observed,'expected this test backend to wait after real replacement holds');
    const controller=new pg.Client({connectionString:process.env.ADMIN_URL});await controller.connect();try{
     assert.equal((await controller.query('SELECT datname FROM pg_stat_activity WHERE pid=$1',[writer.processID])).rows[0]?.datname,database);
     assert.equal((await controller.query('SELECT pg_terminate_backend($1) stopped',[writer.processID])).rows[0].stopped,true);
    }finally{await controller.end();}
    const interrupted=await pending;assert.ok(interrupted.error,'backend interruption committed unexpectedly');await owner.query('ROLLBACK');assert.deepEqual(await snapshot(),beforeWait,'backend interruption left replacement effects or lost original protection');
    console.log('PASS observed backend interruption after real target holds: original protection and all commercial/cache/audit/outbox facts restored');

   }finally{await owner.query('ROLLBACK');if(pending)await pending;await writer.end();await observer.end();await owner.query(`DROP TRIGGER IF EXISTS ${holdHook} ON eogp.audit_events`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${holdHook}()`);}
   console.log('PASS actual post-hold wait: natural required-hold expiry restores original reservations and all commercial/cache/audit/outbox facts');
  }
  if(!overlap){
   const roleHook='ci_fulfillment_authority_'+randomBytes(8).toString('hex'),lock=Math.floor(Math.random()*2147483647),beforeWait=await snapshot();let pending;
   const observer=new pg.Client({connectionString:process.env.MIGRATOR_URL});await observer.connect();
   try{
    await owner.query(`CREATE FUNCTION eogp.${roleHook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $hook$ BEGIN PERFORM pg_advisory_xact_lock(24663,${lock});RETURN NEW;END;$hook$`);
    await owner.query(`REVOKE ALL ON FUNCTION eogp.${roleHook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
    await owner.query(`CREATE TRIGGER ${roleHook} BEFORE UPDATE OF response_body ON eogp.idempotency_records FOR EACH ROW WHEN(NEW.operation_id='fulfillBookingAmendment' AND NEW.principal_id='${confirmer.id}'::uuid) EXECUTE FUNCTION eogp.${roleHook}()`);
    await tx(owner,s.creator,()=>owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '3 seconds' WHERE organization_id=$1 AND id=$2",[org,confirmer.grant]));
    await owner.query('BEGIN');await owner.query('SELECT pg_advisory_xact_lock(24663,$1)',[lock]);pending=send();
    let observed=false;for(let n=0;n<200;n++){
     for(const pid of apiPids)if((await observer.query('SELECT pg_blocking_pids($1) blockers',[pid])).rows[0].blockers.includes(owner.processID)){observed=true;break;}
     if(observed)break;await new Promise(resolve=>setTimeout(resolve,20));
    }
    assert.ok(observed,'expected an actual final response-storage wait after replacement');
    await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);
    const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[org,confirmer.grant])).rows[0].ms;
    await new Promise(resolve=>setTimeout(resolve,ms+80));await owner.query('ROLLBACK');
    const denied=await pending;assert.equal(denied.statusCode,403,denied.body);assert.deepEqual(await snapshot(),beforeWait,'expired authority at response storage committed partial replacement');
   }finally{
    await owner.query('ROLLBACK');if(pending)await pending;await observer.end();
    await owner.query(`DROP TRIGGER IF EXISTS ${roleHook} ON eogp.idempotency_records`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${roleHook}()`);
    await tx(owner,s.creator,()=>owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[org,confirmer.grant]));
   }
   console.log('PASS actual final response-storage wait: natural confirmer authority expiry rolls back all commercial/physical/cache/audit/outbox effects');
  }
  const hook='ci_fulfillment_receipt_'+randomBytes(8).toString('hex'),beforeFailure=await snapshot();
  try{
   await owner.query(`CREATE FUNCTION eogp.${hook}() RETURNS trigger LANGUAGE plpgsql AS $hook$ BEGIN IF NEW.operation_id='fulfillBookingAmendment' AND NEW.principal_id='${confirmer.id}'::uuid THEN RAISE EXCEPTION 'Synthetic final receipt storage failure' USING ERRCODE='40001';END IF;RETURN NEW;END;$hook$`);
   await owner.query(`CREATE TRIGGER ${hook} BEFORE UPDATE OF response_body ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION eogp.${hook}()`);
   const failed=await send();assert.equal(failed.statusCode,412,failed.body);assert.deepEqual(await snapshot(),beforeFailure,'receipt failure left partial replacement or command data');
  }finally{await owner.query(`DROP TRIGGER IF EXISTS ${hook} ON eogp.idempotency_records`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${hook}()`);}
  const applied=await send();assert.equal(applied.statusCode,201,applied.body);const receipt=applied.json().data;assert.equal(receipt.effectiveAmendment,true);assert.equal(receipt.sourceVersionNumber,2);assert.equal(receipt.bookingRevision,review.bookingRevision+1);assert.ok(!applied.body.includes('_freshEffect'));
  const replay=await send();assert.deepEqual(replay.json(),applied.json(),'lost-reply recovery changed exact receipt');
  const newKey=await app.inject({method:'POST',url,headers:{'idempotency-key':randomUUID()},payload:body});assert.equal(newKey.statusCode,201,newKey.body);assert.deepEqual(newKey.json(),applied.json(),'same recorded intent created a second effect');
  assert.equal((await app.inject({method:'POST',url,headers,payload:{...body,expectedBookingRevision:body.expectedBookingRevision+1}})).statusCode,409);
  assert.equal((await originalStatus()).status,'submitted','recorded initial request status became unreadable after replacement');
  const retained=await get();assert.equal(retained.statusCode,200,retained.body);assert.equal(retained.json().data.canApply,false);assert.deepEqual(retained.json().data.appliedReceipt,receipt);
  const current=await app.inject({method:'GET',url:`/bookings/${s.booking}/commercial-source`});assert.equal(current.statusCode,200,current.body);assert.equal(current.json().data.currentSource.sourceKind,'amendment_offer');assert.equal(current.json().data.currentSource.versionId,receipt.sourceVersionId);
  assert.deepEqual(await original(s),before,'immutable original confirmation changed');
  await tx(owner,s.creator,async()=>{
   assert.equal((await owner.query('SELECT count(*)::int n FROM eogp.booking_amendment_effects WHERE organization_id=$1 AND booking_id=$2',[org,s.booking])).rows[0].n,1);
   assert.equal((await owner.query("SELECT count(*)::int n FROM eogp.outbox_events WHERE organization_id=$1 AND aggregate_id=$2 AND topic='booking.amendment.applied'",[org,s.booking])).rows[0].n,1);
   const terms=(await owner.query('SELECT * FROM eogp.lock_booking_current_commercial_terms($1,$2)',[org,s.booking])).rows[0];assert.equal(terms.source_kind,'amendment_offer');assert.equal(terms.offer_revision_id,s.offerRevision);assert.equal(terms.initial_snapshot_id,before.id);
   await owner.query('SELECT eogp.assert_booking_amendment_effect_complete($1,$2)',[org,receipt.sourceVersionId]);
  });
  actor=manager.id;assert.equal((await send()).statusCode,403,'receipt recovery bypassed current confirmer authority');actor=confirmer.id;
  // Even with an unchanged cancellation policy, old requests cannot acquire
  // fresh approval/execution authority against the replacement source.
  await assert.rejects(tx(runtime,confirmer.id,()=>runtime.query("SELECT eogp.decide_booking_cancellation_request($1,$2,$3,$4,'approved','Synthetic stale request rejection')",[org,s.booking,oldRequest.requestId,confirmer.id])),e=>e.code==='40001');
  await assert.rejects(tx(runtime,confirmer.id,()=>runtime.query("SELECT eogp.execute_booking_cancellation($1,$2,$3,$4,$5,'Synthetic stale request rejection')",[org,s.booking,oldRequest.requestId,confirmer.id,receipt.bookingRevision])),e=>e.code==='40001');
  await tx(runtime,confirmer.id,()=>runtime.query("SELECT eogp.decide_booking_cancellation_request($1,$2,$3,$4,'rejected','Synthetic stale request closed without effects')",[org,s.booking,oldRequest.requestId,confirmer.id]));
  await assert.rejects(tx(runtime,null,()=>runtime.query("SELECT eogp.resolve_external_booking_action_capability($1,'booking_cancellation_request')",[oldLink.token])),e=>e.code==='40001');
  const currentLink=await issueCancellationLink();
  const linkContext=await tx(runtime,null,async()=>(await runtime.query("SELECT eogp.resolve_external_booking_action_capability($1,'booking_cancellation_request') data",[currentLink.token])).rows[0].data);assert.ok(linkContext);
  await tx(owner,s.creator,async()=>{assert.equal((await owner.query('SELECT observed_source_version_id FROM eogp.booking_cancellation_capability_sources WHERE organization_id=$1 AND capability_id=$2',[org,currentLink.capabilityId])).rows[0].observed_source_version_id,receipt.sourceVersionId);});
  // Current cancellation and its separately authorized effect use v2 terms.
  const submitCurrentLink=()=>tx(runtime,null,async()=>(await runtime.query("SELECT eogp.submit_external_booking_cancellation_request($1,$2,$3,'schedule_change',NULL,$4) data",[currentLink.token,currentLink.key,currentLink.payload,currentLink.statusToken])).rows[0].data);
  const request=await submitCurrentLink(),requestId=request.requestId;assert.ok(requestId);
  const requestReplay=await submitCurrentLink();assert.equal(requestReplay.requestId,requestId);assert.equal(requestReplay.replayed,true);
  const status=()=>tx(runtime,null,async()=>(await runtime.query('SELECT eogp.get_external_booking_cancellation_request_status($1,$2) data',[currentLink.statusToken,requestId])).rows[0].data);assert.equal((await status()).status,'submitted');
  const cancellation=await tx(runtime,confirmer.id,async()=>(await runtime.query('SELECT eogp.preview_booking_cancellation($1,$2,$3,$4,$5) data',[org,s.booking,confirmer.id,receipt.bookingRevision,requestId])).rows[0].data);assert.ok(cancellation);
  await tx(runtime,confirmer.id,()=>runtime.query("SELECT eogp.decide_booking_cancellation_request($1,$2,$3,$4,'approved','Synthetic current source cancellation')",[org,s.booking,requestId,confirmer.id]));
  const cancelled=await tx(runtime,confirmer.id,async()=>(await runtime.query("SELECT eogp.execute_booking_cancellation($1,$2,$3,$4,$5,'Synthetic current source cancellation') data",[org,s.booking,requestId,confirmer.id,receipt.bookingRevision])).rows[0].data);assert.equal(cancelled.status,'cancelled');assert.equal((await originalStatus()).status,'rejected');assert.equal((await status()).status,'effective');assert.equal((await submitCurrentLink()).requestId,requestId);
  const afterCancellation=await send();assert.equal(afterCancellation.statusCode,201,afterCancellation.body);assert.deepEqual(afterCancellation.json(),applied.json(),'retained apply receipt followed mutable cancellation state');assert.deepEqual(await original(s),before);
  await tx(owner,s.creator,async()=>{const observation=(await owner.query('SELECT observed_source_version_id FROM eogp.booking_cancellation_effect_sources WHERE organization_id=$1 AND booking_id=$2',[org,s.booking])).rows;assert.equal(observation.length,1);assert.equal(observation[0].observed_source_version_id,receipt.sourceVersionId);});
  await app.close();app=null;
  console.log('PASS '+(overlap?'self-overlap':'non-overlap')+': independent agreement/approval, runtime HTTP apply/recovery, final receipt failure rollback, stale-request denial, one effect/outbox, old/new external link/status/replay scopes, current cancellation and immutable original history');
 }
}finally{if(app)await app.close();await pool.end();await runtime.end();await owner.end();}
