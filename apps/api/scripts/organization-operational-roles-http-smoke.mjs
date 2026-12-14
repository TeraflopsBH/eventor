import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
assert.equal(process.env.EVENTOR_OPERATIONAL_ROLES_SYNTHETIC,'1','Disposable synthetic fixture opt-in is required');
const base=process.env.EVENTOR_OPERATIONAL_ROLES_BROWSER_BASE_URL??'http://localhost:4173',org='22222222-2222-4222-8222-222222222222',actor='bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',member='79000000-0000-4000-8000-000000000092',path=`/api/organizations/${org}/operational-roles`;
async function login(email){const r=await fetch(base+'/api/auth/session',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify({email,password:'CI-only-password-2026',organizationId:org})});assert.equal(r.status,200);const cookies=r.headers.getSetCookie().map(c=>c.split(';')[0]);return{origin:base,'content-type':'application/json',cookie:cookies.join('; '),'x-csrf-token':cookies.find(c=>c.startsWith('__Host-eventor_csrf=')).split('=').slice(1).join('=')};}
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});await owner.connect();
try{
 await owner.query('SET ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,false)",[org]);
 const headers=await login('ci-b@example.invalid'),colleague=await login('ci-access-member@example.invalid');
 async function request(url,method='GET',data,key=randomUUID(),authorization=headers){const r=await fetch(base+url,{method,headers:{...authorization,'idempotency-key':key},...(data?{body:JSON.stringify(data)}:{})});return{status:r.status,body:r.status===204?null:await r.json()};}
 const create={action:'create',choices:{name:'Synthetic finite HTTP operator',description:null,permissionCodes:['event.manage','guest.registry.read','guest.registry.manage'],reviewed:true,resolution:'create_ordinary_operational_role'}};
 const created=await request(path+'/commands','POST',create);assert.equal(created.status,201);const roleId=created.body.data.roleId;
 const expiresAt=new Date(Date.now()+3500).toISOString(),choice={membershipId:member,roleId,expiresAt};
 const reviewed=await request(path+'/assignment-review','POST',choice);assert.equal(reviewed.status,200);
 const command={action:'grant',choices:{...choice,reviewFingerprint:reviewed.body.data.reviewFingerprint,reviewed:true,resolution:'assign_ordinary_organization_role'}},nonce=randomUUID();
 const first=await request(path+'/commands','POST',command,nonce);assert.equal(first.status,201);
 assert.equal((await request(`/api/organizations/${org}/persons`,'GET',null,randomUUID(),colleague)).status,200);
 await new Promise(r=>setTimeout(r,Math.max(0,Date.parse(expiresAt)-Date.now()+80)));
 assert.equal((await request(`/api/organizations/${org}/persons`,'GET',null,randomUUID(),colleague)).status,403);
 const removeCache=async()=>{const removed=await owner.query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id='organization.operational_role.grant' AND idempotency_key=$3 RETURNING id",[org,actor,nonce]);assert.equal(removed.rowCount,1);};
 await removeCache();const recovered=await request(path+'/commands','POST',command,nonce);assert.equal(recovered.status,201);assert.deepEqual(recovered.body,first.body);
 assert.equal((await request(`/api/organizations/${org}/persons`,'GET',null,randomUUID(),colleague)).status,403,'retained expired receipt recreated access');
 const revoke=await request(path+'/commands','POST',{action:'revoke',choices:{membershipId:member,grantId:first.body.data.grantId,reviewed:true,resolution:'revoke_only_this_operational_assignment'}});assert.equal(revoke.status,200);
 const retired=await request(path+'/commands','POST',{action:'retire',choices:{roleId,reviewed:true,resolution:'retire_operational_definition_only'}});assert.equal(retired.status,200);
 await removeCache();const old=await request(path+'/commands','POST',command,nonce);assert.equal(old.status,201);assert.deepEqual(old.body,first.body);
 await removeCache();const changed=await request(path+'/commands','POST',{...command,choices:{...command.choices,expiresAt:null}},nonce);assert.equal(changed.status,409);assert.equal(changed.body.code,'OPERATIONAL_ROLE_REQUEST_REUSED');
 const grants=(await owner.query('SELECT expires_at,revoked_at FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,member,roleId])).rows;assert.equal(grants.length,1);assert.equal(grants[0].expires_at.toISOString(),expiresAt);assert.ok(grants[0].revoked_at);
 assert.equal((await owner.query("SELECT count(*)::int AS count FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='organization.operational_role.grant.v1'",[org,first.body.data.grantId])).rows[0].count,1);
 assert.equal((await request('/api/auth/session','DELETE',{})).status,204);assert.equal((await request(path+'/commands','POST',command,nonce)).status,401);
 console.log('PASS real-session finite expiry, cache-deleted historical receipt recovery after expiry/revoke/retire, one assignment/audit, original expiry, changed-body and revoked-session refusal');
}finally{await owner.end();}
