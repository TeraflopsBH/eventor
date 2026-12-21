import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';

export async function runVenueCapacityContention({base,fixture,owner,env}){
 assert.equal(fixture.kind,'eventor-native-layout-owned-v1');
 assert.match((await owner.query('SELECT current_database() name')).rows[0].name,/^eventor_venue_capacity_[a-f0-9]{16}$/,'Only an owned native-layout database may host controlled fixtures');
 const runtime=new pg.Client({connectionString:env.RUNTIME_URL,query_timeout:15000}),second=new pg.Client({connectionString:env.RUNTIME_URL,query_timeout:15000}),blocker=new pg.Client({connectionString:env.ADMIN_URL,query_timeout:15000});
 await runtime.connect();await second.connect();await blocker.connect();
 const org=fixture.org,actor=fixture.actorA,sentinel=826600083;assert.match(org,/^[0-9a-f-]{36}$/);
 const tables=['venues','venue_buildings','venue_levels','venue_spaces','venue_space_revisions','floor_plan_assets','spatial_layers','spatial_objects','venue_layout_edits','venue_editor_command_receipts','venue_capacity_reviews','venue_capacity_confirmations','resource_types','resource_pools','resource_units','resource_reservations','venue_space_time_blocks','booking_records','attendance_records',
  'events','event_schedule_revisions','event_capability_sets','event_capability_revisions','event_capability_overrides','event_sessions','event_session_spaces',
  'event_venue_snapshots','event_venue_snapshot_layers','event_venue_snapshot_objects','event_venue_snapshot_resources','event_participations','audit_events','outbox_events','idempotency_records'];
 async function snapshot(client=owner){const result={};for(const table of tables)result[table]=(await client.query(`SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text),'[]'::jsonb) value FROM eogp.${table} x WHERE organization_id=$1`,[org])).rows[0].value;return result;}
 async function login(){
  const response=await fetch(base+'/auth/session',{method:'POST',headers:{origin:fixture.origin,'content-type':'application/json'},body:JSON.stringify({email:fixture.emailA,password:'CI-only-password-2026',organizationId:org})});assert.equal(response.status,200);
  const csrf=(await response.json()).data.csrfToken,cookie=response.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
  const session=(await owner.query('SELECT id FROM eogp.user_sessions WHERE organization_id=$1 AND user_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1',[org,fixture.userA])).rows[0].id;
  return {session,request:async(path,method,body,key)=>{const r=await fetch(base+path,{method,headers:{origin:fixture.origin,cookie,'content-type':'application/json','x-csrf-token':csrf,'idempotency-key':key},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}};
 }
 const signed=await login(),session=signed.session;const secondSigned=await login(),secondSession=secondSigned.session;
 const runtimePid=(await runtime.query('SELECT pg_backend_pid() pid')).rows[0].pid,secondPid=(await second.query('SELECT pg_backend_pid() pid')).rows[0].pid,blockerPid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
 let triggerTable=null,deferredCache=false;
 async function begin(client=runtime){await client.query('BEGIN');await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);}
 async function prepare(action,actualSession=session){
  if(action==='recover'){
   const original=await prepare('confirm',actualSession);await begin();await invoke(runtime,original);await runtime.query('COMMIT');
   const correction=await prepare('confirm',actualSession);await begin();await invoke(runtime,correction);await runtime.query('COMMIT');
   return {...original,action:'recover'};
  }
  await begin();try{
   const state=(await runtime.query('SELECT eogp.read_venue_capacity($1,$2,$3,$4) value',[org,actor,actualSession,fixture.capacityRevisionId])).rows[0].value;
   const document=structuredClone(state.selected.document),commandId=randomUUID();document.sourceReference='Synthetic contended '+action+' '+commandId.slice(0,8);
   const body={expectedConfirmationId:state.currentConfirmationId,document};
   if(action==='confirm'){
    const reviewed=(await runtime.query('SELECT eogp.review_venue_capacity($1,$2,$3,$4,$5,$6::jsonb) value',[org,actor,actualSession,fixture.capacityRevisionId,body.expectedConfirmationId,JSON.stringify(document)])).rows[0].value;
    Object.assign(body,{commandId,reviewId:reviewed.reviewId,fingerprint:reviewed.fingerprint,confirmed:true});
   }
   await runtime.query('COMMIT');return {action,revision:fixture.capacityRevisionId,session:actualSession,body,key:randomUUID(),method:action==='read'?'GET':'POST',path:`/organizations/${org}/layouts/${fixture.capacityRevisionId}/capacity`+(action==='read'?'':'/'+(action==='confirm'?'confirm':'review')),operation:'venue.capacity.confirm',status:200};
  }catch(error){await runtime.query('ROLLBACK');throw error;}
 }
 function invoke(client,p){
  const args=[org,actor,p.session,p.revision];
  if(p.action==='read')return client.query('SELECT eogp.read_venue_capacity($1,$2,$3,$4) value',args);
  if(p.action==='review')return client.query('SELECT eogp.review_venue_capacity($1,$2,$3,$4,$5,$6::jsonb) value',[...args,p.body.expectedConfirmationId,JSON.stringify(p.body.document)]);
  return client.query('SELECT eogp.confirm_venue_capacity($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,true) value',[...args,p.body.commandId,p.body.expectedConfirmationId,p.body.reviewId,p.body.fingerprint,JSON.stringify(p.body.document)]);
 }
 async function blocked(pid,by=blockerPid){for(let n=0;n<500;n++){
  const rows=(await owner.query('SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND $1::integer=ANY(pg_blocking_pids(pid)) AND($2::integer IS NULL OR pid=$2)',[by,pid])).rows;
  if(rows.length){assert.equal(rows.length,1,'Ambiguous controlled native wait');return rows[0].pid;}await new Promise(resolve=>setTimeout(resolve,10));
 }throw Error('Native wait was not observed; no contention/expiry credit');}
 async function past(deadline){for(let n=0;n<500;n++){if((await owner.query('SELECT clock_timestamp()>$1::timestamptz passed',[deadline])).rows[0].passed)return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Database deadline did not pass');}
 async function limit(scope){
  const table=scope==='session'?'user_sessions':'user_role_grants';
  const prior=scope==='session'?(await owner.query('SELECT id,expires_at FROM eogp.user_sessions WHERE id=$1',[session])).rows[0]
   :(await owner.query('SELECT id,expires_at FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL',[org,actor,fixture.roleA])).rows[0];
  const deadline=(await owner.query(`UPDATE eogp.${table} SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1 RETURNING expires_at`,[prior.id])).rows[0].expires_at;
  return {deadline,restore:()=>owner.query(`UPDATE eogp.${table} SET expires_at=$2 WHERE id=$1`,[prior.id,prior.expires_at])};
 }
 async function cleanup(){
  if(triggerTable){await owner.query(`DROP TRIGGER ci_capacity_wait ON eogp.${triggerTable}`);triggerTable=null;}
  if(deferredCache){await owner.query('DROP TRIGGER ci_capacity_defer_cache ON eogp.idempotency_records');await owner.query('DROP FUNCTION eogp.ci_capacity_defer_cache()');deferredCache=false;}
  await owner.query('DROP FUNCTION IF EXISTS eogp.ci_capacity_wait()');
 }
 async function install(stage,p,fail=false,drift=false){
  const mutate=drift?(p.action==='review'?`UPDATE eogp.venue_capacity_reviews SET document_sha256=repeat('e',64) WHERE organization_id='${org}'::uuid AND revision_id='${p.revision}'::uuid AND session_id='${p.session}'::uuid;`:
   `INSERT INTO eogp.venue_capacity_confirmations(id,organization_id,venue_id,space_id,revision_id,capacity_version,previous_confirmation_id,source_content_sha256,capacity_document,capacity_sha256,confirmed_by_membership_id,reviewer_name_snapshot,confirmed_at,command_id,request_hash,receipt)
    SELECT gen_random_uuid(),organization_id,venue_id,space_id,revision_id,capacity_version+1,id,source_content_sha256,capacity_document,capacity_sha256,confirmed_by_membership_id,reviewer_name_snapshot,clock_timestamp(),gen_random_uuid(),repeat('e',64),receipt
    FROM eogp.venue_capacity_confirmations WHERE organization_id='${org}'::uuid AND revision_id='${p.revision}'::uuid ORDER BY capacity_version DESC LIMIT 1;`):'';
  await owner.query(`CREATE FUNCTION eogp.ci_capacity_wait() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $fixture$ BEGIN ${fail?"RAISE EXCEPTION 'synthetic capacity final effect refused' USING ERRCODE='23514';":`PERFORM pg_advisory_xact_lock(${sentinel}::bigint);${mutate}RETURN NEW;`} END; $fixture$`);
  await owner.query('REVOKE ALL ON FUNCTION eogp.ci_capacity_wait() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker');
  if(stage==='audit'){
   await owner.query(`CREATE TRIGGER ci_capacity_wait AFTER INSERT ON eogp.audit_events FOR EACH ROW WHEN(NEW.organization_id='${org}'::uuid AND NEW.aggregate_id='${p.revision}'::uuid AND NEW.action='venue.capacity.${p.action==='review'?'reviewed':'confirmed'}') EXECUTE FUNCTION eogp.ci_capacity_wait()`);triggerTable='audit_events';
  }else if(stage==='deferred'){
   const table=p.action==='review'?'venue_capacity_reviews':'venue_capacity_confirmations',condition=p.action==='review'?`NEW.session_id='${p.session}'::uuid`:`NEW.command_id='${p.body.commandId}'::uuid`;
   await owner.query(`CREATE CONSTRAINT TRIGGER ci_capacity_wait AFTER INSERT OR UPDATE ON eogp.${table} DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN(NEW.organization_id='${org}'::uuid AND ${condition}) EXECUTE FUNCTION eogp.ci_capacity_wait()`);triggerTable=table;
  }else{
   const condition=`NEW.organization_id='${org}'::uuid AND NEW.operation_id='${p.operation}' AND NEW.response_status=200`;
   if(stage==='cache_deferred'){
    await owner.query(`CREATE CONSTRAINT TRIGGER ci_capacity_wait AFTER UPDATE ON eogp.idempotency_records DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN(${condition}) EXECUTE FUNCTION eogp.ci_capacity_wait()`);triggerTable='idempotency_records';
    await owner.query('CREATE FUNCTION eogp.ci_capacity_defer_cache() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $fixture$ BEGIN SET CONSTRAINTS eogp.ci_capacity_wait DEFERRED;RETURN NEW;END; $fixture$');
    await owner.query('REVOKE ALL ON FUNCTION eogp.ci_capacity_defer_cache() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker');
    await owner.query(`CREATE TRIGGER ci_capacity_defer_cache BEFORE UPDATE ON eogp.idempotency_records FOR EACH ROW WHEN(${condition}) EXECUTE FUNCTION eogp.ci_capacity_defer_cache()`);deferredCache=true;
   }else{await owner.query(`CREATE TRIGGER ci_capacity_wait AFTER UPDATE ON eogp.idempotency_records FOR EACH ROW WHEN(${condition}) EXECUTE FUNCTION eogp.ci_capacity_wait()`);triggerTable='idempotency_records';}
  }
 }
 const cases=[];
 for(const action of ['review','confirm','read'])for(const scope of ['session','grant'])cases.push([action,'row',scope]);
 for(const action of ['review','confirm'])for(const stage of ['audit','deferred'])for(const scope of ['session','grant'])cases.push([action,stage,scope]);
 for(const action of ['confirm','recover'])for(const stage of ['cache','cache_deferred'])for(const scope of ['session','grant'])cases.push([action,stage,scope]);
 try{
  for(const [action,stage,scope] of cases){
   const p=await prepare(action),control=await limit(scope),before=await snapshot();
   try{
    if(stage!=='row')await install(stage,p);await blocker.query('BEGIN');
    if(stage==='row')await blocker.query('SELECT id FROM eogp.venue_space_revisions WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,p.revision]);else await blocker.query('SELECT pg_advisory_xact_lock($1::bigint)',[sentinel]);
    const http=stage.startsWith('cache');let pending;
    if(http)pending=signed.request(p.path,p.method,p.body,p.key).then(result=>({result}),error=>({error}));
    else{await begin();pending=invoke(runtime,p).then(result=>({result}),error=>({error}));}
    await blocked(http?null:runtimePid);await past(control.deadline);await blocker.query('COMMIT');const outcome=await pending;
    if(http){assert.equal(outcome.result?.status,403,JSON.stringify(outcome));assert.ok(!outcome.result.body.data);}
    else{assert.equal(outcome.error?.code,'42501',`${action}/${stage}/${scope} did not refuse after the observed wait`);await runtime.query('ROLLBACK');}
    assert.deepEqual(await snapshot(),before,`${action}/${stage}/${scope} left partial capacity, source, booking, event, receipt, audit, outbox or cache effects`);
    console.log(`PASS observed capacity ${action}/${stage}/${scope} expiry and complete scoped business rollback`);
   }finally{await blocker.query('ROLLBACK');await runtime.query('ROLLBACK');await control.restore();if(triggerTable||deferredCache)await cleanup();}
  }
  for(const sameCommand of [false,true]){
   const p=await prepare('confirm'),q=sameCommand?{...p,session:secondSession}:await prepare('confirm',secondSession),before=await snapshot();
   await blocker.query('BEGIN');await blocker.query('SELECT id FROM eogp.venue_space_revisions WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,p.revision]);
   await begin(runtime);await begin(second);
   const finish=async(client,p)=>{try{const value=await invoke(client,p);await client.query('COMMIT');return {value};}catch(error){await client.query('ROLLBACK');return {error};}};
   const first=finish(runtime,p);await blocked(runtimePid);const next=finish(second,q);await blocked(secondPid,runtimePid);await blocker.query('COMMIT');
   const outcomes=await Promise.all([first,next]),after=await snapshot();
   assert.equal(after.venue_capacity_confirmations.length,before.venue_capacity_confirmations.length+1);assert.equal(after.audit_events.length,before.audit_events.length+1);assert.equal(after.outbox_events.length,before.outbox_events.length+1);
   if(sameCommand){assert.equal(outcomes.filter(o=>o.value).length,2);assert.deepEqual(outcomes[0].value.rows[0].value.receipt,outcomes[1].value.rows[0].value.receipt);assert.equal(outcomes[0].value.rows[0].value.createdNow,true);assert.equal(outcomes[1].value.rows[0].value.createdNow,false);}
   else{assert.equal(outcomes.filter(o=>o.value).length,1);assert.equal(outcomes.find(o=>o.error)?.error.code,'P2661');}
   console.log(`PASS observed competing capacity ${sameCommand?'same-command recovery':'distinct-command CAS'} writers and exactly one confirmation effect`);
  }
  for(const table of ['venue_spaces','venues']){
   const p=await prepare('confirm'),id=table==='venues'?fixture.readableVenueId:fixture.readableSpaceId;await blocker.query('BEGIN');await blocker.query(`SELECT id FROM eogp.${table} WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[org,id]);
   await begin();const pending=invoke(runtime,p).then(result=>({result}),error=>({error}));await blocked(runtimePid);
   await blocker.query(`UPDATE eogp.${table} SET status='inactive' WHERE organization_id=$1 AND id=$2`,[org,id]);const expected=await snapshot(blocker);await blocker.query('COMMIT');
   try{const outcome=await pending;assert.equal(outcome.error?.code,'55000');await runtime.query('ROLLBACK');assert.deepEqual(await snapshot(),expected,'Confirmation overwrote current retired source state');}
   finally{await runtime.query('ROLLBACK');await owner.query(`UPDATE eogp.${table} SET status='active' WHERE organization_id=$1 AND id=$2`,[org,id]);}
   console.log(`PASS observed capacity ${table} retirement rejects new approval without overwriting current facts`);
  }
  for(const action of ['review','confirm']){
   const p=await prepare(action),before=await snapshot(),stage=action==='review'?'audit':'cache';await install(stage,p,false,true);await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock($1::bigint)',[sentinel]);
   try{
    let pending;if(action==='confirm')pending=signed.request(p.path,p.method,p.body,p.key).then(result=>({result}),error=>({error}));else{await begin();pending=invoke(runtime,p).then(result=>({result}),error=>({error}));}
    await blocked(action==='confirm'?null:runtimePid);await blocker.query('COMMIT');const outcome=await pending;
    if(action==='confirm'){assert.equal(outcome.result?.status,409,JSON.stringify(outcome));assert.equal(outcome.result.body.code,'VENUE_CAPACITY_CHANGED');}else{assert.equal(outcome.error?.code,'P2661');await runtime.query('ROLLBACK');}
    assert.deepEqual(await snapshot(),before,'Final capacity drift left effects');
   }finally{await blocker.query('ROLLBACK');await runtime.query('ROLLBACK');await cleanup();}
   console.log(`PASS observed capacity ${action==='review'?'review metadata':'post-cache current-head'} drift refuses stale success and rolls back effects`);
  }
  for(const [action,stage] of [['review','audit'],['review','deferred'],['confirm','audit'],['confirm','deferred'],['confirm','cache'],['confirm','cache_deferred']]){
   const p=await prepare(action),before=await snapshot();await install(stage,p,true);
   try{
    if(stage.startsWith('cache')){const outcome=await signed.request(p.path,p.method,p.body,p.key);assert.equal(outcome.status,422);assert.equal(outcome.body.code,'DOMAIN_VALIDATION_FAILED');}
    else{await begin();const outcome=await invoke(runtime,p).then(result=>({result}),error=>({error}));assert.equal(outcome.error?.code,'23514');await runtime.query('ROLLBACK');}
    assert.deepEqual(await snapshot(),before,'Forced capacity '+stage+' failure left partial effects');
   }finally{await runtime.query('ROLLBACK');await cleanup();}
   console.log(`PASS forced capacity ${action}/${stage} final failure and complete scoped rollback`);
  }
 }finally{
  await Promise.allSettled([runtime.query('ROLLBACK'),second.query('ROLLBACK'),blocker.query('ROLLBACK')]);if(triggerTable||deferredCache)await cleanup();
  await Promise.allSettled([runtime.end(),second.end(),blocker.end()]);
 }
}
