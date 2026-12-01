import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
const a='10000000-0000-0000-0000-00000000000a',b='10000000-0000-0000-0000-00000000000b',booking='f0000000-0000-0000-0000-00000000000a';
const runtime=process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,migrator=process.env.MIGRATOR_URL;
if(!runtime||!migrator)throw new Error('Isolated runtime and migrator URLs are required');
const actorA='79f20000-0000-4000-8000-000000000003',actorB='79f20000-0000-4000-8000-000000000004';
async function scoped(url,org,actor,operation,owner=false){const c=new pg.Client({connectionString:url});await c.connect();try{await c.query('BEGIN');if(owner)await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);const r=await operation(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}finally{await c.end();}}
const run=(org,actor,op)=>scoped(runtime,org,actor,op);
const notice=randomUUID(),grant=randomUUID();
await scoped(migrator,a,actorA,c=>c.query("INSERT INTO eogp.booking_disruption_notices(id,organization_id,booking_id,notice_code,reason_category,public_summary,operational_summary,issued_by_membership_id) VALUES($1,$2,$3,$4,'availability','Synthetic public notice','PRIVATE-CONCURRENCY-CANARY',$5)",[notice,a,booking,'CI-'+notice,actorA]),true);
await run(a,actorA,c=>c.query("SELECT eogp.propose_booking_disruption_sharing($1,$2,$3,$4,$5,'Synthetic concurrent notice sharing',clock_timestamp()-interval '1 hour',NULL)",[a,booking,actorA,grant,b]));
await run(b,actorB,c=>c.query("SELECT eogp.staff_collaboration_grant_action($1,$2,$3,'accept',NULL)",[b,actorB,grant]));
const publish=()=>run(a,actorA,async c=>(await c.query('SELECT eogp.publish_booking_disruption_for_partner($1,$2,$3,$4,$5) AS result',[a,booking,actorA,notice,grant])).rows[0].result);
const results=await Promise.all(Array.from({length:10},publish));for(const r of results){assert.deepEqual(r,results[0]);assert.ok(!JSON.stringify(r).includes('PRIVATE-CONCURRENCY-CANARY'));}
await scoped(migrator,a,actorA,async c=>{assert.equal((await c.query('SELECT count(*)::int AS count FROM eogp.booking_disruption_publications WHERE organization_id=$1 AND collaboration_grant_id=$2',[a,grant])).rows[0].count,1);assert.equal((await c.query("SELECT count(*)::int AS count FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='booking.disruption_notice.shared'",[a,results[0].publicationId])).rows[0].count,1);},true);
await run(a,actorA,c=>c.query("SELECT eogp.staff_collaboration_grant_action($1,$2,$3,'revoke','Synthetic withdrawal')",[a,actorA,grant]));
await assert.rejects(publish,error=>error.code==='42501');
await assert.rejects(run(b,actorB,c=>c.query('SELECT * FROM eogp.booking_disruption_publications')),error=>error.code==='42501');
console.log('PASS ten concurrent runtime publications: one safe immutable receipt/audit; revoked replay and raw recipient access denied');
