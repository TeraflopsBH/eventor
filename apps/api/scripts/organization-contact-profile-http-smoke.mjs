import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import pg from 'pg';
import argon2 from 'argon2';
import {verifyProfileContention} from './organization-contact-profile-contention.mjs';
assert.equal(process.env.EVENTOR_ORG_CONTACT_SYNTHETIC,'1');
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});await owner.connect();
assert.match((await owner.query('SELECT current_database() name')).rows[0].name,/^eventor_org_contact_[a-f0-9]+$/);
const org=randomUUID(),actor=randomUUID(),role=randomUUID(),user=randomUUID(),reader=randomUUID(),readerUser=randomUUID();
const email=`ci-org-contact-${user}@example.invalid`,readerEmail=`ci-org-contact-reader-${readerUser}@example.invalid`,password='CI-only-password-2026',base='http://localhost:4173',path=`/organizations/${org}/profile`;
const children=[];let cleanupPromise;
const cleanup=()=>cleanupPromise??=(async()=>{for(const c of [...children].reverse())if(c.exitCode===null){c.kill('SIGTERM');await new Promise(resolve=>{c.once('exit',resolve);setTimeout(()=>{c.kill('SIGKILL');resolve();},5000).unref();});}await owner.query('ROLLBACK');await owner.end();})();
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{void cleanup().finally(()=>process.exit(143));});
async function query(sql,args=[]){await owner.query('BEGIN');try{await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);const r=await owner.query(sql,args);await owner.query('COMMIT');return r.rows;}catch(e){await owner.query('ROLLBACK');throw e;}}
function jar(){const cookies=new Map();return{async request(url,method='GET',body,key=randomUUID()){
 const headers={origin:base,cookie:[...cookies].map(([k,v])=>`${k}=${v}`).join('; '),'content-type':'application/json','idempotency-key':key};
 if(cookies.has('__Host-eventor_csrf'))headers['x-csrf-token']=decodeURIComponent(cookies.get('__Host-eventor_csrf'));
 const r=await fetch(base+'/api'+url,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});for(const c of r.headers.getSetCookie()){const pair=c.split(';')[0],i=pair.indexOf('=');cookies.set(pair.slice(0,i),pair.slice(i+1));}
 return{status:r.status,headers:r.headers,body:await r.json()};
 }};}
