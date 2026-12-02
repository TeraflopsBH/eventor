import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';

const org='10000000-0000-0000-0000-00000000000a',actor=randomUUID(),user=randomUUID(),role=randomUUID();
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});
const runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME});
const observer=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME});
const cipher=Buffer.concat([Buffer.from('EV1'),Buffer.alloc(28),Buffer.from('Synthetic encrypted-reason canary')]);
let pool,api;
try{
 await Promise.all([owner.connect(),runtime.connect(),observer.connect()]);await owner.query('SET ROLE eventor_owner');await runtime.query("SET statement_timeout='10s'");
 const context=client=>client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);
 const own=async operation=>{await owner.query('BEGIN');try{await context(owner);const result=await operation();await owner.query('COMMIT');return result;}catch(error){await owner.query('ROLLBACK');throw error;}};
 await own(async()=>{
  await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic reviewed change operator','active')",[user,`reviewed-change-${user}@example.invalid`]);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,org,user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic reviewed change role','event')",[role,org,`CI-REVIEWED-${role}`]);
  await owner.query("INSERT INTO eogp.role_permissions SELECT $1,$2,code FROM unnest(ARRAY['event.manage','event.cancellation.initiate','event.cancellation.approve','event.cancellation.execute','event.cancellation.preview','event.postponement.manage']) code",[org,role]);
 });
 const seed=async(kind='cancel')=>own(async()=>{
  const event=randomUUID();
  await owner.query("INSERT INTO eogp.events(id,organization_id,event_code,title,status,created_by_membership_id) VALUES($1,$2,$3,'Synthetic reviewed change','planned',$4)",[event,org,`CI-${event}`,actor]);
  const grant=(await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$2) RETURNING id",[org,actor,role,event])).rows[0].id;
  const request=(await owner.query('SELECT eogp.submit_event_change_request($1,$2,$3,$4,1,$5,NULL,NULL,NULL) AS data',[org,event,actor,kind,'synthetic_review'])).rows[0].data.changeRequestId;
  await owner.query("SELECT eogp.decide_event_change_request($1,$2,$3,'approved','Synthetic approval')",[org,request,actor]);
  const review=(await owner.query('SELECT eogp.read_event_change_execution_review($1,$2,$3,$4,$5) AS data',[org,event,actor,request,kind])).rows[0].data;
  return{event,request,grant,review,kind};
 });
 const commands=s=>({
  withdrawal:{sql:"SELECT eogp.withdraw_event_change_request($1,$2,$3,$4,$5,'approved',$6) AS data",args:[org,s.event,actor,s.request,s.kind,cipher]},
  reason:{sql:'SELECT eogp.read_event_change_private_reason($1,$2,$3,$4,$5) AS data',args:[org,s.event,actor,s.request,s.kind]},
  withdrawalRead:{sql:'SELECT eogp.read_event_change_withdrawal($1,$2,$3,$4,$5) AS data',args:[org,s.event,actor,s.request,s.kind]},
  review:{sql:'SELECT eogp.read_event_change_execution_review($1,$2,$3,$4,$5) AS data',args:[org,s.event,actor,s.request,s.kind]},
  execute:{sql:'SELECT eogp.execute_reviewed_event_change($1,$2,$3,$4,$5,1,$6,false) AS data',args:[org,s.event,actor,s.request,s.kind,s.review.reviewFingerprint]},
 });
 const blocked=async()=>{for(let n=0;n<120;n++){await observer.query('SELECT pg_stat_clear_snapshot()');if((await observer.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1',[runtime.processID])).rows[0]?.wait_event_type==='Lock')return;await new Promise(resolve=>setTimeout(resolve,20));}throw new Error('command never waited on expected lock');};
 for(const action of ['withdrawal','reason','withdrawalRead','review','execute']){
  const s=await seed(action==='review'?'postpone':'cancel'),command=commands(s)[action];
  if(action==='withdrawalRead')await own(()=>owner.query(commands(s).withdrawal.sql,commands(s).withdrawal.args));
  await own(()=>owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '1 second' WHERE organization_id=$1 AND id=$2",[org,s.grant]));
  await owner.query('BEGIN');await context(owner);await owner.query('SELECT 1 FROM eogp.event_change_requests WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,s.request]);
  await runtime.query('BEGIN');await context(runtime);const pending=runtime.query(command.sql,command.args).then(result=>({result}),error=>({error}));
  try{await blocked();const remaining=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 remaining FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[org,s.grant])).rows[0].remaining;await new Promise(resolve=>setTimeout(resolve,remaining+60));}finally{await owner.query('COMMIT');}
  assert.equal((await pending).error?.code,'42501',`${action} allowed expired rights after locking`);await runtime.query('ROLLBACK');
  await own(async()=>{
   assert.equal((await owner.query('SELECT status FROM eogp.event_change_requests WHERE organization_id=$1 AND id=$2',[org,s.request])).rows[0].status,action==='withdrawalRead'?'withdrawn':'approved');
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.event_decisions WHERE organization_id=$1 AND event_id=$2',[org,s.event])).rows[0].n,0);
   await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[org,s.grant]);
  });
  await runtime.query('BEGIN');await context(runtime);await runtime.query(command.sql,command.args);await runtime.query('COMMIT');
  console.log(`PASS ${action} denies observed post-lock expiry without partial effect, then succeeds with current authority`);
 }
 // Both orders contend on the same request; the losing action cannot undo the winner.
 for(const first of ['withdrawal','execute']){
  const s=await seed(),other=first==='withdrawal'?'execute':'withdrawal',c=commands(s);
  await owner.query('BEGIN');await context(owner);await owner.query(c[first].sql,c[first].args);
  await runtime.query('BEGIN');await context(runtime);const pending=runtime.query(c[other].sql,c[other].args).then(result=>({result}),error=>({error}));
  try{await blocked();}finally{await owner.query('COMMIT');}
  assert.equal((await pending).error?.code,'55000');await runtime.query('ROLLBACK');
  await own(async()=>{
   assert.equal((await owner.query('SELECT status FROM eogp.event_change_requests WHERE organization_id=$1 AND id=$2',[org,s.request])).rows[0].status,first==='withdrawal'?'withdrawn':'executed');
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.event_change_withdrawals WHERE organization_id=$1 AND event_id=$2',[org,s.event])).rows[0].n,first==='withdrawal'?1:0);
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.event_decisions WHERE organization_id=$1 AND event_id=$2',[org,s.event])).rows[0].n,first==='execute'?1:0);
  });
  console.log(`PASS ${first} wins observed contention; ${other} leaves no contradictory history`);
 }
 // Real database/API cached success must recheck authority after terminal status.
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME});
 api=buildApi({pool,privateFieldEncryptionKey:Buffer.alloc(32,19),authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:user}),verifyMutationOrigin:async()=>true});
 for(const execute of [false,true]){
  const s=await seed(),url=`/events/${s.event}/change-requests/${s.request}/${execute?'execute-reviewed':'withdraw'}`;
  const mutation={method:'POST',url,headers:{'idempotency-key':randomUUID()},payload:execute?{changeKind:s.kind,expectedEventRevision:1,reviewFingerprint:s.review.reviewFingerprint,prepareNotifications:false}:{changeKind:s.kind,expectedStatus:'approved',reason:'Synthetic reviewed withdrawal'}};
  const first=await api.inject(mutation);assert.equal(first.statusCode,201,first.body);const retry=await api.inject(mutation);assert.equal(retry.statusCode,201,retry.body);assert.deepEqual(retry.json(),first.json());
  if(!execute){const reason=await api.inject({method:'GET',url:`/events/${s.event}/change-requests/${s.request}/withdrawal?changeKind=cancel`});assert.equal(reason.statusCode,200,reason.body);assert.equal(reason.json().data.reason,'Synthetic reviewed withdrawal');assert.ok(!reason.body.includes('Ciphertext'));}
  await own(()=>owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND id=$2',[org,s.grant]));
  assert.equal((await api.inject(mutation)).statusCode,403);
 }
 console.log('PASS real PostgreSQL/API encrypted withdrawal reads and cached terminal-command revocation');
}finally{
 if(api)await api.close();if(pool)await pool.end();
 await Promise.allSettled([runtime,owner].map(client=>client.query('ROLLBACK')));
 await Promise.allSettled([runtime,owner,observer].map(client=>client.end()));
}
