import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import pg from 'pg';
import argon2 from 'argon2';
import {verifyBulkFieldContention} from './bulk-guest-fields-contention.mjs';
assert.equal(process.env.EVENTOR_BULK_FIELDS_SYNTHETIC,'1');
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});await owner.connect();
assert.match((await owner.query('SELECT current_database() name')).rows[0].name,/^eventor_bulk_fields_[a-f0-9]+$/);
const org=randomUUID(),actor=randomUUID(),user=randomUUID(),role=randomUUID(),colleague=randomUUID(),colleagueUser=randomUUID(),reader=randomUUID(),readerUser=randomUUID();
const email=`ci-bulk-fields-${user}@example.invalid`,colleagueEmail=`ci-bulk-fields-event-${colleagueUser}@example.invalid`,readerEmail=`ci-bulk-fields-reader-${readerUser}@example.invalid`;
const password='CI-only-password-2026',base='http://localhost:4173',children=[];let cleanupPromise;
const cleanup=()=>cleanupPromise??=(async()=>{for(const c of [...children].reverse())if(c.exitCode===null){c.kill('SIGTERM');await new Promise(resolve=>{c.once('exit',resolve);setTimeout(()=>{c.kill('SIGKILL');resolve();},5000).unref();});}await owner.query('ROLLBACK');await owner.end();})();
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{void cleanup().finally(()=>process.exit(143));});
async function query(sql,args=[]){await owner.query('BEGIN');try{await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);const r=await owner.query(sql,args);await owner.query('COMMIT');return r.rows;}catch(e){await owner.query('ROLLBACK');throw e;}}
function jar(){const cookies=new Map();return{async request(path,method='GET',body,key=randomUUID()){
 const headers={origin:base,cookie:[...cookies].map(([k,v])=>`${k}=${v}`).join('; '),'content-type':'application/json','idempotency-key':key};if(cookies.has('__Host-eventor_csrf'))headers['x-csrf-token']=decodeURIComponent(cookies.get('__Host-eventor_csrf'));
 const r=await fetch(base+'/api'+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});for(const c of r.headers.getSetCookie()){const p=c.split(';')[0],i=p.indexOf('=');cookies.set(p.slice(0,i),p.slice(i+1));}
 const text=await r.text();return{status:r.status,headers:r.headers,body:text?JSON.parse(text):null};
 }};}
