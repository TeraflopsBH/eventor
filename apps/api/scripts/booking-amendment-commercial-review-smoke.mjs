import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
import {encryptContactValue} from '../dist/src/contact-crypto.js';
const org='11111111-1111-4111-8111-111111111111',key=Buffer.alloc(32,81);
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL}),observer=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
let pool,api,source;const actor=randomUUID(),user=randomUUID(),role=randomUUID(),grantId=randomUUID();
const context=(c,member=actor)=>c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,member]);
async function own(operation,member=actor){await owner.query('BEGIN');try{await context(owner,member);const r=await operation();await owner.query('COMMIT');return r;}catch(error){await owner.query('ROLLBACK');throw error;}}
const customerPreview=process.argv.includes('--customer-preview'),capacityReview=process.argv.includes('--capacity-review');
if(customerPreview&&capacityReview)throw new Error('Choose one owning review mode');
const readSql=capacityReview?"SELECT eogp.read_booking_amendment_capacity_review($1,$2,$3)->'reviewContext' result":customerPreview?"SELECT eogp.read_booking_amendment_customer_preview($1,$2,$3)->'reviewContext' result":'SELECT eogp.read_booking_amendment_commercial_review($1,$2,$3) result';
const readArgs=()=>[org,source.offer,actor];
async function read(){await runtime.query('BEGIN');try{await context(runtime);return(await runtime.query(readSql,readArgs())).rows[0].result;}finally{await runtime.query('ROLLBACK');}}
async function fixture({sourceSeconds=null,targetSeconds=null}={}){
 const values={fixture:'synthetic bound commercial review',requested:{},answer:'Synthetic retained answer'};
 const envelope={schemaVersion:1,encryption:'ECP1',contactKind:'other',ciphertextBase64:encryptContactValue(JSON.stringify(values),key,{organizationId:org,contactKind:'other'}).toString('base64')};
 let sql=await readFile(new URL('../../../tests/database/booking_commercial_end_to_end_snapshot_smoke.sql',import.meta.url),'utf8');
 const end="  v_booking_id:=(v_confirmation->>'bookingId')::uuid;";assert.equal(sql.split(end).length,2);sql=sql.slice(0,sql.indexOf(end)+end.length);
 for(const id of ['dddddddd-4444-4444-8444-dddddddddddd','dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-3333-4333-8333-cccccccccccc','cccccccc-cccc-4ccc-8ccc-cccccccccccc'])sql=sql.replaceAll(id,randomUUID());
 const tag=randomUUID().slice(0,8);sql=sql.replaceAll('CI-',`CI-${tag}-`).replaceAll('ci-',`ci-${tag}-`).split('\n').filter(line=>!line.startsWith('\\')).join('\n');
 const columns='id,organization_id,draft_id,revision_number,values_snapshot,timezone_name,';assert.equal(sql.split(columns).length,2);sql=sql.replace(columns,'id,organization_id,draft_id,revision_number,values_snapshot,requested_start,requested_end,timezone_name,');
 const original="v_draft_revision_id,v_org,v_draft_id,1,'{\"fixture\":\"commercial-snapshot\"}',";assert.equal(sql.split(original).length,2);sql=sql.replace(original,`v_draft_revision_id,v_org,v_draft_id,1,'${JSON.stringify(envelope).replaceAll("'","''")}',v_space_starts_at,v_space_ends_at,`);
 if(sourceSeconds!==null){sql=sql.replace("v_space_starts_at timestamptz := clock_timestamp()+interval '10 days';",`v_space_starts_at timestamptz := clock_timestamp()+interval '${sourceSeconds} seconds';`).replace("v_space_ends_at timestamptz := clock_timestamp()+interval '10 days 8 hours';",`v_space_ends_at timestamptz := clock_timestamp()+interval '${sourceSeconds} seconds 8 hours';`);}
 sql+="\n PERFORM set_config('app.ci_bound_review',jsonb_build_object('booking',v_booking_id,'creator',v_creator,'originalDraft',v_draft_id,'originalRevision',v_draft_revision_id,'price',v_price_revision_2,'policy',v_cancellation_revision_2,'approval',v_approval_revision_2)::text,false);END;$test$;";
 await owner.query(sql);const s=(await owner.query("SELECT current_setting('app.ci_bound_review')::jsonb data")).rows[0].data;
 await context(owner,s.creator);
 const target=(await owner.query(`SELECT (clock_timestamp()+interval '${targetSeconds===null?'20 days':targetSeconds+' seconds'}')::text at`)).rows[0].at;
 const preview=(await owner.query('SELECT eogp.preview_booking_date_change($1,$2,$3,$4) result',[org,s.booking,s.creator,target])).rows[0].result;assert.equal(preview.available,true);
 const request=(await owner.query('SELECT eogp.record_booking_date_change($1,$2,$3,$4,$5,$6) result',[org,s.booking,s.creator,target,preview.reviewFingerprint,Buffer.concat([Buffer.from('EV1'),Buffer.alloc(40,8)])])).rows[0].result;
 const preparation=(await owner.query('SELECT eogp.read_booking_date_amendment_preparation($1,$2,$3,$4,true) result',[org,s.booking,request.requestId,s.creator])).rows[0].result;
 const encrypted=encryptContactValue(JSON.stringify({...values,requested:{startAt:preparation.requestedStart,endAt:preparation.requestedEnd,timezone:preparation.timezone}}),key,{organizationId:org,contactKind:'other'});
 const created=(await owner.query("SELECT eogp.create_booking_date_amendment_draft($1,$2,$3,$4,$5,$6,'Synthetic exact commercial context') result",[org,s.booking,request.requestId,s.creator,preparation.reviewFingerprint,encrypted])).rows[0].result;
 const priced=(await owner.query("SELECT eogp.save_booking_offer_revision($1,$2,$3,NULL,$4,$5,$6,'USD','exclusive',clock_timestamp()+interval '2 days','[{\"itemCode\":\"ROOM\",\"quantity\":1}]','[]',0,'Synthetic bound review prices',false) result",[org,created.draftRevisionId,s.creator,s.price,s.policy,s.approval])).rows[0].result;
 await owner.query('COMMIT');return{...s,request:request.requestId,draft:created.draftId,draftRevision:created.draftRevisionId,offer:priced.offerId,offerRevision:priced.offerRevisionId};
}
async function originalDomain(){return own(async()=>(await owner.query(`SELECT jsonb_build_object(
 'booking',(SELECT to_jsonb(b) FROM eogp.booking_records b WHERE organization_id=$1 AND id=$2),
 'draft',(SELECT to_jsonb(d) FROM eogp.booking_drafts d WHERE organization_id=$1 AND id=$3),
 'revision',(SELECT to_jsonb(d) FROM eogp.booking_draft_revisions d WHERE organization_id=$1 AND id=$4),
 'snapshots',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM eogp.booking_confirmed_snapshots s WHERE organization_id=$1 AND booking_id=$2),
 'sources',(SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM eogp.booking_commercial_source_versions v WHERE organization_id=$1 AND booking_id=$2),
 'head',(SELECT to_jsonb(h) FROM eogp.booking_commercial_source_heads h WHERE organization_id=$1 AND booking_id=$2),
 'spaces',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.venue_space_time_blocks r WHERE organization_id=$1 AND booking_id=$2),
 'resources',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.resource_reservations r WHERE organization_id=$1 AND booking_id=$2)) data`,[org,source.booking,source.originalDraft,source.originalRevision])).rows[0].data);}
