import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {stagedProductionApprovalFixture} from './staged-production-approval-fixture.mjs';
import {productionApprovalEffects} from './production-approval-fixture.mjs';

export async function verifyStagedProductionApprovalCache(owner,env,{baseUrl,origin,sessions,fixtureFactory=stagedProductionApprovalFixture}){
 const f=await fixtureFactory(owner);await f.configureStages();await f.prepare();const submitted=await f.submit();let requestId=submitted.id;
 await f.command('replacement',requestId,'decide',await f.decisionInput(requestId,1,0,'approve'));
 const clients={};
 for(const key of ['coordinator','replacement','performer']){
  const actor=f.actors[key],response=await fetch(baseUrl+'/auth/session',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:actor.email,password:f.password,organizationId:f.org})});assert.equal(response.status,200);
  clients[key]={cookie:response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; '),csrf:(await response.json()).data.csrfToken,session:sessions.get(actor.member)};
  assert.ok(clients[key].session&&clients[key].session!==actor.session,'Cache test did not use a real selected login session');
 }
 const blocker=new pg.Client({connectionString:env.ADMIN_URL});await blocker.connect();const blockerPid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
 const literal=value=>"'"+String(value).replaceAll("'","''")+"'";
 const effect=()=>productionApprovalEffects(owner,f.org);
 const taskGrant=(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,f.actors.coordinator.member,f.actors.coordinator.role])).rows[0].id;
 async function waitFor(test,message){const end=Date.now()+8000;while(Date.now()<end){if(await test())return;await new Promise(resolve=>setTimeout(resolve,15));}throw Error(message);}
 async function send(action,key,input,command=randomUUID()){
  const client=clients[key],response=await fetch(baseUrl+`/organizations/${f.org}/events/${f.eventId}/production-approvals/${requestId}/commands`,{method:'POST',headers:{origin,cookie:client.cookie,'x-csrf-token':client.csrf,'idempotency-key':randomUUID(),'content-type':'application/json'},body:JSON.stringify({commandId:command,action,input})});
  return{status:response.status,body:await response.json()};
 }
 async function installWait(command,action,key,tag,deferred){
  const selected=literal(clients[key].session),condition="NEW.organization_id="+literal(f.org)+"::uuid AND NEW.operation_id="+literal('event.production_approval.'+action)+" AND NEW.response_status=200 AND NEW.response_body->'data'->>'commandId'="+literal(command);
  const native=action==='execute'?" OR NOT EXISTS(SELECT 1 FROM eogp.event_timetable_revisions WHERE organization_id=NEW.organization_id AND command_id="+literal(command)+"::uuid AND stage='published' AND staff_session_id="+selected+"::uuid)":"";
  await owner.query("CREATE FUNCTION public.ci_stage_cache_wait() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF "+condition+" THEN IF NOT EXISTS(SELECT 1 FROM eogp.production_approval_revisions WHERE organization_id=NEW.organization_id AND command_id="+literal(command)+"::uuid AND staff_session_id="+selected+"::uuid AND stage="+literal(action==='execute'?'executed':'approved')+") OR NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=NEW.organization_id AND topic='event.production_approval.changed.v1' AND payload=NEW.response_body->'data')"+native+" THEN RAISE EXCEPTION 'Synthetic complete staged cache effects absent';END IF;PERFORM set_config('application_name',"+literal(tag)+",true);PERFORM pg_advisory_xact_lock(hashtextextended("+literal(tag)+",0));END IF;RETURN NEW;END $$");
  await owner.query('CREATE '+(deferred?'CONSTRAINT ':'')+'TRIGGER ci_stage_cache_wait AFTER UPDATE ON eogp.idempotency_records '+(deferred?'DEFERRABLE INITIALLY DEFERRED ':'')+'FOR EACH ROW EXECUTE FUNCTION public.ci_stage_cache_wait()');
  if(deferred){
   await owner.query("CREATE FUNCTION public.ci_stage_cache_arm() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF "+condition+" THEN SET CONSTRAINTS ci_stage_cache_wait DEFERRED;END IF;RETURN NEW;END $$");
   await owner.query('CREATE TRIGGER ci_stage_cache_arm BEFORE UPDATE ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION public.ci_stage_cache_arm()');
  }
 }
 async function uninstallWait(deferred){
  if(deferred){await owner.query('DROP TRIGGER ci_stage_cache_arm ON eogp.idempotency_records');await owner.query('DROP FUNCTION public.ci_stage_cache_arm()');}
  await owner.query('DROP TRIGGER ci_stage_cache_wait ON eogp.idempotency_records');await owner.query('DROP FUNCTION public.ci_stage_cache_wait()');
 }
 async function probe(action,key,input,table,target,expected,deferred){
  const command=randomUUID(),tag='ci-stage-cache-'+command,deadline=(await owner.query('SELECT expires_at::text value FROM eogp.'+table+' WHERE id=$1',[target])).rows[0].value;
  await owner.query('UPDATE eogp.'+table+" SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[target]);const before=await effect();let waiting;
  await installWait(command,action,key,tag,deferred);
  try{
   await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[tag]);waiting=send(action,key,input,command).then(value=>({value}),error=>({error}));
   await waitFor(async()=>(await owner.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND application_name=$1 AND wait_event_type='Lock' AND $2=ANY(pg_blocking_pids(pid))) seen",[tag,blockerPid])).rows[0].seen,'Actual completed staged cache wait absent');
   await waitFor(async()=>(await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.'+table+' WHERE id=$1',[target])).rows[0].expired,'Actual stored staged cache authority deadline did not pass');await blocker.query('COMMIT');
   const result=await waiting;if(result.error)throw result.error;assert.equal(result.value.status,expected,JSON.stringify({action,table,deferred,result:result.value}));assert.deepEqual(await effect(),before,'Completed staged cache expiry retained effects');
  }finally{await blocker.query('ROLLBACK');if(waiting)await waiting;await uninstallWait(deferred);await owner.query('UPDATE eogp.'+table+' SET expires_at=$2::timestamptz WHERE id=$1',[target,deadline]);}
 }
 try{
  const input=await f.decisionInput(requestId,2,1,'approve');
  for(const deferred of [false,true])for(const [table,target,expected]of [['user_sessions',clients.performer.session,403],['user_role_grants',f.reviewerGrants.performer,403],['user_role_grants',f.reviewerGrants.replacement,409]])await probe('decide','performer',input,table,target,expected,deferred);
  // A valid owning source edit during cache construction must roll back with the vote.
  const plan=await f.plan(),native={expectedVersion:plan.headVersion,windows:plan.revision.windows,dependencyDocument:plan.dependencyDocument,reason:'Synthetic valid canonical source edit during staged cache'},command=randomUUID();
  await owner.query("CREATE FUNCTION public.ci_stage_cache_source() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF NEW.organization_id="+literal(f.org)+"::uuid AND NEW.operation_id='event.production_approval.decide' AND NEW.response_status=200 AND NEW.response_body->'data'->>'commandId'="+literal(command)+" THEN PERFORM eogp.execute_production_plan("+literal(f.org)+"::uuid,"+literal(f.actors.performer.member)+"::uuid,"+literal(clients.performer.session)+"::uuid,"+literal(f.eventId)+"::uuid,"+literal(randomUUID())+"::uuid,'save',"+literal(JSON.stringify(native))+"::jsonb);END IF;RETURN NEW;END $$");
  await owner.query('CREATE TRIGGER ci_stage_cache_source AFTER UPDATE ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION public.ci_stage_cache_source()');
  try{const before=await effect();assert.equal((await send('decide','performer',input,command)).status,409);assert.deepEqual(await effect(),before,'Nested canonical source edit survived failed staged decision');}finally{await owner.query('DROP TRIGGER ci_stage_cache_source ON eogp.idempotency_records');await owner.query('DROP FUNCTION public.ci_stage_cache_source()');}
  assert.equal((await send('decide','performer',input)).status,200);
  for(const deferred of [false,true])for(const [table,target,expected]of [['user_sessions',clients.coordinator.session,403],['user_role_grants',f.plannerGrant,403],['user_role_grants',taskGrant,403],['user_role_grants',f.reviewerGrants.replacement,409],['user_role_grants',f.reviewerGrants.performer,409]])await probe('execute','coordinator',f.base(3),table,target,expected,deferred);
  assert.equal((await send('execute','coordinator',f.base(3))).status,200);
  await f.prepare();const validUntil=(await owner.query("SELECT to_jsonb(clock_timestamp()+interval '2 seconds')#>>'{}' deadline")).rows[0].deadline;
  const finite=await f.submit({validUntil});requestId=finite.id;await f.command('replacement',requestId,'decide',await f.decisionInput(requestId,1,0,'approve'));await f.command('performer',requestId,'decide',await f.decisionInput(requestId,2,1,'approve'));
  const finiteCommand=randomUUID(),tag='ci-stage-deadline-'+finiteCommand,before=await effect();let waiting;
  await installWait(finiteCommand,'execute','coordinator',tag,true);
  try{
   await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[tag]);waiting=send('execute','coordinator',f.base(3),finiteCommand).then(value=>({value}),error=>({error}));
   await waitFor(async()=>(await owner.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND application_name=$1 AND wait_event_type='Lock' AND $2=ANY(pg_blocking_pids(pid))) seen",[tag,blockerPid])).rows[0].seen,'Actual deferred completed staged deadline wait absent');
   await waitFor(async()=>(await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.production_approval_revisions WHERE organization_id=$1 AND approval_id=$2 AND version=1',[f.org,requestId])).rows[0].expired,'Actual stored staged proposal deadline did not pass');await blocker.query('COMMIT');const result=await waiting;if(result.error)throw result.error;assert.equal(result.value.status,409);assert.deepEqual(await effect(),before,'Expired staged proposal retained publication/cache effects');
  }finally{await blocker.query('ROLLBACK');if(waiting)await waiting;await uninstallWait(true);}
  console.log('PASS actual selected-session staged completed/deferred200 cache waits: preceding/current reviewer expiry, publisher session/event/task/both-stage grant expiry, nested valid canonical source change and natural proposal deadline roll back every approval/native/audit/outbox/cache effect');
 }finally{await blocker.query('ROLLBACK').catch(()=>{});await blocker.end();}
}
