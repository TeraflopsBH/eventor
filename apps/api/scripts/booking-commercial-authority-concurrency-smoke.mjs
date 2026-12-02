import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL}),observer=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
const actor=randomUUID(),user=randomUUID(),role=randomUUID(),grant=randomUUID();let source;
const context=c=>c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[source.org,actor]);
async function own(operation){await owner.query('BEGIN');try{await context(owner);const result=await operation();await owner.query('COMMIT');return result;}catch(error){await owner.query('ROLLBACK');throw error;}}
try{
 await Promise.all([owner.connect(),runtime.connect(),observer.connect()]);await owner.query('SET ROLE eventor_owner');await runtime.query("SET statement_timeout='15s'");
 // Reuse the existing complete commercial fixture through its acceptance and
 // approval assertions, stopping immediately before confirmation. Randomize
 // its synthetic actors/codes so reruns never change another test's source.
 let fixture=await readFile(new URL('../../../tests/database/booking_commercial_end_to_end_snapshot_smoke.sql',import.meta.url),'utf8');
 const marker='  -- Confirmation uses the accepted revision and pinned one-approval rule,';
 assert.equal(fixture.split(marker).length,2,'owning commercial fixture boundary changed');fixture=fixture.slice(0,fixture.indexOf(marker));
 for(const id of ['dddddddd-4444-4444-8444-dddddddddddd','dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-3333-4333-8333-cccccccccccc','cccccccc-cccc-4ccc-8ccc-cccccccccccc'])fixture=fixture.replaceAll(id,randomUUID());
 const fixtureTag=randomUUID().slice(0,8);fixture=fixture.replaceAll('CI-',`CI-${fixtureTag}-`).replaceAll('ci-',`ci-${fixtureTag}-`).split('\n').filter(line=>!line.startsWith('\\')).join('\n');
 fixture+="\n PERFORM set_config('app.ci_commercial_fixture',jsonb_build_object('org',v_org,'draft',v_draft_id,'draftRevision',v_draft_revision_id,'offer',v_offer_id,'offerRevision',v_offer_revision_id)::text,false);\nEND;\n$test$;\nCOMMIT;";
 await owner.query(fixture);source=(await owner.query("SELECT current_setting('app.ci_commercial_fixture')::jsonb AS source")).rows[0].source;
 await own(async()=>{
  await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic commercial authority reviewer','active')",[user,`commercial-${user}@example.invalid`]);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,source.org,user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic commercial confirmer','organization')",[role,source.org,`CI-COMM-${role}`]);
  await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.confirm')",[source.org,role]);
  await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization',$3)",[grant,source.org,actor,role]);
 });
 const snapshot=async()=>(await owner.query(`WITH bookings AS(SELECT id FROM eogp.booking_records WHERE organization_id=$1 AND source_offer_revision_id=$3)
 SELECT jsonb_build_object(
 'draft',(SELECT to_jsonb(d) FROM eogp.booking_drafts d WHERE organization_id=$1 AND id=$2),
 'offer',(SELECT to_jsonb(o) FROM eogp.booking_offers o WHERE organization_id=$1 AND id=$4),
 'offerRevision',(SELECT to_jsonb(r) FROM eogp.booking_offer_revisions r WHERE organization_id=$1 AND id=$3),
 'bookings',(SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM eogp.booking_records b WHERE organization_id=$1 AND id IN(SELECT id FROM bookings)),
 'snapshots',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM eogp.booking_confirmed_snapshots s WHERE organization_id=$1 AND booking_id IN(SELECT id FROM bookings)),
 'contacts',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM eogp.booking_party_contacts c WHERE organization_id=$1 AND booking_id IN(SELECT id FROM bookings)),
 'history',(SELECT jsonb_agg(to_jsonb(h) ORDER BY id) FROM eogp.booking_status_history h WHERE organization_id=$1 AND booking_id IN(SELECT id FROM bookings)),
 'lines',(SELECT jsonb_agg(to_jsonb(l) ORDER BY id) FROM eogp.booking_resource_lines l WHERE organization_id=$1 AND (draft_revision_id=$5 OR booking_id IN(SELECT id FROM bookings))),
 'spaces',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM eogp.venue_space_time_blocks s WHERE organization_id=$1 AND (booking_draft_revision_id=$5 OR booking_id IN(SELECT id FROM bookings))),
 'resources',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.resource_reservations r WHERE organization_id=$1 AND (booking_draft_revision_id=$5 OR booking_id IN(SELECT id FROM bookings))),
 'audit',(SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM eogp.audit_events a WHERE organization_id=$1 AND actor_membership_id=$6)) AS result`,[source.org,source.draft,source.offerRevision,source.offer,source.draftRevision,actor])).rows[0].result;
 const command="SELECT eogp.confirm_booking_from_offer($1,$2,$3,'Synthetic commercial authority verification') AS result",args=[source.org,source.draftRevision,actor];
 for(const phase of ['fresh','replay']){
  if(phase==='replay')source.booking=await own(async()=>(await owner.query(command,args)).rows[0].result.bookingId);
  for(const [kind,table] of [['draft','booking_drafts'],['offer','booking_offers'],['offerRevision','booking_offer_revisions'],...(phase==='replay'?[['booking','booking_records']]:[])]){
   const baseline=await own(async()=>{await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '1 second' WHERE organization_id=$1 AND id=$2",[source.org,grant]);return snapshot();});
   await owner.query('BEGIN');await context(owner);await owner.query(`SELECT 1 FROM eogp.${table} WHERE organization_id=$1 AND id=$2 FOR UPDATE`,[source.org,source[kind]]);
   await runtime.query('BEGIN');await context(runtime);const pending=runtime.query(command,args).then(result=>({result}),error=>({error}));
   try{
    let blocked=false;for(let n=0;n<120;n++){await observer.query('SELECT pg_stat_clear_snapshot()');const state=(await observer.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[runtime.processID])).rows[0];if(state?.wait_event_type==='Lock'&&state.blockers.includes(owner.processID)){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(blocked,`${phase} confirmation did not wait on ${kind}`);
    const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[source.org,grant])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+60));
   }finally{await owner.query('COMMIT');}
   assert.equal((await pending).error?.code,'42501',`${phase} confirmation used expired authority after ${kind} wait`);await runtime.query('ROLLBACK');
   await own(async()=>{assert.deepEqual(await snapshot(),baseline,'denied command changed source, reservations or commercial evidence');await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[source.org,grant]);});
   await runtime.query('BEGIN');await context(runtime);const result=(await runtime.query(command,args)).rows[0].result;assert.equal(result.replayed,phase==='replay');if(phase==='fresh'){assert.equal(result.spaceReservationsConfirmed,2);assert.equal(result.resourceReservationsConfirmed,3);}else assert.equal(result.bookingId,source.booking);await runtime.query('ROLLBACK');
   await own(async()=>assert.deepEqual(await snapshot(),baseline,'authorized rehearsal was not rolled back'));
   console.log(`PASS commercial ${phase}: observed ${kind}-wait expiry denies without partial facts; restored authority preserves exact behavior`);
  }
 }
}finally{
 await Promise.allSettled([owner,runtime].map(c=>c.query('ROLLBACK')));
 if(source)await own(()=>owner.query('UPDATE eogp.user_role_grants SET revoked_at=coalesce(revoked_at,clock_timestamp()) WHERE organization_id=$1 AND id=$2',[source.org,grant])).catch(()=>{});
 await Promise.allSettled([owner.end(),runtime.end(),observer.end()]);
}
