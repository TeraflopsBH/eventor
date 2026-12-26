import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {manualFixture} from './manual-allocation-fixture.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function verifyManualContention(owner,env){
 const f=await manualFixture(owner),clients=[];await owner.query('RESET ROLE');
 async function open(){const c=new pg.Client({connectionString:env.ADMIN_URL});await c.connect();clients.push(c);c.pid=(await c.query('SELECT pg_backend_pid() id')).rows[0].id;await c.query('SET ROLE eventor_owner');return c;}
 async function begin(c){await c.query('BEGIN');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,f.actor]);await c.query("SET LOCAL statement_timeout='10s'");}
 const model=async c=>(await c.query('SELECT eogp.build_manual_allocation_model($1,$2,$3,$4,$5,true) result',[f.org,f.actor,f.staffSession,f.eventId,f.sessionId])).rows[0].result;
 const placements=[{participationId:f.guests[0].participationId,targetId:f.seats[0]}];
 const save=async(c,command,head,hash,assigned=placements)=>(await c.query('SELECT eogp.save_manual_allocation($1,$2,$3,$4,$5,$6,$7,NULL,$8,$9::jsonb,$10) result',[f.org,f.actor,f.staffSession,f.eventId,f.sessionId,command,head,hash,JSON.stringify(assigned),'Synthetic observed concurrency'])).rows[0].result;
 async function observed(waiter,blocker){const until=Date.now()+8000;while(Date.now()<until){const r=(await owner.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[waiter.pid])).rows[0];if(r?.wait_event_type==='Lock'&&r.blockers.includes(blocker.pid))return;await pause(10);}throw Error('Expected manual-allocation lock wait was not observed');}
 async function counts(){const value={};for(const table of ['event_allocation_revisions','event_allocations','event_allocation_locks','event_manual_allocation_commands','event_manual_allocation_metadata','event_manual_allocation_reviews','audit_events','outbox_events'])value[table]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') rows FROM eogp.${table} t WHERE organization_id=$1`,[f.org])).rows[0].rows;return value;}
 try{
  const first=await open(),second=await open();await begin(first);const m=await model(first);await first.query('COMMIT');
  const command=randomUUID();await begin(first);const original=await save(first,command,null,m.contextHash);
  await begin(second);const same=save(second,command,null,m.contextHash).then(value=>({value}),error=>({error}));await observed(second,first);await first.query('COMMIT');const recovered=await same;assert.ok(!recovered.error,recovered.error?.message);assert.equal(recovered.value.createdNow,false);assert.deepEqual(recovered.value.receipt,original.receipt);await second.query('COMMIT');
  console.log('PASS observed concurrent identical save: one immutable draft and exact original receipt');
  await begin(first);const winner=await save(first,randomUUID(),original.receipt.revisionId,m.contextHash);
  await begin(second);const competing=save(second,randomUUID(),original.receipt.revisionId,m.contextHash).then(value=>({value}),error=>({error}));await observed(second,first);await first.query('COMMIT');const stale=await competing;assert.equal(stale.error?.code,'P2681',JSON.stringify(stale));await second.query('ROLLBACK');
  console.log('PASS observed competing full-set save: one current head, stale contender rejected');
  // Give each permission its own independently expiring grant. Neither is an
  // implied consequence of the other or of EventManage.
  await owner.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='guest.read'",[f.org,f.role]);
  const guestRole=randomUUID();await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,'CI-GUEST-ONLY','Synthetic independent guest read','event')",[guestRole,f.org]);
  await owner.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'guest.read')",[f.org,guestRole]);
  const guestGrant=(await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$5) RETURNING id",[f.org,f.actor,guestRole,f.eventId,f.prep])).rows[0].id;
  const allocationGrant=(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL',[f.org,f.actor,f.role])).rows[0].id;
  for(const kind of ['session','allocation.manage','guest.read']){
   const table=kind==='session'?'user_sessions':'user_role_grants',id=kind==='session'?f.staffSession:kind==='allocation.manage'?allocationGrant:guestGrant;
   await owner.query(`UPDATE eogp.${table} SET expires_at=clock_timestamp()+interval '750 milliseconds' WHERE id=$1`,[id]);const before=await counts();
   await begin(first);await first.query("SELECT pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||$1::text,0))",[f.org]);
   await begin(second);const pending=save(second,randomUUID(),winner.receipt.revisionId,m.contextHash).then(value=>({value}),error=>({error}));await observed(second,first);
   while(!(await owner.query(`SELECT expires_at<=clock_timestamp() expired FROM eogp.${table} WHERE id=$1`,[id])).rows[0].expired)await pause(20);
   await first.query('COMMIT');const denied=await pending;assert.equal(denied.error?.code,'42501',kind+' natural expiry accepted');await second.query('ROLLBACK');assert.deepEqual(await counts(),before,kind+' expiry left effects');
   await owner.query(`UPDATE eogp.${table} SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1`,[id]);
   console.log('PASS observed '+kind+' natural expiry after actual authority wait with exact business/audit/outbox/review conservation');
  }
 }finally{for(const c of clients){await c.query('ROLLBACK').catch(()=>{});await c.end();}await owner.query('SET ROLE eventor_owner');}
}
