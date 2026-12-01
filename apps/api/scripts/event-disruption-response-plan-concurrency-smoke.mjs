import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
assert.ok(process.env.MIGRATOR_URL&&(process.env.DATABASE_URL_RUNTIME||process.env.RUNTIME_URL),'Set synthetic acceptance database role URLs');
const org='10000000-0000-0000-0000-00000000000a',booking='f0000000-0000-0000-0000-00000000000a';
const actor=randomUUID(),user=randomUUID(),role=randomUUID(),event=randomUUID(),source=randomUUID();
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});const clients=[];let api,pool;
try{
 await owner.connect();await owner.query('SET ROLE eventor_owner');
 const ownerTransaction=async operation=>{await owner.query('BEGIN');try{await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);const result=await operation();await owner.query('COMMIT');return result;}catch(error){await owner.query('ROLLBACK');throw error;}};
 await ownerTransaction(async()=>{
  await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic notice race operator','active')",[user,`response-race-${user}@example.invalid`]);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,org,user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic notice race role','organization')",[role,org,`CI-RESPONSE-RACE-${role}`]);
  await owner.query("INSERT INTO eogp.role_permissions SELECT $1,$2,code FROM unnest(ARRAY['event.manage','booking.manage']) code",[org,role]);
  await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$2)",[org,actor,role]);
  await owner.query("INSERT INTO eogp.events(id,organization_id,event_code,title,created_by_membership_id) VALUES($1,$2,$3,'Synthetic duplicate notice race',$4)",[event,org,`CI-NOTICE-${event}`,actor]);
  await owner.query("SELECT eogp.create_event_booking_link($1,$2,$3,$1,$4,NULL,'venue_for_event')",[org,event,actor,booking]);
  await owner.query("SELECT eogp.record_booking_disruption_notice($1,$2,$3,$4,'synthetic_disruption','Synthetic public notice',NULL,NULL)",[org,booking,actor,source]);
 });

 const connect=async()=>{const client=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});await client.connect();clients.push(client);await client.query("SET statement_timeout='10s'");return client;};
 const first=await connect(),second=await connect(),observer=await connect();
 const begin=async client=>{await client.query('BEGIN');await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);};
 const waitForLock=async client=>{for(let n=0;n<160;n++){await observer.query('SELECT pg_stat_clear_snapshot()');const {rows}=await observer.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1',[client.processID]);if(rows[0]?.wait_event_type==='Lock')return;await new Promise(resolve=>setTimeout(resolve,25));}throw new Error('contending response operation did not wait on its lock');};
 const receipt=(await ownerTransaction(async()=>{return(await owner.query('SELECT eogp.publish_local_event_disruption($1,$2,$3,$4,$5) AS data',[org,event,actor,booking,source])).rows[0].data;})).noticeId;
 const planSql='SELECT eogp.record_event_disruption_response_plan($1,$2,$3,$4,$5,$6) AS data';
 const planArgs=[org,event,actor,receipt,0,'postpone'];
 await begin(first);await begin(second);await first.query(planSql,planArgs);
 const contender=second.query(planSql,[...planArgs.slice(0,5),'cancel_event']).then(result=>({result}),error=>({error}));
 try{await waitForLock(second);}finally{await first.query('COMMIT');}
 assert.equal((await contender).error?.code,'40001','competing reviewed plan overwrote the winner');await second.query('ROLLBACK');
 await ownerTransaction(async()=>{assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.event_disruption_response_plans WHERE organization_id=$1 AND receipt_id=$2',[org,receipt])).rows[0].n,1);assert.equal((await owner.query("SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='event.disruption_response.planned'",[org,receipt])).rows[0].n,1);});
 // Acknowledgement and planning serialize in both orders without conflation.
 for(const planFirst of [true,false]){
  const nextSource=randomUUID();
  const nextReceipt=(await ownerTransaction(async()=>{await owner.query("SELECT eogp.record_booking_disruption_notice($1,$2,$3,$4,'synthetic_disruption','Synthetic separate acknowledgement',NULL,NULL)",[org,booking,actor,nextSource]);return(await owner.query('SELECT eogp.publish_local_event_disruption($1,$2,$3,$4,$5) AS data',[org,event,actor,booking,nextSource])).rows[0].data;})).noticeId;
  const commands=[{sql:planSql,args:[org,event,actor,nextReceipt,0,'relocate']},{sql:'SELECT eogp.acknowledge_event_disruption($1,$2,$3) AS data',args:[org,nextReceipt,actor]}];
  if(!planFirst)commands.reverse();await begin(first);await begin(second);const initial=(await first.query(commands[0].sql,commands[0].args)).rows[0].data;
  const pending=second.query(commands[1].sql,commands[1].args).then(result=>({result}),error=>({error}));try{await waitForLock(second);}finally{await first.query('COMMIT');}
  const done=await pending;assert.equal(done.error,undefined);const final=done.result.rows[0].data;assert.equal(final.status,'in_progress');assert.equal(final.resolutionKind,'relocate');assert.equal(final.responsePlanRevision,1);assert.ok(final.acknowledgedAt);if(!planFirst)assert.equal(final.acknowledgedAt,initial.acknowledgedAt);await second.query('COMMIT');
 }
 // Permission can expire while waiting for a receipt; every path rechecks.
 for(const operation of [
  {sql:planSql,args:[org,event,actor,receipt,1,'cancel_event']},
  {sql:'SELECT eogp.acknowledge_event_disruption($1,$2,$3) AS data',args:[org,receipt,actor]},
  {sql:'SELECT eogp.list_event_disruption_response_plans($1,$2,$3,$4,0) AS data',args:[org,event,actor,receipt]},
 ]){
  await ownerTransaction(()=>owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3",[org,actor,role]));
  await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);await owner.query('SELECT 1 FROM eogp.event_disruption_resolutions WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,receipt]);
  await begin(second);const expiry=second.query(operation.sql,operation.args).then(result=>({result}),error=>({error}));
  try{await waitForLock(second);const {rows}=await owner.query("SELECT greatest(0,extract(epoch FROM max(expires_at)-clock_timestamp())*1000)::float8 AS remaining FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2",[org,actor]);await new Promise(resolve=>setTimeout(resolve,(rows[0].remaining??0)+60));}finally{await owner.query('COMMIT');}
  assert.equal((await expiry).error?.code,'42501','expired event permission authorized a response operation after waiting');await second.query('ROLLBACK');
  await ownerTransaction(()=>owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,actor,role]));
 }
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});api=buildApi({pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:user}),verifyMutationOrigin:async()=>true});
 const request={method:'POST',url:`/events/${event}/disruption-notices/${receipt}/response-plans`,headers:{'idempotency-key':`plan-${receipt}`},payload:{expectedRevision:1,resolutionKind:'unresolved'}};
 const created=await api.inject(request);assert.equal(created.statusCode,201,created.body);assert.equal(created.json().data.responsePlanRevision,2);
 const replay=await api.inject(request);assert.equal(replay.statusCode,201,replay.body);assert.deepEqual(replay.json(),created.json());
 await ownerTransaction(()=>owner.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='booking.manage'",[org,role]));
 assert.equal((await api.inject(request)).statusCode,201,'historical planning gained a source-authority dependency');
 await ownerTransaction(()=>owner.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='event.manage'",[org,role]));
 assert.equal((await api.inject(request)).statusCode,403,'cached response plan ignored event revocation');assert.equal((await api.inject({method:'GET',url:request.url})).statusCode,403);
 console.log('PASS observed competing plans, acknowledgement/plan lock order, post-lock expiry and real PostgreSQL API retry/revocation authority');
}finally{if(api)await api.close();if(pool)await pool.end();await Promise.allSettled(clients.map(async client=>{await client.query('ROLLBACK');await client.end();}));await owner.query('ROLLBACK');await owner.end();}