async function waitFor(url,status){for(let n=0;n<150;n++){try{if((await fetch(url)).status===status)return;}catch{}assert.ok(n<149,'Temporary bulk-field service failed');await new Promise(r=>setTimeout(r,100));}}
try{
 const hash=await argon2.hash(password,{type:argon2.argon2id});await query("INSERT INTO eogp.organizations(id,slug,name,operating_profile) VALUES($1,$2,'Synthetic bulk field workspace','event_organizer')",[org,'ci-bulk-fields-'+org]);
 for(const [id,member,address] of [[user,actor,email],[colleagueUser,colleague,colleagueEmail],[readerUser,reader,readerEmail]]){await query("INSERT INTO eogp.users(id,email,display_name,password_hash,status) VALUES($1,$2,'Synthetic field colleague',$3,'active')",[id,address,hash]);await query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[member,org,id]);}
 await query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,'CI-BULK-ADMIN','Synthetic field setup','organization')",[role,org]);
 await query("INSERT INTO eogp.role_permissions SELECT $1,$2,c FROM unnest(ARRAY['organization.manage','event.manage','guest.manage','guest.read','guest.registry.read','guest.registry.manage']) c",[org,role]);
 await query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$2)",[org,actor,role]);
 const env={...process.env,HOST:'127.0.0.1',PORT:'18180',EVENTOR_RUNTIME_DATABASE_URL:process.env.DATABASE_URL_RUNTIME,EVENTOR_AUTH_DATABASE_URL:process.env.AUTH_URL,EVENTOR_ALLOWED_ORIGINS:base,EVENTOR_PUBLIC_APP_BASE_URL:'https://guests.example.invalid',EVENTOR_API_PROXY_TARGET:'http://127.0.0.1:18180'};
 for(const key of ['EVENTOR_CONTACT_ENCRYPTION_KEY','EVENTOR_DELIVERY_CREDENTIALS_KEY','EVENTOR_AUTH_FINGERPRINT_KEY','EVENTOR_PUBLIC_INQUIRY_FINGERPRINT_KEY','EVENTOR_FIELD_ENCRYPTION_KEY','EVENTOR_BOOKING_CAPABILITY_KEY'])env[key]=randomBytes(32).toString('base64');
 children.push(spawn(process.execPath,['apps/api/dist/src/main.js'],{env,stdio:['ignore','inherit','inherit']}));await waitFor('http://localhost:18180/auth/session',401);
 children.push(spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4173','--strictPort'],{cwd:'apps/staff-web',env,stdio:['ignore','inherit','inherit']}));await waitFor(base+'/api/auth/session',401);
 const admin=jar(),staff=jar(),readOnly=jar();for(const [client,address] of [[admin,email],[staff,colleagueEmail],[readOnly,readerEmail]])assert.equal((await client.request('/auth/session','POST',{email:address,password,organizationId:org})).status,200);
 async function api(path,method='GET',body,client=admin,key){const r=await client.request(path,method,body,key);assert.ok([200,201,204].includes(r.status),`${path} ${r.status} ${JSON.stringify(r.body)}`);return r.body?.data;}
 async function createEvent(title){return api(`/organizations/${org}/events`,'POST',{eventCode:'CI-BULK-'+randomUUID(),title,startsAt:'2032-01-18T09:00:00Z',endsAt:'2032-01-18T12:00:00Z',timezoneName:'Europe/Sarajevo'});}
 const event=await createEvent('Synthetic bulk guest field event'),foreignEvent=await createEvent('Synthetic unassigned field event'),eventId=event.eventId;
 const eventRole=randomUUID(),readerRole=randomUUID();
 for(const [id,code,permissions] of [[eventRole,'CI-FIELD-EVENT',['guest.read','guest.manage']],[readerRole,'CI-FIELD-READER',['guest.read']]]){await query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic exact-event field role','event')",[id,org,code]);await query('INSERT INTO eogp.role_permissions SELECT $1,$2,c FROM unnest($3::text[]) c',[org,id,permissions]);}
 for(const [member,selectedRole] of [[colleague,eventRole],[reader,readerRole]])await query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$5)",[org,member,selectedRole,eventId,actor]);
 await api(`/events/${eventId}/guest-registry/enable`,'POST',{});
 const guests=[];
 for(let n=0;n<3;n++){const person=await api(`/organizations/${org}/persons`,'POST',{firstName:'Synthetic',lastName:'Bulk field guest '+n});const linked=await api(`/events/${eventId}/participations`,'POST',{personId:person.personId,status:'eligible'});guests.push({personId:person.personId,participationId:linked.participationId});}
 const fields={};for(const type of ['text','integer','boolean'])fields[type]=await api(`/events/${eventId}/guest-custom-fields`,'POST',{code:'CI_'+type.toUpperCase(),label:'Synthetic '+type+' field',valueType:type});
 const fieldPath=field=>`/events/${eventId}/guest-custom-fields/${field}/bulk-values`;
 const roster=async()=>api(`/events/${eventId}/participations?offset=0`,'GET',undefined,staff);
 const selection=async indices=>{const rows=(await roster()).people;return indices.map(n=>({participationId:guests[n].participationId,expectedRevision:rows.find(r=>r.participationId===guests[n].participationId).revision}));};
 const values=async n=>api(`/events/${eventId}/participations/${guests[n].participationId}/custom-fields`,'GET',undefined,staff);
 const fieldValue=async(n,field)=>(await values(n)).fields.find(f=>f.fieldId===field)?.value ?? null;
 async function setOne(n,field,value){const current=await values(n);return api(`/events/${eventId}/participations/${guests[n].participationId}/custom-fields/${field}`,'PATCH',{expectedRevision:current.revision,value},staff);}
 await setOne(2,fields.text.fieldId,'Synthetic untouched value');
 assert.equal((await staff.request(`/organizations/${org}/persons`)).status,403,'Event authority leaked Registry access');
 let chosen=await selection([0,1]),body={guests:chosen,value:'Synthetic shared field'},key=randomUUID();
 const initial=await staff.request(fieldPath(fields.text.fieldId),'PATCH',body,key);assert.equal(initial.status,200,JSON.stringify(initial.body));assert.deepEqual(initial.body.data,{processedCount:2,updatedCount:2});
 assert.equal(await fieldValue(0,fields.text.fieldId),body.value);assert.equal(await fieldValue(1,fields.text.fieldId),body.value);assert.equal(await fieldValue(2,fields.text.fieldId),'Synthetic untouched value');
 const ciphers=await query("SELECT encode(value_ciphertext,'base64') cipher FROM eogp.guest_custom_field_values WHERE organization_id=$1 AND field_definition_id=$2 AND participation_id=ANY($3::uuid[]) ORDER BY participation_id",[org,fields.text.fieldId,chosen.map(g=>g.participationId)]);assert.equal(ciphers.length,2);assert.notEqual(ciphers[0].cipher,ciphers[1].cipher);
 await setOne(0,fields.text.fieldId,'Synthetic later independent edit');const recovered=await staff.request(fieldPath(fields.text.fieldId),'PATCH',body,key);assert.equal(recovered.status,200);assert.deepEqual(recovered.body,initial.body);assert.equal(await fieldValue(0,fields.text.fieldId),'Synthetic later independent edit');
 assert.equal((await staff.request(fieldPath(fields.text.fieldId),'PATCH',body)).status,412);
 assert.equal((await readOnly.request(fieldPath(fields.text.fieldId),'PATCH',{guests:await selection([0]),value:'Synthetic denied'})).status,403);
 assert.equal((await staff.request(`/events/${foreignEvent.eventId}/guest-custom-fields/${fields.text.fieldId}/bulk-values`,'PATCH',{guests:await selection([0]),value:'Synthetic denied'})).status,403);
 for(const [type,value] of [['integer',0],['boolean',false]]){const result=await api(fieldPath(fields[type].fieldId),'PATCH',{guests:await selection([0,1]),value},staff);assert.equal(result.updatedCount,2);assert.equal(await fieldValue(0,fields[type].fieldId),value);assert.equal(await fieldValue(1,fields[type].fieldId),value);}
 await api(`/events/${eventId}/guest-custom-fields/${fields.text.fieldId}/retire`,'POST',{},admin);
 assert.equal((await staff.request(fieldPath(fields.text.fieldId),'PATCH',{guests:await selection([0,1]),value:'Synthetic retired write'})).status,409);
 const cleared=await api(fieldPath(fields.text.fieldId),'PATCH',{guests:await selection([0,1]),value:null},staff);assert.equal(cleared.updatedCount,2);assert.equal(await fieldValue(0,fields.text.fieldId),null);assert.equal(await fieldValue(2,fields.text.fieldId),'Synthetic untouched value');
 const noop=await api(fieldPath(fields.text.fieldId),'PATCH',{guests:await selection([0,1]),value:null},staff);assert.equal(noop.updatedCount,0);
 await query('UPDATE eogp.user_role_grants SET expires_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,colleague,eventRole]);
 try{assert.equal((await staff.request(fieldPath(fields.text.fieldId),'PATCH',body,key)).status,403,'Expired authority recovered a cached result');}finally{await query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,colleague,eventRole]);}
 assert.equal((await query("SELECT count(*) n FROM eogp.audit_events WHERE organization_id=$1 AND action='guest.field.changed' AND safe_metadata::text LIKE '%Synthetic shared%'",[org]))[0].n,'0');
 await verifyBulkFieldContention({owner,query,staff,org,actor:colleague,user:colleagueUser,role:eventRole,eventId,fieldId:fields.integer.fieldId,selection});
 console.log('PASS actual HTTP event-only bulk fields, per-participation encryption/readback, unselected preservation, typed zero/false, retired clear/no-op, stale rejection, current authority, expired recovery denial and no reapply after later edits');
 if(process.env.EVENTOR_BULK_FIELDS_BROWSER==='1'){
  const browserEnv={...env,EVENTOR_BULK_FIELDS_FIXTURE:JSON.stringify({org,eventId,eventTitle:event.title,email:colleagueEmail,readerEmail,password,guests,fields,baseUrl:base})};
  const child=spawn('bash',['scripts/dev/run-browser-smoke.sh','bulk-guest-fields'],{env:browserEnv,stdio:'inherit'});children.push(child);assert.equal(await new Promise(resolve=>child.once('exit',resolve)),0,'Bulk guest field browser workflow failed');
 }
}finally{await cleanup();}
