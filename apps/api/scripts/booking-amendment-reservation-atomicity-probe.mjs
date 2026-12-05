// Engineering mechanics only. Candidate replacement transactions ALWAYS roll back.
// No staff command, commercial-source transition or fulfillment acceptance.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
assert.deepEqual(process.argv.slice(2),['--rollback-only'],'Explicit --rollback-only is required; use an isolated synthetic database');
assert.ok(process.env.MIGRATOR_URL,'MIGRATOR_URL must select an isolated synthetic database');
const writer=new pg.Client({connectionString:process.env.MIGRATOR_URL}),reader=new pg.Client({connectionString:process.env.MIGRATOR_URL}),contender=new pg.Client({connectionString:process.env.MIGRATOR_URL});
const org='11111111-1111-4111-8111-111111111111';let source,contenderSource;
async function context(client){await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,source.creator]);}
async function fixture(){
 let sql=await readFile(new URL('../../../tests/database/booking_commercial_end_to_end_snapshot_smoke.sql',import.meta.url),'utf8');
 const end="  v_booking_id:=(v_confirmation->>'bookingId')::uuid;";assert.equal(sql.split(end).length,2);sql=sql.slice(0,sql.indexOf(end)+end.length);
 for(const id of ['dddddddd-4444-4444-8444-dddddddddddd','dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-3333-4333-8333-cccccccccccc','cccccccc-cccc-4ccc-8ccc-cccccccccccc'])sql=sql.replaceAll(id,randomUUID());
 const tag=randomUUID().slice(0,8);sql=sql.replaceAll('CI-',`CI-${tag}-`).replaceAll('ci-',`ci-${tag}-`).split('\n').filter(line=>!line.startsWith('\\')).join('\n');
 sql+="\n PERFORM set_config('app.ci_atomic_probe',jsonb_build_object('booking',v_booking_id,'creator',v_creator,'reviewer',v_approver,'draft',v_draft_revision_id)::text,false);END;$test$;COMMIT;";
 await writer.query(sql);return(await writer.query("SELECT current_setting('app.ci_atomic_probe')::jsonb data")).rows[0].data;
}
async function originalDomain(){
 await reader.query('BEGIN READ ONLY');try{await reader.query('SET LOCAL ROLE eventor_owner');await context(reader);return(await reader.query(`SELECT jsonb_build_object(
 'booking',(SELECT to_jsonb(b) FROM eogp.booking_records b WHERE organization_id=$1 AND id=$2),
 'snapshots',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM eogp.booking_confirmed_snapshots s WHERE organization_id=$1 AND booking_id=$2),
 'head',(SELECT to_jsonb(h) FROM eogp.booking_commercial_source_heads h WHERE organization_id=$1 AND booking_id=$2),
 'versions',(SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM eogp.booking_commercial_source_versions v WHERE organization_id=$1 AND booking_id=$2),
 'spaces',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.venue_space_time_blocks r WHERE organization_id=$1 AND booking_id=$2),
 'resources',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.resource_reservations r WHERE organization_id=$1 AND booking_id=$2)) data`,[org,source.booking])).rows[0].data;}finally{await reader.query('ROLLBACK');}
}
// Keep catalog/expiry controls on independent draft roots; same-draft
// serialization is covered by booking-confirmation-parent-ordering-probe.
async function contenderReservations(){
 await reader.query('BEGIN READ ONLY');try{await reader.query('SET LOCAL ROLE eventor_owner');await context(reader);return(await reader.query('SELECT to_jsonb(r) data FROM eogp.resource_reservations r WHERE organization_id=$1 AND (booking_id=$2 OR booking_draft_revision_id=$3) ORDER BY id',[org,contenderSource.booking,contenderSource.draft])).rows;}finally{await reader.query('ROLLBACK');}
}
async function candidate(){
 await writer.query('BEGIN');await context(writer);
 const b=(await writer.query('SELECT status FROM eogp.booking_records WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,source.booking])).rows[0];assert.equal(b.status,'confirmed');
 // Catalog protection precedes every original reservation row. Match the
 // bounded initial-confirmation unit -> pool order; never assume a join's
 // row-lock order or acquire a unit while already retaining its pool.
 await writer.query(`SELECT u.id FROM eogp.resource_units u WHERE u.organization_id=$1 AND EXISTS(
  SELECT 1 FROM eogp.resource_reservations r WHERE r.organization_id=u.organization_id AND r.booking_id=$2 AND r.status='confirmed' AND r.resource_unit_id=u.id) ORDER BY u.id FOR UPDATE OF u`,[org,source.booking]);
 await writer.query(`SELECT p.id FROM eogp.resource_pools p WHERE p.organization_id=$1 AND p.id IN(
  SELECT coalesce(r.resource_pool_id,u.resource_pool_id) FROM eogp.resource_reservations r LEFT JOIN eogp.resource_units u ON u.organization_id=r.organization_id AND u.id=r.resource_unit_id
  WHERE r.organization_id=$1 AND r.booking_id=$2 AND r.status='confirmed') ORDER BY p.id FOR UPDATE OF p`,[org,source.booking]);
 // The capacity trigger may take the matching line after its pool. These
 // original rows are retained, rather than treating a current label as a plan.
 await writer.query('SELECT id FROM eogp.booking_resource_lines WHERE organization_id=$1 AND booking_id=$2 ORDER BY id FOR UPDATE',[org,source.booking]);
 await writer.query(`SELECT s.id FROM eogp.venue_spaces s WHERE s.organization_id=$1 AND EXISTS(
  SELECT 1 FROM eogp.venue_space_time_blocks b WHERE b.organization_id=s.organization_id AND b.booking_id=$2 AND b.status='confirmed' AND b.venue_space_id=s.id) ORDER BY s.id FOR UPDATE OF s`,[org,source.booking]);
 const spaces=(await writer.query("SELECT id FROM eogp.venue_space_time_blocks WHERE organization_id=$1 AND booking_id=$2 AND status='confirmed' ORDER BY id FOR UPDATE",[org,source.booking])).rows.map(r=>r.id);
 const resources=(await writer.query("SELECT id FROM eogp.resource_reservations WHERE organization_id=$1 AND booking_id=$2 AND status='confirmed' ORDER BY id FOR UPDATE",[org,source.booking])).rows.map(r=>r.id);
 await writer.query("UPDATE eogp.venue_space_time_blocks SET status='released' WHERE organization_id=$1 AND id=ANY($2::uuid[])",[org,spaces]);
 await writer.query("UPDATE eogp.resource_reservations SET status='released' WHERE organization_id=$1 AND id=ANY($2::uuid[])",[org,resources]);
 const tag='ci-atomic-probe-'+randomUUID();
 await writer.query(`INSERT INTO eogp.venue_space_time_blocks(organization_id,venue_space_id,booking_id,reservation_kind,status,starts_at,ends_at,idempotency_key,actor_membership_id)
 SELECT organization_id,venue_space_id,booking_id,'booking','confirmed',starts_at+interval '20 days',ends_at+interval '20 days',$3||'-space-'||id::text,$4 FROM eogp.venue_space_time_blocks WHERE organization_id=$1 AND id=ANY($2::uuid[])`,[org,spaces,tag,source.creator]);
 await writer.query(`INSERT INTO eogp.resource_reservations(organization_id,resource_pool_id,resource_unit_id,booking_id,booking_resource_line_id,quantity,starts_at,ends_at,status,idempotency_key)
 SELECT organization_id,resource_pool_id,resource_unit_id,booking_id,booking_resource_line_id,quantity,starts_at+interval '20 days',ends_at+interval '20 days','confirmed',$3||'-resource-'||id::text FROM eogp.resource_reservations WHERE organization_id=$1 AND id=ANY($2::uuid[])`,[org,resources,tag]);
 const counts=(await writer.query("SELECT (SELECT count(*)::integer FROM eogp.venue_space_time_blocks WHERE organization_id=$1 AND booking_id=$2 AND status='confirmed') spaces,(SELECT count(*)::integer FROM eogp.resource_reservations WHERE organization_id=$1 AND booking_id=$2 AND status='confirmed') resources",[org,source.booking])).rows[0];
 assert.deepEqual(counts,{spaces:spaces.length,resources:resources.length});return counts;
}
async function waitForBlock(client,blocker){
 for(let n=0;n<150;n++){
  const row=(await reader.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[client.processID])).rows[0];
  if(row?.wait_event_type==='Lock'&&row.blockers.includes(blocker.processID))return;
  await new Promise(resolve=>setTimeout(resolve,20));
 }
 assert.fail('Expected independently observed lock wait');
}
async function cancellationReviewContention(before){
 const args=[org,source.booking,source.reviewer,before.booking.revision_number];
 const query='SELECT eogp.preview_booking_cancellation($1,$2,$3,$4,NULL) data';
 const reviewContext=async()=>{await context(contender);await contender.query("SELECT set_config('app.actor_membership_id',$1,true)",[source.reviewer]);};
 await contender.query('BEGIN');let baseline;try{await reviewContext();baseline=(await contender.query(query,args)).rows[0].data;}finally{await contender.query('ROLLBACK');}
 await candidate();await contender.query('BEGIN');await reviewContext();const pending=contender.query(query,args).then(result=>({result}),error=>({error}));
 try{await waitForBlock(contender,writer);assert.deepEqual(await originalDomain(),before);await writer.query('ROLLBACK');const outcome=await pending;assert.equal(outcome.error,undefined);assert.deepEqual(outcome.result.rows[0].data,baseline);}
 finally{await writer.query('ROLLBACK');await contender.query('ROLLBACK');await pending;}
 assert.deepEqual(await originalDomain(),before);console.log('PASS canonical authorized cancellation preview waits behind the original booking lock and retains exact original terms/protection after candidate rollback');
}
async function orderedCandidateContention(before,unit){
 const resource=before.resources.find(r=>unit?r.resource_unit_id:r.resource_pool_id);assert.ok(resource);
 const pool=unit?(await writer.query('SELECT resource_pool_id FROM eogp.resource_units WHERE organization_id=$1 AND id=$2',[org,resource.resource_unit_id])).rows[0].resource_pool_id:resource.resource_pool_id;
 await candidate();assert.deepEqual(await originalDomain(),before);await contender.query('BEGIN');await context(contender);
 const pending=contender.query(unit?`SELECT eogp.reserve_resource_unit($1,$2,$3,NULL,NULL,NULL,$4::timestamptz+interval '60 days',$5::timestamptz+interval '60 days',clock_timestamp()+interval '1 hour',$6)`:
  `SELECT eogp.reserve_pooled_resource($1,$2,$3,NULL,NULL,$4::timestamptz+interval '60 days',$5::timestamptz+interval '60 days',1,clock_timestamp()+interval '1 hour',$6)`,[org,unit?resource.resource_unit_id:pool,contenderSource.draft,resource.starts_at,resource.ends_at,'ci-ordered-candidate-'+randomUUID()]).then(result=>({result}),error=>({error}));
 try{await waitForBlock(contender,writer);assert.deepEqual(await originalDomain(),before);await writer.query('ROLLBACK');const outcome=await pending;assert.equal(outcome.error,undefined);assert.equal(outcome.result.rowCount,1);}
 finally{await writer.query('ROLLBACK');await contender.query('ROLLBACK');await pending;}
 assert.deepEqual(await originalDomain(),before);console.log(`PASS ordered rollback-only candidate retains ${unit?'unit and pool':'pool'} before reservation rows; real independent-draft contender waits then completes after rollback`);
}
async function expiryOrdering(before,unit=false){
 const resource=before.resources.find(r=>unit?r.resource_unit_id:r.resource_pool_id);assert.ok(resource,'Synthetic reservation required');
 const pool=unit?(await writer.query('SELECT resource_pool_id FROM eogp.resource_units WHERE organization_id=$1 AND id=$2',[org,resource.resource_unit_id])).rows[0].resource_pool_id:resource.resource_pool_id;
 const reserve=(client,tag)=>client.query(`SELECT eogp.reserve_pooled_resource($1,$2,$3,NULL,NULL,
  $4::timestamptz+interval '40 days',$5::timestamptz+interval '40 days',1,
  clock_timestamp()+interval '1 hour',$6)`,[org,pool,client===contender?contenderSource.draft:source.draft,resource.starts_at,resource.ends_at,tag]);
 await writer.query('BEGIN');await context(writer);
 const held=(await writer.query(unit?`SELECT eogp.reserve_resource_unit($1,$2,$3,NULL,NULL,NULL,
  $4::timestamptz+interval '40 days',$5::timestamptz+interval '40 days',
  clock_timestamp()+interval '2 seconds',$6) id`:`SELECT eogp.reserve_pooled_resource($1,$2,$3,NULL,NULL,
  $4::timestamptz+interval '40 days',$5::timestamptz+interval '40 days',1,
  clock_timestamp()+interval '2 seconds',$6) id`,[org,unit?resource.resource_unit_id:pool,source.draft,resource.starts_at,resource.ends_at,'ci-expiry-fixture-'+randomUUID()])).rows[0].id;
 await writer.query('COMMIT');
 // Reproduce an unsafe prospective row-first replacement, not a staff command.
 await writer.query('BEGIN');await context(writer);
 await writer.query('SELECT id FROM eogp.resource_reservations WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,held]);
 const deadline=Date.now()+5000;
 while(!(await writer.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.resource_reservations WHERE organization_id=$1 AND id=$2',[org,held])).rows[0].expired){
  assert.ok(Date.now()<deadline,'Synthetic hold must expire naturally');await new Promise(resolve=>setTimeout(resolve,20));
 }
 await contender.query('BEGIN');await context(contender);
 const pending=reserve(contender,'ci-expiry-contender-'+randomUUID()).then(result=>({result}),error=>({error}));
 try{
  await waitForBlock(contender,writer);
  const other=await reserve(writer,'ci-expiry-row-first-'+randomUUID()).then(result=>({result}),error=>({error}));
  // PostgreSQL may choose either transaction as victim. Roll back the survivor.
  await writer.query('ROLLBACK');const outcome=await pending;
  assert.ok([other.error?.code,outcome.error?.code].includes('40P01'),'Observed row/pool cycle must produce a deadlock');
  for(const value of [other,outcome])if(value.error)assert.equal(value.error.code,'40P01');
 }finally{await writer.query('ROLLBACK');await contender.query('ROLLBACK');}
 assert.deepEqual(await originalDomain(),before);
 // Pool first removes this exact cycle: cleanup and both reservations roll back.
 await writer.query('BEGIN');await context(writer);
 await writer.query('SELECT id FROM eogp.resource_pools WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,pool]);
 await contender.query('BEGIN');await context(contender);
 const ordered=reserve(contender,'ci-expiry-ordered-contender-'+randomUUID()).then(result=>({result}),error=>({error}));
 try{
  await waitForBlock(contender,writer);
  await writer.query('SELECT id FROM eogp.resource_reservations WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,held]);
  await reserve(writer,'ci-expiry-pool-first-'+randomUUID());await writer.query('ROLLBACK');
  const outcome=await ordered;assert.equal(outcome.error,undefined);assert.equal(outcome.result.rowCount,1);
 }finally{await writer.query('ROLLBACK');await contender.query('ROLLBACK');}
 assert.deepEqual(await originalDomain(),before);
 await writer.query('BEGIN READ ONLY');await context(writer);
 try{assert.equal((await writer.query('SELECT status FROM eogp.resource_reservations WHERE organization_id=$1 AND id=$2',[org,held])).rows[0].status,'held');}finally{await writer.query('ROLLBACK');}
 console.log(`PASS observed synthetic ${unit?'named-unit':'pooled'} row/pool expiry deadlock; pool-first control completes; all attempts roll back and original protection is unchanged`);
}
async function unitPoolOrdering(before){
 const resource=before.resources.find(r=>r.resource_unit_id);assert.ok(resource,'Synthetic named unit required');
 const catalog=async()=>{await writer.query('BEGIN READ ONLY');try{await context(writer);return(await writer.query('SELECT to_jsonb(u) unit,to_jsonb(p) pool FROM eogp.resource_units u JOIN eogp.resource_pools p ON p.organization_id=u.organization_id AND p.id=u.resource_pool_id WHERE u.organization_id=$1 AND u.id=$2',[org,resource.resource_unit_id])).rows[0];}finally{await writer.query('ROLLBACK');}};
 const originalCatalog=await catalog(),pool=originalCatalog.pool.id;
 const reserve=tag=>contender.query(`SELECT eogp.reserve_resource_unit($1,$2,$3,NULL,NULL,NULL,
  $4::timestamptz+interval '60 days',$5::timestamptz+interval '60 days',clock_timestamp()+interval '1 hour',$6)`,[org,resource.resource_unit_id,contenderSource.draft,resource.starts_at,resource.ends_at,tag]);
 await writer.query('BEGIN');await context(writer);
 await writer.query('SELECT id FROM eogp.resource_pools WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,pool]);
 await contender.query('BEGIN');await context(contender);
 const pending=reserve('ci-unit-pool-contender-'+randomUUID()).then(result=>({result}),error=>({error}));
 try{
  await waitForBlock(contender,writer);
  // Observe the unit lock already retained by the real join-locking primitive.
  await writer.query('SAVEPOINT unit_order_observation');
  await assert.rejects(writer.query('SELECT id FROM eogp.resource_units WHERE organization_id=$1 AND id=$2 FOR UPDATE NOWAIT',[org,resource.resource_unit_id]),e=>e.code==='55P03');
  await writer.query('ROLLBACK TO SAVEPOINT unit_order_observation');
  const other=await writer.query('SELECT id FROM eogp.resource_units WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,resource.resource_unit_id]).then(result=>({result}),error=>({error}));
  await writer.query('ROLLBACK');const outcome=await pending;
  assert.ok([other.error?.code,outcome.error?.code].includes('40P01'),'Pool-first candidate must expose this observed unit/pool cycle');
  for(const value of [other,outcome])if(value.error)assert.equal(value.error.code,'40P01');
 }finally{await writer.query('ROLLBACK');await contender.query('ROLLBACK');}
 assert.deepEqual(await originalDomain(),before);assert.deepEqual(await catalog(),originalCatalog);
 // A unit-first control avoids this exact one-unit/one-pool acquisition cycle.
 await writer.query('BEGIN');await context(writer);
 await writer.query('SELECT id FROM eogp.resource_units WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,resource.resource_unit_id]);
 await writer.query('SELECT id FROM eogp.resource_pools WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,pool]);
 await contender.query('BEGIN');await context(contender);
 const ordered=reserve('ci-unit-first-contender-'+randomUUID()).then(result=>({result}),error=>({error}));
 try{await waitForBlock(contender,writer);await writer.query('ROLLBACK');const outcome=await ordered;assert.equal(outcome.error,undefined);assert.equal(outcome.result.rowCount,1);}
 finally{await writer.query('ROLLBACK');await contender.query('ROLLBACK');}
 assert.deepEqual(await originalDomain(),before);assert.deepEqual(await catalog(),originalCatalog);
 console.log('PASS actual named-unit primitive retains unit before pool wait; pool-first candidate deadlocks, unit-first control completes; rollback preserves original booking and catalog');
}
try{
 await Promise.all([writer.connect(),reader.connect(),contender.connect()]);for(const c of [writer,reader,contender]){await c.query('SET ROLE eventor_owner');await c.query("SET timezone='UTC'");await c.query("SET statement_timeout='10s'");}
 await reader.query('RESET ROLE');
 await writer.query("SELECT set_config('app.organization_id',$1,false)",[org]);
 const tenant=(await writer.query('SELECT slug FROM eogp.organizations WHERE id=$1',[org])).rows[0];assert.match(tenant?.slug??'',/^ci[-_]/,'Synthetic CI organization required; no existing booking input is accepted');
 source=await fixture();contenderSource=await fixture();const contenderBefore=await contenderReservations();const before=await originalDomain();assert.ok(before.spaces.length&&before.resources.length);
 // A full candidate can exist privately while a separate READ ONLY transaction sees the original.
 await candidate();assert.deepEqual(await originalDomain(),before);
 const old=before.spaces[0];await contender.query('BEGIN');await context(contender);
 const pending=contender.query("INSERT INTO eogp.venue_space_time_blocks(organization_id,venue_space_id,booking_draft_revision_id,reservation_kind,status,starts_at,ends_at,expires_at,idempotency_key) VALUES($1,$2,$3,'draft_hold','held',$4,$5,clock_timestamp()+interval '1 hour',$6)",[org,old.venue_space_id,source.draft,old.starts_at,old.ends_at,'ci-atomic-contender-'+randomUUID()]).then(result=>({result}),error=>({error}));
 let blocked=false;try{
  for(let n=0;n<150;n++){const row=(await reader.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[contender.processID])).rows[0];if(row?.wait_event_type==='Lock'&&row.blockers.includes(writer.processID)){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}
  assert.ok(blocked,'Original-slot contender must wait for the candidate transaction');assert.deepEqual(await originalDomain(),before);
 }finally{await writer.query('ROLLBACK');}
 assert.equal((await pending).error?.code,'23P01');await contender.query('ROLLBACK');assert.deepEqual(await originalDomain(),before);
 console.log('PASS rollback-only mechanics: original committed protection remains visible; competing original-slot insert waits then rejects after rollback');
 // Fail at an immediate target exclusion after earlier original releases.
 await writer.query('BEGIN');await context(writer);
 const blocker=(await writer.query("INSERT INTO eogp.venue_space_time_blocks(organization_id,venue_space_id,booking_draft_revision_id,reservation_kind,status,starts_at,ends_at,expires_at,idempotency_key) VALUES($1,$2,$3,'draft_hold','held',$4::timestamptz+interval '20 days',$5::timestamptz+interval '20 days',clock_timestamp()+interval '1 hour',$6) RETURNING id",[org,old.venue_space_id,source.draft,old.starts_at,old.ends_at,'ci-atomic-blocker-'+randomUUID()])).rows[0].id;await writer.query('COMMIT');
 try{await assert.rejects(candidate(),e=>e.code==='23P01');}finally{await writer.query('ROLLBACK');}assert.deepEqual(await originalDomain(),before);
 await writer.query('BEGIN');await context(writer);await writer.query("UPDATE eogp.venue_space_time_blocks SET status='released' WHERE organization_id=$1 AND id=$2",[org,blocker]);await writer.query('COMMIT');
 console.log('PASS immediate target constraint failure restores all original reservations/source facts');
 // Exercise a genuine deferred-trigger boundary, without ever committing candidate effects.
 const hook='ci_atomic_probe_'+randomUUID().replaceAll('-','').slice(0,12);
 try{
  await writer.query(`CREATE FUNCTION eogp.${hook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN RAISE EXCEPTION 'Synthetic deferred replacement failure' USING ERRCODE='23514';END;$$`);
  await writer.query(`REVOKE ALL ON FUNCTION eogp.${hook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
  await writer.query(`CREATE CONSTRAINT TRIGGER ${hook} AFTER INSERT ON eogp.resource_reservations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN(NEW.booking_id='${source.booking}'::uuid AND NEW.idempotency_key LIKE 'ci-atomic-probe-%') EXECUTE FUNCTION eogp.${hook}()`);
  await candidate();assert.deepEqual(await originalDomain(),before);await assert.rejects(writer.query(`SET CONSTRAINTS eogp.${hook} IMMEDIATE`),e=>e.code==='23514'&&e.message==='Synthetic deferred replacement failure');
 }finally{await writer.query('ROLLBACK');await writer.query(`DROP TRIGGER IF EXISTS ${hook} ON eogp.resource_reservations`);await writer.query(`DROP FUNCTION IF EXISTS eogp.${hook}()`);}
 assert.deepEqual(await originalDomain(),before);console.log('PASS deferred failure rollback preserves original booking/source/history/protection; no candidate was committed');
 await cancellationReviewContention(before);
 await orderedCandidateContention(before,false);
 await orderedCandidateContention(before,true);
 await expiryOrdering(before);
 await expiryOrdering(before,true);
 await unitPoolOrdering(before);
 assert.deepEqual(await contenderReservations(),contenderBefore);
 console.log('LIMIT engineering mechanics only: no authorization/customer/approval/source activation, global lock-order, live fulfillment or recovery acceptance');
}finally{await writer.query('ROLLBACK').catch(()=>{});await contender.query('ROLLBACK').catch(()=>{});await reader.query('ROLLBACK').catch(()=>{});await Promise.allSettled([writer.end(),reader.end(),contender.end()]);}
