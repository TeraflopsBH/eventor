import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID,randomBytes} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
import {encryptContactValue,decryptContactValue} from '../dist/src/contact-crypto.js';

const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});
const key=Buffer.alloc(32,81),org='11111111-1111-4111-8111-111111111111';
const originalValues={fixture:'synthetic amendment source',requested:{},answer:'Keep this original answer'};
const envelope={schemaVersion:1,encryption:'ECP1',contactKind:'other',ciphertextBase64:encryptContactValue(JSON.stringify(originalValues),key,{organizationId:org,contactKind:'other'}).toString('base64')};
try{
 await owner.connect();await owner.query('SET ROLE eventor_owner');
 let fixture=readFileSync('tests/database/booking_commercial_end_to_end_snapshot_smoke.sql','utf8');
 const marker='  v_external_request:=eogp.submit_external_booking_cancellation_request(';assert.equal(fixture.split(marker).length,2);fixture=fixture.slice(0,fixture.indexOf(marker));
 for(const id of ['dddddddd-4444-4444-8444-dddddddddddd','dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-3333-4333-8333-cccccccccccc','cccccccc-cccc-4ccc-8ccc-cccccccccccc'])fixture=fixture.replaceAll(id,randomUUID());
 const tag=randomUUID().slice(0,8);fixture=fixture.replaceAll('CI-',`CI-${tag}-`).replaceAll('ci-',`ci-${tag}-`).split('\n').filter(line=>!line.startsWith('\\')).join('\n');
 const columns='id,organization_id,draft_id,revision_number,values_snapshot,timezone_name,';assert.equal(fixture.split(columns).length,2);fixture=fixture.replace(columns,'id,organization_id,draft_id,revision_number,values_snapshot,requested_start,requested_end,timezone_name,');
 const value="v_draft_revision_id,v_org,v_draft_id,1,'{\"fixture\":\"commercial-snapshot\"}',";assert.equal(fixture.split(value).length,2);fixture=fixture.replace(value,`v_draft_revision_id,v_org,v_draft_id,1,'${JSON.stringify(envelope).replaceAll("'","''")}',v_space_starts_at,v_space_ends_at,`);
 fixture+="\n PERFORM set_config('app.ci_amendment_preparation',jsonb_build_object('org',v_org,'booking',v_booking_id,'creator',v_creator,'user',v_creator_user,'draft',v_draft_id,'revision',v_draft_revision_id,'price',v_price_revision_2,'policy',v_cancellation_revision_2,'approval',v_approval_revision_2)::text,false);END;$test$;";
 await owner.query(fixture);const source=(await owner.query("SELECT current_setting('app.ci_amendment_preparation')::jsonb source")).rows[0].source;
 await owner.query("SELECT set_config('app.actor_membership_id',$1,true)",[source.creator]);
 const target=(await owner.query("SELECT (clock_timestamp()+interval '20 days')::text target")).rows[0].target;
 const preview=(await owner.query('SELECT eogp.preview_booking_date_change($1,$2,$3,$4) result',[source.org,source.booking,source.creator,target])).rows[0].result;assert.equal(preview.available,true);
 const request=(await owner.query('SELECT eogp.record_booking_date_change($1,$2,$3,$4,$5,$6) result',[source.org,source.booking,source.creator,target,preview.reviewFingerprint,Buffer.concat([Buffer.from('EV1'),Buffer.alloc(40,8)])])).rows[0].result;
 const originalDomain=async()=>(await owner.query(`SELECT jsonb_build_object(
 'booking',(SELECT to_jsonb(r) FROM eogp.booking_records r WHERE organization_id=$1 AND id=$2),
 'draft',(SELECT to_jsonb(r) FROM eogp.booking_drafts r WHERE organization_id=$1 AND id=$3),
 'revision',(SELECT to_jsonb(r) FROM eogp.booking_draft_revisions r WHERE organization_id=$1 AND id=$4),
 'snapshot',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_confirmed_snapshots r WHERE organization_id=$1 AND booking_id=$2),
 'source',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_commercial_source_versions r WHERE organization_id=$1 AND booking_id=$2),
 'head',(SELECT to_jsonb(r) FROM eogp.booking_commercial_source_heads r WHERE organization_id=$1 AND booking_id=$2),
 'spaces',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.venue_space_time_blocks r WHERE organization_id=$1 AND booking_id=$2),
 'resources',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_resource_lines r WHERE organization_id=$1 AND booking_id=$2),
 'reservations',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.resource_reservations r WHERE organization_id=$1 AND booking_id=$2)) data`,[source.org,source.booking,source.draft,source.revision])).rows[0].data;
 const originalBefore=await originalDomain();
 const context=(await owner.query('SELECT eogp.read_booking_date_amendment_preparation($1,$2,$3,$4,true) result',[source.org,source.booking,request.requestId,source.creator])).rows[0].result;assert.equal(context.canPrepare,true);
 const values={...originalValues,requested:{startAt:context.requestedStart,endAt:context.requestedEnd,timezone:context.timezone}};
 const encrypted=encryptContactValue(JSON.stringify(values),key,{organizationId:source.org,contactKind:'other'});
 const createSql='SELECT eogp.create_booking_date_amendment_draft($1,$2,$3,$4,$5,$6,$7) result';
 const createArgs=[source.org,source.booking,request.requestId,source.creator,context.reviewFingerprint,encrypted,'Prepare a synthetic date-change proposal'];
 async function denied(sql,args,code,pattern){await owner.query('SAVEPOINT expected_denial');await assert.rejects(owner.query(sql,args),error=>error.code===code&&(!pattern||pattern.test(error.message)));await owner.query('ROLLBACK TO SAVEPOINT expected_denial');await owner.query('RELEASE SAVEPOINT expected_denial');}
 await denied(createSql,[...createArgs.slice(0,4),'0'.repeat(64),...createArgs.slice(5)],'40001');
 await denied(createSql,[...createArgs.slice(0,6),'  '],'22023');
 // Existing booking authority does not imply organization draft authority.
 await owner.query('SAVEPOINT draft_permission');
 await owner.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND permission_code='booking.draft.manage' AND role_id IN(SELECT role_id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2)",[source.org,source.creator]);
 await denied('SELECT eogp.read_booking_date_amendment_preparation($1,$2,$3,$4,false)',createArgs.slice(0,4),'42501');
 await owner.query('ROLLBACK TO SAVEPOINT draft_permission');await owner.query('RELEASE SAVEPOINT draft_permission');
 const prepared=(await owner.query('SELECT eogp.create_booking_date_amendment_draft($1,$2,$3,$4,$5,$6,$7) result',[source.org,source.booking,request.requestId,source.creator,context.reviewFingerprint,encrypted,'Prepare a synthetic date-change proposal'])).rows[0].result;
 assert.equal(prepared.status,'draft');assert.equal(prepared.effectiveAmendment,false);assert.notEqual(prepared.draftId,source.draft);
 const stored=(await owner.query('SELECT values_snapshot,requested_start::text,requested_end::text FROM eogp.booking_draft_revisions WHERE organization_id=$1 AND id=$2',[source.org,prepared.draftRevisionId])).rows[0];
 assert.deepEqual(JSON.parse(decryptContactValue(Buffer.from(stored.values_snapshot.ciphertextBase64,'base64'),key,{organizationId:source.org,contactKind:'other'})),values);
 const old=(await owner.query('SELECT values_snapshot FROM eogp.booking_draft_revisions WHERE organization_id=$1 AND id=$2',[source.org,source.revision])).rows[0];assert.deepEqual(old.values_snapshot,envelope);
 assert.equal((await owner.query('SELECT status FROM eogp.booking_records WHERE organization_id=$1 AND id=$2',[source.org,source.booking])).rows[0].status,'confirmed');
 assert.equal((await owner.query('SELECT count(*)::int n FROM eogp.booking_records WHERE organization_id=$1 AND source_offer_revision_id=(SELECT source_offer_revision_id FROM eogp.booking_records WHERE organization_id=$1 AND id=$2)',[source.org,source.booking])).rows[0].n,1);
 await denied(createSql,createArgs,'55000');
 await denied('UPDATE eogp.booking_date_amendment_preparations SET prepared_at=clock_timestamp() WHERE organization_id=$1 AND id=$2',[source.org,prepared.preparationId],'55000');
 for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_table_privilege($1,'eogp.booking_date_amendment_preparations','SELECT') allowed",[role])).rows[0].allowed,false);
 const retained=(await owner.query('SELECT eogp.read_booking_date_amendment_preparation($1,$2,$3,$4,false) result',createArgs.slice(0,4))).rows[0].result;assert.equal(retained.canPrepare,false);assert.equal(retained.existingDraft.draftId,prepared.draftId);
 const proposalOffer=(await owner.query("SELECT eogp.save_booking_offer_revision($1,$2,$3,NULL,$4,$5,$6,'USD','exclusive',clock_timestamp()+interval '1 day','[{\"itemCode\":\"ROOM\",\"quantity\":1}]'::jsonb,'[]'::jsonb,0,'Synthetic proposal review',false) result",[source.org,prepared.draftRevisionId,source.creator,source.price,source.policy,source.approval])).rows[0].result;
 await denied('SELECT eogp.issue_booking_offer($1,$2,$3,$4)',[source.org,proposalOffer.offerId,source.creator,'1'.repeat(64)],'55000',/amendment proposal requires/);
 await denied("INSERT INTO eogp.external_action_capabilities(organization_id,offer_revision_id,action_code,token_sha256,expires_at,created_by_membership_id) VALUES($1,$2,'offer_accept',$3,clock_timestamp()+interval '1 day',$4)",[source.org,proposalOffer.offerRevisionId,'2'.repeat(64),source.creator],'55000',/amendment proposal requires/);
 await denied("INSERT INTO eogp.booking_records(organization_id,booking_code,source_offer_revision_id) VALUES($1,'SYNTHETIC-AMENDMENT-BLOCKED',$2)",[source.org,proposalOffer.offerRevisionId],'55000',/amendment proposal requires/);
 assert.equal((await owner.query('SELECT count(*)::int n FROM eogp.external_action_capabilities WHERE organization_id=$1 AND offer_revision_id=$2',[source.org,proposalOffer.offerRevisionId])).rows[0].n,0);
 console.log('PASS separate organization draft authority, stale/invalid/duplicate denial, private immutable provenance, canonical pricing reuse, and public issuance/new-booking purpose guards');
 assert.deepEqual(await originalDomain(),originalBefore);
 await owner.query('SET CONSTRAINTS ALL IMMEDIATE');
 console.log('PASS genuine date intake to separate encrypted proposal draft; original answers/booking retained and no effective amendment');
 // Recreate the rolled-back fixture as committed synthetic data for real API calls.
 await owner.query('ROLLBACK');await owner.query(fixture+'COMMIT;');
 const apiSource=(await owner.query("SELECT current_setting('app.ci_amendment_preparation')::jsonb source")).rows[0].source;
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL,max:3});
 const api=buildApi({pool,authenticateStaff:async()=>({organizationId:apiSource.org,membershipId:apiSource.creator,userId:apiSource.user}),verifyMutationOrigin:async()=>true,contactEncryptionKey:key,privateFieldEncryptionKey:Buffer.alloc(32,31)});
 try{
  const base=`/bookings/${apiSource.booking}/date-change-requests`;
  const target=(await owner.query("SELECT (clock_timestamp()+interval '21 days')::text target")).rows[0].target;
  const review=await api.inject({method:'POST',url:base+'/preview',payload:{proposedReferenceStartsAt:new Date(target).toISOString()}});assert.equal(review.statusCode,200,review.body);
  const intake=await api.inject({method:'POST',url:base,headers:{'idempotency-key':randomUUID()},payload:{proposedReferenceStartsAt:new Date(target).toISOString(),reviewFingerprint:review.json().data.reviewFingerprint,reason:'Synthetic reviewed date-change intake'}});assert.equal(intake.statusCode,201,intake.body);
  const url=base+'/'+intake.json().data.requestId+'/amendment-draft';
  const read=await api.inject({method:'GET',url:url+'-context'});assert.equal(read.statusCode,200,read.body);assert.equal(read.json().data.canPrepare,true);
  for(const field of ['sourceValuesSnapshot','ciphertextBase64',originalValues.answer,'spaceLines','resourceLines'])assert.ok(!read.body.includes(field));
  const mutation={method:'POST',url,headers:{'idempotency-key':randomUUID()},payload:{reviewFingerprint:read.json().data.reviewFingerprint,reason:'Prepare synthetic API proposal'}};
  // Distinct commands competing on the same request serialize on the booking.
  const competitor={...mutation,headers:{'idempotency-key':randomUUID()}};
  const responses=await Promise.all([api.inject(mutation),api.inject(competitor)]);
  assert.deepEqual(responses.map(response=>response.statusCode).sort(),[201,409],responses.map(response=>response.body).join('\n'));
  const winner=responses[0].statusCode===201?mutation:competitor;
  const first=responses.find(response=>response.statusCode===201);assert.equal(first.json().data.effectiveAmendment,false);
  const history=await api.inject({method:'GET',url:url+'-context'});assert.equal(history.statusCode,200,history.body);assert.equal(history.json().data.existingDraft.draftId,first.json().data.draftId);
  const retry=await api.inject(winner);assert.equal(retry.statusCode,201,retry.body);assert.deepEqual(retry.json(),first.json());
  await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[apiSource.org,apiSource.creator]);
  const actual=(await owner.query('SELECT values_snapshot FROM eogp.booking_draft_revisions WHERE organization_id=$1 AND id=$2',[apiSource.org,first.json().data.draftRevisionId])).rows[0].values_snapshot;
  const decoded=JSON.parse(decryptContactValue(Buffer.from(actual.ciphertextBase64,'base64'),key,{organizationId:apiSource.org,contactKind:'other'}));assert.equal(decoded.answer,originalValues.answer);assert.equal(decoded.requested.startAt,read.json().data.requestedStart);
  await owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL',[apiSource.org,apiSource.creator]);await owner.query('COMMIT');
  const denied=await api.inject(winner);assert.equal(denied.statusCode,403,denied.body);
  await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true)",[apiSource.org]);await owner.query('UPDATE eogp.user_role_grants SET revoked_at=NULL WHERE organization_id=$1 AND membership_id=$2',[apiSource.org,apiSource.creator]);await owner.query('COMMIT');
  const runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});await runtime.connect();
  try{
   for(const kind of ['context','receipt'])for(const lock of ['booking','preparation']){
    await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[apiSource.org,apiSource.creator]);
    await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL",[apiSource.org,apiSource.creator]);await owner.query('COMMIT');
    await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true)",[apiSource.org]);
    if(lock==='booking')await owner.query('SELECT id FROM eogp.booking_records WHERE organization_id=$1 AND id=$2 FOR UPDATE',[apiSource.org,apiSource.booking]);
    else await owner.query('LOCK TABLE eogp.booking_date_amendment_preparations IN ACCESS EXCLUSIVE MODE');
    await runtime.query('BEGIN');await runtime.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[apiSource.org,apiSource.creator]);
    const sql=kind==='context'?'SELECT eogp.read_booking_date_amendment_preparation($1,$2,$3,$4,false)':'SELECT eogp.assert_booking_date_amendment_receipt($1,$2,$3,$4)';
    const pending=runtime.query(sql,[apiSource.org,apiSource.booking,intake.json().data.requestId,apiSource.creator]).then(result=>({result}),error=>({error}));
    try{
     let blocked=false;for(let attempt=0;attempt<150;attempt++){
      const state=(await pool.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[runtime.processID])).rows[0];
      if(state?.wait_event_type==='Lock'&&state.blockers.includes(owner.processID)){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,20));
     }
     assert.ok(blocked,kind+'/'+lock+' did not reach the observed lock');
     const remaining=(await owner.query('SELECT greatest(0,max(extract(epoch FROM expires_at-clock_timestamp())*1000))::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL',[apiSource.org,apiSource.creator])).rows[0].ms;
     await new Promise(resolve=>setTimeout(resolve,remaining+70));
    }finally{await owner.query('COMMIT');}
    assert.equal((await pending).error?.code,'42501',kind+'/'+lock+' returned protected data after natural expiry');await runtime.query('ROLLBACK');
    await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true)",[apiSource.org]);await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL',[apiSource.org,apiSource.creator]);await owner.query('COMMIT');
    await runtime.query('BEGIN');await runtime.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[apiSource.org,apiSource.creator]);await runtime.query(sql,[apiSource.org,apiSource.booking,intake.json().data.requestId,apiSource.creator]);await runtime.query('ROLLBACK');
    console.log(`PASS amendment ${kind}/${lock}: observed natural expiry denies protected return; restored authority succeeds`);
   }
   for(const kind of ['authority','validity']){
    await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[apiSource.org,apiSource.creator]);
    const draft=randomUUID(),revision=randomUUID();
    await owner.query("INSERT INTO eogp.booking_drafts(id,organization_id,created_by_membership_id,status,current_revision_number) VALUES($1,$2,$3,'draft',1)",[draft,apiSource.org,apiSource.creator]);
    await owner.query("INSERT INTO eogp.booking_draft_revisions(id,organization_id,draft_id,revision_number,values_snapshot,timezone_name,change_reason,created_by_membership_id) VALUES($1,$2,$3,1,$4::jsonb,'Europe/Sarajevo','Synthetic ordinary issuer regression',$5)",[revision,apiSource.org,draft,JSON.stringify(envelope),apiSource.creator]);
    const ttl=kind==='validity'?'2 seconds':'1 day';
    const offer=(await owner.query("SELECT eogp.save_booking_offer_revision($1,$2,$3,NULL,$4,$5,$6,'USD','exclusive',clock_timestamp()+$7::interval,'[{\"itemCode\":\"ROOM\",\"quantity\":1}]'::jsonb,'[]'::jsonb,0,'Synthetic ordinary issuer regression',false) result",[apiSource.org,revision,apiSource.creator,apiSource.price,apiSource.policy,apiSource.approval,ttl])).rows[0].result;
    if(kind==='authority')await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL",[apiSource.org,apiSource.creator]);
    const original=(await owner.query('SELECT to_jsonb(r) data FROM eogp.booking_offer_revisions r WHERE organization_id=$1 AND id=$2',[apiSource.org,offer.offerRevisionId])).rows[0].data;await owner.query('COMMIT');
    await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true)",[apiSource.org]);await owner.query('LOCK TABLE eogp.booking_date_amendment_preparations IN ACCESS EXCLUSIVE MODE');
    await runtime.query('BEGIN');await runtime.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[apiSource.org,apiSource.creator]);
    const pending=runtime.query('SELECT eogp.issue_booking_offer($1,$2,$3,$4)',[apiSource.org,offer.offerId,apiSource.creator,randomBytes(32).toString('hex')]).then(result=>({result}),error=>({error}));
    try{
     let blocked=false;for(let attempt=0;attempt<150;attempt++){const state=(await pool.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[runtime.processID])).rows[0];if(state?.wait_event_type==='Lock'&&state.blockers.includes(owner.processID)){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(blocked,'ordinary issuer did not wait on new purpose lookup');
     const deadline=kind==='validity'?original.valid_until:(await owner.query("SELECT min(expires_at)::text deadline FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL",[apiSource.org,apiSource.creator])).rows[0].deadline;
     await new Promise(resolve=>setTimeout(resolve,Math.max(0,new Date(deadline).getTime()-Date.now())+70));
    }finally{await owner.query('COMMIT');}
    assert.equal((await pending).error?.code,kind==='authority'?'42501':'55000','ordinary issuer returned an expired credential or authority');await runtime.query('ROLLBACK');
    await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[apiSource.org,apiSource.creator]);
    assert.deepEqual((await owner.query('SELECT to_jsonb(r) data FROM eogp.booking_offer_revisions r WHERE organization_id=$1 AND id=$2',[apiSource.org,offer.offerRevisionId])).rows[0].data,original);
    assert.equal((await owner.query('SELECT count(*)::int n FROM eogp.external_action_capabilities WHERE organization_id=$1 AND offer_revision_id=$2',[apiSource.org,offer.offerRevisionId])).rows[0].n,0);
    await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL',[apiSource.org,apiSource.creator]);
    if(kind==='authority')assert.equal((await owner.query('SELECT eogp.issue_booking_offer($1,$2,$3,$4) result',[apiSource.org,offer.offerId,apiSource.creator,randomBytes(32).toString('hex')])).rows[0].result.state,'issued');
    await owner.query('ROLLBACK');
    // Restore the committed grant independently of the rollback-only positive control.
    await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true)",[apiSource.org]);await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL',[apiSource.org,apiSource.creator]);await owner.query('COMMIT');
    console.log(`PASS ordinary issuer/${kind}: observed new purpose wait rejects natural expiry, rolls back credential/state, and retains valid original workflow`);
   }
  }finally{await runtime.query('ROLLBACK').catch(()=>{});await runtime.end();}
  console.log('PASS actual API: bounded preview, genuine encrypted intake/proposal, competing commands201/409, retained context, exact receipt and current-authority denial');
 }finally{await api.close();await pool.end();}
}finally{await owner.query('ROLLBACK').catch(()=>{});await owner.end();}
