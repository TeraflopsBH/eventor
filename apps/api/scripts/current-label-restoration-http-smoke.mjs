import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
assert.equal(process.env.EVENTOR_CURRENT_LABEL_SYNTHETIC,'1');
const fixture=JSON.parse(process.env.EVENTOR_CURRENT_LABEL_FIXTURE??'null');assert.ok(fixture?.email?.startsWith('ci-current-label-'));
const {org,actor,role,email}=fixture,base=process.env.EVENTOR_CURRENT_LABEL_BASE_URL??'http://localhost:4173';
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});await owner.connect();let revoked=false;
try{
 await owner.query('SET ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,false)",[org]);
 const login=await fetch(base+'/api/auth/session',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify({email,password:'CI-only-password-2026',organizationId:org})});assert.equal(login.status,200);
 const cookies=login.headers.getSetCookie().map(c=>c.split(';')[0]),csrf=(await login.json()).data.csrfToken;
 const headers={origin:base,'content-type':'application/json',cookie:cookies.join('; '),'x-csrf-token':csrf};
 async function request(path,data,method='POST',key=randomUUID()){return fetch(base+'/api'+path,{method,headers:{...headers,'idempotency-key':key},...(data!==undefined?{body:JSON.stringify(data)}:{})});}
 async function write(path,data,method='POST',key=randomUUID()){const r=await request(path,data,method,key);if(!r.ok)throw Error(`${path}: ${r.status} ${await r.text()}`);return(await r.json()).data;}
 const source=await write(`/organizations/${org}/persons`,{firstName:'Synthetic',lastName:'HTTP label source '+randomUUID()}),destination=await write(`/organizations/${org}/persons`,{firstName:'Synthetic',lastName:'HTTP label destination '+randomUUID()});
 const label=await write(`/organizations/${org}/persons/labels`,{label:'Synthetic HTTP '+randomUUID()});
 await write(`/persons/${source.personId}/labels`,{expectedRevision:1,labelIds:[label.labelId]},'PATCH');
 const review=await write(`/persons/${source.personId}/merge-preview`,{destinationPersonId:destination.personId});
 const merged=await write(`/persons/${source.personId}/merge`,{destinationPersonId:destination.personId,sourceRevision:review.source.revision,destinationRevision:review.destination.revision,reason:'duplicate_profile',reviewId:review.reviewId,labelResolution:'move_to_destination'});
 const path=`/organizations/${org}/persons/merges/${merged.mergeId}`;
 const current=await write(path+'/restore-labels-preview',{}),body={reviewId:current.reviewId,returnContactIds:[],returnReferenceIds:[],keepRemovedReferences:false,returnLabelIds:[label.labelId],keepRemovedLabels:false},key=randomUUID();
 assert.equal((await request(path+'/restore-current-labels',{...body,sessionId:randomUUID()})).status,400);
 assert.equal((await request(path+'/restore-current-labels',{...body,keepRemovedLabels:'false'})).status,400);
 const receipt=await write(path+'/restore-current-labels',body,'POST',key);
 const profile=await write(`/persons/${source.personId}`,undefined,'GET');await write(`/persons/${source.personId}/labels`,{expectedRevision:profile.revision,labelIds:[]},'PATCH');
 const deleted=await owner.query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_id=$2 AND operation_id='guest.registry.merge.restore_current_labels' AND idempotency_key=$3",[org,actor,key]);assert.equal(deleted.rowCount,1);
 assert.deepEqual(await write(path+'/restore-current-labels',body,'POST',key),receipt);
 assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.registry_person_label_assignments WHERE organization_id=$1 AND person_id=$2',[org,source.personId])).rows[0].n,0);
 assert.equal((await owner.query("SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='guest.registry.label_restoration.applied'",[org,merged.mergeId])).rows[0].n,1);
 await owner.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='guest.registry.merge'",[org,role]);revoked=true;
 assert.equal((await request(path+'/restore-current-labels',body,'POST',key)).status,403);
 await owner.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'guest.registry.merge')",[org,role]);revoked=false;
 assert.deepEqual(await write(path+'/restore-current-labels',body,'POST',key),receipt);
 assert.equal((await request(path.replace(org,'22222222-2222-4222-8222-222222222222')+'/restore-labels-preview',{})).status,403);
 assert.equal((await request('/auth/session',{},'DELETE')).status,204);
 assert.equal((await request(path+'/restore-current-labels',body,'POST',key)).status,401);
 console.log('PASS actual-session current-label HTTP, exact typed choices, cache-deleted retained recovery after later removal, current permission denial/restoration, tenant isolation and logout');
}finally{if(revoked)await owner.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'guest.registry.merge') ON CONFLICT DO NOTHING",[org,role]);await owner.end();}
