import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';

export async function runVenueLayoutContention({base,fixture,owner,env}){
 assert.equal(fixture.kind,'eventor-native-layout-owned-v1');
 assert.match((await owner.query('SELECT current_database() name')).rows[0].name,/^eventor_venue_layout_[a-f0-9]{16}$/,'Only an owned native-layout database may host controlled fixtures');
 const runtime=new pg.Client({connectionString:env.RUNTIME_URL,query_timeout:15000}),second=new pg.Client({connectionString:env.RUNTIME_URL,query_timeout:15000}),blocker=new pg.Client({connectionString:env.ADMIN_URL,query_timeout:15000});
 await runtime.connect();await second.connect();await blocker.connect();
 const org=fixture.org,actor=fixture.actorA,sentinel=826500082;assert.match(org,/^[0-9a-f-]{36}$/);
 const tables=['venues','venue_buildings','venue_levels','venue_spaces','venue_space_revisions','floor_plan_assets','spatial_layers','spatial_objects','venue_layout_edits','venue_editor_command_receipts',
  'events','event_schedule_revisions','event_capability_sets','event_capability_revisions','event_capability_overrides','event_sessions','event_session_spaces',
  'event_venue_snapshots','event_venue_snapshot_layers','event_venue_snapshot_objects','event_venue_snapshot_resources','event_participations','audit_events','outbox_events','idempotency_records'];
 async function snapshot(client=owner){const result={};for(const table of tables)result[table]=(await client.query(`SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text),'[]'::jsonb) value FROM eogp.${table} x WHERE organization_id=$1`,[org])).rows[0].value;return result;}
 async function login(){
  const response=await fetch(base+'/auth/session',{method:'POST',headers:{origin:fixture.origin,'content-type':'application/json'},body:JSON.stringify({email:fixture.emailA,password:'CI-only-password-2026',organizationId:org})});assert.equal(response.status,200);
  const csrf=(await response.json()).data.csrfToken,cookie=response.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
  const session=(await owner.query('SELECT id FROM eogp.user_sessions WHERE organization_id=$1 AND user_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1',[org,fixture.userA])).rows[0].id;
  return {session,request:async(path,method,body,key)=>{const r=await fetch(base+path,{method,headers:{origin:fixture.origin,cookie,'content-type':'application/json','x-csrf-token':csrf,'idempotency-key':key},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}};
 }
 const signed=await login(),session=signed.session;
 const runtimePid=(await runtime.query('SELECT pg_backend_pid() pid')).rows[0].pid,secondPid=(await second.query('SELECT pg_backend_pid() pid')).rows[0].pid,blockerPid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
 let triggerTable=null,deferredCache=false;
 async function begin(client=runtime){await client.query('BEGIN');await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);}
 async function prepare(action){
  const commandId=randomUUID(),key=randomUUID();
  if(action==='create')return {action,body:{commandId,name:'Synthetic contested venue '+commandId.slice(0,8),timezoneName:'UTC'},key,path:`/organizations/${org}/venues`,method:'POST',operation:'venue.create',status:201,sqlOperation:'venue.create'};
  await begin();try{
   const source=(await runtime.query('SELECT eogp.read_editor_layout($1,$2,$3,$4) value',[org,actor,session,fixture.readableRevisionId])).rows[0].value;
   const started=(await runtime.query('SELECT eogp.start_editor_layout($1,$2,$3,$4,$5,$6,$7) value',[org,actor,session,randomUUID(),fixture.readableSpaceId,source.revisionId,source.version])).rows[0].value;
   const doc=structuredClone(source.document);doc.objects[0].label='Synthetic contended '+action;
   let version=1,review;
   if(action==='publish'){
    await runtime.query('SELECT eogp.save_editor_layout($1,$2,$3,$4,$5,1,$6::jsonb)',[org,actor,session,randomUUID(),started.revisionId,JSON.stringify(doc)]);version=2;
    review=(await runtime.query('SELECT eogp.review_editor_layout($1,$2,$3,$4,$5) value',[org,actor,session,started.revisionId,version])).rows[0].value;
   }
   await runtime.query('COMMIT');
   const body=action==='publish'?{commandId,expectedVersion:version,reviewId:review.reviewId,fingerprint:review.fingerprint,confirmed:true}:{commandId,expectedVersion:version,document:doc};
   return {action,revision:started.revisionId,body,key,method:action==='save'?'PUT':'POST',path:`/organizations/${org}/layouts/${started.revisionId}`+(action==='publish'?'/publish':''),operation:'venue.layout.'+action,status:200,sqlOperation:'layout.'+action};
  }catch(error){await runtime.query('ROLLBACK');throw error;}
 }
 function invoke(client,p){
  if(p.action==='read')return client.query('SELECT eogp.read_editor_layout($1,$2,$3,$4) value',[org,actor,session,p.revision]);
  if(p.action==='create')return client.query('SELECT eogp.create_editor_venue($1,$2,$3,$4,$5,$6) value',[org,actor,session,p.body.commandId,p.body.name,p.body.timezoneName]);
  if(p.action==='save')return client.query('SELECT eogp.save_editor_layout($1,$2,$3,$4,$5,$6,$7::jsonb) value',[org,actor,session,p.body.commandId,p.revision,p.body.expectedVersion,JSON.stringify(p.body.document)]);
  return client.query('SELECT eogp.publish_editor_layout($1,$2,$3,$4,$5,$6,$7,$8,true) value',[org,actor,session,p.body.commandId,p.revision,p.body.expectedVersion,p.body.reviewId,p.body.fingerprint]);
 }
 async function blocked(pid,by=blockerPid){for(let n=0;n<500;n++){
  const rows=(await owner.query('SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND $1::integer=ANY(pg_blocking_pids(pid)) AND($2::integer IS NULL OR pid=$2)',[by,pid])).rows;
  if(rows.length){assert.equal(rows.length,1,'Ambiguous controlled native wait');return rows[0].pid;}await new Promise(resolve=>setTimeout(resolve,10));
 }throw Error('Native wait was not observed; no contention/expiry credit');}
 // Observe the actual stored authority deadline; node-postgres Date values
 // truncate PostgreSQL microseconds and can release a wait before expiry.
 async function past(control){for(let n=0;n<500;n++){
  const row=(await owner.query(`SELECT expires_at::text deadline,clock_timestamp()::text observed,expires_at<=clock_timestamp() passed FROM eogp.${control.table} WHERE id=$1`,[control.id])).rows[0];
  assert.ok(row,'Controlled authority row disappeared');
  assert.equal(row.deadline,control.deadline,'Controlled authority deadline changed');
  if(row.passed)return row;
  await new Promise(resolve=>setTimeout(resolve,10));
 }throw Error('Stored database deadline did not pass');}

 async function limit(scope){
  const table=scope==='session'?'user_sessions':'user_role_grants';
  const prior=scope==='session'?(await owner.query('SELECT id,expires_at::text expires_at FROM eogp.user_sessions WHERE id=$1',[session])).rows[0]
   :(await owner.query('SELECT id,expires_at::text expires_at FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL',[org,actor,fixture.roleA])).rows[0];
  const deadline=(await owner.query(`UPDATE eogp.${table} SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1 RETURNING expires_at::text deadline`,[prior.id])).rows[0].deadline;
  assert.equal(typeof deadline,'string','Keep exact PostgreSQL timestamp precision');
  return {table,id:prior.id,deadline,restore:()=>owner.query(`UPDATE eogp.${table} SET expires_at=$2 WHERE id=$1`,[prior.id,prior.expires_at])};
 }
 async function cleanup(){
  if(triggerTable){await owner.query(`DROP TRIGGER ci_native_wait ON eogp.${triggerTable}`);triggerTable=null;}
  if(deferredCache){await owner.query('DROP TRIGGER ci_native_defer_cache ON eogp.idempotency_records');await owner.query('DROP FUNCTION eogp.ci_native_defer_cache()');deferredCache=false;}
  await owner.query('DROP FUNCTION IF EXISTS eogp.ci_native_wait()');
 }
 async function install(stage,p,fail=false){
  await owner.query(`CREATE FUNCTION eogp.ci_native_wait() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $fixture$ BEGIN ${fail?"RAISE EXCEPTION 'synthetic final effect refused' USING ERRCODE='23514';":`PERFORM pg_advisory_xact_lock(${sentinel}::bigint);RETURN NEW;`} END; $fixture$`);
  await owner.query('REVOKE ALL ON FUNCTION eogp.ci_native_wait() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker');
  if(stage==='audit'){
   await owner.query(`CREATE TRIGGER ci_native_wait AFTER INSERT ON eogp.audit_events FOR EACH ROW WHEN(NEW.organization_id='${org}'::uuid AND NEW.action='venue.editor.${p.sqlOperation}.v1') EXECUTE FUNCTION eogp.ci_native_wait()`);triggerTable='audit_events';
  }else if(stage==='deferred'){
   await owner.query(`CREATE CONSTRAINT TRIGGER ci_native_wait AFTER INSERT ON eogp.venue_editor_command_receipts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN(NEW.organization_id='${org}'::uuid AND NEW.operation='${p.sqlOperation}') EXECUTE FUNCTION eogp.ci_native_wait()`);triggerTable='venue_editor_command_receipts';
  }else{
   const condition=`NEW.organization_id='${org}'::uuid AND NEW.operation_id='${p.operation}' AND NEW.response_status=${p.status}`;
   if(stage==='cache_deferred'){
    await owner.query(`CREATE CONSTRAINT TRIGGER ci_native_wait AFTER UPDATE ON eogp.idempotency_records DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN(${condition}) EXECUTE FUNCTION eogp.ci_native_wait()`);triggerTable='idempotency_records';
    await owner.query('CREATE FUNCTION eogp.ci_native_defer_cache() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $fixture$ BEGIN SET CONSTRAINTS eogp.ci_native_wait DEFERRED;RETURN NEW;END; $fixture$');
    await owner.query('REVOKE ALL ON FUNCTION eogp.ci_native_defer_cache() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker');
    await owner.query(`CREATE TRIGGER ci_native_defer_cache BEFORE UPDATE ON eogp.idempotency_records FOR EACH ROW WHEN(${condition}) EXECUTE FUNCTION eogp.ci_native_defer_cache()`);deferredCache=true;
   }else{await owner.query(`CREATE TRIGGER ci_native_wait AFTER UPDATE ON eogp.idempotency_records FOR EACH ROW WHEN(${condition}) EXECUTE FUNCTION eogp.ci_native_wait()`);triggerTable='idempotency_records';}
  }
 }
 // A deterministic boundary demonstrates why a rounded Date is not expiry
 // evidence. Both simulated observation and exact deadline retain microseconds.
 const precision=(await owner.query("SELECT '2100-01-01 00:00:00.000999+00'::timestamptz rounded,'2100-01-01 00:00:00.000999+00'::timestamptz::text exact,'2100-01-01 00:00:00.000500+00'::timestamptz::text observed")).rows[0];
 const boundary=(await owner.query('SELECT $1::timestamptz>$2::timestamptz rounded_expired,$1::timestamptz>$3::timestamptz exact_expired',[precision.observed,precision.rounded,precision.exact])).rows[0];
 assert.equal(boundary.rounded_expired,true);assert.equal(boundary.exact_expired,false);
 console.log('PASS PostgreSQL microsecond boundary: rounded Date is not stored-expiry evidence');
 const cases=[['save','row','session'],['save','row','grant'],['publish','row','session'],['publish','row','grant'],['read','row','session'],['read','row','grant'],
  ['create','audit','session'],['create','cache_deferred','grant'],['save','audit','grant'],['publish','audit','session'],['save','deferred','session'],['publish','deferred','grant'],
  ['save','cache','session'],['publish','cache','grant'],['save','cache_deferred','grant'],['publish','cache_deferred','session']];
 try{
  for(const [action,stage,scope] of cases){
   const p=await prepare(action==='read'?'save':action);p.action=action;
   const control=await limit(scope),before=await snapshot();
   try{
    if(stage!=='row')await install(stage,p);await blocker.query('BEGIN');
    if(stage==='row')await blocker.query('SELECT id FROM eogp.venue_space_revisions WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,p.revision]);else await blocker.query('SELECT pg_advisory_xact_lock($1::bigint)',[sentinel]);
    const http=stage.startsWith('cache');let pending;
    if(http)pending=signed.request(p.path,p.method,p.body,p.key).then(result=>({result}),error=>({error}));
    else{await begin();pending=invoke(runtime,p).then(result=>({result}),error=>({error}));}
    await blocked(http?null:runtimePid);await past(control);await blocker.query('COMMIT');const outcome=await pending;
    if(http){assert.equal(outcome.result?.status,403,JSON.stringify(outcome));assert.ok(!JSON.stringify(outcome.result.body).includes('Synthetic contended'));}
    else{assert.equal(outcome.error?.code,'42501',`${action}/${stage}/${scope} did not refuse after the observed wait`);await runtime.query('ROLLBACK');}
    assert.deepEqual(await snapshot(),before,`${action}/${stage}/${scope} left partial native graph, metadata, receipt, audit, outbox or cache effects`);
    console.log(`PASS observed native ${action}/${stage}/${scope} expiry and complete scoped business rollback`);
   }finally{await blocker.query('ROLLBACK');await runtime.query('ROLLBACK');await control.restore();if(triggerTable||deferredCache)await cleanup();}
  }
  // Two eligible writers must actually wait, not merely run near each other.
  for(const action of ['save','publish']){
   const p=await prepare(action),q={...p,body:{...p.body,commandId:randomUUID()}};
   if(action==='save'){q.body.document=structuredClone(p.body.document);q.body.document.objects[0].label='Synthetic competing second save';}
   const before=await snapshot();await blocker.query('BEGIN');await blocker.query('SELECT id FROM eogp.venue_space_revisions WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,p.revision]);
   await begin(runtime);await begin(second);
   const finish=async(client,p)=>{try{const value=await invoke(client,p);await client.query('COMMIT');return {value};}catch(error){await client.query('ROLLBACK');return {error};}};
   const first=finish(runtime,p);await blocked(runtimePid);const next=finish(second,q);await blocked(secondPid,runtimePid);await blocker.query('COMMIT');
   const outcomes=await Promise.all([first,next]);assert.equal(outcomes.filter(o=>o.value).length,1);assert.equal(outcomes.find(o=>o.error)?.error.code,'P2651');
   const after=await snapshot();assert.equal(after.venue_editor_command_receipts.length,before.venue_editor_command_receipts.length+1);assert.equal(after.audit_events.length,before.audit_events.length+1);assert.equal(after.outbox_events.length,before.outbox_events.length+1);
   await begin();const current=(await runtime.query('SELECT eogp.read_editor_layout($1,$2,$3,$4) value',[org,actor,session,p.revision])).rows[0].value;await runtime.query('COMMIT');
   assert.equal(current.version,2);if(action==='save')assert.equal(current.document.objects[0].label,p.body.document.objects[0].label);else assert.ok(current.publishedAt);
   console.log(`PASS observed competing native ${action} writers, one effect and stale-loser refusal`);
  }
  for(const drift of ['state','graph','asset']){
   const p=await prepare('publish');await blocker.query('BEGIN');await blocker.query('SELECT id FROM eogp.venue_space_revisions WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,p.revision]);
   await begin();const pending=invoke(runtime,p).then(result=>({result}),error=>({error}));await blocked(runtimePid);
   if(drift==='state')await blocker.query("UPDATE eogp.venue_spaces SET status='inactive' WHERE organization_id=$1 AND id=$2",[org,fixture.readableSpaceId]);
   else if(drift==='graph')await blocker.query("UPDATE eogp.spatial_objects SET attributes=jsonb_set(attributes,'{label}','\"Synthetic separate graph edit\"') WHERE organization_id=$1 AND layer_id IN(SELECT id FROM eogp.spatial_layers WHERE organization_id=$1 AND venue_space_revision_id=$2)",[org,p.revision]);
   else await blocker.query("INSERT INTO eogp.floor_plan_assets(organization_id,venue_space_revision_id,storage_key,media_type,content_sha256,byte_length) VALUES($1,$2,'synthetic/unreviewed.svg','image/svg+xml',repeat('e',64),17)",[org,p.revision]);
   const expected=await snapshot(blocker);await blocker.query('COMMIT');const outcome=await pending;assert.equal(outcome.error?.code,drift==='state'?'55000':'P2653');await runtime.query('ROLLBACK');assert.deepEqual(await snapshot(),expected,'Publication overwrote later controlled '+drift+' facts');
   if(drift==='state')await owner.query("UPDATE eogp.venue_spaces SET status='active' WHERE organization_id=$1 AND id=$2",[org,fixture.readableSpaceId]);
   console.log(`PASS observed native ${drift} drift refuses publication and preserves current facts`);
  }
  for(const stage of ['audit','deferred']){
   const p=await prepare('publish'),before=await snapshot();await install(stage,p,true);
   try{await begin();const outcome=await invoke(runtime,p).then(result=>({result}),error=>({error}));assert.equal(outcome.error?.code,'23514');await runtime.query('ROLLBACK');assert.deepEqual(await snapshot(),before,'Forced '+stage+' failure left partial publication effects');}
   finally{await runtime.query('ROLLBACK');await cleanup();}
   console.log(`PASS forced native ${stage} final-effect failure and complete scoped rollback`);
  }
 }finally{
  await Promise.allSettled([runtime.query('ROLLBACK'),second.query('ROLLBACK'),blocker.query('ROLLBACK')]);if(triggerTable||deferredCache)await cleanup();
  await Promise.allSettled([runtime.end(),second.end(),blocker.end()]);
 }
}
