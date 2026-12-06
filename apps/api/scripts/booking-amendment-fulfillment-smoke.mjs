// Complete supported fulfillment with real runtime SQL and HTTP command cache.
// Run only in an isolated, disposable, already migrated synthetic database.
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
import {encryptContactValue} from '../dist/src/contact-crypto.js';
import {createUnconfirmedCommercialFixture} from './booking-amendment-review-fixture.mjs';
import {approvalFixtureOrg as org,approvalFixtureTransaction as tx,createApprovalReviewFixture,createApprovalFixtureAudience} from './booking-amendment-approval-review-fixture.mjs';
assert.deepEqual(process.argv.slice(2),['--synthetic-only']);
const runtimeUrl=process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL;assert.ok(runtimeUrl,'Select DATABASE_URL_RUNTIME or RUNTIME_URL for the isolated synthetic database');
const key=Buffer.alloc(32,88),owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:runtimeUrl}),pool=new pg.Pool({connectionString:runtimeUrl,max:3});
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
 const migrationRoot=new URL('../../../database/migrations/',import.meta.url);
 const files=(await readdir(migrationRoot)).filter(name=>/^\d{6}_.+\.sql$/.test(name)).sort();
 const expected=await Promise.all(files.map(async filename=>({filename,checksum_sha256:createHash('sha256').update(await readFile(new URL(filename,migrationRoot))).digest('hex')})));
 const actual=(await owner.query('SELECT filename,checksum_sha256 FROM eogp.schema_migrations ORDER BY version')).rows;
 assert.deepEqual(actual,expected,'fulfillment requires the exact current repository migration ledger');
 for(const role of ['eventor_runtime','eventor_auth','eventor_worker']){
  assert.equal((await owner.query("SELECT has_table_privilege($1,'eogp.booking_amendment_effects','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') allowed",[role])).rows[0].allowed,false);
  assert.equal((await owner.query("SELECT has_function_privilege($1,'eogp.apply_booking_amendment_engine(uuid,uuid,uuid,integer,text,text,interval)','EXECUTE') allowed",[role])).rows[0].allowed,false);
 }
 for(const scenario of ['ordinary','overlap','date_expiry','proposal_expiry','source_change','multi_inventory','multi_overlap','retained_agreement','dated_receipt']){
  const multiInventory=scenario.startsWith('multi_'),overlap=scenario==='overlap'||scenario==='multi_overlap',expireDate=scenario==='date_expiry'||scenario==='proposal_expiry';
  const s=await agreed({multiInventory,...(scenario==='dated_receipt'?{sourceSeconds:6}:scenario==='retained_agreement'?{quoteSeconds:3}:expireDate?(scenario==='proposal_expiry'?{targetSeconds:6}:{sourceSeconds:6}):overlap?{targetSeconds:10*86400+3600}:{})}),before=await original(s),confirmer=await createApprovalFixtureAudience(owner,s,'booking.confirm'),manager=await createApprovalFixtureAudience(owner,s,'booking.manage');
  let actor=confirmer.id;
  app=buildApi({pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:confirmer.userId}),verifyMutationOrigin:async()=>true,privateFieldEncryptionKey:key});
  if(scenario==='retained_agreement'){
   const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())*1000)::float8 ms',[s.issue.expiresAt])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+80));
   await tx(owner,s.creator,()=>owner.query('UPDATE eogp.booking_party_contacts SET display_name_ciphertext=$3,email_ciphertext=$4 WHERE organization_id=$1 AND id=$2',[org,s.contact,encryptContactValue('Synthetic later contact identity',key,{organizationId:org,contactKind:'other'}),encryptContactValue('synthetic-later-contact@example.invalid',key,{organizationId:org,contactKind:'email'})]));
  }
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

  const existingHolds=[];
  const originalResources=await tx(owner,s.creator,async()=>(await owner.query("SELECT resource_pool_id,resource_unit_id,starts_at,ends_at FROM eogp.resource_reservations WHERE organization_id=$1 AND booking_id=$2 AND status='confirmed' ORDER BY id",[org,s.booking])).rows);
  if(multiInventory){assert.equal(new Set(originalResources.filter(r=>r.resource_unit_id).map(r=>r.resource_unit_id)).size,2);assert.equal(new Set(originalResources.filter(r=>r.resource_pool_id).map(r=>r.resource_pool_id)).size,2);}
  for(const resource of originalResources){
   const sql=resource.resource_unit_id?
    "SELECT eogp.reserve_resource_unit($1,$2,$3,NULL,NULL,NULL,$4::timestamptz+interval '90 days',$5::timestamptz+interval '90 days',$6::timestamptz,$7) id":
    "SELECT eogp.reserve_pooled_resource($1,$2,$3,NULL,NULL,$4::timestamptz+interval '90 days',$5::timestamptz+interval '90 days',1,$6::timestamptz,$7) id";
   const args=[org,resource.resource_unit_id??resource.resource_pool_id,s.draftRevision,resource.starts_at,resource.ends_at,new Date(Date.now()+3600000).toISOString(),randomUUID()];
   const held=await tx(runtime,s.creator,async()=>(await runtime.query(sql,args)).rows[0]);existingHolds.push({sql,args,id:held.id});
  }
  const body={issueId:s.issue.issueId,expectedBookingRevision:review.bookingRevision,reviewFingerprint:review.reviewFingerprint,reviewedTerms:true},headers={'idempotency-key':randomUUID()};
  const send=()=>app.inject({method:'POST',url,headers,payload:body});
  // A failure at canonical response storage must restore every physical and
  // commercial row, the command cache, audit and outbox, then allow same-key retry.
  const snapshot=()=>tx(owner,s.creator,async()=>{
   const value={};
   for(const table of ['booking_records','booking_confirmed_snapshots','booking_commercial_source_versions','booking_commercial_source_heads','venue_space_time_blocks','resource_reservations','booking_amendment_effects']){
    const bookingColumn=table==='booking_records'?'id':'booking_id';
    const reservations=['venue_space_time_blocks','resource_reservations'].includes(table);
    value[table]=(await owner.query(`SELECT to_jsonb(r) data FROM eogp.${table} r WHERE organization_id=$1 AND (${bookingColumn}=$2${reservations?' OR booking_draft_revision_id IN(SELECT id FROM eogp.booking_draft_revisions WHERE organization_id=$1 AND draft_id=$3)':''}) ORDER BY to_jsonb(r)::text`,reservations?[org,s.booking,s.draft]:[org,s.booking])).rows;
   }
   for(const table of ['booking_drafts','booking_draft_revisions','booking_offers','booking_offer_revisions']){
    const column={booking_drafts:'id',booking_draft_revisions:'draft_id',booking_offers:'id',booking_offer_revisions:'offer_id'}[table],id=table.startsWith('booking_draft')?s.draft:s.offer;
    value[table]=(await owner.query(`SELECT to_jsonb(r) data FROM eogp.${table} r WHERE organization_id=$1 AND ${column}=$2 ORDER BY to_jsonb(r)::text`,[org,id])).rows;
   }
   value.outbox=(await owner.query('SELECT to_jsonb(r) data FROM eogp.outbox_events r WHERE organization_id=$1 AND aggregate_id IN ($2,$3) ORDER BY id',[org,s.booking,s.offer])).rows;
   value.audit=(await owner.query('SELECT to_jsonb(r) data FROM eogp.audit_events r WHERE organization_id=$1 AND aggregate_id IN ($2,$3) ORDER BY id',[org,s.booking,s.offer])).rows;
   value.cache=(await owner.query("SELECT to_jsonb(r) data FROM eogp.idempotency_records r WHERE organization_id=$1 AND principal_id=$2 AND operation_id='fulfillBookingAmendment' ORDER BY id",[org,confirmer.id])).rows;
   return value;
  });
  if(scenario==='dated_receipt'){
   const applied=await send();assert.equal(applied.statusCode,201,applied.body);const receipt=applied.json().data;
   const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM source_reference_starts_at-clock_timestamp())*1000)::float8 ms FROM eogp.booking_date_change_requests WHERE organization_id=$1 AND id=$2',[org,s.request])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+80));
   const cached=await send();assert.equal(cached.statusCode,201,cached.body);assert.deepEqual(cached.json().data,receipt);
   const recovered=await app.inject({method:'POST',url,headers:{'idempotency-key':randomUUID()},payload:body});assert.equal(recovered.statusCode,201,recovered.body);assert.deepEqual(recovered.json().data,receipt);
   const retained=await get();assert.equal(retained.statusCode,200,retained.body);assert.deepEqual(retained.json().data.appliedReceipt,receipt);assert.equal(retained.json().data.canApply,false);assert.deepEqual(await original(s),before);
   await tx(owner,s.creator,async()=>{assert.equal((await owner.query('SELECT count(*)::int n FROM eogp.booking_amendment_effects WHERE organization_id=$1 AND booking_id=$2',[org,s.booking])).rows[0].n,1);});
   await app.close();app=null;console.log('PASS natural original-date expiry after successful commit: cached and same-intent new-key receipt recovery remains exact under current authority, without another effect');continue;
  }
  if(scenario==='source_change'){
   const beforeChanged=await snapshot(),observer=new pg.Client({connectionString:process.env.MIGRATOR_URL});await observer.connect();let pending;
   try{
    await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);await owner.query('SELECT 1 FROM eogp.booking_records WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,s.booking]);pending=send();
    let observed=false;for(let n=0;n<200;n++){for(const pid of apiPids)if((await observer.query('SELECT pg_blocking_pids($1) blockers',[pid])).rows[0].blockers.includes(owner.processID)){observed=true;break;}if(observed)break;await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(observed,'expected fresh apply to wait on a concurrent booking change');
    beforeChanged.booking_records=(await owner.query('UPDATE eogp.booking_records b SET revision_number=revision_number+1 WHERE organization_id=$1 AND id=$2 RETURNING to_jsonb(b) data',[org,s.booking])).rows;
    await owner.query('COMMIT');const denied=await pending;assert.equal(denied.statusCode,412,denied.body);assert.deepEqual(await snapshot(),beforeChanged,'stale source apply changed more than the independently committed revision');
   }finally{await owner.query('ROLLBACK');if(pending)await pending;await observer.end();}
   await app.close();app=null;console.log('PASS actual booking wait followed by committed source revision change: stale HTTP apply rejects without reservation/proposal/receipt/audit/outbox changes');continue;
  }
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
    const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM (CASE WHEN $3::boolean THEN proposed_reference_starts_at ELSE source_reference_starts_at END)-clock_timestamp())*1000)::float8 ms FROM eogp.booking_date_change_requests WHERE organization_id=$1 AND id=$2',[org,s.request,scenario==='proposal_expiry'])).rows[0].ms;
    await new Promise(resolve=>setTimeout(resolve,ms+80));await owner.query('ROLLBACK');const denied=await pending;assert.equal(denied.statusCode,409,denied.body);assert.deepEqual(await snapshot(),beforeWait,'source date expiry at response storage committed partial replacement');
   }finally{await owner.query('ROLLBACK');if(pending)await pending;await observer.end();await owner.query(`DROP TRIGGER IF EXISTS ${dateHook} ON eogp.idempotency_records`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${dateHook}()`);}
   await app.close();app=null;console.log('PASS actual final response-storage wait: natural '+(scenario==='proposal_expiry'?'proposed':'original-source')+' date expiry restores all original/commercial/cache/audit/outbox facts');continue;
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
   const foreign=await createUnconfirmedCommercialFixture(owner,{org,key}),contender=new pg.Client({connectionString:process.env.MIGRATOR_URL}),applier=new pg.Client({connectionString:process.env.MIGRATOR_URL}),observer=new pg.Client({connectionString:process.env.MIGRATOR_URL});
   await contender.connect();await applier.connect();await observer.connect();await contender.query('SET ROLE eventor_owner');await applier.query('SET ROLE eventor_owner');
   const footprint=await tx(owner,s.creator,async()=>(await owner.query("SELECT r.resource_pool_id,r.resource_unit_id,r.booking_resource_line_id,r.starts_at,r.ends_at,u.resource_pool_id unit_pool FROM eogp.resource_reservations r LEFT JOIN eogp.resource_units u ON u.organization_id=r.organization_id AND u.id=r.resource_unit_id WHERE r.organization_id=$1 AND r.booking_id=$2 AND r.status='confirmed' ORDER BY r.id",[org,s.booking])).rows);
   try{
    for(const resource of footprint){
    const tag='ci-booking-parent-'+randomUUID(),parentHook='zz_ci_booking_parent_'+randomBytes(8).toString('hex'),lock=Math.floor(Math.random()*2147483647),beforeParent=await snapshot();let pendingWriter,pendingApply;
    try{
     await owner.query(`CREATE FUNCTION eogp.${parentHook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $hook$ BEGIN PERFORM pg_advisory_xact_lock(24667,${lock});RETURN NEW;END;$hook$`);
     await owner.query(`REVOKE ALL ON FUNCTION eogp.${parentHook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
     await owner.query(`CREATE TRIGGER ${parentHook} BEFORE INSERT ON eogp.resource_reservations FOR EACH ROW WHEN(NEW.idempotency_key='${tag}') EXECUTE FUNCTION eogp.${parentHook}()`);
     await owner.query('BEGIN');await owner.query('SELECT pg_advisory_xact_lock(24667,$1)',[lock]);await contender.query('BEGIN');await contender.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,s.creator]);
     pendingWriter=contender.query(resource.resource_unit_id?
      "SELECT eogp.reserve_resource_unit($1,$2,NULL,$3,NULL,$4,$5::timestamptz+interval '60 days',$6::timestamptz+interval '60 days',NULL,$7)":
      "SELECT eogp.reserve_pooled_resource($1,$2,NULL,$3,$4,$5::timestamptz+interval '60 days',$6::timestamptz+interval '60 days',1,NULL,$7)",[org,resource.resource_unit_id??resource.resource_pool_id,s.booking,resource.booking_resource_line_id,resource.starts_at,resource.ends_at,tag]).then(value=>({value}),error=>({error}));
     let observed=false;for(let n=0;n<200;n++){if((await observer.query('SELECT pg_blocking_pids($1) blockers',[contender.processID])).rows[0].blockers.includes(owner.processID)){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(observed,'expected confirmed-booking reservation to pause after its pool lock and before FK completion');
     pendingApply=(async()=>{await applier.query('BEGIN');try{await applier.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,confirmer.id]);return(await applier.query('SELECT eogp.apply_booking_amendment_engine($1,$2,$3,$4,$5,$6) data',[org,s.issue.issueId,confirmer.id,review.bookingRevision,review.reviewFingerprint,randomBytes(32).toString('hex')])).rows[0].data;}finally{await applier.query('ROLLBACK');}})().then(value=>({value}),error=>({error}));
     observed=false;for(let n=0;n<200;n++){if((await observer.query('SELECT pg_blocking_pids($1) blockers',[applier.processID])).rows[0].blockers.includes(contender.processID)){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(observed,'expected actual apply to serialize behind the confirmed-booking reservation');
     await owner.query('ROLLBACK');const writerResult=await pendingWriter;await contender.query('ROLLBACK');const applyResult=await pendingApply;
     assert.equal(writerResult.error,undefined,'confirmed-booking writer entered a booking/catalog lock cycle');assert.equal(applyResult.error,undefined,'apply entered a booking/catalog lock cycle');assert.equal(applyResult.value.effectiveAmendment,true);assert.deepEqual(await snapshot(),beforeParent);
     console.log('PASS actual confirmed-booking reservation versus apply at observed pre-FK wait: parent precedes catalogs, both computations complete without deadlock, all effects rolled back');
    }finally{await owner.query('ROLLBACK');await contender.query('ROLLBACK');if(pendingWriter)await pendingWriter;if(pendingApply)await pendingApply;await applier.query('ROLLBACK');await owner.query(`DROP TRIGGER IF EXISTS ${parentHook} ON eogp.resource_reservations`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${parentHook}()`);}
    }
    for(const resource of footprint){
     const unit=!!resource.resource_unit_id;
     const beforeContention=await snapshot();let pending;
     try{
      await contender.query('BEGIN');await contender.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,foreign.creator]);
      await contender.query(unit?
       "SELECT eogp.reserve_resource_unit($1,$2,$3,NULL,NULL,NULL,$4::timestamptz+interval '60 days',$5::timestamptz+interval '60 days',clock_timestamp()+interval '1 hour',$6)":
       "SELECT eogp.reserve_pooled_resource($1,$2,$3,NULL,NULL,$4::timestamptz+interval '60 days',$5::timestamptz+interval '60 days',1,clock_timestamp()+interval '1 hour',$6)",
       [org,resource.resource_unit_id??resource.resource_pool_id,foreign.originalRevision,resource.starts_at,resource.ends_at,randomUUID()]);
      pending=(async()=>{await applier.query('BEGIN');try{await applier.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,confirmer.id]);return(await applier.query("SELECT eogp.apply_booking_amendment_engine($1,$2,$3,$4,$5,$6) data",[org,s.issue.issueId,confirmer.id,review.bookingRevision,review.reviewFingerprint,randomBytes(32).toString('hex')])).rows[0].data;}finally{await applier.query('ROLLBACK');}})().then(value=>({value}),error=>({error}));
      let observed=false;for(let n=0;n<200;n++){if((await observer.query('SELECT pg_blocking_pids($1) blockers',[applier.processID])).rows[0].blockers.includes(contender.processID)){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}
      assert.ok(observed,'expected the real apply engine to wait on the canonical '+(unit?'unit':'pooled')+' reservation writer');
      await contender.query('ROLLBACK');const result=await pending;assert.equal(result.error,undefined);assert.equal(result.value.effectiveAmendment,true);assert.deepEqual(await snapshot(),beforeContention,'rollback-only contention control changed original/proposal state');
      console.log('PASS actual apply engine versus independent canonical '+(unit?'named-unit':'pooled')+' writer: observed wait, complete replacement computation, no deadlock and exact rollback');
     }finally{await contender.query('ROLLBACK');if(pending)await pending;await applier.query('ROLLBACK');}
    }
   }finally{await contender.end();await applier.end();await observer.end();}
  }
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
  const deferredHook='ci_fulfillment_deferred_'+randomBytes(8).toString('hex'),beforeDeferred=await snapshot();
  try{
   await owner.query(`CREATE FUNCTION eogp.${deferredHook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $hook$ BEGIN RAISE EXCEPTION 'Synthetic deferred fulfillment failure' USING ERRCODE='23514';END;$hook$`);
   await owner.query(`REVOKE ALL ON FUNCTION eogp.${deferredHook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
   await owner.query(`CREATE CONSTRAINT TRIGGER ${deferredHook} AFTER INSERT ON eogp.booking_amendment_effects DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN(NEW.booking_id='${s.booking}'::uuid) EXECUTE FUNCTION eogp.${deferredHook}()`);
   const failed=await send();assert.equal(failed.statusCode,422,failed.body);assert.deepEqual(await snapshot(),beforeDeferred,'deferred commit failure left a closed draft, replacement or stored receipt');
  }finally{await owner.query(`DROP TRIGGER IF EXISTS ${deferredHook} ON eogp.booking_amendment_effects`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${deferredHook}()`);}
  if(!overlap){
   const cancelHook='ci_fulfillment_cancellation_'+randomBytes(8).toString('hex'),lock=Math.floor(Math.random()*2147483647),observer=new pg.Client({connectionString:process.env.MIGRATOR_URL});await observer.connect();let pendingApply,pendingCancel;
   try{
    await owner.query(`CREATE FUNCTION eogp.${cancelHook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $hook$ BEGIN PERFORM pg_advisory_xact_lock(24666,${lock});RETURN NEW;END;$hook$`);
    await owner.query(`REVOKE ALL ON FUNCTION eogp.${cancelHook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
    await owner.query(`CREATE TRIGGER ${cancelHook} BEFORE INSERT ON eogp.audit_events FOR EACH ROW WHEN(NEW.action='booking.amendment.replacement_held' AND NEW.aggregate_id='${s.booking}'::uuid) EXECUTE FUNCTION eogp.${cancelHook}()`);
    await owner.query('BEGIN');await owner.query('SELECT pg_advisory_xact_lock(24666,$1)',[lock]);pendingApply=send();
    let observed=false;for(let n=0;n<200;n++){for(const pid of apiPids)if((await observer.query('SELECT pg_blocking_pids($1) blockers',[pid])).rows[0].blockers.includes(owner.processID)){observed=true;break;}if(observed)break;await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(observed,'expected apply to own booking and real target holds');
    pendingCancel=tx(runtime,confirmer.id,()=>runtime.query("SELECT eogp.decide_booking_cancellation_request($1,$2,$3,$4,'approved','Synthetic competing old-source cancellation')",[org,s.booking,oldRequest.requestId,confirmer.id])).then(value=>({value}),error=>({error}));
    observed=false;for(let n=0;n<200;n++){const blockers=(await observer.query('SELECT pg_blocking_pids($1) blockers',[runtime.processID])).rows[0].blockers;if(blockers.some(pid=>apiPids.has(pid))){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(observed,'expected canonical cancellation approval to wait on the applying booking');
    await owner.query('ROLLBACK');const applied=await pendingApply;assert.equal(applied.statusCode,201,applied.body);const cancelled=await pendingCancel;assert.equal(cancelled.error?.code,'40001','old cancellation acquired replacement-source authority after waiting');
    console.log('PASS observed canonical cancellation approval versus actual committed HTTP apply: one replacement wins, old-source approval is rejected after its booking wait');
   }finally{await owner.query('ROLLBACK');if(pendingApply)await pendingApply;if(pendingCancel)await pendingCancel;await observer.end();await owner.query(`DROP TRIGGER IF EXISTS ${cancelHook} ON eogp.audit_events`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${cancelHook}()`);}
  }
  const applied=await send();assert.equal(applied.statusCode,201,applied.body);const receipt=applied.json().data;assert.equal(receipt.effectiveAmendment,true);assert.equal(receipt.sourceVersionNumber,2);assert.equal(receipt.bookingRevision,review.bookingRevision+1);assert.ok(!applied.body.includes('_freshEffect'));
  await tx(owner,s.creator,async()=>{assert.equal((await owner.query('SELECT status FROM eogp.booking_drafts WHERE organization_id=$1 AND id=$2',[org,s.draft])).rows[0].status,'confirmed');});
  await assert.rejects(tx(runtime,s.creator,()=>runtime.query("SELECT eogp.create_booking_draft_revision($1,$2,$3,1,NULL,NULL,NULL,NULL,NULL,NULL,'Synthetic applied draft revision denial')",[org,s.draft,s.creator])),e=>e.code==='55000');
  for(const hold of existingHolds){const recovered=await tx(runtime,s.creator,async()=>(await runtime.query(hold.sql,hold.args)).rows[0]);assert.equal(recovered.id,hold.id,'natural-key receipt replay created or denied a historical proposal hold');}
  const resources=await tx(owner,s.creator,async()=>(await owner.query("SELECT resource_pool_id,resource_unit_id,starts_at,ends_at FROM eogp.resource_reservations WHERE organization_id=$1 AND booking_id=$2 AND status='confirmed' ORDER BY id",[org,s.booking])).rows);
  for(const resource of resources)await assert.rejects(tx(runtime,s.creator,()=>runtime.query(resource.resource_unit_id?
   "SELECT eogp.reserve_resource_unit($1,$2,$3,NULL,NULL,NULL,$4::timestamptz+interval '30 days',$5::timestamptz+interval '30 days',clock_timestamp()+interval '1 hour',$6)":
   "SELECT eogp.reserve_pooled_resource($1,$2,$3,NULL,NULL,$4::timestamptz+interval '30 days',$5::timestamptz+interval '30 days',1,clock_timestamp()+interval '1 hour',$6)",
   [org,resource.resource_unit_id??resource.resource_pool_id,s.draftRevision,resource.starts_at,resource.ends_at,randomUUID()])),e=>e.code==='55000');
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
  console.log('PASS '+(scenario==='retained_agreement'?'retained agreement after natural quote expiry/contact edit ':'')+(multiInventory?'multi-pool/multi-unit ':'')+(overlap?'self-overlap':'non-overlap')+': independent agreement/approval, runtime HTTP apply/recovery, final receipt failure rollback, stale-request denial, one effect/outbox, old/new external link/status/replay scopes, current cancellation and immutable original history');
 }
}finally{if(app)await app.close();await pool.end();await runtime.end();await owner.end();}
