import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {stagedProductionApprovalFixture} from './staged-production-approval-fixture.mjs';
import {operationalIssueEffects as tenantEffects} from './operational-issue-fixture.mjs';

export async function verifyStagedProductionApprovalContention({owner,env,fixtureFactory=stagedProductionApprovalFixture}){
 const f=await fixtureFactory(owner),keys=['replacement','performer'].sort((a,b)=>f.actors[a].member<f.actors[b].member?-1:1);
 f.stages[0].reviewerMembershipIds=[f.actors[keys[0]].member];f.stages[1].reviewerMembershipIds=[f.actors[keys[1]].member];
 await f.configureStages();await f.prepare();const submitted=await f.submit(),id=submitted.id,clients=[];
 const pending=promise=>promise.then(value=>({value}),error=>({error}));
 async function open(url){const client=new pg.Client({connectionString:url});await client.connect();client.pid=(await client.query('SELECT pg_backend_pid() pid')).rows[0].pid;clients.push(client);return client;}
 const first=await open(env.RUNTIME_URL),second=await open(env.RUNTIME_URL),blocker=await open(env.ADMIN_URL);
 async function begin(client,key){await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='15s'");await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,f.actors[key].member]);}
 const execute=async(client,key,action,input,command=randomUUID())=>(await client.query('SELECT eogp.execute_production_approval($1,$2,$3,$4,$5,$6,$7,$8::jsonb) result',[...f.args(key),id,command,action,JSON.stringify(input)])).rows[0].result;
 async function observed(client,blocking){const end=Date.now()+8000;while(Date.now()<end){const row=(await owner.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[client.pid])).rows[0];if(row?.wait_event_type==='Lock'&&row.blockers.includes(blocking.pid))return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Actual ordered-review database wait not observed');}
 async function expired(table,target){const end=Date.now()+6000;while(Date.now()<end){if((await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.'+table+' WHERE id=$1',[target])).rows[0].expired)return;await new Promise(resolve=>setTimeout(resolve,20));}throw Error('Actual stored ordered-review deadline did not pass');}
 try{
  const input=await f.decisionInput(id,1,0,'approve'),command=randomUUID();await begin(first,keys[0]);const original=await execute(first,keys[0],'decide',input,command);
  await begin(second,keys[0]);const recovery=pending(execute(second,keys[0],'decide',input,command));await observed(second,first);await first.query('COMMIT');const recovered=await recovery;assert.ok(!recovered.error,recovered.error?.message);assert.deepEqual(recovered.value.receipt,original.receipt);assert.equal(recovered.value.createdNow,false);await second.query('COMMIT');
  const next=await f.decisionInput(id,2,1,'approve');await begin(first,keys[1]);await execute(first,keys[1],'decide',next);await begin(second,keys[1]);const race=pending(execute(second,keys[1],'decide',next));await observed(second,first);await first.query('COMMIT');assert.equal((await race).error?.code,'P2801');await second.query('ROLLBACK');
  const early=f.reviewerGrants[keys[0]],later=f.reviewerGrants[keys[1]],taskGrant=(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,f.actors.coordinator.member,f.actors.coordinator.role])).rows[0].id;
  // The earlier stage is still qualified when a later target actually blocks.
  // Its natural expiry must be reflected after that wait, across all stages.
  const previous=(await owner.query('SELECT expires_at::text value FROM eogp.user_role_grants WHERE id=$1',[early])).rows[0].value;
  await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[early]);
  const before=await tenantEffects(owner,f.org);let waiting;
  try{
   await blocker.query('BEGIN');await blocker.query('SELECT id FROM eogp.user_role_grants WHERE id=$1 FOR UPDATE',[later]);await begin(first,'coordinator');waiting=pending(execute(first,'coordinator','execute',f.base(3)));
   await observed(first,blocker);assert.equal((await owner.query('SELECT expires_at>clock_timestamp() valid FROM eogp.user_role_grants WHERE id=$1',[early])).rows[0].valid,true,'Earlier stage expired before the intended later-target wait');
   await expired('user_role_grants',early);await blocker.query('COMMIT');assert.equal((await waiting).error?.code,'P2801');await first.query('ROLLBACK');assert.deepEqual(await tenantEffects(owner,f.org),before);
  }finally{await blocker.query('ROLLBACK');if(waiting)await waiting;await first.query('ROLLBACK');await owner.query('UPDATE eogp.user_role_grants SET expires_at=$2::timestamptz WHERE id=$1',[early,previous]);}
  const mutex='ci-staged-approval-final:'+f.eventId;
  await owner.query("CREATE FUNCTION public.ci_staged_approval_wait() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid AND NEW.action='event.production_approval.execute.v1' THEN IF NOT EXISTS(SELECT 1 FROM eogp.production_approval_revisions WHERE organization_id=NEW.organization_id AND command_id=(NEW.safe_metadata->>'commandId')::uuid AND stage='executed') OR NOT EXISTS(SELECT 1 FROM eogp.event_timetable_revisions WHERE organization_id=NEW.organization_id AND command_id=(NEW.safe_metadata->>'commandId')::uuid AND stage='published') OR NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=NEW.organization_id AND topic='event.production_approval.changed.v1' AND payload=NEW.safe_metadata) THEN RAISE EXCEPTION 'Synthetic complete staged publication effects absent';END IF;PERFORM pg_advisory_xact_lock(hashtextextended('"+mutex+"',0));END IF;RETURN NEW;END $$");
  await owner.query('CREATE CONSTRAINT TRIGGER ci_staged_approval_wait AFTER INSERT ON eogp.audit_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ci_staged_approval_wait()');
  await owner.query("CREATE FUNCTION public.ci_staged_approval_arm() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid AND NEW.action='event.production_approval.execute.v1' THEN SET CONSTRAINTS ci_staged_approval_wait DEFERRED;END IF;RETURN NEW;END $$");
  await owner.query('CREATE TRIGGER ci_staged_approval_arm BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION public.ci_staged_approval_arm()');
  async function probe(table,target,phase,expected){
   const deadline=(await owner.query('SELECT expires_at::text value FROM eogp.'+table+' WHERE id=$1',[target])).rows[0].value;
   await owner.query('UPDATE eogp.'+table+" SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[target]);const snapshot=await tenantEffects(owner,f.org);let queued;
   try{await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[phase==='initial'?'eventor:organization-access:'+f.org:mutex]);await begin(first,'coordinator');queued=pending(execute(first,'coordinator','execute',f.base(3)));await observed(first,blocker);await expired(table,target);await blocker.query('COMMIT');assert.equal((await queued).error?.code,expected,table+' '+phase);await first.query('ROLLBACK');assert.deepEqual(await tenantEffects(owner,f.org),snapshot,'Expired stage publication retained effects');}
   finally{await blocker.query('ROLLBACK');if(queued)await queued;await first.query('ROLLBACK');await owner.query('UPDATE eogp.'+table+' SET expires_at=$2::timestamptz WHERE id=$1',[target,deadline]);}
  }
  try{
   for(const phase of ['initial','deferred']){
    await probe('user_sessions',f.actors.coordinator.session,phase,'42501');
    await probe('user_role_grants',f.plannerGrant,phase,'42501');await probe('user_role_grants',taskGrant,phase,'42501');
    await probe('user_role_grants',early,phase,'P2801');await probe('user_role_grants',later,phase,'P2801');
   }
  }finally{await owner.query('DROP TRIGGER ci_staged_approval_arm ON eogp.audit_events');await owner.query('DROP TRIGGER ci_staged_approval_wait ON eogp.audit_events');await owner.query('DROP FUNCTION public.ci_staged_approval_arm()');await owner.query('DROP FUNCTION public.ci_staged_approval_wait()');}
  for(const table of ['audit_events','outbox_events']){
   await owner.query("CREATE FUNCTION public.ci_staged_approval_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid THEN RAISE EXCEPTION 'Synthetic staged publication failure';END IF;RETURN NEW;END $$");await owner.query('CREATE TRIGGER ci_staged_approval_fail BEFORE INSERT ON eogp.'+table+' FOR EACH ROW EXECUTE FUNCTION public.ci_staged_approval_fail()');
   const snapshot=await tenantEffects(owner,f.org);
   try{await begin(first,'coordinator');assert.equal((await pending(execute(first,'coordinator','execute',f.base(3)))).error?.code,'P0001');await first.query('ROLLBACK');assert.deepEqual(await tenantEffects(owner,f.org),snapshot);}finally{await first.query('ROLLBACK');await owner.query('DROP TRIGGER ci_staged_approval_fail ON eogp.'+table);await owner.query('DROP FUNCTION public.ci_staged_approval_fail()');}
  }
  const identical=randomUUID(),peers=[];for(let index=0;index<20;index++)peers.push(await open(env.RUNTIME_URL));
  const outcomes=await Promise.allSettled(peers.map(async client=>{await begin(client,'coordinator');try{const result=await execute(client,'coordinator','execute',f.base(3),identical);await client.query('COMMIT');return result;}catch(error){await client.query('ROLLBACK');throw error;}}));
  assert.ok(outcomes.every(outcome=>outcome.status==='fulfilled'),'An identical concurrent execution failed');const results=outcomes.map(outcome=>outcome.value);
  assert.equal(results.filter(result=>result.createdNow).length,1);for(const result of results)assert.deepEqual(result.receipt,results[0].receipt);
  assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.event_timetable_revisions WHERE organization_id=$1 AND command_id=$2',[f.org,identical])).rows[0].n,1);
  assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.production_approval_revisions WHERE organization_id=$1 AND command_id=$2',[f.org,identical])).rows[0].n,1);
  console.log('PASS observed staged same-command/CAS, earlier-stage grant expires during later target wait, initial/deferred actual session/planner/both stage grants, complete rollback, audit/outbox failure and20 identical executions yield one canonical publication');
 }finally{for(const client of clients){await client.query('ROLLBACK').catch(()=>{});await client.end();}}
}
