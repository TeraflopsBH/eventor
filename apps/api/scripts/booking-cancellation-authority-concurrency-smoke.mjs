import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
const actor=randomUUID(),user=randomUUID(),role=randomUUID(),grant=randomUUID();
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL}),observer=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
let source,pool,api;
const context=c=>c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[source.org,actor]);
async function own(fn){await owner.query('BEGIN');try{await context(owner);const result=await fn();await owner.query('COMMIT');return result;}catch(e){await owner.query('ROLLBACK');throw e;}}
try{
 await Promise.all([owner.connect(),runtime.connect(),observer.connect()]);await owner.query('SET ROLE eventor_owner');await runtime.query("SET statement_timeout='15s'");
 let fixture=readFileSync('tests/database/booking_commercial_end_to_end_snapshot_smoke.sql','utf8');const marker='  v_cancellation_decision:=eogp.decide_booking_cancellation_request(';assert.equal(fixture.split(marker).length,2);fixture=fixture.slice(0,fixture.indexOf(marker));for(const id of ['dddddddd-4444-4444-8444-dddddddddddd','dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-3333-4333-8333-cccccccccccc','cccccccc-cccc-4ccc-8ccc-cccccccccccc'])fixture=fixture.replaceAll(id,randomUUID());const tag=randomUUID().slice(0,8);fixture=fixture.replaceAll('CI-',`CI-${tag}-`).replaceAll('ci-',`ci-${tag}-`).split('\n').filter(line=>!line.startsWith('\\')).join('\n');
 fixture+="\n PERFORM set_config('app.ci_cancellation_authority_source',jsonb_build_object('org',v_org,'booking',v_booking_id,'request',v_external_request_id,'approver',v_approver)::text,false);END;$test$;COMMIT;";
 await owner.query(fixture);source=(await owner.query("SELECT current_setting('app.ci_cancellation_authority_source')::jsonb source")).rows[0].source;
 await own(async()=>{
  await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic cancellation authority reviewer','active')",[user,`cancel-${user}@example.invalid`]);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,source.org,user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic cancellation authority','booking')",[role,source.org,'CI-CANCEL-'+role]);
  await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.cancellation.review'),($1,$2,'booking.cancellation.execute'),($1,$2,'booking.cancellation.approve'),($1,$2,'booking.cancellation.request')",[source.org,role]);
  await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES($1,$2,$3,$4,'booking',$5,$3)",[grant,source.org,actor,role,source.booking]);
 });
 const execute="SELECT eogp.execute_booking_cancellation($1,$2,$3,$4,1,'Synthetic cancellation authority rehearsal') result";
 const snapshot=async()=>(await owner.query(`SELECT jsonb_build_object(
 'booking',(SELECT to_jsonb(b) FROM eogp.booking_records b WHERE organization_id=$1 AND id=$2),
 'requests',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_cancellation_requests r WHERE organization_id=$1 AND booking_id=$2),
 'decisions',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_cancellation_decisions r WHERE organization_id=$1 AND booking_id=$2),
 'spaces',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.venue_space_time_blocks r WHERE organization_id=$1 AND booking_id=$2),
 'resources',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.resource_reservations r WHERE organization_id=$1 AND booking_id=$2),
 'effects',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_cancellation_effects r WHERE organization_id=$1 AND booking_id=$2),
 'followups',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_cancellation_followups r WHERE organization_id=$1 AND cancellation_effect_id IN(SELECT id FROM eogp.booking_cancellation_effects WHERE organization_id=$1 AND booking_id=$2)),
 'statusHistory',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_status_history r WHERE organization_id=$1 AND booking_id=$2),
 'audit',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.audit_events r WHERE organization_id=$1 AND (aggregate_id=$2 OR actor_membership_id=$3)),
 'initialSnapshot',(SELECT to_jsonb(r) FROM eogp.booking_confirmed_snapshots r WHERE organization_id=$1 AND booking_id=$2),
 'versions',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.booking_commercial_source_versions r WHERE organization_id=$1 AND booking_id=$2),
 'requestSources',(SELECT jsonb_agg(to_jsonb(r) ORDER BY request_id) FROM eogp.booking_cancellation_request_sources r WHERE organization_id=$1 AND booking_id=$2),
 'effectSources',(SELECT jsonb_agg(to_jsonb(r) ORDER BY effect_id) FROM eogp.booking_cancellation_effect_sources r WHERE organization_id=$1 AND booking_id=$2),
 'capabilitySources',(SELECT jsonb_agg(to_jsonb(r) ORDER BY capability_id) FROM eogp.booking_cancellation_capability_sources r WHERE organization_id=$1 AND booking_id=$2),
 'head',(SELECT to_jsonb(r) FROM eogp.booking_commercial_source_heads r WHERE organization_id=$1 AND booking_id=$2)) data`,[source.org,source.booking,actor])).rows[0].data;
 const policy=(await own(async()=>(await owner.query('SELECT cancellation_policy_revision_id id FROM eogp.booking_confirmed_snapshots WHERE organization_id=$1 AND booking_id=$2',[source.org,source.booking])).rows[0])).id;
 const previewSql='SELECT eogp.preview_booking_cancellation($1,$2,$3,1,$4) result';
 async function expired(label,sql,args,lock='booking'){
  const baseline=await own(async()=>{await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND id=$2",[source.org,grant]);return snapshot();});
  await owner.query('BEGIN');await context(owner);
  if(lock==='source head'||lock==='source version')await owner.query(`SELECT 1 FROM eogp.${lock==='source head'?'booking_commercial_source_heads':'booking_commercial_source_versions'} WHERE organization_id=$1 AND booking_id=$2 FOR UPDATE`,[source.org,source.booking]);
  else if(lock==='request source read')await owner.query('LOCK TABLE eogp.booking_cancellation_request_sources IN ACCESS EXCLUSIVE MODE');
  else if(lock.endsWith('source insertion'))await owner.query(`LOCK TABLE eogp.${{'request source insertion':'booking_cancellation_request_sources','effect source insertion':'booking_cancellation_effect_sources','capability source insertion':'booking_cancellation_capability_sources'}[lock]} IN SHARE MODE`);
  else if(lock==='request insertion')await owner.query('LOCK TABLE eogp.booking_cancellation_requests IN SHARE MODE');
  else if(lock==='effect insertion')await owner.query('LOCK TABLE eogp.booking_cancellation_effects IN SHARE MODE');
  else if(lock==='audit insertion')await owner.query('LOCK TABLE eogp.audit_events IN SHARE MODE');
  else if(lock==='policy')await owner.query('SELECT 1 FROM eogp.cancellation_policy_revisions WHERE organization_id=$1 AND id=$2 FOR UPDATE',[source.org,policy]);
  else if(lock==='snapshot')await owner.query('SELECT 1 FROM eogp.booking_confirmed_snapshots WHERE organization_id=$1 AND booking_id=$2 FOR UPDATE',[source.org,source.booking]);
  else if(lock==='request')await owner.query('SELECT 1 FROM eogp.booking_cancellation_requests WHERE organization_id=$1 AND id=$2 FOR UPDATE',[source.org,source.request]);
  else await owner.query('SELECT 1 FROM eogp.booking_records WHERE organization_id=$1 AND id=$2 FOR UPDATE',[source.org,source.booking]);
  await runtime.query('BEGIN');await context(runtime);const pending=runtime.query(sql,args).then(result=>({result}),error=>({error}));
  try{let blocked=false;for(let i=0;i<150;i++){await observer.query('SELECT pg_stat_clear_snapshot()');const state=(await observer.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[runtime.processID])).rows[0];if(state?.wait_event_type==='Lock'&&state.blockers.includes(owner.processID)){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(blocked,'did not observe '+label+'/'+lock);
   const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[source.org,grant])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+70));
  }finally{await owner.query('COMMIT');}
  assert.equal((await pending).error?.code,'42501',`expired authority returned protected result at ${label}/${lock}`);
  await runtime.query('ROLLBACK');
  await own(async()=>{
   assert.deepEqual(await snapshot(),baseline,'expired authority retained partial cancellation/audit/commercial effects');
   await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[source.org,grant]);
  });
  await runtime.query('BEGIN');await context(runtime);
  const restored=(await runtime.query(sql,args)).rows[0].result;
  assert.ok(restored);await runtime.query('ROLLBACK');
  await own(async()=>assert.deepEqual(await snapshot(),baseline,'restored-authority rehearsal did not roll back'));
  console.log(`PASS cancellation ${label}/${lock}: observed natural expiry denies without protected receipt or partial effects; restored authority succeeds in rollback`);
 }
 for(const lock of ['booking','snapshot','policy','source head','source version'])await expired('preview',previewSql,[source.org,source.booking,actor,source.request],lock);
 // Authorization calls must not overwrite the lookup result used by domain checks.
 await runtime.query('BEGIN');await context(runtime);
 await assert.rejects(runtime.query(previewSql,[source.org,source.booking,actor,randomUUID()]),error=>error.code==='P0002');await runtime.query('ROLLBACK');
 await runtime.query('BEGIN');await context(runtime);
 await assert.rejects(runtime.query(execute,[source.org,source.booking,randomUUID(),actor]),error=>error.code==='55000');await runtime.query('ROLLBACK');
 console.log('PASS cancellation missing-request lookup retains its original errors after authorization rechecks');
 const decisionSql="SELECT eogp.decide_booking_cancellation_request($1,$2,$3,$4,$5,'Synthetic cancellation authority decision') result";
 const submitSql="SELECT eogp.submit_booking_cancellation_request($1,$2,$3,'schedule_change',NULL) result";
 const authorizeSql="SELECT true result,eogp.assert_booking_cancellation_request_permission($1,$2,$3,$4,'booking.cancellation.review')";
 await expired('request authorization helper',authorizeSql,[source.org,source.booking,source.request,actor],'request');
 for(const decision of ['approved','rejected','returned_for_changes'])await expired('decision '+decision,decisionSql,[source.org,source.booking,source.request,actor,decision],'request');
 await expired('decision approved',decisionSql,[source.org,source.booking,source.request,actor,'approved'],'audit insertion');
 for(const lock of ['booking','source head','source version','snapshot','request source read'])await expired('decision approved',decisionSql,[source.org,source.booking,source.request,actor,'approved'],lock);
 await runtime.query('BEGIN');await context(runtime);
 await assert.rejects(runtime.query(authorizeSql,[source.org,source.booking,randomUUID(),actor]),error=>error.code==='P0002');await runtime.query('ROLLBACK');
 await runtime.query('BEGIN');await context(runtime);
 await assert.rejects(runtime.query(decisionSql,[source.org,source.booking,randomUUID(),actor,'approved']),error=>error.code==='P0002');await runtime.query('ROLLBACK');
 // Close the first request through a real independent decision, then exercise
 // new staff submission without fabricating an open-request lifecycle state.
 await own(async()=>{await owner.query("SELECT set_config('app.actor_membership_id',$1,true)",[source.approver]);await owner.query(decisionSql,[source.org,source.booking,source.request,source.approver,'rejected']);});
 for(const lock of ['booking','snapshot','policy','request insertion','audit insertion','source head','source version','request source insertion'])await expired('staff submission',submitSql,[source.org,source.booking,actor],lock);
 source.request=(await own(async()=>(await owner.query(submitSql,[source.org,source.booking,actor])).rows[0].result)).requestId;
 await own(async()=>{await owner.query("SELECT set_config('app.actor_membership_id',$1,true)",[source.approver]);await owner.query(decisionSql,[source.org,source.booking,source.request,source.approver,'approved']);});
 const originals=await own(async()=>{
  const spaces=(await owner.query('SELECT id,starts_at::text,ends_at::text FROM eogp.venue_space_time_blocks WHERE organization_id=$1 AND booking_id=$2',[source.org,source.booking])).rows;
  const resources=(await owner.query('SELECT id,starts_at::text,ends_at::text FROM eogp.resource_reservations WHERE organization_id=$1 AND booking_id=$2',[source.org,source.booking])).rows;
  for(const table of ['venue_space_time_blocks','resource_reservations'])await owner.query(`UPDATE eogp.${table} SET starts_at=clock_timestamp()-interval '2 days',ends_at=clock_timestamp()-interval '1 day' WHERE organization_id=$1 AND booking_id=$2`,[source.org,source.booking]);
  return {spaces,resources};
 });
 for(const lock of ['booking','request','snapshot','policy','effect insertion','audit insertion','source head','source version','effect source insertion'])await expired('fresh execution without future reservations',execute,[source.org,source.booking,source.request,actor],lock);
 await own(async()=>{
  for(const [table,rows] of [['venue_space_time_blocks',originals.spaces],['resource_reservations',originals.resources]])for(const row of rows)await owner.query(`UPDATE eogp.${table} SET starts_at=$3::timestamptz,ends_at=$4::timestamptz WHERE organization_id=$1 AND id=$2`,[source.org,row.id,row.starts_at,row.ends_at]);
 });
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL,max:2});
 api=buildApi({pool,authenticateStaff:async()=>({organizationId:source.org,membershipId:actor,userId:user}),verifyMutationOrigin:async()=>true});
 const preview=await api.inject({method:'POST',url:`/bookings/${source.booking}/cancellation-preview`,payload:{expectedBookingRevision:1,cancellationRequestId:source.request}});
 assert.equal(preview.statusCode,200,preview.body);assert.match(preview.headers['cache-control']??'',/no-store/);assert.equal(preview.json().data.policyRevisionId,policy);
 const mutation={method:'POST',url:`/bookings/${source.booking}/cancellation-execution`,headers:{'idempotency-key':randomUUID()},payload:{expectedBookingRevision:1,cancellationRequestId:source.request}};
 const first=await api.inject(mutation);assert.equal(first.statusCode,201,first.body);assert.equal(first.json().data.status,'cancelled');assert.equal(first.json().data.moneyMovementExecuted,false);assert.ok(first.json().data.reservationsReleased>0);
 const again=await api.inject(mutation);assert.equal(again.statusCode,201,again.body);assert.deepEqual(again.json(),first.json());
 await expired('existing-effect replay',execute,[source.org,source.booking,source.request,actor]);
 await own(async()=>{
  const state=await snapshot();assert.equal(state.effects.length,1);assert.equal(state.followups.length,1);assert.equal(state.booking.status,'cancelled');assert.equal(state.head.current_version_id,state.versions[0].id);
  await owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND id=$2',[source.org,grant]);
 });
 assert.equal((await api.inject(mutation)).statusCode,403);
 console.log('PASS real cancellation API: pinned preview, genuine cancellation/releases, one effect/follow-up, unchanged exact cached receipt, revocation denial and preserved initial commercial source; no money moved or SMTP');
}finally{
 await Promise.allSettled([runtime.query('ROLLBACK'),owner.query('ROLLBACK')]);
 try{if(source)await own(()=>owner.query('UPDATE eogp.user_role_grants SET revoked_at=coalesce(revoked_at,clock_timestamp()) WHERE organization_id=$1 AND id=$2',[source.org,grant]));}
 finally{await api?.close();await pool?.end();await Promise.allSettled([runtime.end(),observer.end(),owner.end()]);}
}
