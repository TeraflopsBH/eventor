import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {eventHandoverFixture,handoverEffects} from './event-handover-fixture.mjs';
export async function verifyEventHandoverCache(owner,env,{baseUrl,origin,sessions}){
 const f=await eventHandoverFixture(owner),clients={},id=randomUUID(),root=`/organizations/${f.org}/events/${f.eventId}/handovers/${id}/commands`;
 for(const key of ['coordinator','replacement']){const actor=f.actors[key],response=await fetch(baseUrl+'/auth/session',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:actor.email,password:f.password,organizationId:f.org})});assert.equal(response.status,200);clients[key]={cookie:response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; '),csrf:(await response.json()).data.csrfToken,session:sessions.get(actor.member)};assert.ok(clients[key].session&&clients[key].session!==actor.session,'Cache probe did not use an actual selected login session');}
 const blocker=new pg.Client({connectionString:env.ADMIN_URL});await blocker.connect();const blockerPid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid,literal=value=>"'"+String(value).replaceAll("'","''")+"'";
 const taskGrant=(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,f.actors.coordinator.member,f.actors.coordinator.role])).rows[0].id;
 const effect=()=>handoverEffects(owner,f.org),wait=async(test,message)=>{const end=Date.now()+8000;while(Date.now()<end){if(await test())return;await new Promise(resolve=>setTimeout(resolve,15));}throw Error(message);};
 async function send(action,key,input,command=randomUUID()){const client=clients[key],response=await fetch(baseUrl+root,{method:'POST',headers:{origin,cookie:client.cookie,'content-type':'application/json','x-csrf-token':client.csrf,'idempotency-key':randomUUID()},body:JSON.stringify({commandId:command,action,input})});return{status:response.status,body:await response.json()};}
 const condition=(command,action)=>"NEW.organization_id="+literal(f.org)+"::uuid AND NEW.operation_id="+literal('event.handover.'+action)+" AND NEW.response_status=200 AND NEW.response_body->'data'->>'commandId'="+literal(command);
 const complete=(command,key)=>"IF NOT EXISTS(SELECT 1 FROM eogp.event_handover_revisions WHERE organization_id=NEW.organization_id AND command_id="+literal(command)+"::uuid AND staff_session_id="+literal(clients[key].session)+"::uuid AND receipt=NEW.response_body->'data') OR NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=NEW.organization_id AND topic='event.handover.changed.v1' AND payload=NEW.response_body->'data') THEN RAISE EXCEPTION 'Synthetic complete handover/cache effects absent';END IF;";
 async function install(command,action,key,tag,deferred,mutation=''){
  const name=mutation?'ci_handover_cache_source':'ci_handover_cache_wait';
  const body=mutation||"PERFORM set_config('application_name',"+literal(tag)+",true);PERFORM pg_advisory_xact_lock(hashtextextended("+literal(tag)+",0));";
  await owner.query('CREATE FUNCTION public.'+name+"() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF "+condition(command,action)+' THEN '+complete(command,key)+body+' END IF;RETURN NEW;END $$');
  await owner.query('CREATE '+(deferred?'CONSTRAINT ':'')+'TRIGGER '+name+' AFTER UPDATE ON eogp.idempotency_records '+(deferred?'DEFERRABLE INITIALLY DEFERRED ':'')+'FOR EACH ROW EXECUTE FUNCTION public.'+name+'()');
  if(deferred){await owner.query("CREATE FUNCTION public.ci_handover_cache_arm() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF "+condition(command,action)+' THEN SET CONSTRAINTS '+name+' DEFERRED;END IF;RETURN NEW;END $$');await owner.query('CREATE TRIGGER ci_handover_cache_arm BEFORE UPDATE ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION public.ci_handover_cache_arm()');}
  return name;
 }
 async function remove(name,deferred){if(deferred){await owner.query('DROP TRIGGER ci_handover_cache_arm ON eogp.idempotency_records');await owner.query('DROP FUNCTION public.ci_handover_cache_arm()');}await owner.query('DROP TRIGGER '+name+' ON eogp.idempotency_records');await owner.query('DROP FUNCTION public.'+name+'()');}
 async function probe(action,key,input,table,target,deferred){
  const command=randomUUID(),tag='ci-handover-cache-'+command,original=(await owner.query('SELECT expires_at::text value FROM eogp.'+table+' WHERE id=$1',[target])).rows[0].value;
  await owner.query('UPDATE eogp.'+table+" SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[target]);const before=await effect();let pending;const name=await install(command,action,key,tag,deferred);
  try{await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[tag]);pending=send(action,key,input,command).then(value=>({value}),error=>({error}));
   await wait(async()=>(await owner.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND application_name=$1 AND wait_event_type='Lock' AND $2=ANY(pg_blocking_pids(pid))) seen",[tag,blockerPid])).rows[0].seen,'Actual completed handover200 cache wait absent');
   await wait(async()=>(await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.'+table+' WHERE id=$1',[target])).rows[0].expired,'Actual stored handover authority expiry did not pass');await blocker.query('COMMIT');const outcome=await pending;if(outcome.error)throw outcome.error;assert.equal(outcome.value.status,403,JSON.stringify({action,table,deferred,result:outcome.value}));assert.deepEqual(await effect(),before,'Handover cache expiry retained partial effects');
  }finally{await blocker.query('ROLLBACK');if(pending)await pending;await remove(name,deferred);await owner.query('UPDATE eogp.'+table+' SET expires_at=$2::timestamptz WHERE id=$1',[target,original]);}
 }
 async function sourceProbe(action,key,input,deferred){
  let task;await f.owner(async()=>{task=(await owner.query('SELECT eogp.checklist_task_snapshot($1,$2) result',[f.org,f.tasks[1]])).rows[0].result;});
  const command=randomUUID(),changed='Synthetic valid owning change during handover200 cache',native={expectedRevision:task.revision,label:changed,dueAt:task.dueAt,assigneeMembershipId:task.assigneeMembershipId,acknowledgedReassignment:false,reason:'Synthetic canonical correction within completed handover cache'};
  const mutation='PERFORM eogp.execute_event_checklist('+[f.org,f.actors[key].member,clients[key].session,f.eventId,f.tasks[1],randomUUID()].map(value=>literal(value)+'::uuid').join(',')+",'update',"+literal(JSON.stringify(native))+"::jsonb);IF NOT EXISTS(SELECT 1 FROM eogp.event_checklist_metadata m JOIN eogp.event_responsibility_assignments a ON a.organization_id=m.organization_id AND a.id=m.task_id WHERE m.organization_id=NEW.organization_id AND m.task_id="+literal(f.tasks[1])+"::uuid AND m.revision="+(task.revision+1)+" AND a.task_label="+literal(changed)+") THEN RAISE EXCEPTION 'Synthetic valid nested task change absent';END IF;";
  const name=await install(command,action,key,'unused',deferred,mutation),before=await effect();try{const result=await send(action,key,input,command);assert.equal(result.status,409,JSON.stringify({action,deferred,result}));assert.deepEqual(await effect(),before,'Nested valid task edit escaped failed handover/cache transaction');}finally{await remove(name,deferred);}
 }
 try{
  const draft={expectedVersion:0,incomingMembershipId:f.actors.replacement.member,items:f.defaultItems()},preview=await f.preview(draft),offer={...draft,sourceFingerprint:preview.document.sourceFingerprint,reviewFingerprint:preview.reviewFingerprint,reviewed:true,acknowledgedOutstanding:true,reason:'Synthetic actual-session handover cache offer'};
  for(const deferred of [false,true])for(const [table,target]of [['user_sessions',clients.coordinator.session],['user_role_grants',f.plannerGrant],['user_role_grants',taskGrant],['user_role_grants',f.peerGrants.replacement]])await probe('offer','coordinator',offer,table,target,deferred);
  for(const deferred of [false,true])await sourceProbe('offer','coordinator',offer,deferred);
  const offered=await send('offer','coordinator',offer);assert.equal(offered.status,200,JSON.stringify(offered));
  const detail=await f.read(id,'replacement'),accept={expectedVersion:1,sourceFingerprint:detail.sourceFingerprint,reviewFingerprint:detail.acceptFingerprint,reviewed:true,acknowledgedOutstanding:true,reason:'Synthetic actual incoming-session handover cache acceptance'};
  for(const deferred of [false,true])for(const [table,target]of [['user_sessions',clients.replacement.session],['user_role_grants',f.peerGrants.replacement],['user_role_grants',f.plannerGrant],['user_role_grants',taskGrant]])await probe('accept','replacement',accept,table,target,deferred);
  for(const deferred of [false,true])await sourceProbe('accept','replacement',accept,deferred);
  const accepted=await send('accept','replacement',accept);assert.equal(accepted.status,200,JSON.stringify(accepted));assert.equal(accepted.body.data.stage,'accepted');
  console.log('PASS observed actual selected-session handover completed/deferred200 cache waits: outgoing/incoming sessions, event/task and peer qualification expiry, valid nested owning task edits, full journal/audit/outbox/cache rollback and unchanged usable original offer');
 }finally{await blocker.query('ROLLBACK');await blocker.end();}
}
