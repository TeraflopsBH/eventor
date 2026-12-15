import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
assert.equal(process.env.EVENTOR_TENANT_ACCESS_SYNTHETIC,'1');
const fixture=JSON.parse(process.env.EVENTOR_TENANT_ACCESS_FIXTURE??'null');assert.ok(fixture?.viewer.email.startsWith('ci-tenant-access-'));
const {org,viewer,targets,foreign}=fixture,target=targets.http,base=process.env.EVENTOR_TENANT_ACCESS_BASE_URL??'http://localhost:4173',op=`/organizations/${org}/operational-roles`,inspection=`/organizations/${org}/memberships/${target.actor}/access-inspection`;
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});await owner.connect();let removed=false;
try{
 await owner.query('SET ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,false)",[org]);
 async function login(person){const r=await fetch(base+'/api/auth/session',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify({email:person.email,password:'CI-only-password-2026',organizationId:person.org})});assert.equal(r.status,200);return{origin:base,'content-type':'application/json',cookie:r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; '),'x-csrf-token':(await r.json()).data.csrfToken};}
 const admin=await login(viewer),colleague=await login(target);
 async function request(path,body,method='GET',headers=admin,key=randomUUID()){
  const r=await fetch(base+'/api'+path,{method,headers:{...headers,'idempotency-key':key},...(body!==undefined?{body:JSON.stringify(body)}:{})});
  return{status:r.status,headers:r.headers,body:r.status===204?null:await r.json()};
 }
 async function write(path,body,method='POST',headers=admin,key=randomUUID()){const r=await request(path,body,method,headers,key);assert.ok(r.status<300,`${path} ${r.status} ${JSON.stringify(r.body)}`);return r.body?.data;}
 async function inspect(eventId){const r=await request(inspection+(eventId?'?eventId='+eventId:''));assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.headers.get('cache-control'),'no-store, private');return r.body.data;}
 const count=(rows,code)=>rows.find(p=>p.code===code)?.sourceCount??0;
 const eventBody={eventCode:'CI-ACCESS-'+randomUUID().slice(0,8).toUpperCase(),title:'Synthetic access HTTP event',startsAt:new Date(Date.now()+86400000).toISOString(),endsAt:new Date(Date.now()+90000000).toISOString(),timezoneName:'UTC'};
 assert.deepEqual((await inspect()).sources,[]);
 assert.equal((await request(`/organizations/${org}/events`,eventBody,'POST',colleague)).status,403);
 assert.equal((await request(`/organizations/${org}/persons`,undefined,'GET',colleague)).status,403);
 async function role(name){return write(op+'/commands',{action:'create',choices:{name:name+' '+randomUUID(),description:null,permissionCodes:['event.manage','guest.registry.read','guest.registry.manage'],reviewed:true,resolution:'create_ordinary_operational_role'}});}
 async function grant(roleId,expiresAt){const choices={membershipId:target.actor,roleId,expiresAt},review=await write(op+'/assignment-review',choices);return write(op+'/commands',{action:'grant',choices:{...choices,reviewFingerprint:review.reviewFingerprint,reviewed:true,resolution:'assign_ordinary_organization_role'}});}
 const firstRole=await role('Synthetic access first source'),first=await grant(firstRole.roleId,null);
 const event=await write(`/organizations/${org}/events`,eventBody,'POST',colleague);
 const profile=await write(`/organizations/${org}/persons`,{firstName:'Synthetic',lastName:'Access HTTP '+randomUUID()},'POST',colleague);
 assert.equal((await request(`/persons/${profile.personId}/contacts`,undefined,'GET',colleague)).status,403);
 const eventRole=await write(`/organizations/${org}/roles`,{code:'CI-SCOPE-'+randomUUID().slice(0,8).toUpperCase(),name:'Synthetic independent event scope '+randomUUID(),permissionCodes:['event.manage']});
 const scoped=await write(`/organizations/${org}/memberships/${target.actor}/event-role-grants`,{roleId:eventRole.roleId,eventId:event.eventId});
 const secondRole=await role('Synthetic access finite source'),expiresAt=new Date(Date.now()+5500).toISOString(),second=await grant(secondRole.roleId,expiresAt);
 let current=await inspect(event.eventId);assert.equal(count(current.organizationPermissions,'event.manage'),2);assert.equal(count(current.eventPermissions,'event.manage'),3);
 assert.ok(current.sources.every(s=>s.issuer.membershipId===viewer.actor&&s.provenance==='ordinary'));
 await write(op+'/commands',{action:'revoke',choices:{membershipId:target.actor,grantId:first.grantId,reviewed:true,resolution:'revoke_only_this_operational_assignment'}});
 current=await inspect(event.eventId);assert.equal(count(current.organizationPermissions,'event.manage'),1);assert.equal(count(current.eventPermissions,'event.manage'),2);
 assert.equal((await request(`/organizations/${org}/persons`,undefined,'GET',colleague)).status,200);
 await new Promise(r=>setTimeout(r,Math.max(0,Date.parse(expiresAt)-Date.now())+80));
 current=await inspect(event.eventId);assert.deepEqual(current.organizationPermissions,[]);assert.equal(count(current.eventPermissions,'event.manage'),1);assert.equal(current.sources.find(s=>s.grantId===second.grantId).state,'expired');
 assert.equal((await request(`/organizations/${org}/events`,{...eventBody,eventCode:'CI-DENIED-'+randomUUID().slice(0,8)},'POST',colleague)).status,403);
 assert.equal((await request(`/organizations/${org}/persons`,undefined,'GET',colleague)).status,403);
 const edited=await write(`/organizations/${org}/events/${event.eventId}`,{expectedDetailsRevision:event.detailsRevision,title:event.title+' revised'},'PATCH',colleague);
 await write(`/organizations/${org}/memberships/${target.actor}/event-role-grants/${scoped.grantId}/revoke`,{});
 assert.equal((await request(`/organizations/${org}/events/${event.eventId}`,{expectedDetailsRevision:edited.detailsRevision,title:event.title},'PATCH',colleague)).status,403);
 current=await inspect(event.eventId);assert.deepEqual(current.eventPermissions,[]);assert.equal(current.sources.find(s=>s.grantId===scoped.grantId).state,'revoked');
 await write(op+'/commands',{action:'retire',choices:{roleId:secondRole.roleId,reviewed:true,resolution:'retire_operational_definition_only'}});
 current=await inspect();assert.ok(current.sources.find(s=>s.grantId===second.grantId).roleRetiredAt);
 await write(`/organizations/${org}/events/${event.eventId}/archive`,{expectedDetailsRevision:edited.detailsRevision});
 assert.equal((await inspect(event.eventId)).selectedEvent.eventId,event.eventId);
 const unrelated=await write(`/organizations/${org}/events`,{...eventBody,eventCode:'CI-UNRELATED-'+randomUUID().slice(0,8).toUpperCase(),title:'Synthetic unrelated closed scope'});
 await write(`/organizations/${org}/events/${unrelated.eventId}/archive`,{expectedDetailsRevision:unrelated.detailsRevision});
 assert.equal((await request(inspection+'?eventId='+unrelated.eventId)).status,404);
 assert.equal((await request(inspection+'?sessionId='+randomUUID())).status,400);
 assert.equal((await request(`/organizations/${org}/memberships/${foreign.actor}/access-inspection`)).status,404);
 assert.equal((await request(`/organizations/${foreign.org}/memberships/${foreign.actor}/access-inspection`)).status,403);
 assert.equal((await request(inspection,undefined,'GET',colleague)).status,403);
 await owner.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='organization.manage'",[org,viewer.role]);removed=true;
 const denied=await request(inspection);assert.equal(denied.status,403);assert.equal(denied.body.data,undefined);assert.equal(denied.headers.get('cache-control'),'no-store, private');
 await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'organization.manage')",[org,viewer.role]);removed=false;await inspect();
 const audits=await owner.query("SELECT safe_metadata,actor_membership_id FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='organization.member_access.inspected'",[org,target.actor]);assert.ok(audits.rowCount>5);assert.ok(audits.rows.every(r=>r.actor_membership_id===viewer.actor&&Object.keys(r.safe_metadata).sort().join(',')==='eventId,offset'));
 assert.equal((await request('/auth/session',{},'DELETE')).status,204);assert.equal((await request(inspection)).status,401);
 console.log('PASS actual-session tenant access inspection -> independent role assignment -> colleague event/Registry use -> revoke and natural expiry -> surviving exact event use -> final revocation/history; current authority, tenant isolation, no-store and safe audit');
}finally{if(removed)await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'organization.manage') ON CONFLICT DO NOTHING",[org,viewer.role]);await owner.end();}