async function authority(expiring){await own(()=>owner.query(`UPDATE eogp.user_role_grants SET expires_at=${expiring?"clock_timestamp()+interval '1 second'":'NULL'} WHERE organization_id=$1 AND id=$2`,[org,grantId]));}
async function waitUntilBlocked(pid,blockers=[owner.processID]){for(let n=0;n<150;n++){const s=(await observer.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[pid])).rows[0];if(s?.wait_event_type==='Lock'&&blockers.some(blocker=>s.blockers.includes(blocker)))return;await new Promise(resolve=>setTimeout(resolve,20));}throw new Error('review did not reach its observed owning wait');}
async function lock(target){await owner.query('BEGIN');await context(owner);
 const rows={membership:['organization_memberships',actor],grant:['user_role_grants',grantId],booking:['booking_records',source.booking],request:['booking_date_change_requests',source.request],draft:['booking_drafts',source.draft],offer:['booking_offers',source.offer],offerRevision:['booking_offer_revisions',source.offerRevision]};
 if(rows[target]){const [table,id]=rows[target];await owner.query(`SELECT 1 FROM eogp.${table} WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[org,id]);}
 else if(target==='permission')await owner.query("SELECT 1 FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='booking.approve' FOR UPDATE",[org,role]);
 else if(target==='head')await owner.query('SELECT 1 FROM eogp.booking_commercial_source_heads WHERE organization_id=$1 AND booking_id=$2 FOR UPDATE',[org,source.booking]);
 else await owner.query(`LOCK TABLE eogp.${{preparation:'booking_date_amendment_preparations',binding:'booking_date_change_source_bindings',draftRevision:'booking_draft_revisions',audit:'audit_events'}[target]} IN ACCESS EXCLUSIVE MODE`);
}
async function successor(validity="2 days"){
 const r=await owner.query(`SELECT eogp.save_booking_offer_revision($1,$2,$3,$4,$5,$6,$7,'USD','exclusive',clock_timestamp()+interval '${validity}','[{"itemCode":"ROOM","quantity":1}]','[]',0,'Synthetic renewed commercial context',true) result`,[org,source.draftRevision,source.creator,source.offer,source.price,source.policy,source.approval]);return r.rows[0].result;
}
try{
 await Promise.all([owner.connect(),runtime.connect(),observer.connect()]);await owner.query('SET ROLE eventor_owner');await runtime.query("SET statement_timeout='25s'");source=await fixture();
 await own(async()=>{await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic commercial reviewer','active')",[user,`review-${user}@example.invalid`]);await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,org,user]);await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic commercial read','organization')",[role,org,'CI-REVIEW-'+role]);await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization',$3)",[grantId,org,actor,role]);});
 const before=await originalDomain();let expected;
 for(const code of ['booking.manage','booking.confirm','booking.approve']){
  await own(async()=>{await owner.query('DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2',[org,role]);await owner.query('INSERT INTO eogp.role_permissions VALUES($1,$2,$3)',[org,role,code]);});
  const result=await read();assert.equal(result.advisoryOnly,true);assert.equal(result.effectiveAmendment,false);assert.equal(result.offerRevisionId,source.offerRevision);assert.equal(result.draftRevisionId,source.draftRevision);assert.equal(typeof result.priceSummary.totalAmount,'string');if(expected)assert.equal(result.reviewFingerprint,expected.reviewFingerprint);expected=result;assert.equal((await read()).reviewFingerprint,expected.reviewFingerprint);
 }
 const creatorReview=await own(async()=>(await owner.query(readSql,[org,source.offer,source.creator])).rows[0].result,source.creator);assert.notEqual(creatorReview.reviewFingerprint,expected.reviewFingerprint);
 await own(async()=>{await owner.query('DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2',[org,role]);await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.draft.manage')",[org,role]);});
 await assert.rejects(read(),e=>e.code==='42501');
 await own(async()=>{await owner.query('DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2',[org,role]);await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.approve')",[org,role]);});
 assert.deepEqual(await originalDomain(),before);
 for(const target of ['membership','grant','permission','preparation','booking','request','head','binding','draft','draftRevision','offer','offerRevision','audit']){
  await authority(true);await lock(target);await runtime.query('BEGIN');await context(runtime);const pending=runtime.query(readSql,readArgs()).then(result=>({result}),error=>({error}));
  try{await waitUntilBlocked(runtime.processID);const remaining=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[org,grantId])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,remaining+80));}finally{await owner.query('COMMIT');}
  assert.equal((await pending).error?.code,'42501',target+' used stale authority');await runtime.query('ROLLBACK');await authority(false);assert.equal((await read()).reviewFingerprint,expected.reviewFingerprint);assert.deepEqual(await originalDomain(),before);console.log(`PASS bound review/${target}: observed expiry denies; restored exact context and original source retained`);
 }
 // Queue the review before an initial-confirmation retry while holding the
 // booking. The retry holds the original offer; review must never lock it back.
 const raceReader=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
 await raceReader.connect();await raceReader.query("SET statement_timeout='20s'");
 try{
  await lock('booking');await raceReader.query('BEGIN');await context(raceReader);
  const reviewing=raceReader.query(readSql,readArgs()).then(async result=>{await raceReader.query('COMMIT');return{result};},async error=>{await raceReader.query('ROLLBACK');return{error};});
  await waitUntilBlocked(raceReader.processID);await runtime.query('BEGIN');await context(runtime,source.creator);
  const confirming=runtime.query("SELECT eogp.confirm_booking_from_offer($1,$2,$3,'Synthetic initial retry ordering') result",[org,source.originalRevision,source.creator]).then(async result=>{await runtime.query('COMMIT');return{result};},async error=>{await runtime.query('ROLLBACK');return{error};});
  await waitUntilBlocked(runtime.processID,[owner.processID,raceReader.processID]);
  await owner.query('SAVEPOINT original_offer_probe');await assert.rejects(owner.query('SELECT 1 FROM eogp.booking_offers WHERE organization_id=$1 AND id=(SELECT offer_id FROM eogp.booking_offer_revisions WHERE organization_id=$1 AND id=(SELECT source_offer_revision_id FROM eogp.booking_records WHERE organization_id=$1 AND id=$2)) FOR SHARE NOWAIT',[org,source.booking]),e=>e.code==='55P03');await owner.query('ROLLBACK TO SAVEPOINT original_offer_probe');await owner.query('RELEASE SAVEPOINT original_offer_probe');
  await owner.query('COMMIT');const [reviewed,confirmed]=await Promise.all([reviewing,confirming]);assert.equal(reviewed.error,undefined);assert.equal(confirmed.error,undefined);assert.equal(confirmed.result.rows[0].result.replayed,true);assert.equal(reviewed.result.rows[0].result.reviewFingerprint,expected.reviewFingerprint);assert.deepEqual(await originalDomain(),before);
  console.log('PASS actual review/initial-confirmation ordering: original offer held before booking; both complete without inversion or original mutation');
 }finally{await Promise.allSettled([owner.query('ROLLBACK'),runtime.query('ROLLBACK'),raceReader.query('ROLLBACK')]);await raceReader.end();}
 await owner.query('BEGIN');await context(owner,source.creator);const changed=await successor();await context(owner);const changedRead=(await owner.query(readSql,readArgs())).rows[0].result;assert.notEqual(changedRead.reviewFingerprint,expected.reviewFingerprint);assert.equal(changedRead.offerRevisionId,changed.offerRevisionId);await owner.query('ROLLBACK');assert.equal((await read()).reviewFingerprint,expected.reviewFingerprint);
 await owner.query('BEGIN');await context(owner);await owner.query('UPDATE eogp.booking_records SET revision_number=revision_number+1 WHERE organization_id=$1 AND id=$2',[org,source.booking]);await assert.rejects(owner.query(readSql,readArgs()),e=>e.code==='40001');await owner.query('ROLLBACK');
 await owner.query('BEGIN');await context(owner,source.creator);await owner.query(`SELECT eogp.create_booking_draft_revision($1,$2,$3,d.current_revision_number,decode(r.values_snapshot->>'ciphertextBase64','base64'),r.requested_start,r.requested_end,r.timezone_name,
 (SELECT jsonb_agg(jsonb_build_object('venueSpaceId',l.venue_space_id,'blockKind',l.block_kind,'startsAt',l.starts_at,'endsAt',l.ends_at,'requestedCapacity',l.requested_capacity) ORDER BY l.id) FROM eogp.booking_draft_space_lines l WHERE l.organization_id=$1 AND l.draft_revision_id=r.id),
 (SELECT jsonb_agg(jsonb_build_object('resourceTypeId',l.resource_type_id,'requestedQuantity',l.requested_quantity,'values',l.value_snapshot) ORDER BY l.id) FROM eogp.booking_resource_lines l WHERE l.organization_id=$1 AND l.draft_revision_id=r.id),'Synthetic later draft review')
 FROM eogp.booking_drafts d JOIN eogp.booking_draft_revisions r ON r.organization_id=d.organization_id AND r.draft_id=d.id AND r.revision_number=d.current_revision_number WHERE d.organization_id=$1 AND d.id=$2`,[org,source.draft,source.creator]);await context(owner);await assert.rejects(owner.query(readSql,readArgs()),e=>e.code==='40001');await owner.query('ROLLBACK');
 await runtime.query('BEGIN');await context(runtime);await assert.rejects(runtime.query(readSql,[org,source.offer,source.creator]),e=>e.code==='42501');await runtime.query('ROLLBACK');
 await runtime.query('BEGIN');await context(runtime);await assert.rejects(runtime.query(readSql,[randomUUID(),source.offer,actor]),e=>e.code==='42501');await runtime.query('ROLLBACK');
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL,max:1});api=buildApi({pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:user}),verifyMutationOrigin:async()=>true});
 const url=`/booking-offers/${source.offer}/${capacityReview?'amendment-capacity-review':customerPreview?'amendment-customer-preview':'amendment-review'}`,response=await api.inject({method:'GET',url});assert.equal(response.statusCode,200,response.body);assert.deepEqual((customerPreview||capacityReview)?response.json().data.reviewContext:response.json().data,expected);if(capacityReview){assert.equal(response.json().data.supported,true);assert.equal(response.json().data.available,true);assert.equal(response.json().data.createsHold,false);}if(customerPreview){const data=response.json().data;assert.equal(data.customerPreview.purpose,'booking_amendment');assert.equal(data.customerPreview.proposalOnly,true);assert.notEqual(data.reviewFingerprint,expected.reviewFingerprint);assert.ok(!response.body.includes('Synthetic retained answer'));assert.equal(data.customerPreview.proposal.priceSummary.totalAmount,expected.priceSummary.totalAmount);}assert.match(response.headers['cache-control'],/no-store/);assert.equal((await api.inject({method:'GET',url:url+'?private=1'})).statusCode,400);
 // Renewed proposal expiry: preserve its history, never edit a recorded deadline.
 const renewed=await own(()=>successor('2 seconds'),source.creator);source.offerRevision=renewed.offerRevisionId;await lock('offerRevision');await runtime.query('BEGIN');await context(runtime);const expiring=runtime.query(readSql,readArgs()).then(result=>({result}),error=>({error}));
 try{await waitUntilBlocked(runtime.processID);const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM valid_until-clock_timestamp())*1000)::float8 ms FROM eogp.booking_offer_revisions WHERE organization_id=$1 AND id=$2',[org,source.offerRevision])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+80));}finally{await owner.query('COMMIT');}
 assert.equal((await expiring).error?.code,'55000');await runtime.query('ROLLBACK');source.offerRevision=(await own(()=>successor(),source.creator)).offerRevisionId;await read();
 for(const kind of ['source','proposal']){
  source=await fixture(kind==='source'?{sourceSeconds:15}:{targetSeconds:15});const original=await originalDomain();await read();await lock(kind==='source'?'head':'offer');await runtime.query('BEGIN');await context(runtime);const pending=runtime.query(readSql,readArgs()).then(result=>({result}),error=>({error}));
  try{await waitUntilBlocked(runtime.processID);const ms=(await owner.query(kind==='source'?"SELECT greatest(0,extract(epoch FROM min(starts_at)-clock_timestamp())*1000)::float8 ms FROM eogp.venue_space_time_blocks WHERE organization_id=$1 AND booking_id=$2 AND status='confirmed'":"SELECT greatest(0,extract(epoch FROM requested_start-clock_timestamp())*1000)::float8 ms FROM eogp.booking_draft_revisions WHERE organization_id=$1 AND id=$2",[org,kind==='source'?source.booking:source.draftRevision])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+80));}finally{await owner.query('COMMIT');}
  assert.equal((await pending).error?.code,'55000',kind+' retained a pre-wait clock');await runtime.query('ROLLBACK');assert.deepEqual(await originalDomain(),original);console.log(`PASS bound review/${kind} deadline: observed wait rejects actual date expiry without original change`);
 }
 if(customerPreview||capacityReview){
  source=await fixture();
  const fullSql=capacityReview?'SELECT eogp.read_booking_amendment_capacity_review($1,$2,$3) result':'SELECT eogp.read_booking_amendment_customer_preview($1,$2,$3) result';
  const full=async member=>own(async()=>(await owner.query(fullSql,[org,source.offer,member??actor])).rows[0].result,member??actor);
  const preview=await full();assert.deepEqual(await full(),preview);assert.notEqual((await full(source.creator)).reviewFingerprint,preview.reviewFingerprint);
  if(customerPreview)assert.notEqual(preview.customerPreview.original.terms.requestedStart,preview.customerPreview.proposal.terms.requestedStart);else{assert.equal(preview.supported,true);assert.equal(preview.available,true);assert.equal(preview.createsHold,false);}
  await owner.query('BEGIN');await context(owner,source.creator);const material=await successor();await context(owner);const materialPreview=(await owner.query(fullSql,readArgs())).rows[0].result;assert.notEqual(materialPreview.reviewFingerprint,preview.reviewFingerprint);assert.equal(materialPreview.reviewContext.offerRevisionId,material.offerRevisionId);if(customerPreview)assert.deepEqual(materialPreview.customerPreview.original,preview.customerPreview.original);await owner.query('ROLLBACK');assert.equal((await full()).reviewFingerprint,preview.reviewFingerprint);

  const safe=JSON.stringify(preview);for(const privateField of ['Synthetic retained answer','ciphertextBase64','approval_requirements_snapshot','recipientCiphertext'])assert.ok(!safe.includes(privateField));
  await owner.query("CREATE FUNCTION eogp.ci232_preview_audit_wait() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN PERFORM pg_advisory_xact_lock(232049);RETURN NEW;END;$$");
  await owner.query("REVOKE ALL ON FUNCTION eogp.ci232_preview_audit_wait() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker");
  await owner.query(`CREATE TRIGGER ci232_preview_audit_wait BEFORE INSERT ON eogp.audit_events FOR EACH ROW WHEN(NEW.action='booking.amendment.${capacityReview?'capacity_review':'customer_preview'}.read') EXECUTE FUNCTION eogp.ci232_preview_audit_wait()`);
  try{
   for(const expiry of ['authority','offer','source','proposal']){
    source=await fixture(expiry==='source'?{sourceSeconds:5}:expiry==='proposal'?{targetSeconds:5}:{});
    if(expiry==='offer')source.offerRevision=(await own(()=>successor('2 seconds'),source.creator)).offerRevisionId;
    const original=await originalDomain(),positive=await read();
    if(expiry==='authority')await authority(true);
    await owner.query('SELECT pg_advisory_lock(232049)');
    await runtime.query('BEGIN');await context(runtime);const pending=runtime.query(readSql,readArgs()).then(result=>({result}),error=>({error}));
    try{
     await waitUntilBlocked(runtime.processID);
     await owner.query('BEGIN');await context(owner);
     const deadline=expiry==='authority'?"SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2":expiry==='offer'?"SELECT greatest(0,extract(epoch FROM valid_until-clock_timestamp())*1000)::float8 ms FROM eogp.booking_offer_revisions WHERE organization_id=$1 AND id=$2":expiry==='source'?"SELECT greatest(0,extract(epoch FROM min(starts_at)-clock_timestamp())*1000)::float8 ms FROM eogp.venue_space_time_blocks WHERE organization_id=$1 AND booking_id=$2 AND status='confirmed'":"SELECT greatest(0,extract(epoch FROM requested_start-clock_timestamp())*1000)::float8 ms FROM eogp.booking_draft_revisions WHERE organization_id=$1 AND id=$2";
     const id=expiry==='authority'?grantId:expiry==='offer'?source.offerRevision:expiry==='source'?source.booking:source.draftRevision;
     const ms=(await owner.query(deadline,[org,id])).rows[0].ms;await owner.query('COMMIT');await new Promise(resolve=>setTimeout(resolve,ms+100));await owner.query('SELECT pg_advisory_unlock(232049)');
     const denied=await pending;assert.equal(denied.error?.code,expiry==='authority'?'42501':'55000',expiry+' remained authorized after the new preview audit wait');
    }finally{await owner.query('ROLLBACK');await owner.query('SELECT pg_advisory_unlock(232049)');await runtime.query('ROLLBACK');}
    if(expiry==='authority'){await authority(false);assert.equal((await read()).reviewFingerprint,positive.reviewFingerprint);}
    assert.deepEqual(await originalDomain(),original);
    console.log(`PASS ${capacityReview?'capacity-review':'customer-preview'} audit/${expiry}: observed new-action-only wait rejects actual expiry and preserves original domain`);
   }
  }finally{await owner.query('ROLLBACK');await owner.query('SELECT pg_advisory_unlock(232049)');await owner.query('DROP TRIGGER IF EXISTS ci232_preview_audit_wait ON eogp.audit_events');await owner.query('DROP FUNCTION IF EXISTS eogp.ci232_preview_audit_wait()');}
  source=await fixture();await full();
  for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,'eogp.project_booking_offer_customer_terms(jsonb)','EXECUTE') allowed",[role])).rows[0].allowed,false);
  console.log(`PASS ${capacityReview?'capacity review':'customer preview'}: stable/actor/material binding, four additional audit expiry cases, restored positive and private projector ACLs`);
 }
 if(capacityReview){
  const full=()=>own(async()=>(await owner.query('SELECT eogp.read_booking_amendment_capacity_review($1,$2,$3) result',readArgs())).rows[0].result);
  for(const expiry of ['authority','offer']){
   source=await fixture();if(expiry==='offer')source.offerRevision=(await own(()=>successor('2 seconds'),source.creator)).offerRevisionId;
   const original=await originalDomain();await full();if(expiry==='authority')await authority(true);
   await owner.query('BEGIN');await owner.query('LOCK TABLE eogp.booking_draft_space_lines IN ACCESS EXCLUSIVE MODE');await runtime.query('BEGIN');await context(runtime);
   const pending=runtime.query(readSql,readArgs()).then(result=>({result}),error=>({error}));
   try{await waitUntilBlocked(runtime.processID);await new Promise(resolve=>setTimeout(resolve,2200));await owner.query('COMMIT');assert.equal((await pending).error?.code,expiry==='authority'?'42501':'55000');}finally{await owner.query('ROLLBACK');await runtime.query('ROLLBACK');}
   if(expiry==='authority'){await authority(false);await full();}assert.deepEqual(await originalDomain(),original);console.log(`PASS capacity-plan metadata/${expiry}: observed new space-plan wait rejects expiry without original mutation`);
  }
  source=await fixture();const original=await originalDomain(),available=await full();
  const target=await own(async()=>(await owner.query('SELECT venue_space_id,proposed_starts_at::text proposed_starts_at,proposed_ends_at::text proposed_ends_at FROM eogp.booking_date_change_blocks WHERE organization_id=$1 AND request_id=$2 AND source_space_block_id IS NOT NULL LIMIT 1',[org,source.request])).rows[0]);
  const blocker=(await own(()=>owner.query("INSERT INTO eogp.venue_space_time_blocks(organization_id,venue_space_id,booking_draft_revision_id,reservation_kind,status,starts_at,ends_at,expires_at,idempotency_key) VALUES($1,$2,$3,'draft_hold','held',$4,$5,clock_timestamp()+interval '2 seconds',$6) RETURNING id",[org,target.venue_space_id,source.originalRevision,target.proposed_starts_at,target.proposed_ends_at,randomUUID()]))).rows[0].id;
  const blocked=await full();assert.equal(blocked.supported,true);assert.equal(blocked.available,false);assert.notEqual(blocked.reviewFingerprint,available.reviewFingerprint);assert.equal(blocked.reviewContext.reviewFingerprint,available.reviewContext.reviewFingerprint);
  await new Promise(resolve=>setTimeout(resolve,2200));assert.equal((await full()).available,true);
  await own(()=>owner.query("UPDATE eogp.venue_space_time_blocks SET status='expired' WHERE organization_id=$1 AND id=$2",[org,blocker]));
  const adjacent=(await own(()=>owner.query("INSERT INTO eogp.venue_space_time_blocks(organization_id,venue_space_id,booking_draft_revision_id,reservation_kind,status,starts_at,ends_at,expires_at,idempotency_key) VALUES($1,$2,$3,'draft_hold','held',$4,$4::timestamptz+interval '1 hour',clock_timestamp()+interval '1 hour',$5) RETURNING id",[org,target.venue_space_id,source.originalRevision,target.proposed_ends_at,randomUUID()]))).rows[0].id;assert.equal((await full()).available,true);
  await own(()=>owner.query("UPDATE eogp.venue_space_time_blocks SET status='released' WHERE organization_id=$1 AND id=$2",[org,adjacent]));assert.deepEqual(await originalDomain(),original);
  const resourceSlot=await own(async()=>(await owner.query(`SELECT b.resource_pool_id,p.capacity,b.proposed_starts_at::text starts,b.proposed_ends_at::text ends,sum(b.quantity)::integer demand,
   (array_agg(b.resource_unit_id) FILTER(WHERE b.resource_unit_id IS NOT NULL))[1] unit_id
   FROM eogp.booking_date_change_blocks b JOIN eogp.resource_pools p ON p.organization_id=b.organization_id AND p.id=b.resource_pool_id
   WHERE b.organization_id=$1 AND b.request_id=$2 AND b.source_resource_reservation_id IS NOT NULL
   GROUP BY b.resource_pool_id,p.capacity,b.proposed_starts_at,b.proposed_ends_at HAVING count(*)>1 LIMIT 1`,[org,source.request])).rows[0]);
  assert.ok(resourceSlot?.unit_id,'genuine mixed pool/unit demand fixture missing');
  for(const unit of [false,true]){
   const row=(await own(()=>owner.query(`INSERT INTO eogp.resource_reservations(organization_id,resource_pool_id,resource_unit_id,booking_draft_revision_id,quantity,starts_at,ends_at,status,expires_at,idempotency_key)
    VALUES($1,$2,$3,$4,$5,$6,$7,'held',clock_timestamp()+interval '2 seconds',$8) RETURNING id`,[org,unit?null:resourceSlot.resource_pool_id,unit?resourceSlot.unit_id:null,source.originalRevision,unit?1:resourceSlot.capacity-resourceSlot.demand+1,resourceSlot.starts,resourceSlot.ends,randomUUID()]))).rows[0].id;
   assert.equal((await full()).available,false,unit?'named unit overlap ignored':'joint pool/unit proposed demand ignored');
   await new Promise(resolve=>setTimeout(resolve,2200));assert.equal((await full()).available,true);
   await own(()=>owner.query("UPDATE eogp.resource_reservations SET status='expired' WHERE organization_id=$1 AND id=$2",[org,row]));assert.deepEqual(await originalDomain(),original);
  }
  console.log('PASS capacity review: mixed pool/unit simultaneous proposed demand, exact unit overlap and naturally expired resource holds');
  for(const variant of ['equivalent','quantity','configuration','duration','timezone','duplicate']){
   source=await fixture();const before=await originalDomain();
   await owner.query('BEGIN');await context(owner,source.creator);
   const r=(await owner.query(`SELECT r.*,r.requested_start::text requested_start_text,r.requested_end::text requested_end_text,d.current_revision_number,
    (SELECT jsonb_agg(jsonb_build_object('venueSpaceId',l.venue_space_id,'blockKind',l.block_kind,'startsAt',l.starts_at,'endsAt',l.ends_at,'requestedCapacity',l.requested_capacity) ORDER BY l.id) FROM eogp.booking_draft_space_lines l WHERE l.organization_id=$1 AND l.draft_revision_id=r.id) spaces,
    (SELECT jsonb_agg(jsonb_build_object('resourceTypeId',l.resource_type_id,'requestedQuantity',l.requested_quantity,'values',l.value_snapshot) ORDER BY l.id DESC) FROM eogp.booking_resource_lines l WHERE l.organization_id=$1 AND l.draft_revision_id=r.id) resources
    FROM eogp.booking_drafts d JOIN eogp.booking_draft_revisions r ON r.organization_id=d.organization_id AND r.draft_id=d.id AND r.revision_number=d.current_revision_number WHERE d.organization_id=$1 AND d.id=$2`,[org,source.draft])).rows[0];
   if(variant==='quantity')r.resources[0].requestedQuantity=Number(r.resources[0].requestedQuantity)+1;
   if(variant==='configuration')r.resources[0].values={...r.resources[0].values,fixture:'Synthetic changed configuration'};
   if(variant==='duplicate')r.resources.push({...r.resources[0]});
   const end=variant==='duration'?new Date(new Date(r.requested_end).getTime()+3600000).toISOString():r.requested_end_text;
   const changed=(await owner.query('SELECT eogp.create_booking_draft_revision($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) result',[org,source.draft,source.creator,r.current_revision_number,Buffer.from(r.values_snapshot.ciphertextBase64,'base64'),r.requested_start_text,end,variant==='timezone'?'UTC':r.timezone_name,JSON.stringify(r.spaces),JSON.stringify(r.resources),'Synthetic capacity plan '+variant])).rows[0].result;
   source.draftRevision=changed.revisionId;source.offerRevision=(await successor()).offerRevisionId;await owner.query('COMMIT');
   const review=await full();assert.equal(review.supported,variant==='equivalent',variant);assert.equal(review.available,variant==='equivalent'?true:null,variant);assert.deepEqual(review.reasonCodes,variant==='equivalent'?[]:['proposal_plan_changed']);assert.deepEqual(await originalDomain(),before);
  }
  for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,'eogp.booking_date_amendment_plan_matches(uuid,uuid,uuid,interval)','EXECUTE') allowed",[role])).rows[0].allowed,false);
  for(const role of ['eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,'eogp.read_booking_amendment_capacity_review(uuid,uuid,uuid)','EXECUTE') allowed",[role])).rows[0].allowed,false);
  source=await fixture({targetSeconds:180*86400});
  await owner.query('BEGIN');await context(owner);await owner.query("SET LOCAL timezone='Europe/Sarajevo'");
  assert.equal((await owner.query('SELECT eogp.booking_date_amendment_plan_matches($1,$2,$3,r.proposed_reference_starts_at-r.source_reference_starts_at) matches FROM eogp.booking_date_change_requests r WHERE organization_id=$1 AND id=$4',[org,source.originalRevision,source.draftRevision,source.request])).rows[0].matches,true);await owner.query('ROLLBACK');
  console.log('PASS capacity plan helper: explicit UTC preserves the exact shift under a non-UTC caller across DST');
  console.log('PASS capacity review: conflict/material fingerprint, live/expired/half-open holds, equivalent/changed canonical physical plans, original preservation and private helper ACLs');
 }
 for(const role of ['eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,'eogp.read_booking_amendment_commercial_review(uuid,uuid,uuid)','EXECUTE') allowed",[role])).rows[0].allowed,false);
 console.log('PASS exact commercial review: independent read audiences, stable/material binding, stale source/draft/price deadlines, actual API projection/no-store and no effective mutation');
}finally{await Promise.allSettled([owner.query('ROLLBACK'),runtime.query('ROLLBACK')]);await api?.close();await pool?.end();await Promise.allSettled([owner.end(),runtime.end(),observer.end()]);}
