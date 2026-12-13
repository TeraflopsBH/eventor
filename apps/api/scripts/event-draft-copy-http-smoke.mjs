import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
assert.equal(process.env.EVENTOR_SYNTHETIC_COPY_PROBE,'yes','Disposable synthetic fixtures required');
const base=process.env.EVENTOR_EVENT_COPY_BROWSER_BASE_URL??'http://localhost:4173';
const org='22222222-2222-4222-8222-222222222222',events=`/api/organizations/${org}/events`;
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});await owner.connect();
try{
 await owner.query('SET ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,false)",[org]);
 const login=await fetch(base+'/api/auth/session',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify({email:'ci-b@example.invalid',password:'CI-only-password-2026',organizationId:org})});assert.equal(login.status,200);
 const cookies=login.headers.getSetCookie().map(c=>c.split(';')[0]);const csrf=cookies.find(c=>c.startsWith('__Host-eventor_csrf=')).split('=').slice(1).join('=');
 const headers={origin:base,cookie:cookies.join('; '),'x-csrf-token':csrf,'content-type':'application/json'};
 async function request(path,method='GET',data,key=randomUUID()){const r=await fetch(base+path,{method,headers:{...headers,'idempotency-key':key},...(data?{body:JSON.stringify(data)}:{})});return {status:r.status,body:r.status===204?null:await r.json()};}
 const source=await request(events,'POST',{eventCode:'HTTP-'+randomUUID(),title:'Synthetic retained copy source',startsAt:'2031-01-18T10:00:00Z',endsAt:'2031-01-18T12:00:00Z',timezoneName:'UTC'});assert.equal(source.status,201);
 const path=events+'/'+source.body.data.eventId,context=await request(path+'/draft-copy-context');assert.equal(context.status,200);
 const input={reviewFingerprint:context.body.data.reviewFingerprint,eventCode:'HTTP-COPY-'+randomUUID(),title:'Synthetic retained draft copy',startsAt:'2032-01-18T10:00:00Z',endsAt:'2032-01-18T12:00:00Z',timezoneName:'UTC',copyDescription:false,sessionIds:[],reviewed:true,resolution:'copy_selected_into_separate_draft'},nonce=randomUUID();
 const first=await request(path+'/draft-copies','POST',input,nonce);assert.equal(first.status,201);assert.equal(first.body.data.createdAs,'draft');
 const edited=await request(path,'PATCH',{expectedDetailsRevision:1,title:'Synthetic separately changed source',descriptionInternal:null});assert.equal(edited.status,200);
 const removed=await owner.query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND operation_id='event.draft.copy' AND idempotency_key=$2 RETURNING id",[org,nonce]);assert.equal(removed.rowCount,1);
 const recovered=await request(path+'/draft-copies','POST',input,nonce);assert.equal(recovered.status,201);assert.deepEqual(recovered.body,first.body);
 await owner.query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND operation_id='event.draft.copy' AND idempotency_key=$2",[org,nonce]);
 const changed=await request(path+'/draft-copies','POST',{...input,title:'Synthetic changed copy choices'},nonce);assert.equal(changed.status,409);assert.equal(changed.body.code,'EVENT_COPY_REQUEST_REUSED');
 const list=await request(events);assert.equal(list.status,200);assert.equal(list.body.data.filter(e=>e.eventId===first.body.data.eventId).length,1);
 // A source-only event manager still has no organization-wide creation authority.
 const role=randomUUID(),member='79000000-0000-4000-8000-000000000092';
 await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic copy event-only role','event')",[role,org,'HTTP-EVENT-'+role]);
 await owner.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'event.manage')",[org,role]);
 await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb')",[org,member,role,source.body.data.eventId]);
 const restricted=await fetch(base+'/api/auth/session',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify({email:'ci-access-member@example.invalid',password:'CI-only-password-2026',organizationId:org})});assert.equal(restricted.status,200);
 const restrictedCookie=restricted.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
 const navigation=await fetch(base+'/api/me/workspaces',{headers:{cookie:restrictedCookie}});assert.equal(navigation.status,200);assert.equal((await navigation.json()).data.capabilities.createEvents,false);
 assert.equal((await fetch(base+path+'/draft-copy-context',{headers:{cookie:restrictedCookie}})).status,403);
 const logout=await request('/api/auth/session','DELETE',{});assert.equal(logout.status,204);
 assert.equal((await request(path+'/draft-copies','POST',input,nonce)).status,401);
 console.log('PASS real HTTP retained receipt after ordinary cache deletion and source edit, changed choices refusal, one draft, event-only isolation and revoked-session refusal');
}finally{await owner.end();}