async function waitFor(url,status){for(let n=0;n<150;n++){try{if((await fetch(url)).status===status)return;}catch{}assert.ok(n<149,`Temporary service failed ${url}`);await new Promise(r=>setTimeout(r,100));}}
try{
 const hash=await argon2.hash(password,{type:argon2.argon2id});
 await query("INSERT INTO eogp.organizations(id,slug,name,operating_profile) VALUES($1,$2,'Synthetic organization contacts','event_organizer')",[org,'ci-org-contact-'+org]);
 for(const [id,member,address] of [[user,actor,email],[readerUser,reader,readerEmail]]){
  await query("INSERT INTO eogp.users(id,email,display_name,password_hash,status) VALUES($1,$2,'Synthetic organization colleague',$3,'active')",[id,address,hash]);
  await query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[member,org,id]);
 }
 await query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,'CI-ORG-CONTACT','Synthetic contact administrator','organization')",[role,org]);
 await query("INSERT INTO eogp.role_permissions VALUES($1,$2,'organization.manage'),($1,$2,'event.manage')",[org,role]);
 await query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$2)",[org,actor,role]);
 const env={...process.env,HOST:'127.0.0.1',PORT:'18180',EVENTOR_RUNTIME_DATABASE_URL:process.env.DATABASE_URL_RUNTIME,EVENTOR_AUTH_DATABASE_URL:process.env.AUTH_URL,EVENTOR_ALLOWED_ORIGINS:base,EVENTOR_PUBLIC_APP_BASE_URL:'https://guests.example.invalid',EVENTOR_API_PROXY_TARGET:'http://127.0.0.1:18180'};
 for(const key of ['EVENTOR_CONTACT_ENCRYPTION_KEY','EVENTOR_DELIVERY_CREDENTIALS_KEY','EVENTOR_AUTH_FINGERPRINT_KEY','EVENTOR_PUBLIC_INQUIRY_FINGERPRINT_KEY','EVENTOR_FIELD_ENCRYPTION_KEY','EVENTOR_BOOKING_CAPABILITY_KEY'])env[key]=randomBytes(32).toString('base64');
 children.push(spawn(process.execPath,['apps/api/dist/src/main.js'],{env,stdio:['ignore','inherit','inherit']}));await waitFor('http://localhost:18180/auth/session',401);
 children.push(spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4173','--strictPort'],{cwd:'apps/staff-web',env,stdio:['ignore','inherit','inherit']}));await waitFor(base+'/api/auth/session',401);
 const manager=jar(),colleague=jar();for(const [client,address] of [[manager,email],[colleague,readerEmail]])assert.equal((await client.request('/auth/session','POST',{email:address,password,organizationId:org})).status,200);
 async function read(client=manager){const r=await client.request(path);assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.headers.get('cache-control'),'no-store, private');return r.body.data;}
 const initial=await read();assert.deepEqual(initial.contactDetails,{email:null,phone:null,website:null,address:null});
 const body={name:initial.name,operatingProfile:initial.operatingProfile,defaultTimezone:initial.defaultTimezone,expectedRevision:initial.revision,contactDetails:{email:' ci-team@example.invalid ',phone:'Reception extension104',website:'HTTP://organization.example.invalid/contact',address:'Synthetic street\r\nSynthetic town'}},key=randomUUID();
 const saved=await manager.request(path,'PATCH',body,key);assert.equal(saved.status,200,JSON.stringify(saved.body));assert.equal(saved.body.data.contactDetails.address,'Synthetic street\nSynthetic town');
 const laterBody={...body,expectedRevision:saved.body.data.revision,contactDetails:{phone:'Newer extension105'}};
 const later=await manager.request(path,'PATCH',laterBody);assert.equal(later.status,200,JSON.stringify(later.body));
 const recovered=await manager.request(path,'PATCH',body,key);assert.equal(recovered.status,200);assert.deepEqual(recovered.body,saved.body);assert.equal((await read()).contactDetails.phone,'Newer extension105');
 assert.equal((await manager.request(path,'PATCH',body)).status,412);
 await query('UPDATE eogp.user_role_grants SET expires_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,actor,role]);
 try{assert.equal((await manager.request(path,'PATCH',body,key)).status,403,'expired authority recovered a private cached response');assert.equal((await read()).canManage,false);}finally{await query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,actor,role]);}
 assert.deepEqual((await manager.request(path,'PATCH',body,key)).body,saved.body);
 const clear={...laterBody,expectedRevision:later.body.data.revision,contactDetails:{email:null,website:' '}};
 const cleared=await manager.request(path,'PATCH',clear);assert.equal(cleared.status,200);assert.equal(cleared.body.data.contactDetails.email,null);assert.equal(cleared.body.data.contactDetails.phone,'Newer extension105');
 const legacy={...clear,expectedRevision:cleared.body.data.revision,name:initial.name+' renamed'};delete legacy.contactDetails;
 const renamed=await manager.request(path,'PATCH',legacy);assert.equal(renamed.status,200);assert.deepEqual(renamed.body.data.contactDetails,cleared.body.data.contactDetails);
 assert.deepEqual((await read(colleague)).contactDetails,renamed.body.data.contactDetails);assert.equal((await read(colleague)).canManage,false);
 assert.equal((await colleague.request(path,'PATCH',{...legacy,expectedRevision:renamed.body.data.revision})).status,403);
 assert.equal((await manager.request(`/organizations/${randomUUID()}/profile`)).status,403);
 for(const [contactDetails,status] of [[{email:42},400],[{website:'javascript:invalid'},400],[{website:'https://user:secret@example.invalid'},400],[{phone:'bad\ncontrol'},422],[{smtpPassword:'invalid'},400]])assert.equal((await manager.request(path,'PATCH',{...legacy,expectedRevision:renamed.body.data.revision,contactDetails})).status,status);
 assert.equal((await query("SELECT count(*) n FROM eogp.audit_events WHERE organization_id=$1 AND action='organization.profile.updated' AND safe_metadata::text LIKE '%ci-team%'",[org]))[0].n,'0');
 console.log('PASS actual HTTP edit/read/clear, old-client preservation, stale edit, exact retry after newer edits, active-member read and write/scope denial');
 await verifyProfileContention({owner,query,manager,read,org,actor,user,role,path});
 if(process.env.EVENTOR_ORG_CONTACT_BROWSER==='1'){
  const browserEnv={...env,EVENTOR_ORG_CONTACT_FIXTURE:JSON.stringify({org,email,readerEmail,password,baseUrl:base})};
  const child=spawn('bash',['scripts/dev/run-browser-smoke.sh','organization-contact-profile'],{env:browserEnv,stdio:'inherit'});children.push(child);const code=await new Promise(resolve=>child.once('exit',resolve));assert.equal(code,0,'Organization contact browser acceptance failed');
 }
}finally{await cleanup();}
