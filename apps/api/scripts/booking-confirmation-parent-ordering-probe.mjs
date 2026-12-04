// Engineering acquisition probe: fixture setup commits; ALL command attempts roll back.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createUnconfirmedCommercialFixture} from './booking-amendment-review-fixture.mjs';
const ordered=process.argv.includes('--expect-ordered');
assert.deepEqual(process.argv.slice(2),ordered?['--rollback-only','--expect-ordered']:['--rollback-only']);
const runtimeUrl=process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL;
assert.ok(process.env.MIGRATOR_URL&&runtimeUrl,'Set isolated synthetic migrator/runtime connections');
const org='11111111-1111-4111-8111-111111111111',key=Buffer.alloc(32,81);
const observer=new pg.Client({connectionString:process.env.MIGRATOR_URL}),allocator=new pg.Client({connectionString:process.env.MIGRATOR_URL}),confirmer=new pg.Client({connectionString:runtimeUrl}),writer=new pg.Client({connectionString:runtimeUrl});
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
const confirm=(source,client=confirmer)=>client.query("SELECT eogp.confirm_booking_from_offer($1,$2,$3,'Synthetic controlled initial-confirmation ordering') data",[org,source.originalRevision,source.creator]);
try{
 await Promise.all([observer.connect(),allocator.connect(),confirmer.connect(),writer.connect()]);await allocator.query('SET ROLE eventor_owner');for(const c of[observer,allocator,confirmer,writer])await c.query("SET statement_timeout='20s'");
 for(const target of ['unit','pool']){
  const[a]=await pair();const before=await domain(a);
  await observer.query('BEGIN READ ONLY');await observer.query('SET LOCAL ROLE eventor_owner');await context(observer,a);
  const r=(await observer.query("SELECT r.id,r.resource_unit_id unit,u.resource_pool_id pool,r.booking_resource_line_id line,r.starts_at::text starts,r.ends_at::text ends FROM eogp.resource_reservations r JOIN eogp.resource_units u ON u.organization_id=r.organization_id AND u.id=r.resource_unit_id WHERE r.organization_id=$1 AND r.booking_draft_revision_id=$2 AND r.status='held' ORDER BY r.id LIMIT 1",[org,a.originalRevision])).rows[0];assert.ok(r);await observer.query('ROLLBACK');
  if(ordered){
   // Gate the actual runtime confirmation after its existing draft lock.
   await allocator.query('BEGIN');await context(allocator,a);
   await allocator.query('SELECT id FROM eogp.booking_offers WHERE organization_id=$1 AND draft_id=$2 FOR UPDATE',[org,a.originalDraft]);
   await confirmer.query('BEGIN');await context(confirmer,a);const confirming=confirm(a).then(result=>({result}),error=>({error}));
   await writer.query('BEGIN');await context(writer,a);
   let writing;
   try{
    await waitBlocked(confirmer,allocator);
    writing=writer.query(target==='unit'?"SELECT eogp.reserve_resource_unit($1,$2,$3,NULL,NULL,$4,$5::timestamptz+interval '60 days',$6::timestamptz+interval '60 days',clock_timestamp()+interval '1 hour',$7)":"SELECT eogp.reserve_pooled_resource($1,$2,$3,NULL,$4,$5::timestamptz+interval '60 days',$6::timestamptz+interval '60 days',1,clock_timestamp()+interval '1 hour',$7)",[org,r[target],a.originalRevision,r.line,r.starts,r.ends,'ci-parent-ordered-'+randomUUID()]).then(result=>({result}),error=>({error}));
    await waitBlocked(writer,confirmer);
    await observer.query('BEGIN');await observer.query('SET LOCAL ROLE eventor_owner');await context(observer,a);
    assert.equal((await observer.query('SELECT id FROM eogp.resource_units WHERE organization_id=$1 AND id=$2 FOR UPDATE NOWAIT',[org,r.unit])).rowCount,1);
    assert.equal((await observer.query('SELECT id FROM eogp.resource_pools WHERE organization_id=$1 AND id=$2 FOR UPDATE NOWAIT',[org,r.pool])).rowCount,1);await observer.query('ROLLBACK');
    assert.deepEqual(await domain(a),before);await allocator.query('ROLLBACK');const confirmed=await confirming;assert.equal(confirmed.error,undefined);assert.equal(confirmed.result.rows[0].data.status,'confirmed');
    await waitBlocked(writer,confirmer);await confirmer.query('ROLLBACK');const written=await writing;assert.equal(written.error,undefined);assert.equal(written.result.rowCount,1);
   }finally{await observer.query('ROLLBACK');await allocator.query('ROLLBACK');await confirmer.query('ROLLBACK');await writer.query('ROLLBACK');}
   assert.deepEqual(await domain(a),before);console.log(`PASS actual runtime ${target} writer waits on draft without retaining unit/pool; actual runtime confirmation and writer both complete and roll back`);
   // The pre-existing future-expiry validation must run after the new wait.
   await allocator.query('BEGIN');await context(allocator,a);await allocator.query('SELECT id FROM eogp.booking_drafts WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,a.originalDraft]);
   const deadline=(await observer.query("SELECT (clock_timestamp()+interval '2 seconds')::text deadline")).rows[0].deadline;
   await writer.query('BEGIN');await context(writer,a);
   const expired=writer.query(target==='unit'?"SELECT eogp.reserve_resource_unit($1,$2,$3,NULL,NULL,$4,$5::timestamptz+interval '60 days',$6::timestamptz+interval '60 days',$8::timestamptz,$7)":"SELECT eogp.reserve_pooled_resource($1,$2,$3,NULL,$4,$5::timestamptz+interval '60 days',$6::timestamptz+interval '60 days',1,$8::timestamptz,$7)",[org,r[target],a.originalRevision,r.line,r.starts,r.ends,'ci-parent-expiry-'+randomUUID(),deadline]).then(result=>({result}),error=>({error}));
   try{await waitBlocked(writer,allocator);const ms=(await observer.query('SELECT greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())*1000)::float8 ms',[deadline])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+80));await allocator.query('ROLLBACK');assert.equal((await expired).error?.code,'22023');}
   finally{await allocator.query('ROLLBACK');await writer.query('ROLLBACK');}
   assert.deepEqual(await domain(a),before);console.log(`PASS ${target} hold expiry during observed draft wait rejects22023 and preserves all source facts`);
   continue;
  }
  await allocator.query('BEGIN');await context(allocator,a);await allocator.query(target==='unit'?'SELECT id FROM eogp.resource_units WHERE organization_id=$1 AND id=$2 FOR UPDATE':'SELECT id FROM eogp.resource_pools WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,r[target]]);
  await confirmer.query('BEGIN');await context(confirmer,a);const pending=confirm(a).then(result=>({result}),error=>({error}));
  try{
   await waitBlocked(confirmer,allocator);
   const writing=allocator.query(target==='unit'?"SELECT eogp.reserve_resource_unit($1,$2,$3,NULL,NULL,$4,$5::timestamptz+interval '60 days',$6::timestamptz+interval '60 days',clock_timestamp()+interval '1 hour',$7)":"SELECT eogp.reserve_pooled_resource($1,$2,$3,NULL,$4,$5::timestamptz+interval '60 days',$6::timestamptz+interval '60 days',1,clock_timestamp()+interval '1 hour',$7)",[org,r[target],a.originalRevision,r.line,r.starts,r.ends,'ci-parent-order-'+randomUUID()]).then(result=>({result}),error=>({error}));
   await waitBlocked(allocator,confirmer);const other=await writing;await allocator.query('ROLLBACK');const outcome=await pending;
   assert.ok([other.error?.code,outcome.error?.code].includes('40P01'));for(const v of[other,outcome])if(v.error)assert.equal(v.error.code,'40P01');
  }finally{await allocator.query('ROLLBACK');await confirmer.query('ROLLBACK');}
  assert.deepEqual(await domain(a),before);console.log(`PASS controlled ${target}-parent versus same-draft reservation insertion cycle; actual commands, observed reciprocal wait, rollback preserves source facts`);
  // Parent-first control: serialize against the existing initial-confirmation root.
  await allocator.query('BEGIN');await context(allocator,a);
  await allocator.query('SELECT id FROM eogp.booking_drafts WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,a.originalDraft]);
  await confirmer.query('BEGIN');await context(confirmer,a);const serialized=confirm(a).then(result=>({result}),error=>({error}));
  try{
   await waitBlocked(confirmer,allocator);
   const inserted=await allocator.query(target==='unit'?"SELECT eogp.reserve_resource_unit($1,$2,$3,NULL,NULL,$4,$5::timestamptz+interval '60 days',$6::timestamptz+interval '60 days',clock_timestamp()+interval '1 hour',$7)":"SELECT eogp.reserve_pooled_resource($1,$2,$3,NULL,$4,$5::timestamptz+interval '60 days',$6::timestamptz+interval '60 days',1,clock_timestamp()+interval '1 hour',$7)",[org,r[target],a.originalRevision,r.line,r.starts,r.ends,'ci-parent-control-'+randomUUID()]);assert.equal(inserted.rowCount,1);
   assert.deepEqual(await domain(a),before);await allocator.query('ROLLBACK');const outcome=await serialized;assert.equal(outcome.error,undefined);assert.equal(outcome.result.rows[0].data.status,'confirmed');
  }finally{await allocator.query('ROLLBACK');await confirmer.query('ROLLBACK');}
  assert.deepEqual(await domain(a),before);console.log(`PASS parent-first ${target} control: actual reservation write completes while confirmation waits on draft; confirmation then completes; both commands roll back`);

 }
 console.log('LIMIT controlled raw-core acquisition evidence only; no live incident, universal protocol or fulfillment/recovery acceptance');
}finally{await Promise.allSettled([allocator,confirmer,writer,observer].map(c=>c.query('ROLLBACK')));await Promise.allSettled([observer.end(),allocator.end(),confirmer.end(),writer.end()]);}
