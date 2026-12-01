import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
const org='10000000-0000-0000-0000-00000000000a',actor=randomUUID(),user=randomUUID(),role=randomUUID(),canary='PRIVATE-EVENT-CHANGE-REVIEW-CANARY';
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL}),observer=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});let api,pool;
try{
 await owner.connect();await owner.query('SET ROLE eventor_owner');await runtime.connect();await observer.connect();await runtime.query("SET statement_timeout='10s'");
 const context=async client=>client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);
 const own=async operation=>{await owner.query('BEGIN');try{await context(owner);const result=await operation();await owner.query('COMMIT');return result;}catch(error){await owner.query('ROLLBACK');throw error;}};
 await own(async()=>{
  await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic event review operator','active')",[user,`event-review-${user}@example.invalid`]);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,org,user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic exact event change role','event')",[role,org,`CI-EVENT-REVIEW-${role}`]);
  await owner.query("INSERT INTO eogp.role_permissions SELECT $1,$2,code FROM unnest(ARRAY['event.manage','event.cancellation.initiate','event.cancellation.approve','event.cancellation.execute','event.postponement.manage']) code",[org,role]);
 });
 const waitForLock=async()=>{for(let n=0;n<120;n++){await observer.query('SELECT pg_stat_clear_snapshot()');if((await observer.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1',[runtime.processID])).rows[0]?.wait_event_type==='Lock')return;await new Promise(resolve=>setTimeout(resolve,25));}throw new Error('event change operation did not wait on event lock');};
 let evidenceEvent;
 const cases=[...['cancel','postpone'].flatMap(kind=>['submit','approve','execute'].map(action=>({kind,action}))),{kind:'reschedule',action:'requests'},{kind:'cancel',action:'decisions'}];
 for(const {kind,action} of cases){
  const event=randomUUID(),schedule=randomUUID();let request,grant;
  const internal=Buffer.concat([Buffer.from('EV1'),Buffer.alloc(28),Buffer.from(canary)]);
  await own(async()=>{
   await owner.query("INSERT INTO eogp.events(id,organization_id,event_code,title,status,created_by_membership_id) VALUES($1,$2,$3,'Synthetic event review','planned',$4)",[event,org,`CI-EVENT-REVIEW-${event}`,actor]);
   await owner.query("INSERT INTO eogp.event_schedule_revisions(id,organization_id,event_id,revision_number,schedule_kind,starts_at,ends_at,timezone_name,venue_summary,schedule_snapshot,created_by_membership_id) VALUES($1,$2,$3,1,'original','2099-03-10 08:00Z','2099-03-10 10:00Z','Europe/Sarajevo',$4,$4,$5)",[schedule,org,event,JSON.stringify({private:canary}),actor]);
   grant=(await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$2) RETURNING id",[org,actor,role,event])).rows[0].id;
   if(action!=='submit'){
    request=(await owner.query('SELECT eogp.submit_event_change_request($1,$2,$3,$4,1,$5,$6,$7,$8) AS data',[org,event,actor,kind,'synthetic_review',internal,'Synthetic public event change',kind==='reschedule'?JSON.stringify({startsAt:'2099-04-10T08:00:00Z',endsAt:'2099-04-10T10:00:00Z',timezone:'Europe/Sarajevo',venueSummary:{private:canary}}):null])).rows[0].data.changeRequestId;
    if(action==='execute'||action==='decisions')await owner.query("SELECT eogp.decide_event_change_request($1,$2,$3,'approved',$4)",[org,request,actor,canary]);
    if(action==='decisions')await owner.query('SELECT eogp.execute_event_change_request($1,$2,$3,1,NULL,false,ARRAY[]::uuid[])',[org,request,actor]);
   }
   await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND id=$2",[org,grant]);
  });
  const commands={submit:{sql:'SELECT eogp.submit_event_change_request($1,$2,$3,$4,1,$5,$6,$7,NULL) AS data',args:[org,event,actor,kind,'synthetic_expiry',internal,'Synthetic public event change']},approve:{sql:"SELECT eogp.decide_event_change_request($1,$2,$3,'approved',$4) AS data",args:[org,request,actor,canary]},execute:{sql:'SELECT eogp.execute_event_change_request($1,$2,$3,1,NULL,false,ARRAY[]::uuid[]) AS data',args:[org,request,actor]},requests:{sql:'SELECT eogp.list_event_change_requests($1,$2,$3,0) AS data',args:[org,event,actor]},decisions:{sql:'SELECT eogp.list_event_change_decisions($1,$2,$3,0) AS data',args:[org,event,actor]}};
  const command=commands[action];
  await owner.query('BEGIN');await context(owner);await owner.query('SELECT 1 FROM eogp.events WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,event]);
  await runtime.query('BEGIN');await context(runtime);const pending=runtime.query(command.sql,command.args).then(result=>({result}),error=>({error}));
  try{await waitForLock();const remaining=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 remaining FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[org,grant])).rows[0].remaining;await new Promise(resolve=>setTimeout(resolve,remaining+60));}finally{await owner.query('COMMIT');}
  assert.equal((await pending).error?.code,'42501',`${kind}/${action} authorized expired permission after the event lock`);await runtime.query('ROLLBACK');
  await own(async()=>{
   if(action==='submit')assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.event_change_requests WHERE organization_id=$1 AND event_id=$2',[org,event])).rows[0].n,0);
   if(action==='approve')assert.equal((await owner.query('SELECT status FROM eogp.event_change_requests WHERE organization_id=$1 AND id=$2',[org,request])).rows[0].status,'submitted');
   if(action==='execute')assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.event_decisions WHERE organization_id=$1 AND event_id=$2',[org,event])).rows[0].n,0);
   await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[org,grant]);
  });
  // The same scoped command remains usable with current non-expired authority.
  await runtime.query('BEGIN');await context(runtime);const result=(await runtime.query(command.sql,command.args)).rows[0].data;await runtime.query('COMMIT');
  assert.ok(!JSON.stringify(result).includes(canary),`${action} leaked private data`);
  if(action==='requests'){assert.equal(result.requests.length,1);assert.ok(result.requests[0].replacementSchedule);assert.equal(result.requests[0].canApprove,true);assert.equal(result.canSubmitPostponement,false);}
  if(action==='decisions'){assert.equal(result.decisions.length,1);assert.equal(result.decisions[0].decisionKind,'cancelled');assert.equal(result.decisions[0].originalSchedule.scheduleRevisionId,schedule);evidenceEvent=event;}
  console.log(`PASS observed ${kind}/${action} expiry denial without partial effect, followed by authorized success`);
 }
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});api=buildApi({pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:user}),verifyMutationOrigin:async()=>true});
 for(const path of ['change-requests','change-decisions']){const read=await api.inject({method:'GET',url:`/events/${evidenceEvent}/${path}`});assert.equal(read.statusCode,200,read.body);assert.ok(!read.body.includes(canary));assert.match(read.headers['cache-control'],/no-store/);}
 await own(()=>owner.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='event.manage'",[org,role]));
 assert.equal((await api.inject({method:'GET',url:`/events/${evidenceEvent}/change-decisions`})).statusCode,403);
 console.log('PASS current exact event authority and allowlisted public decision/schedule facts in real PostgreSQL API reads');
}finally{if(api)await api.close();if(pool)await pool.end();await Promise.allSettled([runtime,owner].map(c=>c.query('ROLLBACK')));await Promise.allSettled([runtime,owner,observer].map(c=>c.end()));}
