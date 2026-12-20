import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';

export async function runEventSetupContention({base,fixture,owner,env}) {
 const runtime=new pg.Client({connectionString:env.RUNTIME_URL,query_timeout:15000});
 const blocker=new pg.Client({connectionString:env.ADMIN_URL,query_timeout:15000});
 await runtime.connect();await blocker.connect();
 const sentinel=826400081,org=fixture.org,actor=fixture.actorA;
 assert.match(org,/^[0-9a-f-]{36}$/);
 const tables=['event_setup_drafts','events','event_schedule_revisions','event_capability_sets','event_capability_revisions',
  'event_capability_overrides','event_sessions','event_participations','audit_events','outbox_events','idempotency_records'];
 let triggerTable=null,deferredCache=false;
 async function snapshot(){const result={};for(const table of tables)result[table]=(await owner.query(
  `SELECT coalesce(jsonb_agg(to_jsonb(snapshot_row) ORDER BY to_jsonb(snapshot_row)::text),'[]'::jsonb) value FROM eogp.${table} snapshot_row WHERE organization_id=$1`,[org])).rows[0].value;return result;}
 async function login(){
  const response=await fetch(base+'/auth/session',{method:'POST',headers:{origin:fixture.origin,'content-type':'application/json'},body:JSON.stringify({email:fixture.emailA,password:'CI-only-password-2026',organizationId:org})});
  assert.equal(response.status,200);const csrf=(await response.json()).data.csrfToken,cookie=response.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
  const session=(await owner.query('SELECT id FROM eogp.user_sessions WHERE organization_id=$1 AND user_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1',[org,fixture.userA])).rows[0].id;
  return {session,apply:async(draft,body)=>{const r=await fetch(base+`/organizations/${org}/event-setup/drafts/${draft}/apply`,{
   method:'POST',headers:{origin:fixture.origin,cookie,'content-type':'application/json','x-csrf-token':csrf,'idempotency-key':randomUUID()},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}};
 }
 const signed=await login(),session=signed.session;
 const runtimePid=(await runtime.query('SELECT pg_backend_pid() pid')).rows[0].pid,blockerPid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
 async function begin(){await runtime.query('BEGIN');await runtime.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);}
 async function prepare(label){const draft=randomUUID();await begin();try{
  const input={title:'Synthetic contention '+label,eventCode:'',timezoneName:'Europe/Sarajevo',startsAtLocal:'2031-10-26T02:30',endsAtLocal:'2031-10-26T02:45',
   startsAt:'2031-10-26T00:30:00.000Z',endsAt:'2031-10-26T01:45:00.000Z',guestRegistryEnabled:true};
  await runtime.query('SELECT eogp.save_event_setup($1,$2,$3,$4,0,$5::jsonb,\'quick\',\'review\')',[org,actor,session,draft,JSON.stringify(input)]);
  const reviewed=(await runtime.query('SELECT eogp.review_event_setup($1,$2,$3,$4,1) result',[org,actor,session,draft])).rows[0].result;
  await runtime.query('COMMIT');return {draft,body:{expectedRevision:1,reviewId:reviewed.reviewId,reviewFingerprint:reviewed.reviewFingerprint,confirmed:true}};
 }catch(error){await runtime.query('ROLLBACK');throw error;}}
 async function limit(scope,draft){
  if(scope==='session'){
   const prior=(await owner.query('SELECT expires_at FROM eogp.user_sessions WHERE id=$1',[session])).rows[0].expires_at;
   const deadline=(await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1 RETURNING expires_at",[session])).rows[0].expires_at;
   return {deadline,restore:()=>owner.query('UPDATE eogp.user_sessions SET expires_at=$2 WHERE id=$1',[session,prior])};
  }
  if(scope==='grant'){
   const prior=(await owner.query('SELECT id,expires_at FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL',[org,actor,fixture.roleA])).rows[0];
   const deadline=(await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1 RETURNING expires_at",[prior.id])).rows[0].expires_at;
   return {deadline,restore:()=>owner.query('UPDATE eogp.user_role_grants SET expires_at=$2 WHERE id=$1',[prior.id,prior.expires_at])};
  }
  const prior=(await owner.query('SELECT saved_at,expires_at FROM eogp.event_setup_drafts WHERE organization_id=$1 AND id=$2',[org,draft])).rows[0];
  const deadline=(await owner.query("UPDATE eogp.event_setup_drafts SET saved_at=clock_timestamp()-interval '720 hours',expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND id=$2 RETURNING expires_at",[org,draft])).rows[0].expires_at;
  return {deadline,restore:()=>owner.query('UPDATE eogp.event_setup_drafts SET saved_at=$3,expires_at=$4 WHERE organization_id=$1 AND id=$2',[org,draft,prior.saved_at,prior.expires_at])};
 }
 async function blocked(pid){for(let n=0;n<500;n++){
  const rows=(await owner.query('SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND $1::integer=ANY(pg_blocking_pids(pid)) AND($2::integer IS NULL OR pid=$2)',[blockerPid,pid])).rows;
  if(rows.length){assert.equal(rows.length,1,'ambiguous controlled setup wait');return rows[0].pid;}await new Promise(resolve=>setTimeout(resolve,10));
 }throw Error('Expected setup wait was not observed; no expiry credit');}
 async function past(deadline){for(let n=0;n<500;n++){
  if((await owner.query('SELECT clock_timestamp()>$1::timestamptz passed',[deadline])).rows[0].passed)return;await new Promise(resolve=>setTimeout(resolve,10));
 }throw Error('Database deadline did not pass');}
 async function dropTrigger(){
  if(triggerTable){await owner.query(`DROP TRIGGER ci_event_setup_wait ON eogp.${triggerTable}`);triggerTable=null;}
  if(deferredCache){await owner.query('DROP TRIGGER ci_event_setup_defer_cache ON eogp.idempotency_records');await owner.query('DROP FUNCTION eogp.ci_event_setup_defer_cache()');deferredCache=false;}
  await owner.query('DROP FUNCTION IF EXISTS eogp.ci_event_setup_wait()');
 }
 async function install(stage){
  await owner.query(`CREATE FUNCTION eogp.ci_event_setup_wait() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $fixture$ BEGIN PERFORM pg_advisory_xact_lock(${sentinel}::bigint);RETURN NEW;END; $fixture$`);
  if(stage==='audit'){
   await owner.query(`CREATE TRIGGER ci_event_setup_wait AFTER INSERT ON eogp.audit_events FOR EACH ROW WHEN(NEW.organization_id='${org}'::uuid AND NEW.action='event.setup_applied.v1') EXECUTE FUNCTION eogp.ci_event_setup_wait()`);triggerTable='audit_events';
  }else if(stage==='deferred'){
   await owner.query(`CREATE CONSTRAINT TRIGGER ci_event_setup_wait AFTER UPDATE ON eogp.event_setup_drafts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN(NEW.organization_id='${org}'::uuid AND NEW.state='applied') EXECUTE FUNCTION eogp.ci_event_setup_wait()`);triggerTable='event_setup_drafts';
  }else{
   const condition=`NEW.organization_id='${org}'::uuid AND NEW.operation_id='event.setup.apply' AND NEW.response_status=201`;
   if(stage==='cache_deferred'){
    await owner.query(`CREATE CONSTRAINT TRIGGER ci_event_setup_wait AFTER UPDATE ON eogp.idempotency_records DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN(${condition}) EXECUTE FUNCTION eogp.ci_event_setup_wait()`);triggerTable='idempotency_records';
    await owner.query('CREATE FUNCTION eogp.ci_event_setup_defer_cache() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $fixture$ BEGIN SET CONSTRAINTS eogp.ci_event_setup_wait DEFERRED;RETURN NEW;END; $fixture$');
    await owner.query(`CREATE TRIGGER ci_event_setup_defer_cache BEFORE UPDATE ON eogp.idempotency_records FOR EACH ROW WHEN(${condition}) EXECUTE FUNCTION eogp.ci_event_setup_defer_cache()`);deferredCache=true;
   }else{await owner.query(`CREATE TRIGGER ci_event_setup_wait AFTER UPDATE ON eogp.idempotency_records FOR EACH ROW WHEN(${condition}) EXECUTE FUNCTION eogp.ci_event_setup_wait()`);triggerTable='idempotency_records';}
  }
 }
 const cases=[['row','session'],['row','grant'],['row','draft'],['resume','session'],['resume','draft'],['audit','session'],['audit','draft'],['deferred','grant'],['cache','session'],['cache','draft'],['cache_deferred','session'],['cache_deferred','draft']];
 try{
  for(const [stage,scope] of cases){
   const prepared=await prepare(stage+' '+scope),control=await limit(scope,prepared.draft),before=await snapshot();let pending;
   try{
    if(!['row','resume'].includes(stage))await install(stage);
    await blocker.query('BEGIN');
    if(['row','resume'].includes(stage))await blocker.query('SELECT id FROM eogp.event_setup_drafts WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,prepared.draft]);
    else await blocker.query('SELECT pg_advisory_xact_lock($1::bigint)',[sentinel]);
    const api=stage.startsWith('cache');
    if(api)pending=signed.apply(prepared.draft,prepared.body).then(result=>({result}),error=>({error}));
    else{
     await begin();pending=(stage==='resume'
      ?runtime.query('SELECT eogp.read_event_setup($1,$2,$3,$4) result',[org,actor,session,prepared.draft])
      :runtime.query('SELECT eogp.apply_event_setup($1,$2,$3,$4,1,$5,$6,true) result',[org,actor,session,prepared.draft,prepared.body.reviewId,prepared.body.reviewFingerprint]))
      .then(result=>({result}),error=>({error}));
    }
    await blocked(api?null:runtimePid);await past(control.deadline);await blocker.query('COMMIT');const outcome=await pending;
    if(api){assert.equal(outcome.result?.status,scope==='draft'?410:403,JSON.stringify(outcome));assert.ok(!JSON.stringify(outcome.result.body).includes('Synthetic contention'));}
    else{assert.equal(outcome.error?.code,scope==='draft'?'P2641':'42501',`${stage}/${scope} must refuse after its observed wait`);await runtime.query('ROLLBACK');}
    assert.deepEqual(await snapshot(),before,`${stage}/${scope} left partial event, setup, audit, outbox or command-cache effects`);
    console.log(`PASS observed setup ${stage}/${scope} deadline and complete scoped rollback`);
   }finally{
    await blocker.query('ROLLBACK');await runtime.query('ROLLBACK');await control.restore();if(triggerTable||deferredCache)await dropTrigger();
   }
  }
 }finally{await Promise.allSettled([runtime.query('ROLLBACK'),blocker.query('ROLLBACK')]);if(triggerTable||deferredCache)await dropTrigger();await Promise.allSettled([runtime.end(),blocker.end()]);}
}
