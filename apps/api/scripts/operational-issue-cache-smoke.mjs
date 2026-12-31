import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {operationalIssueFixture,issueCommands,operationalIssueEffects} from './operational-issue-fixture.mjs';

export async function verifyOperationalIssueCache({owner,env,base,origin}){
 const f=await operationalIssueFixture(owner),api=issueCommands(owner,f),report=await api.report(),id=report.id;
 await api.run('coordinator',id,'triage',{...api.base(1),severityOptionId:null,expectedSeverityVersion:null,acknowledgedUnclassified:true});
 const login=await fetch(base+'/auth/session',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:f.actors.coordinator.email,password:f.password,organizationId:f.org})});assert.equal(login.status,200);
 const cookie=login.headers.getSetCookie().map(v=>v.split(';')[0]).join('; '),csrf=(await login.json()).data.csrfToken;
 await owner.query('RESET ROLE');
 const session=(await owner.query('SELECT id FROM eogp.user_sessions WHERE organization_id=$1 AND membership_id=$2 AND id<>$3 ORDER BY created_at DESC LIMIT 1',[f.org,f.actors.coordinator.member,f.actors.coordinator.session])).rows[0].id;
 const grants=(await owner.query('SELECT g.id,p.permission_code FROM eogp.user_role_grants g JOIN eogp.role_permissions p ON p.organization_id=g.organization_id AND p.role_id=g.role_id WHERE g.organization_id=$1 AND g.membership_id=$2',[f.org,f.actors.coordinator.member])).rows;
 const ownerGrant=(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2',[f.org,f.actors.performer.member])).rows[0].id;
 const blocker=new pg.Client({connectionString:env.ADMIN_URL});await blocker.connect();const blockerPid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
 const literal=value=>"'"+String(value).replaceAll("'","''")+"'";
 async function send(command=randomUUID()){
  const response=await fetch(base+`/organizations/${f.org}/events/${f.eventId}/issues/${id}/commands`,{method:'POST',headers:{origin,cookie,'x-csrf-token':csrf,'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify({commandId:command,action:'assign',input:{...api.base(2),ownerMembershipId:f.actors.performer.member,sourceFingerprint:report.source.sourceFingerprint}})});
  return{status:response.status,body:await response.json()};
 }
 async function waitFor(test,message){const end=Date.now()+8000;while(Date.now()<end){if(await test())return;await new Promise(r=>setTimeout(r,15));}throw Error(message);}
 try{
  for(const deferred of [false,true])for(const [table,target,expected]of [['user_sessions',session,403],...grants.map(g=>['user_role_grants',g.id,404]),['user_role_grants',ownerGrant,403]]){
   const command=randomUUID(),tag='ci-issue-cache-'+command,deadline=(await owner.query('SELECT expires_at::text deadline FROM eogp.'+table+' WHERE id=$1',[target])).rows[0].deadline;
   await owner.query('UPDATE eogp.'+table+" SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[target]);const before=await operationalIssueEffects(owner,f.org);let waiting;
   await owner.query("CREATE FUNCTION public.ci_issue_cache_wait() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF NEW.organization_id="+literal(f.org)+"::uuid AND NEW.operation_id='event.issue.command' AND NEW.response_status=200 AND NEW.response_body->'data'->'receipt'->>'issueId'="+literal(id)+" THEN IF NOT EXISTS(SELECT 1 FROM eogp.event_issue_commands WHERE organization_id=NEW.organization_id AND command_id="+literal(command)+"::uuid) THEN RAISE EXCEPTION 'Synthetic completed issue cache journal absent';END IF;PERFORM set_config('application_name',"+literal(tag)+",true);PERFORM pg_advisory_xact_lock(hashtextextended("+literal(tag)+",0));END IF;RETURN NEW;END $$");
   await owner.query('CREATE '+(deferred?'CONSTRAINT ':'')+'TRIGGER ci_issue_cache_wait AFTER UPDATE ON eogp.idempotency_records '+(deferred?'DEFERRABLE INITIALLY DEFERRED ':'')+'FOR EACH ROW EXECUTE FUNCTION public.ci_issue_cache_wait()');
   try{
    await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[tag]);waiting=send(command).then(value=>({value}),error=>({error}));
    await waitFor(async()=>(await owner.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND application_name=$1 AND wait_event_type='Lock' AND $2=ANY(pg_blocking_pids(pid))) seen",[tag,blockerPid])).rows[0].seen,'Actual completed issue cache wait absent');
    await waitFor(async()=>(await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.'+table+' WHERE id=$1',[target])).rows[0].expired,'Actual stored cache authority deadline did not pass');await blocker.query('COMMIT');
    const result=await waiting;if(result.error)throw result.error;assert.equal(result.value.status,expected,JSON.stringify({table,deferred,result:result.value}));assert.deepEqual(await operationalIssueEffects(owner,f.org),before,'Completed cache expiry retained issue/owning side effects');
   }finally{await blocker.query('ROLLBACK');if(waiting)await waiting;await owner.query('DROP TRIGGER ci_issue_cache_wait ON eogp.idempotency_records');await owner.query('DROP FUNCTION public.ci_issue_cache_wait()');await owner.query('UPDATE eogp.'+table+' SET expires_at=$2::timestamptz WHERE id=$1',[target,deadline]);}
  }
  // A structural source replacement during completed-cache construction is part of the failed transaction.
  await owner.query("CREATE FUNCTION public.ci_issue_cache_source() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF NEW.organization_id="+literal(f.org)+"::uuid AND NEW.operation_id='event.issue.command' AND NEW.response_status=200 THEN UPDATE eogp.events SET title='Synthetic late source replacement' WHERE organization_id=NEW.organization_id AND id="+literal(f.eventId)+"::uuid;END IF;RETURN NEW;END $$");
  await owner.query('CREATE TRIGGER ci_issue_cache_source AFTER UPDATE ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION public.ci_issue_cache_source()');
  try{const before=await operationalIssueEffects(owner,f.org);assert.equal((await send()).status,409);assert.deepEqual(await operationalIssueEffects(owner,f.org),before);}finally{await owner.query('DROP TRIGGER ci_issue_cache_source ON eogp.idempotency_records');await owner.query('DROP FUNCTION public.ci_issue_cache_source()');}
  assert.equal((await send()).status,200);
  console.log('PASS observed completed/deferred200 HTTP cache waits: actual stored session/both coordinator grants/selected owner expiry and late source replacement roll back all issue/audit/outbox/cache/owning effects');
 }finally{await blocker.query('ROLLBACK').catch(()=>{});await blocker.end();}
}
