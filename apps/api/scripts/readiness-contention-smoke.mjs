import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {readinessFixture,separateReadinessManagement} from './readiness-fixture.mjs';
import {readinessEffects} from './readiness-effects.mjs';

export async function verifyReadinessContention(owner,env){
 const f=await readinessFixture(owner),grants=await separateReadinessManagement(owner,f),clients=[],requirement=randomUUID(),reason='Synthetic contended readiness decision';
 assert.equal((await owner.query("SELECT (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) OR pg_has_role(current_user,'pg_read_all_stats','USAGE') allowed")).rows[0].allowed,true);
 async function open(url){const c=new pg.Client({connectionString:url});await c.connect();c.pid=(await c.query('SELECT pg_backend_pid() pid')).rows[0].pid;clients.push(c);return c;}
 const first=await open(env.RUNTIME_URL),second=await open(env.RUNTIME_URL),blocker=await open(env.ADMIN_URL),pending=p=>p.then(value=>({value}),error=>({error}));
 async function begin(c,key){await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='15s'");await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,f.actors[key].member]);}
 const execute=async(c,key,action,input,id=randomUUID())=>(await c.query('SELECT eogp.execute_event_readiness($1,$2,$3,$4,$5,$6,$7,$8::jsonb) result',[...f.args(key),requirement,id,action,JSON.stringify(input)])).rows[0].result;
 const config=version=>({expectedVersion:version,taskId:f.task,expectedTaskRevision:1,title:'Synthetic contention check',verifierMembershipId:f.actors.replacement.member,required:true,independent:true,evidenceRequired:true,reason});
 async function observed(c){const end=Date.now()+8000;while(Date.now()<end){const r=(await owner.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[c.pid])).rows[0];if(r?.wait_event_type==='Lock'&&r.blockers.includes(blocker.pid))return;await new Promise(r=>setTimeout(r,10));}throw Error('Actual readiness blocker wait not observed');}
 async function observedPeer(c){const end=Date.now()+8000;while(Date.now()<end){const r=(await owner.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[c.pid])).rows[0];if(r?.wait_event_type==='Lock'&&r.blockers.includes(first.pid))return;await new Promise(r=>setTimeout(r,10));}throw Error('Actual readiness peer wait not observed');}
 async function expiry(table,id){const end=Date.now()+6000;while(Date.now()<end){if((await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.'+table+' WHERE id=$1',[id])).rows[0].expired)return;await new Promise(r=>setTimeout(r,20));}throw Error('Natural readiness authority expiry not observed');}
 async function grantFor(key){return(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,f.actors[key].member,f.actors[key].role])).rows[0].id;}
 const performerGrant=await grantFor('performer'),verifierGrant=await grantFor('replacement');
 try{
  const originalId=randomUUID();await begin(first,'coordinator');const original=await execute(first,'coordinator','configure',config(0),originalId);await begin(second,'coordinator');const same=pending(execute(second,'coordinator','configure',config(0),originalId));await observedPeer(second);await first.query('COMMIT');const recovered=await same;assert.ok(!recovered.error,recovered.error?.message);assert.deepEqual(recovered.value.receipt,original.receipt);assert.equal(recovered.value.createdNow,false);await second.query('COMMIT');
  await begin(first,'coordinator');await execute(first,'coordinator','configure',config(1));await begin(second,'coordinator');const race=pending(execute(second,'coordinator','configure',config(1)));await observedPeer(second);await first.query('COMMIT');assert.equal((await race).error?.code,'P2781');await second.query('ROLLBACK');
  console.log('PASS observed readiness same-command recovery and competing configuration CAS');
  let head=4;const mutex='synthetic-readiness-final:'+f.eventId;
  await owner.query("CREATE FUNCTION public.ci_readiness_final_wait() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid AND NEW.action LIKE 'event.readiness.%' THEN IF NOT EXISTS(SELECT 1 FROM eogp.event_readiness_revisions WHERE organization_id=NEW.organization_id AND command_id=(NEW.safe_metadata->>'commandId')::uuid) OR NOT EXISTS(SELECT 1 FROM eogp.outbox_events WHERE organization_id=NEW.organization_id AND topic='event.readiness.changed.v1' AND payload=NEW.safe_metadata) THEN RAISE EXCEPTION 'Synthetic readiness effects absent';END IF;PERFORM pg_advisory_xact_lock(hashtextextended('"+mutex+"',0));END IF;RETURN NEW;END $$");
  await owner.query('CREATE CONSTRAINT TRIGGER ci_readiness_final_wait AFTER INSERT ON eogp.audit_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ci_readiness_final_wait()');
  async function probe(key,action,input,table,id,phase){
   await owner.query('UPDATE eogp.'+table+" SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[id]);const before=await readinessEffects(owner,f.org);
   try{await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[phase==='initial'?'eventor:organization-access:'+f.org:mutex]);await begin(first,key);const waiting=pending(execute(first,key,action,input));await observed(first);await expiry(table,id);await blocker.query('COMMIT');const r=await waiting;assert.equal(r.error?.code,'42501',phase+' '+key+' '+action+' '+table);await first.query('ROLLBACK');assert.deepEqual(await readinessEffects(owner,f.org),before);}
   finally{await blocker.query('ROLLBACK');await first.query('ROLLBACK');await owner.query('UPDATE eogp.'+table+' SET expires_at='+(table==='user_sessions'?"clock_timestamp()+interval '1 hour'":'NULL')+' WHERE id=$1',[id]);}
  }
  try{
   for(const phase of ['initial','deferred'])for(const [table,id]of [['user_sessions',f.actors.coordinator.session],['user_role_grants',grants.eventGrant],['user_role_grants',grants.taskGrant],['user_role_grants',verifierGrant]])await probe('coordinator','configure',config(2),table,id,phase);
   await f.complete();
   const submit={expectedVersion:2,expectedTaskRevision:4,evidenceNote:'Synthetic independent review evidence',reason};
   for(const phase of ['initial','deferred'])for(const [table,id]of [['user_sessions',f.actors.performer.session],['user_role_grants',performerGrant]])await probe('performer','submit',submit,table,id,phase);
   await f.command('performer',requirement,'submit',submit);
   const verify={expectedVersion:3,validUntil:'2033-01-01T00:00:00.123456Z',reason};
   for(const phase of ['initial','deferred'])for(const [table,id]of [['user_sessions',f.actors.replacement.session],['user_role_grants',verifierGrant]])await probe('replacement','verify',verify,table,id,phase);
   await begin(first,'replacement');await execute(first,'replacement','verify',verify);await begin(second,'replacement');const competing=pending(execute(second,'replacement','verify',verify));await observedPeer(second);await first.query('COMMIT');assert.equal((await competing).error?.code,'P2781');await second.query('ROLLBACK');
   assert.equal((await owner.query("SELECT count(*)::integer n FROM eogp.event_readiness_revisions WHERE organization_id=$1 AND stage='verified'",[f.org])).rows[0].n,1);
   for(const action of ['withdraw','retire'])for(const [table,id]of [['user_sessions',f.actors.coordinator.session],['user_role_grants',grants.eventGrant],['user_role_grants',grants.taskGrant]])await probe('coordinator',action,{expectedVersion:4,reason},table,id,'deferred');
   await f.command('coordinator',requirement,'withdraw',{expectedVersion:4,reason});await f.command('performer',requirement,'submit',{expectedVersion:5,expectedTaskRevision:4,evidenceNote:'Synthetic short-validity review evidence',reason});head=6;
   const short={expectedVersion:6,validUntil:new Date(Date.now()+2000).toISOString(),reason},before=await readinessEffects(owner,f.org);await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[mutex]);await begin(first,'replacement');const expiring=pending(execute(first,'replacement','verify',short));await observed(first);const deadline=Date.now()+6000;while(!(await owner.query('SELECT $1::timestamptz<=clock_timestamp() expired',[short.validUntil])).rows[0].expired){assert.ok(Date.now()<deadline);await new Promise(r=>setTimeout(r,20));}await blocker.query('COMMIT');assert.equal((await expiring).error?.code,'P2781');await first.query('ROLLBACK');assert.deepEqual(await readinessEffects(owner,f.org),before,'Validity expiry after effects retained verification');
  }finally{await owner.query('DROP TRIGGER ci_readiness_final_wait ON eogp.audit_events');await owner.query('DROP FUNCTION public.ci_readiness_final_wait()');}
  for(const table of ['audit_events','outbox_events']){
   const failedCommand=randomUUID(),failedInput={expectedVersion:head,reason};
   await owner.query("CREATE FUNCTION public.ci_readiness_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid AND(to_jsonb(NEW)->>'action'='event.readiness.withdraw.v1' OR to_jsonb(NEW)->>'topic'='event.readiness.changed.v1') THEN RAISE EXCEPTION 'Synthetic readiness publication failure';END IF;RETURN NEW;END $$");await owner.query('CREATE TRIGGER ci_readiness_fail BEFORE INSERT ON eogp.'+table+' FOR EACH ROW EXECUTE FUNCTION public.ci_readiness_fail()');
   try{const before=await readinessEffects(owner,f.org);await begin(first,'coordinator');assert.equal((await pending(execute(first,'coordinator','withdraw',failedInput,failedCommand))).error?.code,'P0001');await first.query('ROLLBACK');assert.deepEqual(await readinessEffects(owner,f.org),before);}finally{await first.query('ROLLBACK');await owner.query('DROP TRIGGER ci_readiness_fail ON eogp.'+table);await owner.query('DROP FUNCTION public.ci_readiness_fail()');}
   const retried=await f.command('coordinator',requirement,'withdraw',failedInput,failedCommand);assert.equal(retried.createdNow,true);assert.deepEqual((await f.command('coordinator',requirement,'withdraw',failedInput,failedCommand)).receipt,retried.receipt);head++;
  }
  console.log('PASS actual initial/deferred waits and natural session/event.manage/task.assign/assignee/verifier expiry, reducing withdrawal/retirement, one competing verification, forced audit/outbox failure and exact journal/canonical/history/cache rollback');
 }finally{for(const c of clients){await c.query('ROLLBACK').catch(()=>{});await c.end();}}
}
