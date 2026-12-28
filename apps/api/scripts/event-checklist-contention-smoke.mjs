import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {checklistFixture} from './event-checklist-fixture.mjs';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export async function verifyChecklistContention(owner,env){
 const f=await checklistFixture(owner),clients=[];
 async function open(url){const c=new pg.Client({connectionString:url});await c.connect();c.pid=(await c.query('SELECT pg_backend_pid() pid')).rows[0].pid;clients.push(c);return c;}
 const first=await open(env.RUNTIME_URL),second=await open(env.RUNTIME_URL),blocker=await open(env.ADMIN_URL);
 const actor=f.actors.coordinator,member=f.actors.performer,reason='Synthetic observed checklist command';
 async function begin(c){await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='15s'");await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,actor.member]);}
 const details={label:'Synthetic ordinary responsibility',dueAt:null,assigneeMembershipId:member.member,reason};
 async function execute(c,kind,task,body,id=randomUUID()){return(await c.query('SELECT eogp.execute_event_checklist($1,$2,$3,$4,$5,$6,$7,$8::jsonb) result',[f.org,actor.member,actor.session,f.eventId,task,id,kind,JSON.stringify(body)])).rows[0].result;}
 const pending=promise=>promise.then(value=>({value}),error=>({error}));
 async function observed(waiter,holder){const until=Date.now()+8000;while(Date.now()<until){const row=(await owner.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[waiter.pid])).rows[0];if(row?.wait_event_type==='Lock'&&row.blockers.includes(holder.pid))return;await pause(10);}throw Error('Checklist lock wait was not observed');}
 async function effects(){const rows={};for(const table of ['event_responsibility_assignments','event_checklist_commands','event_checklist_metadata','event_checklist_history','audit_events','outbox_events','idempotency_records'])rows[table]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') rows FROM eogp.${table} t WHERE organization_id=$1`,[f.org])).rows[0].rows;return rows;}
 async function waitExpired(table,id){const end=Date.now()+6000;while(Date.now()<end){if((await owner.query(`SELECT expires_at<=clock_timestamp() expired FROM eogp.${table} WHERE id=$1`,[id])).rows[0].expired)return;await pause(20);}throw Error('Synthetic authority did not naturally expire');}
 try{
  const id=randomUUID();await begin(first);const original=await execute(first,'create',null,details,id);
  await begin(second);const racing=pending(execute(second,'create',null,details,id));await observed(second,first);await first.query('COMMIT');
  const recovered=await racing;assert.ok(!recovered.error,recovered.error?.message);assert.equal(recovered.value.createdNow,false);assert.deepEqual(recovered.value.receipt,original.receipt);await second.query('COMMIT');
  const task=original.receipt.taskId;
  await begin(first);await execute(first,'update',task,{...details,label:'Synthetic reviewed winning edit',expectedRevision:1,acknowledgedReassignment:false});
  await begin(second);const stale=pending(execute(second,'update',task,{...details,label:'Synthetic stale competing edit',expectedRevision:1,acknowledgedReassignment:false}));
  await observed(second,first);await first.query('COMMIT');assert.equal((await stale).error?.code,'P2711');await second.query('ROLLBACK');
  console.log('PASS observed actual-runtime identical-command serialization/exact original receipt and competing revision CAS; one current task with complete history');
  const actorGrant=(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,actor.member,actor.role])).rows[0].id;
  const target=f.actors.replacement,targetGrant=(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,target.member,target.role])).rows[0].id;
  for(const kind of ['session','task.assign','target.task.perform']){
   const table=kind==='session'?'user_sessions':'user_role_grants',grant=kind==='session'?actor.session:kind==='task.assign'?actorGrant:targetGrant;
   const sessionBefore=kind==='session'?(await owner.query('SELECT to_jsonb(s)-\'expires_at\' data FROM eogp.user_sessions s WHERE id=$1',[grant])).rows[0].data:null;
   await owner.query(`UPDATE eogp.${table} SET expires_at=clock_timestamp()+interval '1 second' WHERE id=$1`,[grant]);const before=await effects();
   await blocker.query('BEGIN');
   if(kind==='target.task.perform')await blocker.query('SELECT 1 FROM eogp.user_role_grants WHERE id=$1 FOR UPDATE',[grant]);
   else await blocker.query("SELECT pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||$1::text,0))",[f.org]);
   await begin(second);const waiting=pending(execute(second,'update',task,{...details,assigneeMembershipId:target.member,expectedRevision:2,acknowledgedReassignment:true}));
   await observed(second,blocker);await waitExpired(table,grant);await blocker.query('COMMIT');assert.equal((await waiting).error?.code,'42501',kind+' expired during a wait was accepted');
   await second.query('ROLLBACK');assert.deepEqual(await effects(),before,kind+' expiry retained effects');
   if(sessionBefore)assert.deepEqual((await owner.query('SELECT to_jsonb(s)-\'expires_at\' data FROM eogp.user_sessions s WHERE id=$1',[grant])).rows[0].data,sessionBefore,'Expiry fixture rewrote session creation/activity proof');
   await owner.query(`UPDATE eogp.${table} SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1`,[grant]);
  }
  console.log('PASS observed natural actual-session/coordinator/target qualification expiry after real lock waits; exact canonical/command/history/audit/outbox/cache rollback and preserved session proof');
  for(const table of ['audit_events','outbox_events']){
   await owner.query(`CREATE FUNCTION public.ci_checklist_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='${f.org}'::uuid THEN RAISE EXCEPTION 'synthetic checklist late publication failure';END IF;RETURN NEW;END $$`);
   await owner.query(`CREATE TRIGGER ci_checklist_fail BEFORE INSERT ON eogp.${table} FOR EACH ROW EXECUTE FUNCTION public.ci_checklist_fail()`);
   try{const before=await effects();await begin(first);await assert.rejects(()=>execute(first,'create',null,details),e=>e.code==='P0001');await first.query('ROLLBACK');assert.deepEqual(await effects(),before,table+' failure left task effects');}
   finally{await owner.query(`DROP TRIGGER ci_checklist_fail ON eogp.${table}`);await owner.query('DROP FUNCTION public.ci_checklist_fail()');}
  }
  const mutex='synthetic-checklist-final:'+f.org;
  await owner.query(`CREATE FUNCTION public.ci_checklist_final_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='${f.org}'::uuid AND NEW.action='event.checklist.create' THEN PERFORM pg_advisory_xact_lock(hashtextextended('${mutex}',0));END IF;RETURN NEW;END $$`);
  await owner.query('CREATE CONSTRAINT TRIGGER ci_checklist_final_wait AFTER INSERT ON eogp.audit_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ci_checklist_final_wait()');
  try{
   for(const kind of ['session','task.assign','target.task.perform']){
    const table=kind==='session'?'user_sessions':'user_role_grants',grant=kind==='session'?actor.session:kind==='task.assign'?actorGrant:targetGrant;
    await owner.query(`UPDATE eogp.${table} SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1`,[grant]);const before=await effects();
    await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[mutex]);
    await begin(first);const waiting=pending(execute(first,'create',null,{...details,assigneeMembershipId:target.member}));
    await observed(first,blocker);await waitExpired(table,grant);await blocker.query('COMMIT');assert.equal((await waiting).error?.code,'42501',kind+' expired during deferred publication was accepted');
    await first.query('ROLLBACK');assert.deepEqual(await effects(),before,kind+' deferred expiry retained effects');
    await owner.query(`UPDATE eogp.${table} SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1`,[grant]);
   }
  }finally{await owner.query('DROP TRIGGER ci_checklist_final_wait ON eogp.audit_events');await owner.query('DROP FUNCTION public.ci_checklist_final_wait()');}
  console.log('PASS forced audit/outbox failure and observed natural session/coordinator/target qualification expiry at deferred final effects; exact complete rollback');
 }finally{for(const c of clients){await c.query('ROLLBACK').catch(()=>{});await c.end();}}
}
