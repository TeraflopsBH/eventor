import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
const runtime=process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,migrator=process.env.MIGRATOR_URL;
if(!runtime||!migrator)throw new Error('Isolated runtime and migrator URLs are required');
const a='10000000-0000-0000-0000-00000000000a',b='10000000-0000-0000-0000-00000000000b',booking='f0000000-0000-0000-0000-00000000000a';
const actorA='79f20000-0000-4000-8000-000000000003',actorB='79f20000-0000-4000-8000-000000000004';
async function begin(org,actor,owner=false){const c=new pg.Client({connectionString:owner?migrator:runtime});await c.connect();try{await c.query('BEGIN');if(owner)await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);return c;}catch(e){await c.end();throw e;}}
async function run(org,actor,operation,owner=false){const c=await begin(org,actor,owner);try{const r=await operation(c);await c.query('COMMIT');return r;}finally{await c.query('ROLLBACK');await c.end();}}
const source=op=>run(a,actorA,op),recipient=op=>run(b,actorB,op);
const role=randomUUID(),linkGrant=randomUUID();
await run(b,actorB,async c=>{await c.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic lifecycle race event manager','event')",[role,b,'CI-RACE-'+role]);await c.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'event.manage')",[b,role]);},true);
try{
await source(c=>c.query("SELECT eogp.propose_booking_collaboration($1,$2,$3,$4,$5,'Synthetic independent lifecycle linking',clock_timestamp()-interval '1 hour',NULL)",[a,booking,actorA,linkGrant,b]));
await recipient(c=>c.query("SELECT eogp.staff_collaboration_grant_action($1,$2,$3,'accept',NULL)",[b,actorB,linkGrant]));
async function setup(expiry=null,publish=true){
 const f={event:randomUUID(),notice:randomUUID(),grant:randomUUID()};
 await run(b,actorB,async c=>{await c.query("INSERT INTO eogp.events(id,organization_id,event_code,title,created_by_membership_id) VALUES($1,$2,$3,'Synthetic lifecycle race event',$4)",[f.event,b,'CI-RACE-'+f.event,actorB]);await c.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$2)",[b,actorB,role,f.event]);},true);
 f.link=await recipient(async c=>(await c.query("SELECT eogp.create_event_booking_link($1,$2,$3,$4,$5,$6,'venue_for_event') AS result",[b,f.event,actorB,a,booking,linkGrant])).rows[0].result.linkId);
 await run(a,actorA,c=>c.query("INSERT INTO eogp.booking_disruption_notices(id,organization_id,booking_id,notice_code,reason_category,public_summary,operational_summary,issued_by_membership_id) VALUES($1,$2,$3,$4,'availability','Synthetic lifecycle public notice','PRIVATE-LIFECYCLE-CANARY',$5)",[f.notice,a,booking,'CI-RACE-'+f.notice,actorA]),true);
 await source(c=>c.query("SELECT eogp.propose_booking_disruption_sharing($1,$2,$3,$4,$5,'Synthetic lifecycle notice sharing',clock_timestamp()-interval '1 hour',$6::timestamptz)",[a,booking,actorA,f.grant,b,expiry]));
 await recipient(c=>c.query("SELECT eogp.staff_collaboration_grant_action($1,$2,$3,'accept',NULL)",[b,actorB,f.grant]));
 if(publish)f.publication=(await source(c=>publishWith(c,f))).publicationId;
 return f;
}
async function publishWith(c,f){return(await c.query('SELECT eogp.publish_booking_disruption_for_partner($1,$2,$3,$4,$5) AS result',[a,booking,actorA,f.notice,f.grant])).rows[0].result;}
async function copyWith(c,f){return(await c.query('SELECT eogp.receive_partner_disruption($1,$2,$3,$4) AS result',[b,f.event,actorB,f.publication])).rows[0].result;}
const copy=f=>recipient(c=>copyWith(c,f));
const revokeWith=(c,f)=>c.query("SELECT eogp.staff_collaboration_grant_action($1,$2,$3,'revoke','Synthetic contended withdrawal')",[a,actorA,f.grant]);
const endWith=(c,f)=>c.query('SELECT eogp.end_event_booking_link($1,$2,$3,$4)',[b,f.event,actorB,f.link]);
// Backend activity snapshots are cached inside held transactions; clear before observing newly connected contenders.
async function blockedBy(c){const pid=(await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;for(let i=0;i<200;i++){await c.query('SELECT pg_stat_clear_snapshot()');const blocked=(await c.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked',[pid])).rows[0].blocked;if(blocked)return;await new Promise(r=>setTimeout(r,25));}throw new Error('expected independent command to block behind held transaction');}
async function race(org,actor,first,second){const c=await begin(org,actor);let pending;try{const initial=await first(c);pending=second().then(value=>({value}),error=>({error}));await blockedBy(c);await c.query('COMMIT');return{initial,contender:await pending};}finally{await c.query('ROLLBACK');await c.end();if(pending)await pending;}}
async function assertHistory(f,count){await run(b,actorB,async c=>{const r=(await c.query('SELECT * FROM eogp.event_disruption_resolutions WHERE organization_id=$1 AND event_id=$2',[b,f.event])).rows;assert.equal(r.length,count);const audit=(await c.query("SELECT count(*)::int AS count FROM eogp.audit_events WHERE organization_id=$1 AND action='event.disruption_notice.received' AND safe_metadata->>'eventId'=$2",[b,f.event])).rows[0].count;assert.equal(audit,count);if(count){assert.equal(r[0].collaboration_grant_id,f.grant);assert.equal(r[0].status,'received');assert.equal(r[0].resolution_kind,'unresolved');assert.ok(!JSON.stringify(r[0].source_notice_snapshot).includes('PRIVATE-LIFECYCLE-CANARY'));}},true);}
const denied=e=>['42501','P0002','55000'].includes(e?.code);
// Receipt wins; source withdrawal waits, then blocks new use without retracting copied history.
const one=await setup();const first=await race(b,actorB,c=>copyWith(c,one),()=>source(c=>revokeWith(c,one)));assert.ok(!first.contender.error);await assertHistory(one,1);await assert.rejects(copy(one),denied);
// Withdrawal wins; a previously-started copy waits then rechecks the changed grant.
const two=await setup();const second=await race(a,actorA,c=>revokeWith(c,two),()=>copy(two));assert.ok(denied(second.contender.error));await assertHistory(two,0);
// Copy and association ending serialize on the same event lock in both orders.
const three=await setup();const third=await race(b,actorB,c=>copyWith(c,three),()=>recipient(c=>endWith(c,three)));assert.ok(!third.contender.error);await assertHistory(three,1);await assert.rejects(copy(three),denied);
const four=await setup();const fourth=await race(b,actorB,c=>endWith(c,four),()=>copy(four));assert.ok(denied(fourth.contender.error));await assertHistory(four,0);
// A copy queued behind a grant row must use the clock after the lock, not statement start.
const deadline=Date.now()+4000,five=await setup(new Date(deadline).toISOString());
const held=await begin(a,actorA,true);let waiting;
try{await held.query('SELECT id FROM eogp.collaboration_grants WHERE organization_id=$1 AND id=$2 FOR UPDATE',[a,five.grant]);waiting=copy(five).then(value=>({value}),error=>({error}));await blockedBy(held);await new Promise(r=>setTimeout(r,Math.max(0,deadline-Date.now()+50)));await held.query('COMMIT');assert.ok(denied((await waiting).error));}finally{await held.query('ROLLBACK');await held.end();if(waiting)await waiting;}
await assertHistory(five,0);
// Uncommitted source publication is unavailable; only the deliberately committed safe record may be copied.
const six=await setup(null,false),publisher=await begin(a,actorA);
try{six.publication=(await publishWith(publisher,six)).publicationId;await assert.rejects(copy(six),denied);await assertHistory(six,0);await publisher.query('COMMIT');}finally{await publisher.query('ROLLBACK');await publisher.end();}
await copy(six);await assertHistory(six,1);
// Source publication uses the same grant lock as withdrawal, preserving history only when publication wins.
async function assertPublication(f,count){await run(a,actorA,async c=>{const rows=(await c.query('SELECT public_snapshot FROM eogp.booking_disruption_publications WHERE organization_id=$1 AND collaboration_grant_id=$2 AND source_notice_id=$3',[a,f.grant,f.notice])).rows;assert.equal(rows.length,count);if(count)assert.ok(!JSON.stringify(rows[0]).includes('PRIVATE-LIFECYCLE-CANARY'));assert.equal((await c.query("SELECT count(*)::int AS count FROM eogp.audit_events WHERE organization_id=$1 AND action='booking.disruption_notice.shared' AND safe_metadata->>'grantId'=$2 AND safe_metadata->>'sourceNoticeId'=$3",[a,f.grant,f.notice])).rows[0].count,count);},true);}
const seven=await setup(null,false);const seventh=await race(a,actorA,c=>publishWith(c,seven),()=>source(c=>revokeWith(c,seven)));assert.ok(!seventh.contender.error);seven.publication=seventh.initial.publicationId;await assertPublication(seven,1);await assert.rejects(copy(seven),denied);await assertHistory(seven,0);
const eight=await setup(null,false);const eighth=await race(a,actorA,c=>revokeWith(c,eight),()=>source(c=>publishWith(c,eight)));assert.ok(denied(eighth.contender.error));await assertPublication(eight,0);await assertHistory(eight,0);
}finally{
 // Restore only this fixture's temporary event authority, including assertion failures.
 await run(b,actorB,c=>c.query("UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL",[b,actorB,role]),true);
}
console.log('PASS real runtime publication/revoke, copy/revoke and copy/link-end lock orders; post-lock expiry and uncommitted publication deny; one immutable safe receipt/audit and no partial failed effects');
