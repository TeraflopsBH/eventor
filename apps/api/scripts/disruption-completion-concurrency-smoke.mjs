import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
const org='10000000-0000-0000-0000-00000000000a',actor=randomUUID(),user=randomUUID(),role=randomUUID();
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL}),observer=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
let pool,api;
try{
 await Promise.all([owner.connect(),runtime.connect(),observer.connect()]);await owner.query('SET ROLE eventor_owner');await runtime.query("SET statement_timeout='10s'");
 const context=client=>client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);
 const own=async operation=>{await owner.query('BEGIN');try{await context(owner);const result=await operation();await owner.query('COMMIT');return result;}catch(error){await owner.query('ROLLBACK');throw error;}};
 await own(async()=>{
  await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic completion operator','active')",[user,`completion-${user}@example.invalid`]);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,org,user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic completion role','event')",[role,org,`CI-COMPLETION-${role}`]);
  await owner.query("INSERT INTO eogp.role_permissions SELECT $1,$2,code FROM unnest(ARRAY['event.manage','event.postponement.manage']) code",[org,role]);
 });
 const read=s=>({sql:'SELECT eogp.read_event_disruption_completion($1,$2,$3,$4,0) AS data',args:[org,s.event,actor,s.receipt]});
 const record=s=>({sql:'SELECT eogp.record_event_disruption_completion($1,$2,$3,$4,0,$5,$6) AS data',args:[org,s.event,actor,s.receipt,s.decision,s.fingerprint]});
 const seed=async()=>own(async()=>{
  const event=randomUUID(),receipt=randomUUID();
  await owner.query("INSERT INTO eogp.events(id,organization_id,event_code,title,status,created_by_membership_id) VALUES($1,$2,$3,'Synthetic completion event','planned',$4)",[event,org,`CI-${event}`,actor]);
  const grant=(await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$2) RETURNING id",[org,actor,role,event])).rows[0].id;
  await owner.query("INSERT INTO eogp.event_disruption_resolutions(id,organization_id,event_id,source_provider_organization_id,source_booking_notice_id,source_notice_snapshot) VALUES($1,$2,$3,$2,$4,$5)",[receipt,org,event,randomUUID(),JSON.stringify({snapshotVersion:1,publicSummary:'Synthetic public completion context',private:'PRIVATE-COMPLETION-CANARY'})]);
  const request=(await owner.query("SELECT eogp.submit_event_change_request($1,$2,$3,'postpone',1,'synthetic_disruption',NULL,NULL,NULL) AS data",[org,event,actor])).rows[0].data.changeRequestId;
  await owner.query("SELECT eogp.decide_event_change_request($1,$2,$3,'approved','Synthetic completion decision')",[org,request,actor]);
  const decision=(await owner.query('SELECT eogp.execute_event_change_request($1,$2,$3,1,NULL,false,ARRAY[]::uuid[]) AS data',[org,request,actor])).rows[0].data.eventDecisionId;
  const s={event,receipt,grant,decision};s.fingerprint=(await owner.query(read(s).sql,read(s).args)).rows[0].data.decisions[0].reviewFingerprint;return s;
 });
 const blocked=async()=>{for(let n=0;n<120;n++){await observer.query('SELECT pg_stat_clear_snapshot()');if((await observer.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1',[runtime.processID])).rows[0]?.wait_event_type==='Lock')return;await new Promise(resolve=>setTimeout(resolve,20));}throw new Error('completion operation never waited on expected lock');};
 for(const operation of ['read','record'])for(const lock of ['receipt','event']){
  const s=await seed(),command=operation==='read'?read(s):record(s);
  const baseline=await own(async()=>{
   await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '1 second' WHERE organization_id=$1 AND id=$2",[org,s.grant]);
   return(await owner.query('SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2',[org,s.receipt])).rows[0].n;
  });
  await owner.query('BEGIN');await context(owner);await owner.query(lock==='receipt'?'SELECT 1 FROM eogp.event_disruption_resolutions WHERE organization_id=$1 AND id=$2 FOR UPDATE':'SELECT 1 FROM eogp.events WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,lock==='receipt'?s.receipt:s.event]);
  await runtime.query('BEGIN');await context(runtime);const pending=runtime.query(command.sql,command.args).then(result=>({result}),error=>({error}));
  try{await blocked();const remaining=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 remaining FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[org,s.grant])).rows[0].remaining;await new Promise(resolve=>setTimeout(resolve,remaining+60));}finally{await owner.query('COMMIT');}
  assert.equal((await pending).error?.code,'42501');await runtime.query('ROLLBACK');
  await own(async()=>{
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.event_disruption_completion_evidence WHERE organization_id=$1 AND receipt_id=$2',[org,s.receipt])).rows[0].n,0);
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2',[org,s.receipt])).rows[0].n,baseline);
   await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[org,s.grant]);
  });
  await runtime.query('BEGIN');await context(runtime);await runtime.query(command.sql,command.args);await runtime.query('COMMIT');
  console.log(`PASS completion ${operation} denies observed ${lock}-lock expiry without partial evidence/audit, then succeeds`);
 }
 for(const first of ['completion','plan','acknowledgement']){
  const s=await seed(),completion=record(s);
  const competing={completion,plan:{sql:"SELECT eogp.record_event_disruption_response_plan($1,$2,$3,$4,0,'relocate') AS data",args:[org,s.event,actor,s.receipt]},acknowledgement:{sql:'SELECT eogp.acknowledge_event_disruption($1,$2,$3) AS data',args:[org,s.receipt,actor]}};
  await owner.query('BEGIN');await context(owner);await owner.query(competing[first].sql,competing[first].args);
  const second=first==='completion'?competing.plan:completion;
  await runtime.query('BEGIN');await context(runtime);const pending=runtime.query(second.sql,second.args).then(result=>({result}),error=>({error}));
  try{await blocked();}finally{await owner.query('COMMIT');}
  assert.equal((await pending).error?.code,first==='completion'?'55000':'40001');await runtime.query('ROLLBACK');
  await own(async()=>{
   let proof=(await owner.query(read(s).sql,read(s).args)).rows[0].data;
   if(first!=='completion'){
    assert.equal(proof.completion,null);const revision=proof.receipt.responsePlanRevision,fingerprint=proof.decisions[0].reviewFingerprint;
    await owner.query('SELECT eogp.record_event_disruption_completion($1,$2,$3,$4,$5,$6,$7)',[org,s.event,actor,s.receipt,revision,s.decision,fingerprint]);
   }
   await owner.query('SELECT eogp.acknowledge_event_disruption($1,$2,$3)',[org,s.receipt,actor]);
   proof=(await owner.query(read(s).sql,read(s).args)).rows[0].data;assert.equal(proof.receipt.status,'resolved');assert.ok(proof.receipt.acknowledgedAt);assert.equal(proof.completion.decision.decisionId,s.decision);assert.ok(!JSON.stringify(proof).includes('PRIVATE-COMPLETION-CANARY'));
  });
  console.log(`PASS ${first}-first contention retains actual proof, prior plan and independent first acknowledgement`);
 }
 // Competing completions serialize to exactly one immutable proof.
 const s=await seed(),command=record(s);await owner.query('BEGIN');await context(owner);await owner.query(command.sql,command.args);
 await runtime.query('BEGIN');await context(runtime);const pending=runtime.query(command.sql,command.args).then(result=>({result}),error=>({error}));
 try{await blocked();}finally{await owner.query('COMMIT');}assert.equal((await pending).error?.code,'55000');await runtime.query('ROLLBACK');
 await own(async()=>assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.event_disruption_completion_evidence WHERE organization_id=$1 AND receipt_id=$2',[org,s.receipt])).rows[0].n,1));
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});api=buildApi({pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:user}),verifyMutationOrigin:async()=>true});
 const fresh=await seed(),path=`/events/${fresh.event}/disruption-notices/${fresh.receipt}/completion-evidence`;
 const mutation={method:'POST',url:path,headers:{'idempotency-key':randomUUID()},payload:{expectedPlanRevision:0,decisionId:fresh.decision,reviewFingerprint:fresh.fingerprint}};
 const first=await api.inject(mutation);assert.equal(first.statusCode,201,first.body);const retry=await api.inject(mutation);assert.equal(retry.statusCode,201,retry.body);assert.deepEqual(retry.json(),first.json());
 const history=await api.inject({method:'GET',url:path});assert.equal(history.statusCode,200,history.body);assert.equal(history.json().data.completion.decision.decisionId,fresh.decision);assert.ok(!history.body.includes('PRIVATE-COMPLETION-CANARY'));
 await own(()=>owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND id=$2',[org,fresh.grant]));
 assert.equal((await api.inject(mutation)).statusCode,403);assert.equal((await api.inject({method:'GET',url:path})).statusCode,403);
 console.log('PASS duplicate completions, real PostgreSQL/API stable terminal retry, safe history and revoked authority');
}finally{if(api)await api.close();if(pool)await pool.end();await Promise.allSettled([runtime,owner].map(client=>client.query('ROLLBACK')));await Promise.allSettled([runtime,owner,observer].map(client=>client.end()));}
