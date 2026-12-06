import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});
const observer=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
let source,pool,api,approvalPid;const poolPids=new Set();
const decide="SELECT eogp.decide_booking_cancellation_request($1,$2,$3,$4,$5,'Synthetic source review') result";
async function context(){await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[source.org,source.approver]);}
async function seed(commit){
 let fixture=readFileSync('tests/database/booking_commercial_end_to_end_snapshot_smoke.sql','utf8');const marker='  v_cancellation_decision:=eogp.decide_booking_cancellation_request(';assert.equal(fixture.split(marker).length,2);fixture=fixture.slice(0,fixture.indexOf(marker));
 for(const id of ['dddddddd-4444-4444-8444-dddddddddddd','dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-3333-4333-8333-cccccccccccc','cccccccc-cccc-4ccc-8ccc-cccccccccccc'])fixture=fixture.replaceAll(id,randomUUID());
 const tag=randomUUID().slice(0,8);fixture=fixture.replaceAll('CI-',`CI-${tag}-`).replaceAll('ci-',`ci-${tag}-`).split('\n').filter(line=>!line.startsWith('\\')).join('\n');
 fixture+="\n PERFORM set_config('app.ci_approval_source',jsonb_build_object('org',v_org,'booking',v_booking_id,'request',v_external_request_id,'approver',v_approver,'user',v_approver_user)::text,false);END;$test$;"+(commit?'COMMIT;':'');
 await owner.query(fixture);source=(await owner.query("SELECT current_setting('app.ci_approval_source')::jsonb source")).rows[0].source;
}
try{
 await Promise.all([owner.connect(),observer.connect()]);await owner.query('SET ROLE eventor_owner');
 await seed(false);await context();
 const args=()=>[source.org,source.booking,source.request,source.approver];
 async function denied(sql,values,code){await owner.query('SAVEPOINT denial');await assert.rejects(owner.query(sql,values),error=>error.code===code);await owner.query('ROLLBACK TO SAVEPOINT denial');await owner.query('RELEASE SAVEPOINT denial');}
 for(const legacy of ['normal','unbound request','missing head']){
  await owner.query('SAVEPOINT legacy_review');
  if(legacy==='unbound request'){await owner.query('ALTER TABLE eogp.booking_cancellation_request_sources DISABLE TRIGGER USER');await owner.query('DELETE FROM eogp.booking_cancellation_request_sources WHERE organization_id=$1 AND request_id=$2',[source.org,source.request]);}
  if(legacy==='missing head'){await owner.query('ALTER TABLE eogp.booking_commercial_source_heads DISABLE TRIGGER USER');await owner.query('DELETE FROM eogp.booking_commercial_source_heads WHERE organization_id=$1 AND booking_id=$2',[source.org,source.booking]);}
  const evidence=(await owner.query('SELECT to_jsonb(r)::text evidence FROM eogp.booking_cancellation_request_sources r WHERE organization_id=$1 AND request_id=$2',[source.org,source.request])).rows;
  assert.equal((await owner.query(decide,[...args(),'approved'])).rows[0].result.status,'approved',legacy+' approval changed');
  assert.deepEqual((await owner.query('SELECT to_jsonb(r)::text evidence FROM eogp.booking_cancellation_request_sources r WHERE organization_id=$1 AND request_id=$2',[source.org,source.request])).rows,evidence,'approval invented/relabelled source evidence');
  await owner.query('ROLLBACK TO SAVEPOINT legacy_review');await owner.query('RELEASE SAVEPOINT legacy_review');
 }
 await owner.query('SAVEPOINT unsupported_current');await owner.query('SET CONSTRAINTS ALL IMMEDIATE');await owner.query('ALTER TABLE eogp.booking_commercial_source_versions DISABLE TRIGGER USER');await owner.query('ALTER TABLE eogp.booking_commercial_source_versions DROP CONSTRAINT IF EXISTS booking_commercial_source_versions_source_kind_check, DROP CONSTRAINT IF EXISTS commercial_source_supported_shape');await owner.query("UPDATE eogp.booking_commercial_source_versions SET source_kind='future_test_only' WHERE organization_id=$1 AND booking_id=$2",[source.org,source.booking]);
 await denied(decide,[...args(),'approved'],'55000');
 // Existing receipt authorization must not become a new current-terms gate.
 await owner.query("SELECT eogp.assert_booking_cancellation_request_permission($1,$2,$3,$4,'booking.cancellation.approve')",args());
 for(const decision of ['rejected','returned_for_changes']){await owner.query('SAVEPOINT non_approval');assert.equal((await owner.query(decide,[...args(),decision])).rows[0].result.decision,decision);await owner.query('ROLLBACK TO SAVEPOINT non_approval');await owner.query('RELEASE SAVEPOINT non_approval');}
 await owner.query('ROLLBACK TO SAVEPOINT unsupported_current');await owner.query('RELEASE SAVEPOINT unsupported_current');
 await owner.query('SAVEPOINT stale_observation');await owner.query('SET CONSTRAINTS ALL IMMEDIATE');await owner.query('ALTER TABLE eogp.booking_commercial_source_versions DISABLE TRIGGER USER');await owner.query('ALTER TABLE eogp.booking_commercial_source_versions DROP CONSTRAINT IF EXISTS booking_commercial_source_versions_version_number_check, DROP CONSTRAINT IF EXISTS commercial_source_supported_shape');
 const other=(await owner.query('INSERT INTO eogp.booking_commercial_source_versions(id,organization_id,booking_id,version_number,source_kind,initial_snapshot_id,offer_revision_id) SELECT gen_random_uuid(),organization_id,booking_id,2,source_kind,initial_snapshot_id,offer_revision_id FROM eogp.booking_commercial_source_versions WHERE organization_id=$1 AND booking_id=$2 RETURNING id',[source.org,source.booking])).rows[0].id;
 await owner.query('ALTER TABLE eogp.booking_cancellation_request_sources DISABLE TRIGGER USER');await owner.query('UPDATE eogp.booking_cancellation_request_sources SET observed_source_version_id=$3 WHERE organization_id=$1 AND request_id=$2',[source.org,source.request,other]);
 await denied(decide,[...args(),'approved'],'40001');
 assert.equal((await owner.query('SELECT count(*)::int n FROM eogp.booking_cancellation_decisions WHERE organization_id=$1 AND cancellation_request_id=$2',[source.org,source.request])).rows[0].n,0);
 await owner.query('ROLLBACK TO SAVEPOINT stale_observation');await owner.query('RELEASE SAVEPOINT stale_observation');
 await owner.query('SAVEPOINT wrong_tenant');await owner.query("SELECT set_config('app.organization_id',$1,true)",[randomUUID()]);await denied('SELECT eogp.assert_booking_cancellation_request_current_source($1,$2,$3)',args().slice(0,3),'42501');await owner.query('ROLLBACK TO SAVEPOINT wrong_tenant');await owner.query('RELEASE SAVEPOINT wrong_tenant');
 for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,'eogp.assert_booking_cancellation_request_current_source(uuid,uuid,uuid)','EXECUTE') allowed",[role])).rows[0].allowed,false);
 await owner.query('ROLLBACK');
 console.log('PASS approval source: observed/unbound/missing-head initial behavior and provenance preserved; stale/unknown approval denied, rejection/return/receipt authority independent; rollback-only source simulations restored');

 // Exercise actual API command/cache orchestration, not only the decision.
 // The receipt authorizer runs on cached replies, not before fresh commands.
 // Execution holds the booking while approval arrives. Approval must wait
 // before taking any request lock, so execution can finish its domain check.
 await seed(true);pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL,max:2,options:'-c statement_timeout=8000'});pool.on('connect',client=>{approvalPid=client.processID;poolPids.add(client.processID);});
 api=buildApi({pool,authenticateStaff:async()=>({organizationId:source.org,membershipId:source.approver,userId:source.user}),verifyMutationOrigin:async()=>true});
 const mutation={method:'POST',url:`/bookings/${source.booking}/cancellation-requests/${source.request}/decision`,headers:{'idempotency-key':randomUUID()},payload:{decision:'approved',reason:'Synthetic independent source approval'}};
 await owner.query('BEGIN');await context();await owner.query("SET LOCAL statement_timeout='6s'");await owner.query('SELECT 1 FROM eogp.booking_records WHERE organization_id=$1 AND id=$2 FOR UPDATE',[source.org,source.booking]);
 const pending=api.inject(mutation);
 let blocked=false;for(let i=0;i<150;i++){await observer.query('SELECT pg_stat_clear_snapshot()');if(approvalPid){const state=(await observer.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[approvalPid])).rows[0];if(state?.wait_event_type==='Lock'&&state.blockers.includes(owner.processID)){blocked=true;break;}}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(blocked,'approval did not reach the observed booking wait');
 let executionError;try{await owner.query("SELECT eogp.execute_booking_cancellation($1,$2,$3,$4,1,'Synthetic concurrent execution')",args());}catch(error){executionError=error;}finally{await owner.query('ROLLBACK');}
 const first=await pending;assert.equal(executionError?.code,'55000','execution could not perform its request-state check without a lock cycle');assert.equal(first.statusCode,201,first.body);assert.equal(first.json().data.status,'approved');
 const replay=await api.inject(mutation);assert.equal(replay.statusCode,201,replay.body);assert.deepEqual({...replay.json().data,replayed:false},{...first.json().data,replayed:false});
 await owner.query('BEGIN');await context();assert.equal((await owner.query('SELECT count(*)::int n FROM eogp.booking_cancellation_effects WHERE organization_id=$1 AND booking_id=$2',[source.org,source.booking])).rows[0].n,0);assert.equal((await owner.query('SELECT count(*)::int n FROM eogp.booking_cancellation_decisions WHERE organization_id=$1 AND cancellation_request_id=$2',[source.org,source.request])).rows[0].n,1);await owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2',[source.org,source.approver]);await owner.query('COMMIT');
 assert.equal((await api.inject(mutation)).statusCode,403,'revocation returned a cached approval');
 console.log('PASS actual approval API/execution ordering: observed booking blocker, request-state check without deadlock, one approval/exact cached retry, revocation denial and no cancellation effects');
 await seed(true);await owner.query('BEGIN');await context();await owner.query('SELECT 1 FROM eogp.booking_records WHERE organization_id=$1 AND id=$2 FOR UPDATE',[source.org,source.booking]);
 const competing=[0,1].map(()=>api.inject({...mutation,url:`/bookings/${source.booking}/cancellation-requests/${source.request}/decision`,headers:{'idempotency-key':randomUUID()}}));
 let bothBlocked=false;for(let i=0;i<150;i++){await observer.query('SELECT pg_stat_clear_snapshot()');const state=(await observer.query("SELECT count(*)::int n FROM pg_stat_activity WHERE pid=ANY($1::int[]) AND wait_event_type='Lock' AND $2::int=ANY(pg_blocking_pids(pid))",[[...poolPids],owner.processID])).rows[0];if(state.n===2){bothBlocked=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}
 assert.ok(bothBlocked,'two independent API connections did not wait on the booking');await owner.query('ROLLBACK');
 assert.deepEqual((await Promise.all(competing)).map(response=>response.statusCode).sort(),[201,409]);
 await owner.query('BEGIN');await context();assert.equal((await owner.query('SELECT count(*)::int n FROM eogp.booking_cancellation_decisions WHERE organization_id=$1 AND cancellation_request_id=$2',[source.org,source.request])).rows[0].n,1);assert.equal((await owner.query('SELECT status FROM eogp.booking_records WHERE organization_id=$1 AND id=$2',[source.org,source.booking])).rows[0].status,'confirmed');await owner.query('ROLLBACK');
 console.log('PASS two observed concurrent API approvals: exactly one decision and one conflict, booking remains confirmed');
}finally{await owner.query('ROLLBACK').catch(()=>{});await api?.close();await pool?.end();await Promise.allSettled([owner.end(),observer.end()]);}
