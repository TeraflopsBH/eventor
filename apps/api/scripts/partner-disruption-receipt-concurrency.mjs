import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
const a='10000000-0000-0000-0000-00000000000a',b='10000000-0000-0000-0000-00000000000b',booking='f0000000-0000-0000-0000-00000000000a';
const runtime=process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,migrator=process.env.MIGRATOR_URL;
if(!runtime||!migrator)throw new Error('Isolated runtime and migrator URLs are required');
const actorA='79f20000-0000-4000-8000-000000000003',actorB='79f20000-0000-4000-8000-000000000004';
async function scoped(url,org,actor,operation,owner=false){const c=new pg.Client({connectionString:url});await c.connect();try{await c.query('BEGIN');if(owner)await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);const r=await operation(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}finally{await c.end();}}
const run=(org,actor,op)=>scoped(runtime,org,actor,op);
const apiPool=new pg.Pool({connectionString:runtime});let principalActor=actorB,principalUser='79f20000-0000-4000-8000-000000000002';
const api=buildApi({pool:apiPool,authenticateStaff:async()=>({organizationId:b,membershipId:principalActor,userId:principalUser}),verifyMutationOrigin:async()=>true});
try{
const notice=randomUUID(),grant=randomUUID();
await scoped(migrator,a,actorA,c=>c.query("INSERT INTO eogp.booking_disruption_notices(id,organization_id,booking_id,notice_code,reason_category,public_summary,operational_summary,issued_by_membership_id) VALUES($1,$2,$3,$4,'availability','Synthetic public notice','PRIVATE-CONCURRENCY-CANARY',$5)",[notice,a,booking,'CI-'+notice,actorA]),true);
await run(a,actorA,c=>c.query("SELECT eogp.propose_booking_disruption_sharing($1,$2,$3,$4,$5,'Synthetic concurrent notice sharing',clock_timestamp()-interval '1 hour',NULL)",[a,booking,actorA,grant,b]));
await run(b,actorB,c=>c.query("SELECT eogp.staff_collaboration_grant_action($1,$2,$3,'accept',NULL)",[b,actorB,grant]));
const publish=()=>run(a,actorA,async c=>(await c.query('SELECT eogp.publish_booking_disruption_for_partner($1,$2,$3,$4,$5) AS result',[a,booking,actorA,notice,grant])).rows[0].result);
const results=await Promise.all(Array.from({length:10},publish));for(const r of results){assert.deepEqual(r,results[0]);assert.ok(!JSON.stringify(r).includes('PRIVATE-CONCURRENCY-CANARY'));}
await scoped(migrator,a,actorA,async c=>{assert.equal((await c.query('SELECT count(*)::int AS count FROM eogp.booking_disruption_publications WHERE organization_id=$1 AND collaboration_grant_id=$2',[a,grant])).rows[0].count,1);assert.equal((await c.query("SELECT count(*)::int AS count FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='booking.disruption_notice.shared'",[a,results[0].publicationId])).rows[0].count,1);},true);
const beforeBooking=await scoped(migrator,a,actorA,async c=>(await c.query('SELECT to_jsonb(r) AS row FROM eogp.booking_records r WHERE organization_id=$1 AND id=$2',[a,booking])).rows[0].row,true);
const event=randomUUID(),otherEvent=randomUUID(),role=randomUUID(),linkGrant=randomUUID();
await scoped(migrator,b,actorB,async c=>{
 await c.query("INSERT INTO eogp.events(id,organization_id,event_code,title,created_by_membership_id) VALUES($1,$2,$3,'Synthetic partner receipt event',$4),($5,$2,$6,'Synthetic unauthorized event',$4)",[event,b,'CI-RECEIVE-'+event,actorB,otherEvent,'CI-OTHER-'+event]);
 await c.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic exact event receipt manager','event')",[role,b,'CI-RECEIVE-'+role]);
 await c.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'event.manage')",[b,role]);
},true);
const eventSnapshot=()=>scoped(migrator,b,actorB,async c=>(await c.query('SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) AS rows FROM eogp.events e WHERE organization_id=$1 AND id=ANY($2::uuid[])',[b,[event,otherEvent]])).rows[0].rows,true);
const beforeEvents=await eventSnapshot();
const publication=results[0].publicationId;
const receive=(target=event)=>run(b,actorB,async c=>(await c.query('SELECT eogp.receive_partner_disruption($1,$2,$3,$4) AS result',[b,target,actorB,publication])).rows[0].result);
await assert.rejects(receive(),e=>e.code==='42501'); // Collaboration authority alone is insufficient.
await scoped(migrator,b,actorB,c=>c.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$2)",[b,actorB,role,event]),true);
await assert.rejects(receive(),e=>['P0002','55000'].includes(e.code)); // No association with this exact event permits copying.
await run(a,actorA,c=>c.query("SELECT eogp.propose_booking_collaboration($1,$2,$3,$4,$5,'Synthetic separate linking scope',clock_timestamp()-interval '1 hour',NULL)",[a,booking,actorA,linkGrant,b]));
await run(b,actorB,c=>c.query("SELECT eogp.staff_collaboration_grant_action($1,$2,$3,'accept',NULL)",[b,actorB,linkGrant]));
const link=await run(b,actorB,async c=>(await c.query("SELECT eogp.create_event_booking_link($1,$2,$3,$4,$5,$6,'venue_for_event') AS result",[b,event,actorB,a,booking,linkGrant])).rows[0].result);
const choices=()=>api.inject({method:'GET',url:`/events/${event}/partner-disruption-publications`});
const initialChoices=await choices();assert.equal(initialChoices.statusCode,200,initialChoices.body);const initialOption=initialChoices.json().data.options.find(o=>o.publicationId===publication);assert.ok(initialOption,'explicit safe publication missing');assert.ok(!initialChoices.body.includes('PRIVATE-CONCURRENCY-CANARY'));
assert.deepEqual(Object.keys(initialOption).sort(),['createdAt','providerName','publicationId','sourceNotice']);
assert.equal((await api.inject({method:'GET',url:`/events/${event}/partner-disruption-publications?offset=100001`})).statusCode,400);
await assert.rejects(receive(otherEvent),e=>e.code==='42501');
await scoped(migrator,b,actorB,async c=>{assert.equal((await c.query('SELECT count(*)::int AS count FROM eogp.booking_disruption_notices WHERE organization_id=$1',[a])).rows[0].count,0);},true);
await assert.rejects(run(b,actorB,c=>c.query('SELECT eogp.receive_partner_disruption($1,$2,$3,$4)',[b,event,actorA,publication])),e=>e.code==='42501');
const receipts=await Promise.all(Array.from({length:10},()=>receive()));for(const r of receipts){assert.deepEqual(r,receipts[0]);assert.ok(!JSON.stringify(r).includes('PRIVATE-CONCURRENCY-CANARY'));assert.equal(r.sourceNotice.publicSummary,'Synthetic public notice');assert.equal(r.status,'received');}
await scoped(migrator,b,actorB,async c=>{
 const rows=(await c.query('SELECT * FROM eogp.event_disruption_resolutions WHERE organization_id=$1 AND id=$2',[b,receipts[0].noticeId])).rows;assert.equal(rows.length,1);assert.equal(rows[0].collaboration_grant_id,grant);assert.equal(rows[0].source_provider_organization_id,a);
 assert.equal((await c.query("SELECT count(*)::int AS count FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='event.disruption_notice.received'",[b,receipts[0].noticeId])).rows[0].count,1);
},true);
const key=randomUUID(),copyRequest={method:'POST',url:`/events/${event}/partner-disruption-receipts`,headers:{'idempotency-key':key},payload:{publicationId:publication}};
const firstCopy=await api.inject(copyRequest);assert.equal(firstCopy.statusCode,201,firstCopy.body);assert.deepEqual(firstCopy.json().data,receipts[0]);assert.match(firstCopy.headers['cache-control'],/no-store/);
const canonicalCopy=await api.inject({...copyRequest,url:`/events/${event.toUpperCase()}/partner-disruption-receipts`,payload:{publicationId:publication.toUpperCase()}});assert.equal(canonicalCopy.statusCode,201,canonicalCopy.body);assert.deepEqual(canonicalCopy.json().data,receipts[0]);
assert.equal((await api.inject({...copyRequest,payload:{publicationId:randomUUID()}})).statusCode,409);
assert.equal((await choices()).json().data.options.filter(o=>o.sourceNotice.noticeCode===initialOption.sourceNotice.noticeCode).length,0);
// A different deliberately accepted scope for this source notice cannot rewrite original receipt provenance.
const anotherGrant=randomUUID();
await run(a,actorA,c=>c.query("SELECT eogp.propose_booking_disruption_sharing($1,$2,$3,$4,$5,'Synthetic independent replacement sharing',clock_timestamp()-interval '1 hour',NULL)",[a,booking,actorA,anotherGrant,b]));
await run(b,actorB,c=>c.query("SELECT eogp.staff_collaboration_grant_action($1,$2,$3,'accept',NULL)",[b,actorB,anotherGrant]));
const anotherPublication=await run(a,actorA,async c=>(await c.query('SELECT eogp.publish_booking_disruption_for_partner($1,$2,$3,$4,$5) AS result',[a,booking,actorA,notice,anotherGrant])).rows[0].result);
const original=await run(b,actorB,async c=>(await c.query('SELECT eogp.receive_partner_disruption($1,$2,$3,$4) AS result',[b,event,actorB,anotherPublication.publicationId])).rows[0].result);assert.deepEqual(original,receipts[0]);assert.equal((await choices()).json().data.options.filter(o=>o.sourceNotice.noticeCode===initialOption.sourceNotice.noticeCode).length,0);
await scoped(migrator,b,actorB,async c=>{
 assert.equal((await c.query('SELECT collaboration_grant_id FROM eogp.event_disruption_resolutions WHERE organization_id=$1 AND id=$2',[b,original.noticeId])).rows[0].collaboration_grant_id,grant);
 assert.equal((await c.query("SELECT count(*)::int AS count FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='event.disruption_notice.received'",[b,original.noticeId])).rows[0].count,1);
},true);
// An independently scoped event manager needs no collaboration or source-booking management.
const eventActor=randomUUID(),eventUser=randomUUID();
await scoped(migrator,b,actorB,async c=>{
 await c.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic event-only recipient','active')",[eventUser,'receipt-only-'+eventUser+'@example.invalid']);
 await c.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[eventActor,b,eventUser]);
 await c.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$5)",[b,eventActor,role,event,actorB]);
},true);
const eventOnlyCopy=await run(b,eventActor,async c=>(await c.query('SELECT eogp.receive_partner_disruption($1,$2,$3,$4) AS result',[b,event,eventActor,publication])).rows[0].result);assert.deepEqual(eventOnlyCopy,receipts[0]);
// Ending a different authorized association independently denies new copies while the notice grant remains active.
await scoped(migrator,b,actorB,c=>c.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$2)",[b,actorB,role,otherEvent]),true);
const otherLink=await run(b,actorB,async c=>(await c.query("SELECT eogp.create_event_booking_link($1,$2,$3,$4,$5,$6,'venue_for_event') AS result",[b,otherEvent,actorB,a,booking,linkGrant])).rows[0].result);
const otherChoices=await api.inject({method:'GET',url:`/events/${otherEvent}/partner-disruption-publications`});assert.equal(otherChoices.statusCode,200,otherChoices.body);assert.equal(otherChoices.json().data.options.filter(o=>o.sourceNotice.noticeCode===initialOption.sourceNotice.noticeCode).length,1,'independent grants duplicated the same source notice choice');
await run(b,actorB,c=>c.query('SELECT eogp.end_event_booking_link($1,$2,$3,$4)',[b,otherEvent,actorB,otherLink.linkId]));
assert.equal((await api.inject({...copyRequest,url:`/events/${otherEvent}/partner-disruption-receipts`,headers:{'idempotency-key':randomUUID()}})).statusCode,409);
await assert.rejects(receive(otherEvent),e=>e.code==='55000');
await scoped(migrator,b,actorB,async c=>{assert.equal((await c.query('SELECT count(*)::int AS count FROM eogp.event_disruption_resolutions WHERE organization_id=$1 AND event_id=$2',[b,otherEvent])).rows[0].count,0);},true);
await run(a,actorA,c=>c.query("SELECT eogp.staff_collaboration_grant_action($1,$2,$3,'revoke','Synthetic linking-only withdrawal')",[a,actorA,linkGrant]));
assert.deepEqual(await receive(),receipts[0],'link-only withdrawal silently removed independent notice authority');
await run(a,actorA,c=>c.query("SELECT eogp.staff_collaboration_grant_action($1,$2,$3,'revoke','Synthetic notice withdrawal')",[a,actorA,grant]));
await assert.rejects(receive(),e=>['42501','P0002'].includes(e.code));
assert.ok([403,404].includes((await api.inject(copyRequest)).statusCode),'cached HTTP copy ignored source revocation');
const read=()=>run(b,actorB,async c=>(await c.query('SELECT eogp.list_event_disruption_notices($1,$2,$3,0) AS result',[b,event,actorB])).rows[0].result);
assert.equal((await read()).notices[0].noticeId,receipts[0].noticeId);
const ack=await run(b,eventActor,async c=>(await c.query('SELECT eogp.acknowledge_event_disruption($1,$2,$3) AS result',[b,receipts[0].noticeId,eventActor])).rows[0].result);assert.equal(ack.status,'acknowledged');assert.equal(ack.resolutionKind,'unresolved');
principalActor=eventActor;principalUser=eventUser;
const history=await api.inject({method:'GET',url:`/events/${event}/disruption-notices`});assert.equal(history.statusCode,200,history.body);assert.equal(history.json().data.notices[0].noticeId,receipts[0].noticeId);
principalActor=actorB;principalUser='79f20000-0000-4000-8000-000000000002';
await run(b,actorB,c=>c.query('SELECT eogp.end_event_booking_link($1,$2,$3,$4)',[b,event,actorB,link.linkId]));
assert.equal((await read()).notices[0].status,'acknowledged');
await assert.rejects(run(b,actorB,c=>c.query('SELECT * FROM eogp.booking_disruption_publications')),e=>e.code==='42501');
await assert.rejects(run(b,actorB,c=>c.query('SELECT * FROM eogp.booking_disruption_notices')),e=>e.code==='42501');
await scoped(migrator,b,actorB,c=>c.query("UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL",[b,actorB,role]),true);
assert.equal((await choices()).statusCode,403);assert.equal((await api.inject(copyRequest)).statusCode,403);
await assert.rejects(read(),e=>e.code==='42501');await assert.rejects(receive(),e=>e.code==='42501');
await assert.rejects(run(b,actorB,c=>c.query('SELECT eogp.acknowledge_event_disruption($1,$2,$3)',[b,receipts[0].noticeId,actorB])),e=>e.code==='42501');
assert.deepEqual(await eventSnapshot(),beforeEvents);
assert.deepEqual(await scoped(migrator,a,actorA,async c=>(await c.query('SELECT to_jsonb(r) AS row FROM eogp.booking_records r WHERE organization_id=$1 AND id=$2',[a,booking])).rows[0].row,true),beforeBooking);
console.log('PASS HTTP selection/canonical cache/withdrawal guards and independent recipient event authority, exact association, ten safe concurrent copies/one audit, immutable notice-grant provenance, retained read/ack after source revocation and link end, revoked event permission and raw private-table denial');
}finally{await api.close();await apiPool.end();}
