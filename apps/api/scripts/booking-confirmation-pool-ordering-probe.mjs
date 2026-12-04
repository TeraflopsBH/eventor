// Engineering acquisition probe: fixture setup commits; ALL command attempts roll back.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createUnconfirmedCommercialFixture} from './booking-amendment-review-fixture.mjs';
const orderedMode=process.argv.includes('--expect-ordered');
assert.deepEqual(process.argv.slice(2),orderedMode?['--rollback-only','--expect-ordered']:['--rollback-only']);
const runtimeUrl=process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL;
assert.ok(process.env.MIGRATOR_URL&&runtimeUrl,'Set isolated synthetic migrator/runtime connections');
const org='11111111-1111-4111-8111-111111111111',key=Buffer.alloc(32,81);
const observer=new pg.Client({connectionString:process.env.MIGRATOR_URL}),allocator=new pg.Client({connectionString:process.env.MIGRATOR_URL}),confirmer=new pg.Client({connectionString:runtimeUrl}),control=new pg.Client({connectionString:process.env.MIGRATOR_URL});
async function context(client,source){await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,source.creator]);}
async function pair(){await observer.query('SET ROLE eventor_owner');try{return[await createUnconfirmedCommercialFixture(observer,{org,key}),await createUnconfirmedCommercialFixture(observer,{org,key})];}finally{await observer.query('RESET ROLE');}}
async function domain(source){
 await observer.query('BEGIN READ ONLY');try{
  await observer.query('SET LOCAL ROLE eventor_owner');await context(observer,source);
  const tables=(await observer.query(`SELECT c.relname,array_agg(a.attname::text) columns FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
   WHERE n.nspname='eogp' AND c.relkind IN('r','p') AND a.attnum>0 AND NOT a.attisdropped GROUP BY c.oid,c.relname ORDER BY c.relname`)).rows,result={};
  const revisions='(SELECT id FROM eogp.booking_draft_revisions WHERE organization_id=$1 AND draft_id=$2)',offers='(SELECT id FROM eogp.booking_offers WHERE organization_id=$1 AND draft_id=$2)',offerRevisions=`(SELECT id FROM eogp.booking_offer_revisions WHERE organization_id=$1 AND offer_id IN ${offers})`,bookings=`(SELECT id FROM eogp.booking_records WHERE organization_id=$1 AND source_offer_revision_id IN ${offerRevisions})`;
  for(const table of tables){if(!table.columns.includes('organization_id'))continue;assert.match(table.relname,/^[a-z0-9_]+$/);const predicates=[];
   if(table.relname==='booking_drafts')predicates.push('id=$2');
   for(const [column,target]of[['draft_id','$2'],['draft_revision_id',revisions],['booking_draft_revision_id',revisions],['offer_id',offers],['offer_revision_id',offerRevisions],['booking_offer_revision_id',offerRevisions],['source_offer_revision_id',offerRevisions],['booking_id',bookings]])if(table.columns.includes(column))predicates.push(column+(target==='$2'?'='+target:' IN '+target));
   if(table.relname==='audit_events')predicates.push('actor_membership_id=$3');if(!predicates.length)continue;
   const args=[org,source.originalDraft];if(predicates.includes('actor_membership_id=$3'))args.push(source.creator);
   result[table.relname]=(await observer.query(`SELECT md5(coalesce(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text) digest FROM eogp.${table.relname} r WHERE organization_id=$1::uuid AND $2::uuid IS NOT NULL AND(${predicates.join(' OR ')})`,args)).rows[0].digest;
  }return result;
 }finally{await observer.query('ROLLBACK');}
}
async function waitBlocked(client,blocker){for(let n=0;n<200;n++){const row=(await observer.query('SELECT pg_blocking_pids($1) blockers',[client.processID])).rows[0];if(row?.blockers.includes(blocker.processID))return;await new Promise(resolve=>setTimeout(resolve,20));}assert.fail('Expected observed confirmation/pool wait');}
async function pool(source){await observer.query('BEGIN READ ONLY');try{await observer.query('SET LOCAL ROLE eventor_owner');await context(observer,source);return(await observer.query("SELECT resource_pool_id pool,id,starts_at::text starts,ends_at::text ends FROM eogp.resource_reservations WHERE organization_id=$1 AND booking_draft_revision_id=$2 AND status='held' AND resource_pool_id IS NOT NULL AND expires_at>clock_timestamp() ORDER BY resource_pool_id,id LIMIT 1",[org,source.originalRevision])).rows[0];}finally{await observer.query('ROLLBACK');}}
const confirm=(source,client=confirmer)=>client.query("SELECT eogp.confirm_booking_from_offer($1,$2,$3,'Synthetic controlled initial-confirmation ordering') data",[org,source.originalRevision,source.creator]);
const allocate=(source,resource)=>allocator.query("SELECT eogp.reserve_pooled_resource($1,$2,$3,NULL,NULL,$4::timestamptz+interval '60 days',$5::timestamptz+interval '60 days',1,clock_timestamp()+interval '1 hour',$6)",[org,resource.pool,source.originalRevision,resource.starts,resource.ends,'ci-confirm-pool-'+randomUUID()]);
try{
 await Promise.all([observer.connect(),allocator.connect(),confirmer.connect(),control.connect()]);await allocator.query('SET ROLE eventor_owner');await control.query('SET ROLE eventor_owner');for(const c of[observer,allocator,confirmer,control])await c.query("SET statement_timeout='20s'");
 let[a,b]=await pair();let resource=await pool(a);assert.ok(resource);
 await observer.query('BEGIN');await observer.query('SET LOCAL ROLE eventor_owner');await context(observer,a);
 const expiry=(await observer.query("UPDATE eogp.resource_reservations SET expires_at=clock_timestamp()+interval '8 seconds' WHERE organization_id=$1 AND booking_draft_revision_id=$2 AND resource_pool_id=$3 AND status='held' RETURNING expires_at::text deadline",[org,a.originalRevision,resource.pool])).rows[0].deadline;await observer.query('COMMIT');
 let beforeA=await domain(a),beforeB=await domain(b);
 await allocator.query('BEGIN');await context(allocator,b);await allocator.query('SELECT id FROM eogp.resource_pools WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,resource.pool]);
 await confirmer.query('BEGIN');await context(confirmer,a);const pending=confirm(a).then(result=>({result}),error=>({error}));
 try{
  await waitBlocked(confirmer,allocator);assert.deepEqual(await domain(a),beforeA);
  await allocator.query('SAVEPOINT confirmation_row_observation');
  if(orderedMode)assert.equal((await allocator.query('SELECT id FROM eogp.resource_reservations WHERE organization_id=$1 AND id=$2 FOR UPDATE NOWAIT',[org,resource.id])).rowCount,1);
  else await assert.rejects(allocator.query('SELECT id FROM eogp.resource_reservations WHERE organization_id=$1 AND id=$2 FOR UPDATE NOWAIT',[org,resource.id]),e=>e.code==='55P03');
  await allocator.query('ROLLBACK TO SAVEPOINT confirmation_row_observation');
  const ms=(await observer.query('SELECT greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())*1000)::float8 ms',[expiry])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+80));
  const other=await allocate(b,resource).then(result=>({result}),error=>({error}));await allocator.query('ROLLBACK');const outcome=await pending;
  if(orderedMode){assert.equal(other.error,undefined);assert.equal(outcome.error?.code,'23P01','Natural hold expiry must reject the entire confirmation through its existing count guard');}
  else{assert.ok([other.error?.code,outcome.error?.code].includes('40P01'),'Actual confirmation/cleanup calls must reproduce the controlled cycle');for(const value of[other,outcome])if(value.error)assert.equal(value.error.code,'40P01');}
 }finally{await allocator.query('ROLLBACK');await confirmer.query('ROLLBACK');}
 assert.deepEqual(await domain(a),beforeA);assert.deepEqual(await domain(b),beforeB);
 console.log(orderedMode?'PASS actual initial confirmation waits on pool without retaining held row; cleanup completes; natural expiry rejects confirmation with23P01; all command effects roll back':'PASS controlled actual initial-confirmation/reservation-cleanup cycle after natural hold expiry; either deadlock victim; command row effects roll back');
 [a,b]=await pair();resource=await pool(a);beforeA=await domain(a);beforeB=await domain(b);
 if(orderedMode){
  await allocator.query('BEGIN');await context(allocator,b);await allocator.query('SELECT id FROM eogp.resource_pools WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,resource.pool]);
  await confirmer.query('BEGIN');await context(confirmer,a);const positive=confirm(a).then(result=>({result}),error=>({error}));
  try{await waitBlocked(confirmer,allocator);assert.deepEqual(await domain(a),beforeA);await allocator.query('ROLLBACK');const outcome=await positive;assert.equal(outcome.error,undefined);assert.equal(outcome.result.rows[0].data.status,'confirmed');assert.deepEqual(await domain(a),beforeA);}
  finally{await allocator.query('ROLLBACK');await confirmer.query('ROLLBACK');}
 }else{
 await control.query('BEGIN');await context(control,a);
 await control.query('SELECT id FROM eogp.booking_drafts WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,a.originalDraft]);
 await control.query('SELECT id FROM eogp.booking_offers WHERE organization_id=$1 AND draft_id=$2 ORDER BY id FOR UPDATE',[org,a.originalDraft]);
 await control.query("SELECT u.id FROM eogp.resource_units u WHERE u.organization_id=$1 AND u.id IN(SELECT resource_unit_id FROM eogp.resource_reservations WHERE organization_id=$1 AND booking_draft_revision_id=$2 AND status='held') ORDER BY u.id FOR UPDATE",[org,a.originalRevision]);
 await control.query("SELECT p.id FROM eogp.resource_pools p WHERE p.organization_id=$1 AND p.id IN(SELECT coalesce(r.resource_pool_id,u.resource_pool_id) FROM eogp.resource_reservations r LEFT JOIN eogp.resource_units u ON u.organization_id=r.organization_id AND u.id=r.resource_unit_id WHERE r.organization_id=$1 AND r.booking_draft_revision_id=$2 AND r.status='held') ORDER BY p.id FOR UPDATE",[org,a.originalRevision]);
 await allocator.query('BEGIN');await context(allocator,b);const ordered=allocate(b,resource).then(result=>({result}),error=>({error}));
 try{await waitBlocked(allocator,control);const result=(await confirm(a,control)).rows[0].data;assert.equal(result.status,'confirmed');assert.deepEqual(await domain(a),beforeA);await control.query('ROLLBACK');const outcome=await ordered;assert.equal(outcome.error,undefined);assert.equal(outcome.result.rowCount,1);}
 finally{await control.query('ROLLBACK');await allocator.query('ROLLBACK');}
 }
 assert.deepEqual(await domain(a),beforeA);assert.deepEqual(await domain(b),beforeB);
 console.log(orderedMode?'PASS actual runtime confirmation completes after pool wait with valid holds; no manual prelocks; original drafts/offers/holds/history preserved after rollback':'PASS parent/unit/pool pre-acquisition control permits actual initial confirmation and competing allocation; both roll back, original drafts/offers/holds/history preserved');
 if(orderedMode)for(const target of ['unit','pool']){
  [a,b]=await pair();resource=await pool(a);beforeA=await domain(a);
  await observer.query('BEGIN');await observer.query('SET LOCAL ROLE eventor_owner');await context(observer,a);
  const unit=(await observer.query("SELECT resource_unit_id id FROM eogp.resource_reservations WHERE organization_id=$1 AND booking_draft_revision_id=$2 AND status='held' AND resource_unit_id IS NOT NULL ORDER BY resource_unit_id LIMIT 1",[org,a.originalRevision])).rows[0]?.id;assert.ok(unit);
  const grants=await observer.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL AND expires_at IS NULL RETURNING id,expires_at::text deadline",[org,a.creator]);assert.ok(grants.rowCount);
  await observer.query('COMMIT');
  await allocator.query('BEGIN');await context(allocator,b);await allocator.query(target==='unit'?'SELECT id FROM eogp.resource_units WHERE organization_id=$1 AND id=$2 FOR UPDATE':'SELECT id FROM eogp.resource_pools WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,target==='unit'?unit:resource.pool]);
  await confirmer.query('BEGIN');await context(confirmer,a);const expired=confirm(a).then(result=>({result}),error=>({error}));
  try{await waitBlocked(confirmer,allocator);const ms=(await observer.query('SELECT greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())*1000)::float8 ms',[grants.rows[0].deadline])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+80));await allocator.query('ROLLBACK');assert.equal((await expired).error?.code,'42501');}
  finally{await allocator.query('ROLLBACK');await confirmer.query('ROLLBACK');}
  assert.deepEqual(await domain(a),beforeA);
  await observer.query('BEGIN');await observer.query('SET LOCAL ROLE eventor_owner');await context(observer,a);await observer.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=ANY($2::uuid[])',[org,grants.rows.map(r=>r.id)]);await observer.query('COMMIT');
  console.log(`PASS actual initial confirmation rejects natural organization grant expiry after observed ${target} wait; booking/commercial/reservation/history effects unchanged`);
 }
 console.log('LIMIT controlled synthetic acquisition evidence only; no live incident, universal protocol or recovery/fulfillment acceptance');
}finally{await control.query('ROLLBACK').catch(()=>{});await confirmer.query('ROLLBACK').catch(()=>{});await allocator.query('ROLLBACK').catch(()=>{});await Promise.allSettled([observer.end(),allocator.end(),confirmer.end(),control.end()]);}
