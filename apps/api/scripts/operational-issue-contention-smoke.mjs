import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {operationalIssueFixture,issueCommands,operationalIssueEffects} from './operational-issue-fixture.mjs';

export async function verifyOperationalIssueContention({owner,env}){
 const f=await operationalIssueFixture(owner),api=issueCommands(owner,f),report=await api.report(),id=report.id,fp=report.source.sourceFingerprint;
 const clients=[];
 const pending=promise=>promise.then(value=>({value}),error=>({error}));
 async function open(url){const c=new pg.Client({connectionString:url});await c.connect();c.pid=(await c.query('SELECT pg_backend_pid() pid')).rows[0].pid;clients.push(c);return c;}
 const first=await open(env.RUNTIME_URL),second=await open(env.RUNTIME_URL),blocker=await open(env.ADMIN_URL);
 async function begin(c,key='coordinator'){await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='15s'");await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,f.actors[key].member]);}
 const execute=async(c,action,input,command=randomUUID(),key='coordinator')=>(await c.query('SELECT eogp.execute_operational_issue($1,$2,$3,$4,$5,$6,$7,$8::jsonb) result',[...f.args(key),id,command,action,JSON.stringify(input)])).rows[0].result;
 async function observed(c,blocking){const end=Date.now()+8000;while(Date.now()<end){const r=(await owner.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[c.pid])).rows[0];if(r?.wait_event_type==='Lock'&&r.blockers.includes(blocking.pid))return;await new Promise(r=>setTimeout(r,10));}throw Error('Actual issue database blocker wait not observed');}
 async function expired(table,row){const end=Date.now()+6000;while(Date.now()<end){if((await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.'+table+' WHERE id=$1',[row])).rows[0].expired)return;await new Promise(r=>setTimeout(r,20));}throw Error('Actual stored issue authority deadline not reached');}
 const triage={...api.base(1),severityOptionId:null,expectedSeverityVersion:null,acknowledgedUnclassified:true};
 try{
  const command=randomUUID();await begin(first);const original=await execute(first,'triage',triage,command);await begin(second);const same=pending(execute(second,'triage',triage,command));await observed(second,first);await first.query('COMMIT');const recovered=await same;assert.ok(!recovered.error,recovered.error?.message);assert.deepEqual(recovered.value.receipt,original.receipt);assert.equal(recovered.value._newExecution,false);await second.query('COMMIT');
  const edit={...api.base(2),title:'Synthetic competing correction',summary:'Synthetic bounded correction'};
  await begin(first);await execute(first,'edit',edit);await begin(second);const race=pending(execute(second,'edit',edit));await observed(second,first);await first.query('COMMIT');assert.equal((await race).error?.code,'P2811');await second.query('ROLLBACK');
  const grants=(await owner.query('SELECT g.id,p.permission_code FROM eogp.user_role_grants g JOIN eogp.role_permissions p ON p.organization_id=g.organization_id AND p.role_id=g.role_id WHERE g.organization_id=$1 AND g.membership_id=$2',[f.org,f.actors.coordinator.member])).rows;
  const ownerGrant=(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2',[f.org,f.actors.performer.member])).rows[0].id;
  const mutex='synthetic-issue-final:'+f.eventId;
  await owner.query("CREATE FUNCTION public.ci_issue_final_wait() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid AND NEW.action LIKE 'event.issue.%' THEN IF NOT EXISTS(SELECT 1 FROM eogp.event_issue_commands WHERE organization_id=NEW.organization_id AND command_id=(NEW.safe_metadata->>'commandId')::uuid) OR NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=NEW.organization_id AND topic='event.issue.changed.v1' AND payload->>'issueId'=NEW.aggregate_id::text) THEN RAISE EXCEPTION 'Synthetic issue effects absent';END IF;PERFORM pg_advisory_xact_lock(hashtextextended('"+mutex+"',0));END IF;RETURN NEW;END $$");
  await owner.query('CREATE CONSTRAINT TRIGGER ci_issue_final_wait AFTER INSERT ON eogp.audit_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ci_issue_final_wait()');
  const assign={...api.base(3),ownerMembershipId:f.actors.performer.member,sourceFingerprint:fp};
  async function probe(table,row,phase){
   const originalDeadline=(await owner.query('SELECT expires_at::text deadline FROM eogp.'+table+' WHERE id=$1',[row])).rows[0].deadline;
   await owner.query('UPDATE eogp.'+table+" SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[row]);const before=await operationalIssueEffects(owner,f.org);
   try{await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[phase==='initial'?'eventor:organization-access:'+f.org:mutex]);await begin(first);const waiting=pending(execute(first,'assign',assign));await observed(first,blocker);await expired(table,row);await blocker.query('COMMIT');const result=await waiting;const expectedCode=table==='user_role_grants'&&row!==ownerGrant?'P0002':'42501';assert.equal(result.error?.code,expectedCode,table+' '+phase+' '+JSON.stringify(result));await first.query('ROLLBACK');assert.deepEqual(await operationalIssueEffects(owner,f.org),before,'Expired authority retained issue side effects');}
   finally{await blocker.query('ROLLBACK');await first.query('ROLLBACK');await owner.query('UPDATE eogp.'+table+' SET expires_at=$2::timestamptz WHERE id=$1',[row,originalDeadline]);}
  }
  try{
   for(const phase of ['initial','deferred']){
    await probe('user_sessions',f.actors.coordinator.session,phase);
    for(const permission of ['event.manage','task.assign'])await probe('user_role_grants',grants.find(g=>g.permission_code===permission).id,phase);
    await probe('user_role_grants',ownerGrant,phase);
   }
  }finally{await owner.query('DROP TRIGGER ci_issue_final_wait ON eogp.audit_events');await owner.query('DROP FUNCTION public.ci_issue_final_wait()');}
  // Each publication failure must roll back every journal, audit, outbox and owning row.
  for(const table of ['audit_events','outbox_events']){
   await owner.query("CREATE FUNCTION public.ci_issue_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid THEN RAISE EXCEPTION 'Synthetic issue publication failure';END IF;RETURN NEW;END $$");await owner.query('CREATE TRIGGER ci_issue_fail BEFORE INSERT ON eogp.'+table+' FOR EACH ROW EXECUTE FUNCTION public.ci_issue_fail()');
   const before=await operationalIssueEffects(owner,f.org);
   try{await begin(first);assert.equal((await pending(execute(first,'assign',assign))).error?.code,'P0001');await first.query('ROLLBACK');assert.deepEqual(await operationalIssueEffects(owner,f.org),before);}
   finally{await first.query('ROLLBACK');await owner.query('DROP TRIGGER ci_issue_fail ON eogp.'+table);await owner.query('DROP FUNCTION public.ci_issue_fail()');}
  }
  await api.run('coordinator',id,'assign',assign);assert.equal((await api.read('performer',id)).canPropose,true);
  console.log('PASS observed issue same-command recovery/CAS, initial/deferred actual stored session/both coordinator grants/selected owner expiry, audit/outbox failure and complete rollback');
 }finally{for(const c of clients){await c.query('ROLLBACK').catch(()=>{});await c.end();}}
}
