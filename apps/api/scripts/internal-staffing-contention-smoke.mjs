import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {productionDependencyFixture} from './production-dependencies-fixture.mjs';
import {staffingEffects} from './internal-staffing-fixture.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function verifyStaffingContention(owner,env){
 const f=await productionDependencyFixture(owner),a=f.actors.coordinator,clients=[];
 async function open(url){const c=new pg.Client({connectionString:url});await c.connect();c.pid=(await c.query('SELECT pg_backend_pid() pid')).rows[0].pid;clients.push(c);return c;}
 const first=await open(env.RUNTIME_URL),second=await open(env.RUNTIME_URL),blocker=await open(env.ADMIN_URL);
 const args=[f.org,a.member,a.session,f.eventId],reason='Synthetic contended staffing';
 async function begin(c){await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='15s'");await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,a.member]);}
 const save=expectedVersion=>({expectedVersion,timetableVersion:3,slots:[{taskId:f.tasks[0],startsAt:'2032-01-01T07:00:00Z',endsAt:'2032-01-01T10:00:00Z',breaks:[]}],reason});
 const execute=async(c,input,id=randomUUID())=>(await c.query("SELECT eogp.execute_event_staffing($1,$2,$3,$4,$5,'save',$6::jsonb) result",[...args,id,JSON.stringify(input)])).rows[0].result;
 const pending=p=>p.then(value=>({value}),error=>({error}));
 async function observed(c){const end=Date.now()+8000;while(Date.now()<end){const row=(await owner.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[c.pid])).rows[0];if(row?.wait_event_type==='Lock'&&row.blockers.length)return;await pause(10);}throw Error('Actual timetable database wait not observed');}
 async function expired(table,id){const end=Date.now()+6000;while(Date.now()<end){if((await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.'+table+' WHERE id=$1',[id])).rows[0].expired)return;await pause(20);}throw Error('Natural timetable expiry not observed');}
 const assign=(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,a.member,a.role])).rows[0].id;
 try{
  const id=randomUUID();await begin(first);const original=await execute(first,save(0),id);
  await begin(second);const retry=pending(execute(second,save(0),id));await observed(second);await first.query('COMMIT');const recovered=await retry;assert.ok(!recovered.error,recovered.error?.message);assert.equal(recovered.value.createdNow,false);assert.deepEqual(recovered.value.receipt,original.receipt);await second.query('COMMIT');
  await begin(first);await execute(first,save(1));await begin(second);const race=pending(execute(second,save(1)));await observed(second);await first.query('COMMIT');assert.equal((await race).error?.code,'P2761');await second.query('ROLLBACK');
  console.log('PASS observed staffing same-command serialization/exact original receipt and expected-version race');
  await begin(first);const state=(await first.query('SELECT eogp.read_event_staffing($1,$2,$3,$4) result',args)).rows[0].result;
  const reviewed=(await first.query("SELECT eogp.execute_event_staffing($1,$2,$3,$4,$5,'review',$6::jsonb) result",[...args,randomUUID(),JSON.stringify({expectedVersion:2,sourceFingerprint:state.revision.sourceFingerprint,acknowledgedUnplanned:true,reason})])).rows[0].result;await first.query('COMMIT');
  const publish=async c=>(await c.query("SELECT eogp.execute_event_staffing($1,$2,$3,$4,$5,'publish',$6::jsonb) result",[...args,randomUUID(),JSON.stringify({expectedVersion:3,sourceFingerprint:reviewed.receipt.sourceFingerprint,reason})])).rows[0].result;
  await begin(first);await publish(first);await begin(second);const publicationRace=pending(publish(second));await observed(second);await first.query('COMMIT');assert.equal((await publicationRace).error?.code,'P2761');await second.query('ROLLBACK');
  assert.equal((await owner.query("SELECT count(*)::integer n FROM eogp.event_staffing_revisions WHERE organization_id=$1 AND event_id=$2 AND stage='published'",[f.org,f.eventId])).rows[0].n,1);
  console.log('PASS observed concurrent internal staffing publication CAS; exactly one publication and one published staffing head');

  const ownFirst=await open(env.RUNTIME_URL),ownSecond=await open(env.RUNTIME_URL),performer=f.actors.performer;
  const beginOwn=async c=>{await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='15s'");await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,performer.member]);};
  const respond=async(c)=>(await c.query("SELECT eogp.execute_event_staffing($1,$2,$3,$4,$5,'acknowledge',$6::jsonb) result",[f.org,performer.member,performer.session,f.eventId,randomUUID(),JSON.stringify({publicationVersion:4,taskId:f.tasks[0],expectedResponseRevision:0,reason})])).rows[0].result;
  await beginOwn(ownFirst);await respond(ownFirst);await beginOwn(ownSecond);const responseRace=pending(respond(ownSecond));await observed(ownSecond);await ownFirst.query('COMMIT');assert.equal((await responseRace).error?.code,'P2761');await ownSecond.query('ROLLBACK');
  assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.event_staffing_responses WHERE organization_id=$1',[f.org])).rows[0].n,1);
  console.log('PASS observed concurrent own staff reply CAS; one response only');
  for(const [kind,table,id]of [['session','user_sessions',a.session],['event.manage','user_role_grants',f.plannerGrant],['task.assign','user_role_grants',assign]]){
   await owner.query('UPDATE eogp.'+table+" SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[id]);const before=await staffingEffects(owner,f.org);
   await blocker.query('BEGIN');await blocker.query("SELECT pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||$1,0))",[f.org]);
   await begin(first);const waiting=pending(execute(first,save(4)));await observed(first);await expired(table,id);await blocker.query('COMMIT');assert.equal((await waiting).error?.code,'42501',kind);await first.query('ROLLBACK');assert.deepEqual(await staffingEffects(owner,f.org),before);
   await owner.query('UPDATE eogp.'+table+' SET expires_at='+(kind==='session'?"clock_timestamp()+interval '1 hour'":'NULL')+' WHERE id=$1',[id]);
  }
  for(const table of ['audit_events','outbox_events']){
   await owner.query("CREATE FUNCTION public.ci_staffing_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid AND(to_jsonb(NEW)->>'action'='event.staffing.draft.v1' OR to_jsonb(NEW)->>'topic'='event.staffing.changed.v1') THEN RAISE EXCEPTION 'Synthetic timetable publication failure';END IF;RETURN NEW;END $$");
   await owner.query('CREATE TRIGGER ci_staffing_fail BEFORE INSERT ON eogp.'+table+' FOR EACH ROW EXECUTE FUNCTION public.ci_staffing_fail()');
   try{const before=await staffingEffects(owner,f.org);await begin(first);assert.equal((await pending(execute(first,save(4)))).error?.code,'P0001');await first.query('ROLLBACK');assert.deepEqual(await staffingEffects(owner,f.org),before);}
   finally{await first.query('ROLLBACK');await owner.query('DROP TRIGGER ci_staffing_fail ON eogp.'+table);await owner.query('DROP FUNCTION public.ci_staffing_fail()');}
  }
  const mutex='synthetic-internal-staffing-deferred:'+f.org;
  await owner.query("CREATE FUNCTION public.ci_staffing_final_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid AND NEW.action='event.staffing.draft.v1' THEN PERFORM pg_advisory_xact_lock(hashtextextended('"+mutex+"',0));END IF;RETURN NEW;END $$");
  await owner.query('CREATE CONSTRAINT TRIGGER ci_staffing_final_wait AFTER INSERT ON eogp.audit_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ci_staffing_final_wait()');
  try{
   for(const [kind,table,id]of [['session','user_sessions',a.session],['event.manage','user_role_grants',f.plannerGrant],['task.assign','user_role_grants',assign]]){
    await owner.query('UPDATE eogp.'+table+" SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[id]);const before=await staffingEffects(owner,f.org);
    await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[mutex]);
    await begin(first);const waiting=pending(execute(first,save(4)));await observed(first);await expired(table,id);await blocker.query('COMMIT');assert.equal((await waiting).error?.code,'42501',kind);await first.query('ROLLBACK');assert.deepEqual(await staffingEffects(owner,f.org),before);
    await owner.query('UPDATE eogp.'+table+' SET expires_at='+(kind==='session'?"clock_timestamp()+interval '1 hour'":'NULL')+' WHERE id=$1',[id]);
   }
  }finally{await blocker.query('ROLLBACK');await owner.query('DROP TRIGGER ci_staffing_final_wait ON eogp.audit_events');await owner.query('DROP FUNCTION public.ci_staffing_final_wait()');}
  const ownGrant=(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,performer.member,performer.role])).rows[0].id;
  const ownMutex='synthetic-staff-response-deferred:'+f.org;
  await owner.query("CREATE FUNCTION public.ci_staffing_own_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid AND NEW.action='event.staffing.response.v1' THEN IF NOT EXISTS(SELECT 1 FROM eogp.event_staffing_responses WHERE organization_id=NEW.organization_id AND command_id=(NEW.safe_metadata->>'commandId')::uuid) THEN RAISE EXCEPTION 'Synthetic response effect missing';END IF;PERFORM pg_advisory_xact_lock(hashtextextended('"+ownMutex+"',0));END IF;RETURN NEW;END $$");
  await owner.query('CREATE CONSTRAINT TRIGGER ci_staffing_own_wait AFTER INSERT ON eogp.audit_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ci_staffing_own_wait()');
  try{for(const [kind,table,id]of [['session','user_sessions',performer.session],['task.perform','user_role_grants',ownGrant]]){
   await owner.query('UPDATE eogp.'+table+" SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[id]);const before=await staffingEffects(owner,f.org);await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[ownMutex]);await beginOwn(ownFirst);
   const waiting=pending(ownFirst.query("SELECT eogp.execute_event_staffing($1,$2,$3,$4,$5,'unavailable',$6::jsonb) result",[f.org,performer.member,performer.session,f.eventId,randomUUID(),JSON.stringify({publicationVersion:4,taskId:f.tasks[0],expectedResponseRevision:1,reason})]));await observed(ownFirst);await expired(table,id);await blocker.query('COMMIT');assert.equal((await waiting).error?.code,'42501',kind);await ownFirst.query('ROLLBACK');assert.deepEqual(await staffingEffects(owner,f.org),before);await owner.query('UPDATE eogp.'+table+' SET expires_at='+(kind==='session'?"clock_timestamp()+interval '1 hour'":'NULL')+' WHERE id=$1',[id]);
  }}finally{await blocker.query('ROLLBACK');await owner.query('DROP TRIGGER ci_staffing_own_wait ON eogp.audit_events');await owner.query('DROP FUNCTION public.ci_staffing_own_wait()');}
  console.log('PASS observed own-session/task.perform expiry after actual response effects at deferred audit wait; complete response/audit/outbox rollback');
  console.log('PASS observed natural actual-session/event.manage/task.assign expiry after locks and deferred effects; forced audit/outbox failures fully roll back staffing revisions/responses and all domain effects');
 }finally{for(const c of clients){await c.query('ROLLBACK').catch(()=>{});await c.end();}}
}
