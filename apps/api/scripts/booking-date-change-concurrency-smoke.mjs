import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
const org='11111111-1111-4111-8111-111111111111',booking='73000000-0000-4000-8000-000000000001',actor=randomUUID(),user=randomUUID(),role=randomUUID(),grant=randomUUID();
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL}),observer=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
let pool,api;
const context=client=>client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);
async function own(operation){await owner.query('BEGIN');try{await context(owner);const result=await operation();await owner.query('COMMIT');return result;}catch(error){await owner.query('ROLLBACK');throw error;}}
try{
 await Promise.all([owner.connect(),runtime.connect(),observer.connect()]);await owner.query('SET ROLE eventor_owner');await runtime.query("SET statement_timeout='10s'");
 await own(async()=>{
  await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic date reviewer','active')",[user,`date-${user}@example.invalid`]);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,org,user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic date review','booking')",[role,org,`CI-DATE-${role}`]);
  await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.manage')",[org,role]);
  await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES($1,$2,$3,$4,'booking',$5,$3)",[grant,org,actor,role,booking]);
 });
 const target='2027-03-05T10:00:00.000Z';
 const preview=async()=>own(async()=>(await owner.query('SELECT eogp.preview_booking_date_change($1,$2,$3,$4) AS result',[org,booking,actor,target])).rows[0].result);
 for(const [operation,lock] of [['context','booking'],['preview','booking'],['record','booking'],['record','snapshot']]){
  const review=await preview();
  const baseline=await own(async()=>{
   await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '1 second' WHERE organization_id=$1 AND id=$2",[org,grant]);
   return(await owner.query('SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND actor_membership_id=$2',[org,actor])).rows[0].n;
  });
  const command=operation==='context'?{sql:'SELECT eogp.read_booking_date_change_context($1,$2,$3,0)',args:[org,booking,actor]}:operation==='preview'?{sql:'SELECT eogp.preview_booking_date_change($1,$2,$3,$4)',args:[org,booking,actor,target]}:{sql:'SELECT eogp.record_booking_date_change($1,$2,$3,$4,$5,$6)',args:[org,booking,actor,target,review.reviewFingerprint,Buffer.concat([Buffer.from('EV1'),Buffer.alloc(30)])]};
  await owner.query('BEGIN');await context(owner);await owner.query(lock==='booking'?'SELECT 1 FROM eogp.booking_records WHERE organization_id=$1 AND id=$2 FOR UPDATE':'SELECT 1 FROM eogp.booking_confirmed_snapshots WHERE organization_id=$1 AND booking_id=$2 FOR UPDATE',[org,booking]);
  await runtime.query('BEGIN');await context(runtime);const pending=runtime.query(command.sql,command.args).then(result=>({result}),error=>({error}));
  try{
   let blocked=false;for(let n=0;n<120;n++){await observer.query('SELECT pg_stat_clear_snapshot()');if((await observer.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1',[runtime.processID])).rows[0]?.wait_event_type==='Lock'){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(blocked,'operation must be observed waiting on lock');
   const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[org,grant])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+60));
  }finally{await owner.query('COMMIT');}
  assert.equal((await pending).error?.code,'42501');await runtime.query('ROLLBACK');
  await own(async()=>{
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.booking_date_change_requests WHERE organization_id=$1 AND recorded_by_membership_id=$2',[org,actor])).rows[0].n,0);
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND actor_membership_id=$2',[org,actor])).rows[0].n,baseline);
   await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[org,grant]);
  });
  await runtime.query('BEGIN');await context(runtime);await runtime.query(command.sql,command.args);await runtime.query('ROLLBACK');
  console.log(`PASS booking date ${operation}: observed ${lock}-wait expiry denies without partial evidence/audit; restored authority succeeds`);
 }
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL,max:4});
 api=buildApi({pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:user}),verifyMutationOrigin:async()=>true,privateFieldEncryptionKey:Buffer.alloc(32,31)});
 const path=`/bookings/${booking}/date-change-requests`;
 let response=await api.inject({method:'POST',url:path+'/preview',payload:{proposedReferenceStartsAt:target}});assert.equal(response.statusCode,200,response.body);
 const payload={proposedReferenceStartsAt:target,reviewFingerprint:response.json().data.reviewFingerprint,reason:'Synthetic private booking date request explanation'};
 const mutation={method:'POST',url:path,headers:{'idempotency-key':`ci-booking-date-${randomUUID()}`},payload};
 const before=await own(async()=>(await owner.query('SELECT eogp.booking_date_change_source($1,$2) AS result',[org,booking])).rows[0].result.sourceFingerprint);
 const first=await api.inject(mutation);assert.equal(first.statusCode,201,first.body);assert.ok(!first.body.includes(payload.reason));
 const again=await api.inject(mutation);assert.equal(again.statusCode,201,again.body);assert.deepEqual(again.json(),first.json());
 response=await api.inject({method:'GET',url:path+'/'+first.json().data.requestId});assert.equal(response.statusCode,200,response.body);assert.equal(response.json().data.reason,payload.reason);assert.ok(!response.body.includes('Ciphertext'));
 await own(async()=>{
  assert.equal((await owner.query('SELECT eogp.booking_date_change_source($1,$2) AS result',[org,booking])).rows[0].result.sourceFingerprint,before);
  assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.booking_date_change_requests WHERE organization_id=$1 AND recorded_by_membership_id=$2',[org,actor])).rows[0].n,1);
  const row=(await owner.query('SELECT reason_ciphertext FROM eogp.booking_date_change_requests WHERE organization_id=$1 AND id=$2',[org,first.json().data.requestId])).rows[0];assert.ok(!row.reason_ciphertext.includes(Buffer.from(payload.reason)));
  await owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND id=$2',[org,grant]);
 });
 assert.equal((await api.inject(mutation)).statusCode,403);assert.equal((await api.inject({method:'GET',url:path})).statusCode,403);
 console.log('PASS real booking date API: encrypted private detail, one exact cached command, current-authority denial and unchanged source');
}finally{
 await runtime.query('ROLLBACK').catch(()=>{});await owner.query('ROLLBACK').catch(()=>{});
 await own(()=>owner.query('UPDATE eogp.user_role_grants SET revoked_at=coalesce(revoked_at,clock_timestamp()) WHERE organization_id=$1 AND id=$2',[org,grant])).catch(()=>{});
 await api?.close();await pool?.end();await Promise.allSettled([owner.end(),runtime.end(),observer.end()]);
}
