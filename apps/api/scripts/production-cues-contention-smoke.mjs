import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {productionDependencyFixture} from './production-dependencies-fixture.mjs';
import {cueEffects} from './production-cues-fixture.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function verifyProductionCueContention(owner,env){
 const f=await productionDependencyFixture(owner),a=f.actors.coordinator,clients=[];
 async function open(url){const c=new pg.Client({connectionString:url});await c.connect();c.pid=(await c.query('SELECT pg_backend_pid() pid')).rows[0].pid;clients.push(c);return c;}
 const first=await open(env.RUNTIME_URL),second=await open(env.RUNTIME_URL),blocker=await open(env.ADMIN_URL);
 const args=[f.org,a.member,a.session,f.eventId],reason='Synthetic contended timetable';
 async function begin(c){await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='15s'");await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,a.member]);}
 const save=expectedVersion=>({expectedVersion,timetableVersion:3,cues:[{taskId:f.tasks[0],sessionId:null,kind:'briefing',instruction:'Synthetic contended cue'}],reason});
 const execute=async(c,input,id=randomUUID())=>(await c.query("SELECT eogp.execute_run_sheet($1,$2,$3,$4,$5,'save',$6::jsonb) result",[...args,id,JSON.stringify(input)])).rows[0].result;
 const pending=p=>p.then(value=>({value}),error=>({error}));
 async function observed(c){const end=Date.now()+8000;while(Date.now()<end){const row=(await owner.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[c.pid])).rows[0];if(row?.wait_event_type==='Lock'&&row.blockers.length)return;await pause(10);}throw Error('Actual timetable database wait not observed');}
 async function expired(table,id){const end=Date.now()+6000;while(Date.now()<end){if((await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.'+table+' WHERE id=$1',[id])).rows[0].expired)return;await pause(20);}throw Error('Natural timetable expiry not observed');}
 const assign=(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,a.member,a.role])).rows[0].id;
 try{
  const id=randomUUID();await begin(first);const original=await execute(first,save(0),id);
  await begin(second);const retry=pending(execute(second,save(0),id));await observed(second);await first.query('COMMIT');const recovered=await retry;assert.ok(!recovered.error,recovered.error?.message);assert.equal(recovered.value.createdNow,false);assert.deepEqual(recovered.value.receipt,original.receipt);await second.query('COMMIT');
  await begin(first);await execute(first,save(1));await begin(second);const race=pending(execute(second,save(1)));await observed(second);await first.query('COMMIT');assert.equal((await race).error?.code,'P2751');await second.query('ROLLBACK');
  console.log('PASS observed run-sheet same-command serialization/exact original receipt and expected-version race');
  await begin(first);const state=(await first.query('SELECT eogp.read_run_sheet($1,$2,$3,$4) result',args)).rows[0].result;
  const reviewed=(await first.query("SELECT eogp.execute_run_sheet($1,$2,$3,$4,$5,'review',$6::jsonb) result",[...args,randomUUID(),JSON.stringify({expectedVersion:2,sourceFingerprint:state.revision.sourceFingerprint,reason})])).rows[0].result;await first.query('COMMIT');
  const publish=async c=>(await c.query("SELECT eogp.execute_run_sheet($1,$2,$3,$4,$5,'publish',$6::jsonb) result",[...args,randomUUID(),JSON.stringify({expectedVersion:3,sourceFingerprint:reviewed.receipt.sourceFingerprint,reason})])).rows[0].result;
  await begin(first);await publish(first);await begin(second);const publicationRace=pending(publish(second));await observed(second);await first.query('COMMIT');assert.equal((await publicationRace).error?.code,'P2751');await second.query('ROLLBACK');
  assert.equal((await owner.query("SELECT count(*)::integer n FROM eogp.event_run_sheet_revisions WHERE organization_id=$1 AND event_id=$2 AND stage='published'",[f.org,f.eventId])).rows[0].n,1);
  console.log('PASS observed concurrent internal run-sheet publication CAS; exactly one publication and one published run-sheet head');

  const perform=async(c)=>(await c.query("SELECT eogp.execute_run_sheet($1,$2,$3,$4,$5,'start',$6::jsonb) result",[...args,randomUUID(),JSON.stringify({publicationVersion:4,taskId:f.tasks[0],expectedActualRevision:0,reason})])).rows[0].result;
  await begin(first);await perform(first);await begin(second);const actualRace=pending(perform(second));await observed(second);await first.query('COMMIT');assert.equal((await actualRace).error?.code,'P2751');await second.query('ROLLBACK');
  assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.event_cue_actual_revisions WHERE organization_id=$1',[f.org])).rows[0].n,1);
  console.log('PASS observed concurrent explicit cue start CAS; one actual record only');
  for(const [kind,table,id]of [['session','user_sessions',a.session],['event.manage','user_role_grants',f.plannerGrant],['task.assign','user_role_grants',assign]]){
   await owner.query('UPDATE eogp.'+table+" SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[id]);const before=await cueEffects(owner,f.org);
   await blocker.query('BEGIN');await blocker.query("SELECT pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||$1,0))",[f.org]);
   await begin(first);const waiting=pending(execute(first,save(4)));await observed(first);await expired(table,id);await blocker.query('COMMIT');assert.equal((await waiting).error?.code,'42501',kind);await first.query('ROLLBACK');assert.deepEqual(await cueEffects(owner,f.org),before);
   await owner.query('UPDATE eogp.'+table+' SET expires_at='+(kind==='session'?"clock_timestamp()+interval '1 hour'":'NULL')+' WHERE id=$1',[id]);
  }
  for(const table of ['audit_events','outbox_events']){
   await owner.query("CREATE FUNCTION public.ci_cue_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid AND(to_jsonb(NEW)->>'action'='event.run_sheet.draft.v1' OR to_jsonb(NEW)->>'topic'='event.run_sheet.changed.v1') THEN RAISE EXCEPTION 'Synthetic timetable publication failure';END IF;RETURN NEW;END $$");
   await owner.query('CREATE TRIGGER ci_cue_fail BEFORE INSERT ON eogp.'+table+' FOR EACH ROW EXECUTE FUNCTION public.ci_cue_fail()');
   try{const before=await cueEffects(owner,f.org);await begin(first);assert.equal((await pending(execute(first,save(4)))).error?.code,'P0001');await first.query('ROLLBACK');assert.deepEqual(await cueEffects(owner,f.org),before);}
   finally{await first.query('ROLLBACK');await owner.query('DROP TRIGGER ci_cue_fail ON eogp.'+table);await owner.query('DROP FUNCTION public.ci_cue_fail()');}
  }
  const mutex='synthetic-production-cue-deferred:'+f.org;
  await owner.query("CREATE FUNCTION public.ci_cue_final_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid AND NEW.action='event.run_sheet.draft.v1' THEN PERFORM pg_advisory_xact_lock(hashtextextended('"+mutex+"',0));END IF;RETURN NEW;END $$");
  await owner.query('CREATE CONSTRAINT TRIGGER ci_cue_final_wait AFTER INSERT ON eogp.audit_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ci_cue_final_wait()');
  try{
   for(const [kind,table,id]of [['session','user_sessions',a.session],['event.manage','user_role_grants',f.plannerGrant],['task.assign','user_role_grants',assign]]){
    await owner.query('UPDATE eogp.'+table+" SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[id]);const before=await cueEffects(owner,f.org);
    await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[mutex]);
    await begin(first);const waiting=pending(execute(first,save(4)));await observed(first);await expired(table,id);await blocker.query('COMMIT');assert.equal((await waiting).error?.code,'42501',kind);await first.query('ROLLBACK');assert.deepEqual(await cueEffects(owner,f.org),before);
    await owner.query('UPDATE eogp.'+table+' SET expires_at='+(kind==='session'?"clock_timestamp()+interval '1 hour'":'NULL')+' WHERE id=$1',[id]);
   }
  }finally{await blocker.query('ROLLBACK');await owner.query('DROP TRIGGER ci_cue_final_wait ON eogp.audit_events');await owner.query('DROP FUNCTION public.ci_cue_final_wait()');}
  console.log('PASS observed natural actual-session/event.manage/task.assign expiry after locks and deferred effects; forced audit/outbox failures fully roll back cue revisions/actuals and all domain effects');
 }finally{for(const c of clients){await c.query('ROLLBACK').catch(()=>{});await c.end();}}
}
