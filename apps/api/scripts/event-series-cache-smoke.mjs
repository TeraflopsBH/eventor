import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {eventSeriesFixture,eventSeriesEffects} from './event-series-fixture.mjs';
export async function verifyEventSeriesCache(owner,env,{baseUrl,origin}){
 const f=await eventSeriesFixture(owner),actor=f.actors.preparer,root=`/organizations/${f.org}/event-series`;
 const login=await fetch(baseUrl+'/auth/session',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:actor.email,password:f.password,organizationId:f.org})});
 assert.equal(login.status,200);const cookie=login.headers.getSetCookie().map(value=>value.split(';')[0]).join('; '),csrf=(await login.json()).data.csrfToken;
 const session=(await owner.query('SELECT id FROM eogp.user_sessions WHERE organization_id=$1 AND membership_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1',[f.org,actor.member])).rows[0].id;assert.notEqual(session,actor.session);
 const blocker=new pg.Client({connectionString:env.ADMIN_URL});await blocker.connect();const blockerPid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
 const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
 const wait=async(test,message)=>{const deadline=Date.now()+10000;while(Date.now()<deadline){if(await test())return;await new Promise(resolve=>setTimeout(resolve,15));}throw Error(message);};
 const effects=()=>eventSeriesEffects(owner,f);
 async function send(id,suffix,body){const response=await fetch(baseUrl+root+'/'+id+'/'+suffix,{method:'POST',headers:{origin,cookie,'content-type':'application/json','x-csrf-token':csrf,'idempotency-key':randomUUID()},body:JSON.stringify(body)});return{status:response.status,body:await response.json()};}
 async function prepare(id){const result=await send(id,'preview',{configuration:f.configuration(),choices:f.choices});assert.equal(result.status,200,JSON.stringify(result));return f.input(result.body.data);}
 let activeHook=null;
 async function install(command,tag,deferred,mutation=''){
  const name='ci_series_cache_'+randomUUID().replaceAll('-',''),arm=name+'_arm';activeHook={name,arm,deferred};
  const condition=`NEW.organization_id=${quote(f.org)}::uuid AND NEW.operation_id='event.series.apply' AND NEW.response_status=200 AND NEW.response_body->'data'->>'commandId'=${quote(command)}`;
  const complete=`IF NOT EXISTS(SELECT 1 FROM eogp.event_series_applications WHERE organization_id=NEW.organization_id AND command_id=${quote(command)}::uuid AND staff_session_id=${quote(session)}::uuid AND receipt=NEW.response_body->'data' AND jsonb_array_length(children)=2) OR NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=NEW.organization_id AND topic='event.series.applied.v1' AND payload=NEW.response_body->'data') THEN RAISE EXCEPTION 'synthetic complete canonical series200 cache effects absent';END IF;`;
  const body=mutation||`PERFORM set_config('application_name',${quote(tag)},true);PERFORM pg_advisory_xact_lock(hashtextextended(${quote(tag)},0));`;
  await owner.query(`CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $probe$ DECLARE chosen uuid;prepared jsonb;config jsonb;BEGIN IF ${condition} THEN ${complete}${body} END IF;RETURN NEW;END;$probe$`);
  await owner.query(`REVOKE ALL ON FUNCTION public.${name}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
  await owner.query(`CREATE ${deferred?'CONSTRAINT ':''}TRIGGER ${name} AFTER UPDATE ON eogp.idempotency_records ${deferred?'DEFERRABLE INITIALLY DEFERRED ':''}FOR EACH ROW EXECUTE FUNCTION public.${name}()`);
  if(deferred){
   await owner.query(`CREATE FUNCTION public.${arm}() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $probe$ BEGIN IF ${condition} THEN SET CONSTRAINTS ${name} DEFERRED;END IF;RETURN NEW;END;$probe$`);
   await owner.query(`REVOKE ALL ON FUNCTION public.${arm}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
   await owner.query(`CREATE TRIGGER ${arm} BEFORE UPDATE ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION public.${arm}()`);
  }
 }
 async function remove(){if(!activeHook)return;const{name,arm,deferred}=activeHook;if(deferred){await owner.query(`DROP TRIGGER IF EXISTS ${arm} ON eogp.idempotency_records`);await owner.query(`DROP FUNCTION IF EXISTS public.${arm}()`);}await owner.query(`DROP TRIGGER IF EXISTS ${name} ON eogp.idempotency_records`);await owner.query(`DROP FUNCTION IF EXISTS public.${name}()`);activeHook=null;}
 const grant=(await owner.query("SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND scope_kind='organization' AND revoked_at IS NULL",[f.org,actor.member,actor.role])).rows;assert.equal(grant.length,1);
 async function expiry(table,target,deferred){
  const id=randomUUID(),input=await prepare(id),command=randomUUID(),tag='ci-series-cache-'+command;
  const original=(await owner.query(`SELECT expires_at::text expiry FROM eogp.${table} WHERE id=$1`,[target])).rows[0].expiry;
  await install(command,tag,deferred);let pending;
  try{
   await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[tag]);
   await owner.query(`UPDATE eogp.${table} SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1`,[target]);const before=await effects();
   pending=send(id,'commands',{commandId:command,input});
   await wait(async()=>(await owner.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND application_name=$1 AND wait_event_type='Lock' AND $2=ANY(pg_blocking_pids(pid))) seen",[tag,blockerPid])).rows[0].seen,'Actual complete series200-cache wait absent');
   await wait(async()=>(await owner.query(`SELECT expires_at<=clock_timestamp() expired FROM eogp.${table} WHERE id=$1`,[target])).rows[0].expired,'Natural stored series authority did not expire');
   await blocker.query('ROLLBACK');const result=await pending;assert.equal(result.status,403,JSON.stringify({table,deferred,result}));assert.deepEqual(await effects(),before,'Expired series200-cache persisted child/wrapper/cache effects');
  }finally{await blocker.query('ROLLBACK');if(pending)await pending;await remove();await owner.query(`UPDATE eogp.${table} SET expires_at=$2::timestamptz WHERE id=$1`,[target,original]);}
  assert.equal((await send(id,'commands',{commandId:command,input})).status,200,'Unchanged reviewed creation must work after authority restoration');
 }
 async function source(kind,deferred){
  const id=randomUUID(),input=await prepare(id),command=randomUUID();let mutation;
  const chosen="(NEW.response_body#>>'{data,created,0,receipt,eventId}')::uuid";
  if(kind==='event')mutation=`PERFORM eogp.update_organizer_event_details(${quote(f.org)}::uuid,${chosen},${quote(actor.member)}::uuid,1,'Synthetic valid nested new event correction',NULL);IF NOT EXISTS(SELECT 1 FROM eogp.events WHERE organization_id=${quote(f.org)}::uuid AND id=${chosen} AND details_revision=2) THEN RAISE EXCEPTION 'synthetic canonical edit absent';END IF;`;
  else if(kind==='capability')mutation=`PERFORM eogp.enable_event_guest_registry(${quote(f.org)}::uuid,${chosen},${quote(actor.member)}::uuid);IF NOT EXISTS(SELECT 1 FROM eogp.event_capability_overrides WHERE organization_id=${quote(f.org)}::uuid AND event_id=${chosen} AND capability_code='guest_registry' AND enabled) THEN RAISE EXCEPTION 'synthetic canonical guest activation absent';END IF;`;
  else{
   const remaining=[{ordinal:3,startsAt:'2027-11-07T01:30:00Z'}];
   mutation=`config:=${quote(JSON.stringify(input.configuration))}::jsonb;prepared:=eogp.preview_event_series(${quote(f.org)}::uuid,${quote(actor.member)}::uuid,${quote(session)}::uuid,${quote(id)}::uuid,config,${quote(JSON.stringify(remaining))}::jsonb);PERFORM eogp.execute_event_series(${quote(f.org)}::uuid,${quote(actor.member)}::uuid,${quote(session)}::uuid,${quote(id)}::uuid,${quote(randomUUID())}::uuid,jsonb_build_object('configuration',config,'choices',${quote(JSON.stringify(remaining))}::jsonb,'expectedVersion',prepared->'expectedVersion','sourceFingerprint',prepared->'sourceFingerprint','reviewFingerprint',prepared->'reviewFingerprint','reviewed',true,'acknowledgedIndependentDrafts',true,'reason','Synthetic valid nested remaining occurrence'));IF NOT EXISTS(SELECT 1 FROM eogp.event_series_applications WHERE organization_id=${quote(f.org)}::uuid AND series_id=${quote(id)}::uuid AND version=2) THEN RAISE EXCEPTION 'synthetic later valid series head absent';END IF;`;
  }
  await install(command,'unused',deferred,mutation);const before=await effects();
  try{const result=await send(id,'commands',{commandId:command,input});assert.equal(result.status,409,JSON.stringify({kind,deferred,result}));assert.equal(result.body.code,'EVENT_SERIES_CHANGED',JSON.stringify({kind,deferred,result}));assert.deepEqual(await effects(),before,'Nested valid canonical change escaped complete series rollback');}
  finally{await remove();}
  assert.equal((await send(id,'commands',{commandId:command,input})).status,200,'Original preparation lost after nested-change rollback');
 }
 try{
  for(const deferred of [false,true]){
   await expiry('user_sessions',session,deferred);await expiry('user_role_grants',grant[0].id,deferred);
   for(const kind of ['event','capability','head'])await source(kind,deferred);
  }
  console.log('PASS observed actual-session complete/deferred200-series-cache waits: natural session/org-creation grant expiry, valid new-event edit/guest activation/later series application, full canonical children/wrapper/audit/outbox/cache rollback and successful unchanged preparation afterward');
 }finally{await blocker.query('ROLLBACK');await remove();await blocker.end();}
}
