import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {taskAccessFixture} from './task-access-fixture.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function verifyTaskAccessContention(owner,env){
 const f=await taskAccessFixture(owner),a=f.actors.coordinator,clients=[];
 async function open(url){const c=new pg.Client({connectionString:url});await c.connect();c.pid=(await c.query('SELECT pg_backend_pid() pid')).rows[0].pid;clients.push(c);return c;}
 const first=await open(env.RUNTIME_URL),second=await open(env.RUNTIME_URL),blocker=await open(env.ADMIN_URL);
 async function begin(c){await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='15s'");await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,a.member]);}
 const args=task=>[f.org,a.member,a.session,f.eventId,task];
 async function create(c){return(await c.query("SELECT eogp.execute_event_checklist($1,$2,$3,$4,NULL,$5,'create',$6::jsonb) result",[f.org,a.member,a.session,f.eventId,randomUUID(),JSON.stringify({label:'Synthetic contended task access',dueAt:null,assigneeMembershipId:null,reason:'Synthetic separately prepared responsibility'})])).rows[0].result.receipt.taskId;}
 const input=()=>({membershipId:f.actors.performer.member,expectedRevision:1,expiresAt:null,reason:'Synthetic independently reviewed access'});
 const review=async(c,task,body)=>(await c.query("SELECT eogp.review_task_access($1,$2,$3,$4,$5,'grant',$6::jsonb) result",[...args(task),JSON.stringify(body)])).rows[0].result;
 const execute=async(c,task,body,fingerprint,id=randomUUID())=>(await c.query("SELECT eogp.execute_task_access($1,$2,$3,$4,$5,$6,'grant',$7::jsonb,$8) result",[...args(task),id,JSON.stringify(body),fingerprint])).rows[0].result;
 const pending=p=>p.then(value=>({value}),error=>({error}));
 async function observed(c){const end=Date.now()+8000;while(Date.now()<end){const row=(await owner.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[c.pid])).rows[0];if(row?.wait_event_type==='Lock'&&row.blockers.length)return;await pause(10);}throw Error('Actual task-access database lock wait was not observed');}
 async function effects(){const result={};for(const table of ['roles','role_permissions','user_role_grants','event_responsibility_assignments','event_checklist_metadata','event_checklist_history','audit_events','outbox_events','idempotency_records'])result[table]=(await owner.query("SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') rows FROM eogp."+table+" t WHERE organization_id=$1",[f.org])).rows[0].rows;return result;}
 async function expired(table,id){const end=Date.now()+6000;while(Date.now()<end){if((await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.'+table+' WHERE id=$1',[id])).rows[0].expired)return;await pause(20);}throw Error('Natural task-access expiry was not observed');}
 try{
  await begin(first);const task=await create(first),body=input(),r=await review(first,task,body);await first.query('COMMIT');
  const command=randomUUID();await begin(first);const original=await execute(first,task,body,r.reviewFingerprint,command);
  await begin(second);const race=pending(execute(second,task,body,r.reviewFingerprint,command));await observed(second);await first.query('COMMIT');const retried=await race;
  assert.ok(!retried.error,retried.error?.message);assert.equal(retried.value.createdNow,false);assert.deepEqual(retried.value.receipt,original.receipt);await second.query('COMMIT');
  await begin(first);const t2=await create(first),b2=input(),r2=await review(first,t2,b2);await first.query('COMMIT');
  await begin(first);await execute(first,t2,b2,r2.reviewFingerprint);
  await begin(second);const competing=pending(execute(second,t2,b2,r2.reviewFingerprint));await observed(second);await first.query('COMMIT');assert.equal((await competing).error?.code,'P2721');await second.query('ROLLBACK');
  console.log('PASS observed actual-runtime same-command serialization and original receipt, competing explicit grants refuse duplicate current source');
  for(const kind of ['session','organization.manage/task.perform','task.assign']){
   await begin(first);const task=await create(first),body=input(),r=await review(first,task,body);await first.query('COMMIT');
   const table=kind==='session'?'user_sessions':'user_role_grants',id=kind==='session'?a.session:kind==='task.assign'?f.assignmentGrant:f.issuerGrant;
   await owner.query('UPDATE eogp.'+table+" SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[id]);const before=await effects();
   await blocker.query('BEGIN');await blocker.query("SELECT pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||$1,0))",[f.org]);
   await begin(first);const waiting=pending(execute(first,task,body,r.reviewFingerprint));await observed(first);await expired(table,id);await blocker.query('COMMIT');
   assert.equal((await waiting).error?.code,'42501',kind);await first.query('ROLLBACK');assert.deepEqual(await effects(),before);
   await owner.query('UPDATE eogp.'+table+' SET expires_at='+ (kind==='session'?"clock_timestamp()+interval '1 hour'":'NULL')+' WHERE id=$1',[id]);
  }
  console.log('PASS observed natural actual-session/independent issuer/scoped coordinator expiry after lock waits, exact complete rollback');
  await begin(first);const targetTask=await create(first),targetBody=input(),targetReview=await review(first,targetTask,targetBody);await first.query('COMMIT');
  await blocker.query('BEGIN');await blocker.query("UPDATE eogp.organization_memberships SET status='suspended' WHERE organization_id=$1 AND id=$2",[f.org,f.actors.performer.member]);
  const beforeTarget=await effects();await begin(first);const targetWait=pending(execute(first,targetTask,targetBody,targetReview.reviewFingerprint));await observed(first);await blocker.query('COMMIT');assert.equal((await targetWait).error?.code,'42501');await first.query('ROLLBACK');
  const afterTarget=await effects();assert.deepEqual(afterTarget,beforeTarget,'Target denial kept access effects');
  await owner.query("UPDATE eogp.organization_memberships SET status='active' WHERE organization_id=$1 AND id=$2",[f.org,f.actors.performer.member]);
  console.log('PASS observed recipient suspension behind the actual membership lock; no role/grant/audit/outbox effects');
  for(const table of ['audit_events','outbox_events']){
   await owner.query("CREATE FUNCTION public.ci_task_access_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid AND (to_jsonb(NEW)->>'action'='event.task_access.grant.v1' OR to_jsonb(NEW)->>'topic'='event.task_access.changed.v1') THEN RAISE EXCEPTION 'Synthetic task access effect failure';END IF;RETURN NEW;END $$");
   await owner.query('CREATE TRIGGER ci_task_access_fail BEFORE INSERT ON eogp.'+table+' FOR EACH ROW EXECUTE FUNCTION public.ci_task_access_fail()');
   try{await begin(first);const task=await create(first);await first.query('COMMIT');const body=input();await begin(first);const r=await review(first,task,body);await first.query('COMMIT');const before=await effects();
    await begin(first);const failed=await pending(execute(first,task,body,r.reviewFingerprint));assert.equal(failed.error?.code,'P0001');await first.query('ROLLBACK');assert.deepEqual(await effects(),before);
   }finally{await first.query('ROLLBACK');await owner.query('DROP TRIGGER ci_task_access_fail ON eogp.'+table);await owner.query('DROP FUNCTION public.ci_task_access_fail()');}
  }
  const mutex='synthetic-task-access-final:'+f.org;
  await owner.query("CREATE FUNCTION public.ci_task_access_final_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid AND NEW.action='event.task_access.grant.v1' THEN PERFORM pg_advisory_xact_lock(hashtextextended('"+mutex+"',0));END IF;RETURN NEW;END $$");
  await owner.query('CREATE CONSTRAINT TRIGGER ci_task_access_final_wait AFTER INSERT ON eogp.audit_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ci_task_access_final_wait()');
  try{
   for(const kind of ['session','issuer','grant lifetime']){
    await begin(first);const task=await create(first);await first.query('COMMIT');
    const table=kind==='session'?'user_sessions':'user_role_grants',id=kind==='session'?a.session:f.issuerGrant,body=input();
    if(kind==='grant lifetime')body.expiresAt=new Date(Date.now()+2500).toISOString();
    if(kind==='issuer'){
     await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[id]);
     body.expiresAt=new Date(Date.now()+1500).toISOString();
    }
    await begin(first);const r=await review(first,task,body);await first.query('COMMIT');
    if(kind==='session')await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[id]);
    const before=await effects();await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[mutex]);
    await begin(first);const waiting=pending(execute(first,task,body,r.reviewFingerprint));await observed(first);
    if(kind==='grant lifetime'){while(Date.now()<=Date.parse(body.expiresAt))await pause(20);}else await expired(table,id);
    await blocker.query('COMMIT');const denied=await waiting;assert.ok(['42501','P2533'].includes(denied.error?.code),kind+': '+denied.error?.message);await first.query('ROLLBACK');assert.deepEqual(await effects(),before);
    if(kind!=='grant lifetime')await owner.query('UPDATE eogp.'+table+' SET expires_at='+(kind==='session'?"clock_timestamp()+interval '1 hour'":'NULL')+' WHERE id=$1',[id]);
   }
  }finally{await first.query('ROLLBACK');await blocker.query('ROLLBACK');await owner.query('DROP TRIGGER ci_task_access_final_wait ON eogp.audit_events');await owner.query('DROP FUNCTION public.ci_task_access_final_wait()');}
  console.log('PASS forced audit/outbox failures and observed natural session/issuer/new-grant lifetime expiry after deferred effects; entire role/permission/grant/journal/publication effects roll back');
 }finally{for(const c of clients){await c.query('ROLLBACK').catch(()=>{});await c.end();}}
}
