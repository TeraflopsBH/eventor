// Isolated synthetic database acceptance. No SMTP transport is invoked.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL}),observer=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL}),worker=new pg.Client({connectionString:process.env.WORKER_URL});
const actor=randomUUID(),user=randomUUID(),role=randomUUID(),grant=randomUUID(),exactActor=randomUUID(),exactUser=randomUUID(),exactRole=randomUUID();
let source,api,pool;
const context=c=>c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[source.org,actor]);
async function own(fn){await owner.query('BEGIN');try{await context(owner);const result=await fn();await owner.query('COMMIT');return result;}catch(error){await owner.query('ROLLBACK');throw error;}}
async function run(fn,commit=true){await runtime.query('BEGIN');try{await context(runtime);const result=await fn();await runtime.query(commit?'COMMIT':'ROLLBACK');return result;}catch(error){await runtime.query('ROLLBACK');throw error;}}
try{
 await Promise.all([owner.connect(),runtime.connect(),observer.connect(),worker.connect()]);await owner.query('SET ROLE eventor_owner');await runtime.query("SET statement_timeout='15s'");
 assert.equal((await observer.query("SELECT to_regclass('eogp.booking_commercial_source_versions') IS NOT NULL present")).rows[0].present,true,'current source schema is required; do not skip its acceptance');
 let fixture=await readFile(new URL('../../../tests/database/booking_commercial_end_to_end_snapshot_smoke.sql',import.meta.url),'utf8');
 const marker='  -- Confirmation uses the accepted revision and pinned one-approval rule,';assert.equal(fixture.split(marker).length,2);fixture=fixture.slice(0,fixture.indexOf(marker));
 for(const id of ['dddddddd-4444-4444-8444-dddddddddddd','dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-3333-4333-8333-cccccccccccc','cccccccc-cccc-4ccc-8ccc-cccccccccccc'])fixture=fixture.replaceAll(id,randomUUID());
 const tag=randomUUID().slice(0,8);fixture=fixture.replaceAll('CI-',`CI-${tag}-`).replaceAll('ci-',`ci-${tag}-`).split('\n').filter(line=>!line.startsWith('\\')).join('\n');
 fixture+="\n PERFORM set_config('app.ci_commercial_source_fixture',jsonb_build_object('org',v_org,'draft',v_draft_id,'draftRevision',v_draft_revision_id,'offer',v_offer_id,'offerRevision',v_offer_revision_id)::text,false);\nEND;\n$test$;\nCOMMIT;";
 await owner.query(fixture);source=(await owner.query("SELECT current_setting('app.ci_commercial_source_fixture')::jsonb source")).rows[0].source;
 await own(async()=>{
  await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic source reviewer','active')",[user,`source-${user}@example.invalid`]);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,source.org,user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic source reviewer','organization')",[role,source.org,`CI-SOURCE-${role}`]);
  await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.confirm')",[source.org,role]);
  await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization',$3)",[grant,source.org,actor,role]);
 });
 for(const table of ['booking_commercial_source_versions','booking_commercial_source_heads']){
  await assert.rejects(runtime.query('SELECT * FROM eogp.'+table),error=>error.code==='42501');
  await assert.rejects(worker.query('SELECT * FROM eogp.'+table),error=>error.code==='42501');
 }
 await assert.rejects(runtime.query('SELECT eogp.initialize_booking_commercial_source($1,$2,$3)',[source.org,randomUUID(),randomUUID()]),error=>error.code==='42501');
 await assert.rejects(worker.query('SELECT eogp.read_booking_commercial_source($1,$2,$3)',[source.org,randomUUID(),actor]),error=>error.code==='42501');
 // A legacy record without an original snapshot stays absent, not fabricated.
 await owner.query('BEGIN');try{await context(owner);const legacy=randomUUID();
  await owner.query("INSERT INTO eogp.booking_records(id,organization_id,booking_code,source_offer_revision_id,status) VALUES($1,$2,$3,$4,'confirmed')",[legacy,source.org,`CI-LEGACY-${legacy}`,source.offerRevision]);
  const result=(await owner.query('SELECT eogp.read_booking_commercial_source($1,$2,$3) data',[source.org,legacy,actor])).rows[0].data;assert.equal(result.currentSource,null);assert.ok(!JSON.stringify(result).includes('priceSummary'));
 }finally{await owner.query('ROLLBACK');}
 // A head cannot borrow a version from another booking, even under the owner.
 // The existing legacy rehearsal above deliberately creates no source evidence.
 const headConstraint=(await owner.query("SELECT conname FROM pg_constraint WHERE conrelid='eogp.booking_commercial_source_heads'::regclass AND confrelid='eogp.booking_commercial_source_versions'::regclass")).rows[0].conname;
 await owner.query('BEGIN');try{await context(owner);const legacy=randomUUID();
  await owner.query("INSERT INTO eogp.booking_records(id,organization_id,booking_code,source_offer_revision_id,status) VALUES($1,$2,$3,$4,'confirmed')",[legacy,source.org,`CI-LEGACY-FK-${legacy}`,source.offerRevision]);
  await owner.query('SAVEPOINT bad_head');
  await assert.rejects(owner.query('INSERT INTO eogp.booking_commercial_source_heads(organization_id,booking_id,current_version_id) VALUES($1,$2,$3)',[source.org,legacy,randomUUID()]),error=>error.code==='23503'&&error.constraint===headConstraint);
  await owner.query('ROLLBACK TO SAVEPOINT bad_head');
  assert.equal((await owner.query('SELECT eogp.initialize_booking_commercial_source($1,$2,$3) id',[source.org,legacy,randomUUID()])).rows[0].id,null);
  assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.booking_commercial_source_versions WHERE organization_id=$1 AND booking_id=$2',[source.org,legacy])).rows[0].n,0);
 }finally{await owner.query('ROLLBACK');}
 const command="SELECT eogp.confirm_booking_from_offer($1,$2,$3,'Synthetic initial source verification') result",args=[source.org,source.draftRevision,actor];
 const snapshot=async()=>(await owner.query(`WITH bookings AS(SELECT id FROM eogp.booking_records WHERE organization_id=$1 AND source_offer_revision_id=$2)
 SELECT jsonb_build_object(
 'bookings',(SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM eogp.booking_records b WHERE organization_id=$1 AND id IN(SELECT id FROM bookings)),
 'snapshots',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM eogp.booking_confirmed_snapshots s WHERE organization_id=$1 AND booking_id IN(SELECT id FROM bookings)),
 'versions',(SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM eogp.booking_commercial_source_versions v WHERE organization_id=$1 AND booking_id IN(SELECT id FROM bookings)),
 'heads',(SELECT jsonb_agg(to_jsonb(h) ORDER BY booking_id) FROM eogp.booking_commercial_source_heads h WHERE organization_id=$1 AND booking_id IN(SELECT id FROM bookings)),
 'contacts',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM eogp.booking_party_contacts c WHERE organization_id=$1 AND booking_id IN(SELECT id FROM bookings)),
 'draft',(SELECT to_jsonb(d) FROM eogp.booking_drafts d WHERE organization_id=$1 AND id=$3),
 'spaces',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM eogp.venue_space_time_blocks s WHERE organization_id=$1 AND (booking_id IN(SELECT id FROM bookings) OR booking_draft_revision_id=$4)),
 'resources',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.resource_reservations r WHERE organization_id=$1 AND (booking_id IN(SELECT id FROM bookings) OR booking_draft_revision_id=$4)),
 'lines',(SELECT jsonb_agg(to_jsonb(l) ORDER BY id) FROM eogp.booking_resource_lines l WHERE organization_id=$1 AND (booking_id IN(SELECT id FROM bookings) OR draft_revision_id=$4)),
 'audit',(SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM eogp.audit_events a WHERE organization_id=$1 AND actor_membership_id=$5)) data`,[source.org,source.offerRevision,source.draft,source.draftRevision,actor])).rows[0].data;
 async function expiry(label,lock,sql,values){
  const baseline=await own(async()=>{await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND id=$2",[source.org,grant]);return snapshot();});
  await owner.query('BEGIN');await context(owner);await lock();await runtime.query('BEGIN');await context(runtime);
  const pending=runtime.query(sql,values).then(result=>({result}),error=>({error}));
  try{
   let blocked=false;for(let n=0;n<150;n++){await observer.query('SELECT pg_stat_clear_snapshot()');const state=(await observer.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[runtime.processID])).rows[0];if(state?.wait_event_type==='Lock'&&state.blockers.includes(owner.processID)){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(blocked,`did not observe ${label}`);
   const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[source.org,grant])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+60));
  }finally{await owner.query('COMMIT');}
  assert.equal((await pending).error?.code,'42501',`expired authority survived ${label}`);await runtime.query('ROLLBACK');
  await own(async()=>{assert.deepEqual(await snapshot(),baseline,'denial retained partial source/confirmation/audit effects');await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[source.org,grant]);});
  await run(async()=>{const result=(await runtime.query(sql,values)).rows[0];if(label==='initial ledger insertion'){assert.equal(result.result.spaceReservationsConfirmed,2);assert.equal(result.result.resourceReservationsConfirmed,3);const original=(await runtime.query('SELECT eogp.read_booking_commercial_source($1,$2,$3) data',[source.org,result.result.bookingId,actor])).rows[0].data;assert.ok(original.currentSource);}},false);
  await own(async()=>assert.deepEqual(await snapshot(),baseline,'restored-authority rehearsal was not rolled back'));
  console.log(`PASS observed commercial-source expiry: ${label}; no partial effects and restored authority succeeds in rollback`);
 }
 await expiry('initial ledger insertion',()=>owner.query('LOCK TABLE eogp.booking_commercial_source_versions IN SHARE MODE'),command,args);
 const confirmed=await run(async()=>(await runtime.query(command,args)).rows[0].result);source.booking=confirmed.bookingId;
 const original=await run(async()=>(await runtime.query('SELECT eogp.read_booking_commercial_source($1,$2,$3) data',[source.org,source.booking,actor])).rows[0].data);
 assert.equal(original.currentSource.versionNumber,1);assert.equal(original.currentSource.sourceKind,'initial_snapshot');assert.equal(typeof original.currentSource.priceSummary.totalAmount,'string');
 const evidence=await own(async()=>(await owner.query('SELECT id,price_snapshot,snapshot_sha256 FROM eogp.booking_confirmed_snapshots WHERE organization_id=$1 AND booking_id=$2',[source.org,source.booking])).rows[0]);assert.equal(original.currentSource.initialSnapshotId,evidence.id);assert.equal(original.currentSource.snapshotSha256,evidence.snapshot_sha256);
 await own(async()=>{const before=await snapshot();assert.equal((await owner.query('SELECT eogp.initialize_booking_commercial_source($1,$2,$3) id',[source.org,source.booking,evidence.id])).rows[0].id,original.currentSource.versionId);assert.deepEqual(await snapshot(),before);});
 for(const query of [
  "UPDATE eogp.booking_commercial_source_versions SET source_kind='future' WHERE organization_id=$1 AND booking_id=$2",
  "DELETE FROM eogp.booking_commercial_source_versions WHERE organization_id=$1 AND booking_id=$2",
  "DELETE FROM eogp.booking_commercial_source_heads WHERE organization_id=$1 AND booking_id=$2",
 ])await assert.rejects(own(()=>owner.query(query,[source.org,source.booking])),error=>error.code==='55000');
 // Updates now require a complete replacement effect; unrelated metadata edits
 // must still fail without manufacturing one.
 await assert.rejects(own(()=>owner.query('UPDATE eogp.booking_commercial_source_heads SET registered_at=clock_timestamp() WHERE organization_id=$1 AND booking_id=$2',[source.org,source.booking])),error=>error.code==='23514'&&error.message==='head transition requires its complete same-booking amendment effect');
 await assert.rejects(own(()=>owner.query("INSERT INTO eogp.booking_commercial_source_versions(organization_id,booking_id,initial_snapshot_id,offer_revision_id,version_number) VALUES($1,$2,$3,$4,2)",[source.org,source.booking,evidence.id,source.offerRevision])),error=>error.code==='23514');
 await assert.rejects(own(()=>owner.query("INSERT INTO eogp.booking_commercial_source_versions(organization_id,booking_id,initial_snapshot_id,offer_revision_id,source_kind) VALUES($1,$2,$3,$4,'future')",[source.org,source.booking,evidence.id,source.offerRevision])),error=>error.code==='23514');
 await assert.rejects(own(()=>owner.query('INSERT INTO eogp.booking_commercial_source_versions(organization_id,booking_id,initial_snapshot_id,offer_revision_id) VALUES($1,$2,$3,$4)',[source.org,source.booking,randomUUID(),source.offerRevision])),error=>error.code==='23514');
 await own(async()=>{
  await owner.query("SELECT set_config('app.organization_id',$1,true)",[randomUUID()]);
  for(const table of ['booking_commercial_source_versions','booking_commercial_source_heads'])assert.equal((await owner.query(`SELECT count(*)::integer n FROM eogp.${table} WHERE booking_id=$1`,[source.booking])).rows[0].n,0,'forced owner RLS exposed another tenant');
 });
 await assert.rejects(own(async()=>{await owner.query("SELECT set_config('app.organization_id',$1,true)",[randomUUID()]);await owner.query('SELECT eogp.initialize_booking_commercial_source($1,$2,$3)',[source.org,source.booking,evidence.id]);}),error=>error.code==='42501');
 for(const [label,table,key] of [['booking read','booking_records','id'],['head read','booking_commercial_source_heads','booking_id'],['snapshot read','booking_confirmed_snapshots','booking_id']]){
  await expiry(label,()=>owner.query(`SELECT 1 FROM eogp.${table} WHERE organization_id=$1 AND ${key}=$2 FOR UPDATE`,[source.org,source.booking]),'SELECT eogp.read_booking_commercial_source($1,$2,$3) data',[source.org,source.booking,actor]);
 }
 await own(async()=>{
  await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic exact-booking reviewer','active')",[exactUser,`exact-source-${exactUser}@example.invalid`]);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[exactActor,source.org,exactUser]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic exact-booking reviewer','booking')",[exactRole,source.org,`CI-EXACT-SOURCE-${exactRole}`]);
  await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.manage')",[source.org,exactRole]);
  await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES($1,$2,$3,'booking',$4,$5)",[source.org,exactActor,exactRole,source.booking,actor]);
 });
 let acting=actor,actingOrg=source.org;pool=new pg.Pool({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL,max:3});
 api=buildApi({pool,authenticateStaff:async()=>({organizationId:actingOrg,membershipId:acting,userId:acting===actor?user:exactUser}),verifyMutationOrigin:async()=>true});
 const path=`/bookings/${source.booking}/commercial-source`;
 for(const permission of ['booking.manage','booking.approve','booking.confirm']){
  await own(async()=>{await owner.query('DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2',[source.org,role]);await owner.query('INSERT INTO eogp.role_permissions VALUES($1,$2,$3)',[source.org,role,permission]);});
  const read=await api.inject({method:'GET',url:path});assert.equal(read.statusCode,200,read.body);assert.deepEqual(read.json().data.currentSource,original.currentSource);assert.match(read.headers['cache-control']??'',/no-store/);assert.ok(!/ciphertext|customerTerms|PRIVATE-/i.test(read.body));
 }
 acting=exactActor;const exact=await api.inject({method:'GET',url:path});assert.equal(exact.statusCode,403,exact.body);assert.ok(!exact.body.includes('currentSource'));
 acting=actor;actingOrg='10000000-0000-0000-0000-00000000000a';assert.equal((await api.inject({method:'GET',url:path})).statusCode,403);actingOrg=source.org;
 assert.equal((await api.inject({method:'GET',url:'/bookings/f0000000-0000-0000-0000-00000000000a/commercial-source'})).statusCode,404);
 await own(()=>owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND id=$2',[source.org,grant]));assert.equal((await api.inject({method:'GET',url:path})).statusCode,403);
 console.log('PASS real runtime-role source/API: private ACLs, no legacy fabrication, exact initialized snapshot, immutable head/version1, rejected future version, four observed expiry waits, organization-only commercial scope, exact-booking/cross-tenant/revoked denial and unchanged decimal/metadata projection; no SMTP');
}finally{
 await Promise.allSettled([owner,runtime].map(client=>client.query('ROLLBACK')));
 try{if(source)await own(()=>owner.query('UPDATE eogp.user_role_grants SET revoked_at=coalesce(revoked_at,clock_timestamp()) WHERE organization_id=$1 AND membership_id=ANY($2::uuid[])',[source.org,[actor,exactActor]]));}
 finally{await api?.close();await pool?.end();await Promise.allSettled([owner.end(),runtime.end(),observer.end(),worker.end()]);}
}
