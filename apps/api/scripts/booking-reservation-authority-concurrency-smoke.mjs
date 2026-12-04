import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL}),observer=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
try{
 await Promise.all([owner.connect(),runtime.connect(),observer.connect()]);await owner.query('SET ROLE eventor_owner');await owner.query("SET timezone='UTC'");await runtime.query("SET statement_timeout='10s'");
 const context=(client,s)=>client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[s.org,s.actor]);
 const own=async(s,operation)=>{await owner.query('BEGIN');try{await context(owner,s);const value=await operation();await owner.query('COMMIT');return value;}catch(error){await owner.query('ROLLBACK');throw error;}};
 const cases=[{action:'release',org:'10000000-0000-0000-0000-00000000000a',booking:'f0000000-0000-0000-0000-00000000000a'},{action:'confirm',org:'11111111-1111-4111-8111-111111111111',booking:'73000000-0000-4000-8000-000000000001'}];
 for(const s of cases){
  s.actor=randomUUID();s.role=randomUUID();const user=randomUUID();
  await own(s,async()=>{
   await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic reservation authority operator','active')",[user,`reservation-authority-${user}@example.invalid`]);
   await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[s.actor,s.org,user]);
   await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic exact booking reservation role','booking')",[s.role,s.org,`CI-RESERVATION-${s.role}`]);
   await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.confirm'),($1,$2,'booking.cancellation.execute')",[s.org,s.role]);
   s.grant=(await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES($1,$2,$3,'booking',$4,$2) RETURNING id",[s.org,s.actor,s.role,s.booking])).rows[0].id;
   const booking=(await owner.query('SELECT b.status,o.draft_revision_id FROM eogp.booking_records b JOIN eogp.booking_offer_revisions o ON o.organization_id=b.organization_id AND o.id=b.source_offer_revision_id WHERE b.organization_id=$1 AND b.id=$2',[s.org,s.booking])).rows[0];assert.ok(booking,'canonical synthetic booking fixture missing');assert.equal(booking.status,s.action==='release'?'cancelled':'confirmed');s.draft=booking.draft_revision_id;
   if(s.action==='release'){
    s.reservation=randomUUID();
    await owner.query("INSERT INTO eogp.venue_space_time_blocks(id,organization_id,venue_space_id,booking_id,reservation_kind,status,starts_at,ends_at,idempotency_key,actor_membership_id) SELECT $1,$2,id,$3,'booking','confirmed','2100-12-04T08:00:00Z','2100-12-04T09:00:00Z',$4,$5 FROM eogp.venue_spaces WHERE organization_id=$2 ORDER BY id LIMIT 1",[s.reservation,s.org,s.booking,`authority-${s.reservation}`,s.actor]);
   }else{
    s.reservation=(await owner.query("SELECT id FROM eogp.resource_reservations WHERE organization_id=$1 AND booking_draft_revision_id=$2 AND status='held' ORDER BY resource_pool_id NULLS FIRST,resource_unit_id,id LIMIT 1",[s.org,s.draft])).rows[0]?.id;assert.ok(s.reservation,'canonical live conversion holds missing');
   }
  });
  const command=s.action==='release'?{sql:"SELECT eogp.release_booking_reservations($1,$2,$3,$4,'synthetic_post_lock_authority') AS data",args:[s.org,s.booking,[s.reservation],s.actor]}:{sql:"SELECT eogp.confirm_booking_reservations($1,$2,$3,$4,'synthetic_post_lock_authority') AS data",args:[s.org,s.draft,s.booking,s.actor]};
  const snapshot=async()=> (await owner.query(`SELECT jsonb_build_object(
   'booking',(SELECT to_jsonb(b) FROM eogp.booking_records b WHERE organization_id=$1 AND id=$2),
   'resources',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM eogp.resource_reservations r WHERE organization_id=$1 AND (booking_id=$2 OR booking_draft_revision_id=$3)),
   'spaces',(SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM eogp.venue_space_time_blocks b WHERE organization_id=$1 AND (booking_id=$2 OR booking_draft_revision_id=$3)),
   'audit',(SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM eogp.audit_events a WHERE organization_id=$1 AND actor_membership_id=$4)) AS data`,[s.org,s.booking,s.draft,s.actor])).rows[0].data;
  if(s.action==='confirm')await own(s,async()=>{
   s.unit=(await owner.query("SELECT resource_unit_id id FROM eogp.resource_reservations WHERE organization_id=$1 AND booking_draft_revision_id=$2 AND status='held' AND resource_unit_id IS NOT NULL ORDER BY resource_unit_id LIMIT 1",[s.org,s.draft])).rows[0]?.id;
   s.pool=(await owner.query("SELECT resource_pool_id id FROM eogp.resource_reservations WHERE organization_id=$1 AND booking_draft_revision_id=$2 AND status='held' AND resource_pool_id IS NOT NULL ORDER BY resource_pool_id LIMIT 1",[s.org,s.draft])).rows[0]?.id;
   assert.ok(s.unit&&s.pool,'canonical pooled and unit conversion holds missing');
  });
  for(const lock of s.action==='confirm'?['booking','reservation','unit','pool']:['booking','reservation']){
   const baseline=await own(s,async()=>{await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '1 second' WHERE organization_id=$1 AND id=$2",[s.org,s.grant]);return snapshot();});
   await owner.query('BEGIN');await context(owner,s);
   const lockQuery=lock==='unit'?'SELECT 1 FROM eogp.resource_units WHERE organization_id=$1 AND id=$2 FOR UPDATE':lock==='pool'?'SELECT 1 FROM eogp.resource_pools WHERE organization_id=$1 AND id=$2 FOR UPDATE':lock==='booking'?'SELECT 1 FROM eogp.booking_records WHERE organization_id=$1 AND id=$2 FOR UPDATE':s.action==='release'?'SELECT 1 FROM eogp.venue_space_time_blocks WHERE organization_id=$1 AND id=$2 FOR UPDATE':'SELECT 1 FROM eogp.resource_reservations WHERE organization_id=$1 AND id=$2 FOR UPDATE';
   await owner.query(lockQuery,[s.org,lock==='booking'?s.booking:lock==='unit'?s.unit:lock==='pool'?s.pool:s.reservation]);
   await runtime.query('BEGIN');await context(runtime,s);const pending=runtime.query(command.sql,command.args).then(result=>({result}),error=>({error}));
   try{
    let blocked=false;for(let n=0;n<120;n++){await observer.query('SELECT pg_stat_clear_snapshot()');const state=(await observer.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[runtime.processID])).rows[0];if(state?.wait_event_type==='Lock'&&state.blockers.includes(owner.processID)){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(blocked,`${s.action} did not wait on ${lock}`);
    const remaining=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 remaining FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[s.org,s.grant])).rows[0].remaining;await new Promise(resolve=>setTimeout(resolve,remaining+60));
   }finally{await owner.query('COMMIT');}
   assert.equal((await pending).error?.code,'42501',`${s.action} used expired authority after ${lock} wait`);await runtime.query('ROLLBACK');
   await own(s,async()=>{assert.deepEqual(await snapshot(),baseline,'denied command left partial reservation/audit effects');await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[s.org,s.grant]);});
   // Prove unchanged owning behavior, then roll it back to preserve subsequent fixtures.
   await runtime.query('BEGIN');await context(runtime,s);const result=(await runtime.query(command.sql,command.args)).rows[0].data;
   if(s.action==='release')assert.equal(result,'1');else{assert.equal(result.changed,true);assert.ok(result.resourceReservationsConfirmed+result.spaceReservationsConfirmed>0);}await runtime.query('ROLLBACK');
   await own(s,async()=>assert.deepEqual(await snapshot(),baseline,'authorized rehearsal was not rolled back'));
   console.log(`PASS booking ${s.action}: observed ${lock}-wait expiry denies without partial effects; current authority preserves command behavior`);
  }
  await own(s,async()=>{
   // Clean up only this script's synthetic contention fixture and authority.
   if(s.action==='release')await owner.query("UPDATE eogp.venue_space_time_blocks SET status='released' WHERE organization_id=$1 AND id=$2",[s.org,s.reservation]);
   await owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND id=$2',[s.org,s.grant]);
  });
 }
}finally{await Promise.allSettled([owner,runtime].map(client=>client.query('ROLLBACK')));await Promise.allSettled([owner,runtime,observer].map(client=>client.end()));}
