import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';

assert.equal(process.env.EVENTOR_STAFF_INVITATION_SYNTHETIC,'1','Explicit synthetic probe opt-in is required');
const base=process.env.EVENTOR_STAFF_INVITATION_API_BASE??'http://localhost:8080',origin='http://localhost:4173';
const target='22222222-2222-4222-8222-222222222222',source='11111111-1111-4111-8111-111111111111';
const employee='7a660000-0000-4000-8000-000000000010',sourceMember='7a660000-0000-4000-8000-000000000110';
const targetEvent='79000000-0000-4000-8000-000000000090',sourceEvent='7a660000-0000-4000-8000-000000000001';
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL,connectionTimeoutMillis:5000});await owner.connect();
async function inspect(org,sql,args=[]){await owner.query('BEGIN');try{await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);const result=await owner.query(sql,args);await owner.query('COMMIT');return result.rows;}catch(error){await owner.query('ROLLBACK');throw error;}}
function client(){
 const cookies=new Map();
 return {async request(path,method='GET',body,key,extra={}){
  const headers={origin,cookie:[...cookies].map(([name,value])=>`${name}=${value}`).join(';'),...extra};
  if(body!==undefined)headers['content-type']='application/json';
  if(method!=='GET'&&cookies.has('__Host-eventor_csrf')&&!('x-csrf-token' in extra))headers['x-csrf-token']=decodeURIComponent(cookies.get('__Host-eventor_csrf'));
  if(key)headers['idempotency-key']=key;
  const response=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
  for(const value of response.headers.getSetCookie()){const [pair]=value.split(';');const index=pair.indexOf('=');cookies.set(pair.slice(0,index),pair.slice(index+1));}
  const text=await response.text();let json;try{json=JSON.parse(text);}catch{throw new Error('Expected a JSON probe response');}
  return {status:response.status,json,text,headers:response.headers};
 }};
}
async function login(jar,email,organizationId){
 const result=await jar.request('/auth/session','POST',{email,password:'CI-only-password-2026',organizationId});
 assert.equal(result.status,200,'Synthetic staff login failed');
 assert.ok(result.headers.getSetCookie().every(cookie=>cookie.includes('Secure;')),'Staff cookie lost Secure');
 return (await jar.request('/me')).json.data;
}
const manager=client(),recipient=client();
try{
 assert.match((await owner.query('SELECT current_database() AS name')).rows[0].name,/^eventor(?:$|_)/);
 assert.equal((await inspect(source,'SELECT count(*)::int AS count FROM eogp.users WHERE id=$1 AND email=$2',[employee,'ci-staff-invite-http@example.invalid']))[0].count,1);
 const managerPrincipal=await login(manager,'ci-b@example.invalid',target);
 await login(recipient,'ci-staff-invite-http@example.invalid',source);
 const originalSourceCache=(await inspect(source,"SELECT count(*)::int AS count FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_id=$2",[source,sourceMember]))[0].count;
 for(const body of [null, [], "unexpected", {invitationToken:'evsi1_'+'a'.repeat(43),organizationId:target}]) {
  assert.equal((await manager.request('/staff-invitations/preview','POST',body)).status,400,'Unsupported recipient input was accepted');
 }
 const issueBody={recipientEmail:'CI-STAFF-INVITE-HTTP@example.invalid',expiresAt:new Date(Date.now()+3_600_000).toISOString(),privateSharingConfirmed:true};
 const issueKey=randomUUID(),issued=await manager.request(`/organizations/${target}/staff-invitations`,'POST',issueBody,issueKey);
 assert.equal(issued.status,201,issued.json.code);const link=issued.json.data;
 assert.equal(link.recipientEmail,'ci-staff-invite-http@example.invalid');assert.match(link.invitationToken,/^evsi1_[A-Za-z0-9_-]{43}$/);
 assert.equal(issued.headers.get('cache-control'),'no-store, private');
 const issuanceReplay=await manager.request(`/organizations/${target}/staff-invitations`,'POST',issueBody,issueKey);
 assert.equal(issuanceReplay.status,201,issuanceReplay.json.code);assert.deepEqual(issuanceReplay.json.data,link);
 const cached=await inspect(target,"SELECT response_body::text AS body FROM eogp.idempotency_records WHERE organization_id=$1 AND operation_id='organization.staff_invitation.issue'",[target]);
 assert.ok(cached.length);for(const row of cached){assert.ok(!row.body.includes(link.invitationToken));assert.ok(!row.body.includes(link.recipientEmail));}
 const recovered=await manager.request(`/staff-invitations/${link.invitationId}/link`,'POST');
 assert.equal(recovered.status,200,recovered.json.code);assert.deepEqual(recovered.json.data,link);
 // Cache removal must not change the original credential or captured account.
 await inspect(target,"DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND operation_id='organization.staff_invitation.issue'",[target]);
 const withoutCache=await manager.request(`/organizations/${target}/staff-invitations`,'POST',issueBody,issueKey);
 assert.equal(withoutCache.status,201,withoutCache.json.code);assert.deepEqual(withoutCache.json.data,link);
 const unknown=await manager.request(`/organizations/${target}/staff-invitations`,'POST',{...issueBody,recipientEmail:`unknown-${randomUUID()}@example.invalid`},randomUUID());
 assert.equal(unknown.status,201,unknown.json.code);assert.deepEqual(Object.keys(unknown.json.data).sort(),Object.keys(link).sort());
 const wrong=await manager.request('/staff-invitations/preview','POST',{invitationToken:link.invitationToken});
 assert.equal(wrong.status,403);assert.ok(!wrong.text.includes(link.recipientEmail));assert.ok(!wrong.text.includes('organizationName'));
 const reserved=(await inspect(target,'SELECT attempts FROM eogp.staff_invitation_attempt_windows WHERE user_id=$1',[managerPrincipal.userId]))[0]?.attempts;
 assert.ok(reserved>=1,'Failed token resolution rolled back the separately committed attempt');
 const preview=await recipient.request('/staff-invitations/preview','POST',{invitationToken:link.invitationToken});
 assert.equal(preview.status,200,preview.json.code);const review=preview.json.data;
 assert.equal(review.organizationId,target);assert.equal(review.invitationId,link.invitationId);assert.equal(review.recipientEmail,link.recipientEmail);
 for(const name of ['_tokenSha256','recipientFingerprint','recipientCiphertext','recipient_user_id'])assert.ok(!(name in review));
 assert.equal((await inspect(target,'SELECT count(*)::int AS count FROM eogp.organization_memberships WHERE organization_id=$1 AND user_id=$2',[target,employee]))[0].count,0);
 const acceptBody={invitationToken:link.invitationToken,reviewFingerprint:review.reviewFingerprint,accepted:true},acceptKey=randomUUID();
 const csrfRejected=await recipient.request('/staff-invitations/accept','POST',acceptBody,acceptKey,{'x-csrf-token':'synthetic-wrong-csrf'});assert.equal(csrfRejected.status,403);
 const stale=await recipient.request('/staff-invitations/accept','POST',{...acceptBody,reviewFingerprint:'0'.repeat(64)},randomUUID());assert.equal(stale.status,412,stale.json.code);
 const accepted=await recipient.request('/staff-invitations/accept','POST',acceptBody,acceptKey);assert.equal(accepted.status,200,accepted.json.code);const receipt=accepted.json.data;
 const repeated=await recipient.request('/staff-invitations/accept','POST',acceptBody,acceptKey);assert.equal(repeated.status,200,repeated.json.code);assert.deepEqual(repeated.json,accepted.json);
 assert.equal((await recipient.request('/staff-invitations/accept','POST',acceptBody,randomUUID())).status,409);
 assert.equal((await inspect(source,"SELECT count(*)::int AS count FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_id=$2",[source,sourceMember]))[0].count,originalSourceCache,'Target receipt was cached in an unrelated workspace');
 assert.equal((await inspect(target,'SELECT count(*)::int AS count FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2',[target,receipt.membershipId]))[0].count,0,'Enrollment implicitly granted roles');
 const all=await manager.request(`/organizations/${target}/staff-invitations`);assert.equal(all.status,200,all.json.code);
 assert.equal(all.json.data.invitations.find(item=>item.invitationId===link.invitationId).acceptedMembershipId,receipt.membershipId);
 assert.ok(!all.text.includes('recipientCiphertext'));assert.ok(!all.text.includes('recipient_user_id'));assert.ok(!all.text.includes(link.invitationToken));
 const role=await manager.request(`/organizations/${target}/roles`,'POST',{code:`INVITE-${randomUUID().slice(0,8).toUpperCase()}`,name:'Synthetic invited event reader',description:'Synthetic invitation workflow',permissionCodes:['guest.read']},randomUUID());
 assert.equal(role.status,201,role.json.code);
 const granted=await manager.request(`/organizations/${target}/memberships/${receipt.membershipId}/event-role-grants`,'POST',{roleId:role.json.data.roleId,eventId:targetEvent,expiresAt:new Date(Date.now()+86_400_000).toISOString()},randomUUID());
 assert.equal(granted.status,201,granted.json.code);
 const switched=await recipient.request('/auth/session/organization','POST',{organizationId:target});assert.equal(switched.status,200,switched.json.code);
 assert.equal((await recipient.request(`/events/${targetEvent}/participations`)).status,200);
 assert.equal((await recipient.request(`/organizations/${target}/persons`)).status,403);
 await login(recipient,'ci-staff-invite-http@example.invalid',source);
 assert.equal((await recipient.request(`/events/${sourceEvent}/participations`)).status,200,'Enrollment removed independent source access');
 const members=await manager.request(`/organizations/${target}/memberships`);const member=members.json.data.members.find(item=>item.membershipId===receipt.membershipId);assert.ok(member);
 const suspended=await manager.request(`/organizations/${target}/memberships/${receipt.membershipId}/access-state`,'POST',{status:'suspended',expectedRevision:member.revision},randomUUID());
 assert.equal(suspended.status,200,suspended.json.code);
 const historical=await recipient.request('/staff-invitations/accept','POST',acceptBody,acceptKey);assert.equal(historical.status,200,historical.json.code);assert.deepEqual(historical.json,accepted.json);
 assert.equal((await inspect(target,'SELECT status FROM eogp.organization_memberships WHERE organization_id=$1 AND id=$2',[target,receipt.membershipId]))[0].status,'suspended');
 const revoked=await manager.request(`/staff-invitations/${unknown.json.data.invitationId}/revoke`,'POST',undefined,randomUUID());assert.equal(revoked.status,200,revoked.json.code);
 console.log('PASS real-cookie staff invitation issue/recovery, exact recipient acceptance, separate finite role, workspace use and retained independent history');
}finally{await owner.end();}
