import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
const a='10000000-0000-0000-0000-00000000000a',b='10000000-0000-0000-0000-00000000000b',booking='f0000000-0000-0000-0000-00000000000a';
const user=randomUUID(),actorA=randomUUID(),actorB=randomUUID(),roleA=randomUUID(),roleB=randomUUID(),bookingRole=randomUUID(),event=randomUUID();
const runtime=process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,migrator=process.env.MIGRATOR_URL;
if(!runtime||!migrator)throw new Error('Isolated runtime and migrator URLs are required');
const owner=new pg.Client({connectionString:migrator});let api,pool;
try{
 await owner.connect();await owner.query('SET ROLE eventor_owner');
 const transaction=async(org,actor,operation)=>{await owner.query('BEGIN');try{await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);const result=await operation();await owner.query('COMMIT');return result;}catch(error){await owner.query('ROLLBACK');throw error;}};
 await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic booking collaboration operator','active')",[user,`booking-proposal-api-${user}@example.invalid`]);
 for(const [org,actor,role] of [[a,actorA,roleA],[b,actorB,roleB]])await transaction(org,actor,async()=>{
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,org,user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic proposal manager','organization')",[role,org,`CI-PROPOSE-API-${role}`]);
  await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'collaboration.manage')",[org,role]);
  await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$2)",[org,actor,role]);
 });
 const before=await transaction(a,actorA,async()=>{
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic exact source booking manager','booking')",[bookingRole,a,`CI-PROPOSE-BOOK-${bookingRole}`]);
  await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.manage')",[a,bookingRole]);
  await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES($1,$2,$3,'booking',$4,$2)",[a,actorA,bookingRole,booking]);
  return(await owner.query('SELECT to_jsonb(record) AS data FROM eogp.booking_records record WHERE organization_id=$1 AND id=$2',[a,booking])).rows[0].data;
 });
 pool=new pg.Pool({connectionString:runtime});let principal={organizationId:a,membershipId:actorA,userId:user};api=buildApi({pool,authenticateStaff:async()=>principal,verifyMutationOrigin:async()=>true});
 const call=(url,payload,key=randomUUID())=>api.inject({method:'POST',url,headers:{'idempotency-key':key},payload});
 const proposalBody={granteeOrganizationId:b,purpose:'Synthetic deliberate public notice sharing',validFrom:new Date(Date.now()-3600000).toISOString(),validUntil:null};
 const path=`/bookings/${booking}`;
 const proposalKey=randomUUID();
 const propose=()=>call(`${path}/disruption-sharing-grants`,proposalBody,proposalKey);
 const proposals=await Promise.all([propose(),propose()]);for(const r of proposals)assert.equal(r.statusCode,201,r.body);
 const grant=proposals[0].json().data;assert.equal(proposals[1].json().data.grantId,grant.grantId);assert.deepEqual(grant.allowedActions,['booking.disruption.read']);assert.equal(grant.status,'proposed');
 const finite=await call(`${path}/disruption-sharing-grants`,{...proposalBody,validUntil:new Date(Date.now()+3600000).toISOString()});assert.equal(finite.statusCode,201,finite.body);assert.ok(finite.json().data.validUntil);
 const recorded=await call(`${path}/disruption-notices`,{reasonCategory:'availability',publicSummary:'Synthetic safe partner notice'});assert.equal(recorded.statusCode,201,recorded.body);
 const notice=recorded.json().data.noticeId;
 assert.ok(notice,'notice identity missing');
 // Private fields are fixture-only and must never be in the public response.
 await transaction(a,actorA,()=>owner.query("INSERT INTO eogp.booking_disruption_notices(id,organization_id,booking_id,notice_code,reason_category,public_summary,operational_summary,issued_by_membership_id) VALUES($1,$2,$3,$4,'availability','Synthetic private-canary source','PRIVATE-API-CANARY',$5)",[event,a,booking,`CI-PUB-${event}`,actorA]));
 const body={sourceNoticeId:event,grantId:grant.grantId},key=randomUUID();const publish=()=>call(`${path}/disruption-publications`,body,key);
 assert.equal((await publish()).statusCode,403,'unaccepted scope published a notice');
 const accept=async(id)=>{
  principal={organizationId:b,membershipId:actorB,userId:user};
  const review=await api.inject({method:'GET',url:`/collaboration-grants/${id}`});assert.equal(review.statusCode,200,review.body);
  const r=await call(`/collaboration-grants/${id}/accept`,{expectedReviewFingerprint:review.json().data.reviewFingerprint});assert.equal(r.statusCode,200,r.body);
  principal={organizationId:a,membershipId:actorA,userId:user};
 };
 await accept(grant.grantId);
 const results=await Promise.all(Array.from({length:6},publish));for(const r of results){assert.equal(r.statusCode,201,r.body);assert.deepEqual(r.json().data,results[0].json().data);assert.ok(!r.body.includes('PRIVATE-API-CANARY'));assert.match(r.headers['cache-control'],/no-store/);}
 const publication=results[0].json().data;assert.equal(publication.sourceNotice.snapshotVersion,1);assert.equal(publication.sourceNotice.publicSummary,'Synthetic private-canary source');
 const canonical=await call(`/bookings/${booking.toUpperCase()}/disruption-publications`,{sourceNoticeId:event.toUpperCase(),grantId:grant.grantId.toUpperCase()},key);assert.equal(canonical.statusCode,201,canonical.body);
 const otherKey=await call(`${path}/disruption-publications`,body);assert.equal(otherKey.statusCode,201,otherKey.body);assert.deepEqual(otherKey.json().data,publication);
 assert.equal((await call(`${path}/disruption-publications`,{...body,sourceNoticeId:notice},key)).statusCode,409,'changed payload reused idempotency key');
 assert.equal((await call(`${path}/disruption-publications`,{...body,sourceNoticeId:randomUUID()})).statusCode,404);
 const link=await call(`${path}/collaboration-grants`,proposalBody);assert.equal(link.statusCode,201,link.body);await accept(link.json().data.grantId);
 assert.equal((await call(`${path}/disruption-publications`,{...body,grantId:link.json().data.grantId})).statusCode,403,'link-only scope shared notices');
 principal={organizationId:b,membershipId:actorB,userId:user};assert.equal((await publish()).statusCode,403,'recipient used source command');principal={organizationId:a,membershipId:actorA,userId:user};
 await transaction(a,actorA,()=>owner.query("UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL",[a,actorA,bookingRole]));
 assert.equal((await publish()).statusCode,403,'cached publication ignored revoked exact booking authority');assert.equal((await propose()).statusCode,403);
 await transaction(a,actorA,async()=>{
  await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES($1,$2,$3,'booking',$4,$2)",[a,actorA,bookingRole,booking]);
  await owner.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='collaboration.manage'",[a,roleA]);
 });
 assert.equal((await publish()).statusCode,403,'cached publication ignored revoked collaboration authority');assert.equal((await propose()).statusCode,403);
 await transaction(a,actorA,()=>owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'collaboration.manage')",[a,roleA]));
 // An operation queued behind a grant lock must check the time after the lock is acquired.
 const expiryAt=Date.now()+2500;
 const expiring=await call(`${path}/disruption-sharing-grants`,{...proposalBody,validUntil:new Date(expiryAt).toISOString()});assert.equal(expiring.statusCode,201,expiring.body);await accept(expiring.json().data.grantId);
 let queued;
 await owner.query('BEGIN');
 try{
  await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[a,actorA]);
  await owner.query('SELECT id FROM eogp.collaboration_grants WHERE organization_id=$1 AND id=$2 FOR UPDATE',[a,expiring.json().data.grantId]);
  const blocker=(await owner.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  queued=call(`${path}/disruption-publications`,{...body,grantId:expiring.json().data.grantId});
  let blocked=false;
  for(let attempt=0;attempt<100;attempt++){
   blocked=(await owner.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked',[blocker])).rows[0].blocked;
   if(blocked)break;await new Promise(resolve=>setTimeout(resolve,25));
  }
  assert.ok(blocked,'publication did not wait behind the grant lock');
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,expiryAt-Date.now()+50)));
 }finally{await owner.query('COMMIT');}
 const expired=await queued;assert.equal(expired.statusCode,403,`grant expired during lock wait: ${expired.body}`);
 await transaction(a,actorA,async()=>{assert.equal((await owner.query('SELECT count(*)::int AS count FROM eogp.booking_disruption_publications WHERE organization_id=$1 AND collaboration_grant_id=$2',[a,expiring.json().data.grantId])).rows[0].count,0);});
 const revoked=await call(`/collaboration-grants/${grant.grantId}/revoke`,{reason:'Synthetic explicit withdrawal'});assert.equal(revoked.statusCode,200,revoked.body);
 assert.equal((await publish()).statusCode,403,'cached publication ignored grant revocation');
 await transaction(a,actorA,async()=>{
  assert.equal((await owner.query('SELECT count(*)::int AS count FROM eogp.booking_disruption_publications WHERE organization_id=$1 AND collaboration_grant_id=$2',[a,grant.grantId])).rows[0].count,1);
  assert.equal((await owner.query("SELECT count(*)::int AS count FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='booking.disruption_notice.shared'",[a,publication.publicationId])).rows[0].count,1);
  assert.deepEqual((await owner.query('SELECT to_jsonb(record) AS data FROM eogp.booking_records record WHERE organization_id=$1 AND id=$2',[a,booking])).rows[0].data,before);
 });
 console.log('PASS real runtime source-sharing API: concurrent canonical retries, reviewed acceptance, safe publication, unchanged booking, link-only and recipient denial, revoked source/booking/grant cache denial and expiry while waiting behind an independent grant lock');
}finally{if(api)await api.close();if(pool)await pool.end();await owner.end();}
