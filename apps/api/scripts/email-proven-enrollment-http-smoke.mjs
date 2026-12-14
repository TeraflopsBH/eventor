import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createServer as tlsServer} from 'node:tls';
import {createServer as httpServer} from 'node:http';
import {spawn} from 'node:child_process';
import pg from 'pg';
import argon2 from 'argon2';
import {processPendingStaffEnrollmentEmails} from '../dist/src/staff-enrollment-email-worker.js';
assert.equal(process.env.EVENTOR_EMAIL_ENROLLMENT_SYNTHETIC,'1','Disposable synthetic opt-in required');
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});await owner.connect();
assert.match((await owner.query('SELECT current_database() name')).rows[0].name,/^eventor_(?:event_copy|email_enrollment)_[a-f0-9]+$/,'Never use the retained donor or preview');
const org=randomUUID(),source=randomUUID(),actor=randomUUID(),user=randomUUID(),role=randomUUID(),cfg=randomUUID();
const tag=randomBytes(6).toString('hex'),managerEmail=`ci-email-enrollment-manager-${tag}@example.invalid`,existingEmail=`ci-email-enrollment-existing-${tag}@example.invalid`;
const password='CI-only-password-2026',publicBase='https://staff.example.invalid',base='http://localhost:4173';
const contactKey=randomBytes(32),deliveryKey=randomBytes(32),messages=[],sockets=new Set();
let smtp,control,apiChild,webChild,browserChild,workerPool;
let cleanupPromise;
function cleanup(){return cleanupPromise??= (async()=>{
 for(const child of [browserChild,webChild,apiChild])if(child&&child.exitCode===null){child.kill('SIGTERM');await new Promise(resolve=>{child.once('exit',resolve);setTimeout(()=>{child.kill('SIGKILL');resolve();},5000).unref();});}
 for(const socket of sockets)socket.destroy();if(smtp)await new Promise(r=>smtp.close(r));if(control)await new Promise(r=>control.close(r));if(workerPool)await workerPool.end();await owner.query('ROLLBACK');await owner.end();
})();}
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{void cleanup().finally(()=>process.exit(143));});
async function query(sql,args=[]){await owner.query('BEGIN');try{await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);const result=await owner.query(sql,args);await owner.query('COMMIT');return result.rows;}catch(error){await owner.query('ROLLBACK');throw error;}}
function jar(){const cookies=new Map();return {async request(path,method='GET',body,key,extra={}){
 const headers={origin:base,cookie:[...cookies].map(([k,v])=>`${k}=${v}`).join('; '),...extra};
 if(body!==undefined)headers['content-type']='application/json';if(method!=='GET'&&cookies.has('__Host-eventor_csrf'))headers['x-csrf-token']=decodeURIComponent(cookies.get('__Host-eventor_csrf'));if(key)headers['idempotency-key']=key;
 const r=await fetch(base+'/api'+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});for(const c of r.headers.getSetCookie()){const pair=c.split(';')[0],i=pair.indexOf('=');cookies.set(pair.slice(0,i),pair.slice(i+1));}
 const text=await r.text();return {status:r.status,json:text?JSON.parse(text):null,text,headers:r.headers};
 }};}
async function login(client,email,organizationId){const r=await client.request('/auth/session','POST',{email,password,organizationId});assert.equal(r.status,200,r.json?.code);return r.json.data;}
async function waitFor(url,status){for(let i=0;i<80;i++){try{if((await fetch(url)).status===status)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw new Error('Synthetic service did not become ready');}
try{
 const cert=await readFile(process.env.EVENTOR_EMAIL_ENROLLMENT_CERT),key=await readFile(process.env.EVENTOR_EMAIL_ENROLLMENT_CERT_KEY);
 smtp=tlsServer({cert,key},socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});socket.setEncoding('utf8');socket.write('220 localhost Eventor synthetic capture\r\n');let buffer='',data=false,content='',to='';
  socket.on('data',chunk=>{buffer+=chunk;while(buffer.includes('\r\n')){const end=buffer.indexOf('\r\n'),line=buffer.slice(0,end);buffer=buffer.slice(end+2);
   if(data){if(line==='.'){const normalized=content.replace(/=\r\n/g,''),token=normalized.match(/evse1_[A-Za-z0-9_-]{43}/)?.[0];assert.ok(token,'Synthetic SMTP message lacks proof');messages.push({recipient:to,token});data=false;content='';if(to.startsWith('ci-email-uncertain-'))socket.destroy();else socket.write('250 2.0.0 captured\r\n');}else content+=line+'\r\n';continue;}
   if(/^EHLO|^HELO/i.test(line))socket.write('250-localhost\r\n250 SIZE 65536\r\n');else if(/^MAIL FROM:/i.test(line))socket.write('250 OK\r\n');else if(/^RCPT TO:/i.test(line)){to=line.match(/<([^>]+)>/)?.[1]??'';socket.write('250 OK\r\n');}else if(/^DATA$/i.test(line)){data=true;socket.write('354 End with dot\r\n');}else if(/^QUIT$/i.test(line)){socket.end('221 Bye\r\n');}else socket.write('250 OK\r\n');
  }});
 });
 await new Promise(r=>smtp.listen(0,'127.0.0.1',r));
 const smtpPort=smtp.address().port,passwordHash=await argon2.hash(password,{type:argon2.argon2id});
 await owner.query('BEGIN');await owner.query('SET LOCAL ROLE eventor_owner');
 for(const [id,name] of [[org,'Synthetic enrollment workspace'],[source,'Synthetic existing workspace']]){await owner.query("SELECT set_config('app.organization_id',$1,true)",[id]);await owner.query('INSERT INTO eogp.organizations(id,slug,name,operating_profile) VALUES($1,$2,$3,\'event_organizer\')',[id,'ci-email-'+id,name]);}
 await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);
 await owner.query("INSERT INTO eogp.users(id,email,display_name,password_hash,status) VALUES($1,$2,'Synthetic enrollment manager',$3,'active')",[user,managerEmail,passwordHash]);
 await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,org,user]);
 await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,'CI-EMAIL-ENROLLMENT','Synthetic enrollment manager','organization')",[role,org]);
 await owner.query("INSERT INTO eogp.role_permissions SELECT $1,$2,c FROM unnest(ARRAY['organization.manage','event.manage','guest.registry.read','guest.registry.manage']) c",[org,role]);
 await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$2)",[org,actor,role]);
 const settings={host:'localhost',port:smtpPort,transportSecurity:'implicit_tls',authMode:'none',senderEmail:'ci-enrollment@example.invalid',senderName:'Synthetic enrollment',connectionTimeoutMs:5000};
 await owner.query("INSERT INTO eogp.organization_delivery_config_revisions(id,organization_id,channel,revision,provider,settings,created_by_membership_id) VALUES($1,$2,'email',1,'smtp',$3,$4)",[cfg,org,settings,actor]);
 await owner.query("INSERT INTO eogp.organization_delivery_config_heads(organization_id,channel,revision_id,delivery_enabled) VALUES($1,'email',$2,true)",[org,cfg]);
 const existing=(await owner.query("INSERT INTO eogp.users(email,display_name,password_hash,status,email_verified_at) VALUES($1,'Synthetic existing colleague',$2,'active',NULL) RETURNING id",[existingEmail,passwordHash])).rows[0].id;
 await owner.query("SELECT set_config('app.organization_id',$1,true)",[source]);await owner.query("INSERT INTO eogp.organization_memberships(organization_id,user_id,status) VALUES($1,$2,'active')",[source,existing]);
 await owner.query('COMMIT');
 workerPool=new pg.Pool({connectionString:process.env.WORKER_URL});
 async function drain(){return processPendingStaffEnrollmentEmails(workerPool,contactKey,deliveryKey,publicBase);}
 control=httpServer(async(req,res)=>{try{if(req.method==='POST'&&req.url==='/drain'){res.setHeader('content-type','application/json');res.end(JSON.stringify(await drain()));}else if(req.method==='GET'&&req.url==='/messages'){res.setHeader('content-type','application/json');res.end(JSON.stringify(messages));}else{res.statusCode=404;res.end();}}catch{res.statusCode=500;res.end('Synthetic capture failed');}});
 await new Promise(r=>control.listen(18181,'127.0.0.1',r));
 const env={...process.env,HOST:'127.0.0.1',PORT:'18180',EVENTOR_RUNTIME_DATABASE_URL:process.env.DATABASE_URL_RUNTIME,EVENTOR_AUTH_DATABASE_URL:process.env.AUTH_URL,EVENTOR_ALLOWED_ORIGINS:base,EVENTOR_PUBLIC_APP_BASE_URL:publicBase,EVENTOR_API_PROXY_TARGET:'http://127.0.0.1:18180',EVENTOR_CONTACT_ENCRYPTION_KEY:contactKey.toString('base64'),EVENTOR_DELIVERY_CREDENTIALS_KEY:deliveryKey.toString('base64')};
 for(const name of ['EVENTOR_AUTH_FINGERPRINT_KEY','EVENTOR_PUBLIC_INQUIRY_FINGERPRINT_KEY','EVENTOR_FIELD_ENCRYPTION_KEY','EVENTOR_BOOKING_CAPABILITY_KEY'])env[name]=randomBytes(32).toString('base64');
 apiChild=spawn(process.execPath,['apps/api/dist/src/main.js'],{env,stdio:['ignore','inherit','inherit']});await waitFor('http://localhost:18180/auth/session',401);
 webChild=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4173','--strictPort'],{cwd:'apps/staff-web',env,stdio:['ignore','inherit','inherit']});await waitFor(base+'/api/auth/session',401);
 const manager=jar(),recipient=jar(),old=jar();await login(manager,managerEmail,org);await login(old,existingEmail,source);
 const path=`/organizations/${org}/staff-enrollments`,read=await manager.request(path);assert.equal(read.status,200);assert.equal(read.json.data.deliveryEnabled,true);assert.equal(read.json.data.publicAddressConfigured,true);
 async function issue(email,locale='en',extra={}){const key=randomUUID(),body={recipientEmail:email,expiresAt:new Date(Date.now()+3600000).toISOString(),locale,deliveryConfigRevisionId:cfg,emailDeliveryConfirmed:true,...extra};const r=await manager.request(path,'POST',body,key);assert.equal(r.status,200,r.json?.code);assert.ok(!r.text.includes('evse1_'));const replay=await manager.request(path,'POST',body,key);assert.equal(replay.status,200);assert.deepEqual(replay.json,r.json);return r.json.data;}
 async function proof(email){await drain();const m=messages.findLast(m=>m.recipient===email);assert.ok(m,'Actual TLS SMTP submission missing');return m.token;}
 const newEmail=`ci-email-enrollment-http-${tag}@example.invalid`,issued=await issue(newEmail,'bs-BA');
 assert.equal((await query('SELECT id FROM eogp.users WHERE email=$1',[newEmail])).length,0,'Admin email entry reserved global identity');
 assert.equal((await manager.request(`/staff-invitations/${issued.invitationId}/link`,'POST',{})).status,403);
 const token=await proof(newEmail),review=await recipient.request('/public/staff-enrollments/review','POST',{enrollmentToken:token});assert.equal(review.status,200,review.json?.code);assert.equal(review.json.data.recipientEmail,newEmail);
 const registration={enrollmentToken:token,reviewFingerprint:review.json.data.reviewFingerprint,acceptanceConfirmed:true,displayName:'Synthetic HTTP colleague',password},nonce=randomUUID();
 const accepted=await recipient.request('/public/staff-enrollments/register','POST',registration,nonce);assert.equal(accepted.status,200,accepted.json?.code);assert.equal(accepted.json.data.createdAccount,true);
 const replay=await recipient.request('/public/staff-enrollments/register','POST',registration,nonce);assert.equal(replay.status,200,replay.json?.code);assert.deepEqual(replay.json,accepted.json);
 const changed=await recipient.request('/public/staff-enrollments/register','POST',{...registration,password:'another synthetic password'},nonce);assert.equal(changed.status,409);
 await login(recipient,newEmail,org);assert.equal((await recipient.request(`/organizations/${org}/persons`)).status,403);
 const account=(await query('SELECT u.id,u.email_verified_at,u.is_platform_admin,u.password_hash FROM eogp.users u JOIN eogp.organization_memberships m ON m.user_id=u.id AND m.organization_id=$1 WHERE m.id=$2',[org,accepted.json.data.membershipId]))[0];assert.ok(account.email_verified_at);assert.equal(account.is_platform_admin,false);assert.ok(await argon2.verify(account.password_hash,password));
 const existingInvitation=await issue(existingEmail),existingToken=await proof(existingEmail),existingReview=await old.request('/public/staff-enrollments/review','POST',{enrollmentToken:existingToken});assert.equal(existingReview.status,200);
 const existingBody={enrollmentToken:existingToken,reviewFingerprint:existingReview.json.data.reviewFingerprint,acceptanceConfirmed:true},existingNonce=randomUUID();
 const collision=await recipient.request('/public/staff-enrollments/register','POST',{...existingBody,displayName:'Must not replace',password:'must not replace existing password'},randomUUID());assert.equal(collision.status,409);assert.equal(collision.json.code,'STAFF_ENROLLMENT_SIGN_IN_REQUIRED');
 const joined=await old.request('/staff-enrollments/accept','POST',existingBody,existingNonce);assert.equal(joined.status,200,joined.json?.code);assert.equal(joined.json.data.createdAccount,false);
 const existingAccount=(await query('SELECT password_hash,email_verified_at FROM eogp.users WHERE id=$1',[existing]))[0];assert.equal(existingAccount.password_hash,passwordHash);assert.equal(existingAccount.email_verified_at,null);
 assert.equal((await old.request('/staff-enrollments/accept','POST',existingBody,existingNonce)).status,200);
 const current=await manager.request(path);assert.ok(current.json.data.invitations.some(i=>i.invitationId===existingInvitation.invitationId&&i.acceptedAt));assert.ok(!current.text.includes(token));assert.ok(!current.text.includes(existingToken));
 const uncertainEmail=`ci-email-uncertain-${tag}@example.invalid`,uncertain=await issue(uncertainEmail);
 const ambiguous=await drain();assert.equal(ambiguous.uncertain,1,JSON.stringify({totals:ambiguous,captured:messages.some(m=>m.recipient===uncertainEmail)}));assert.ok(messages.find(m=>m.recipient===uncertainEmail),'SMTP capture did not receive the ambiguous DATA payload');
 assert.equal((await drain()).attempts,0,'Uncertain submission retried automatically');
 const deliveryState=await manager.request(path);assert.equal(deliveryState.json.data.invitations.find(i=>i.invitationId===uncertain.invitationId).deliveryStatus,'uncertain');
 const invalidated=messages.findLast(m=>m.recipient===uncertainEmail).token;
 await issue(uncertainEmail,'en',{replacesInvitationId:uncertain.invitationId});assert.equal((await recipient.request('/public/staff-enrollments/review','POST',{enrollmentToken:invalidated})).status,403,'Explicit replacement left old proof usable');
 console.log('PASS actual TLS SMTP → email proof → new account/membership → normal sign-in; exact recovery; no initial roles; existing-account consent without credential/verification overwrite; issuer secret denial');
 if(process.env.EVENTOR_EMAIL_ENROLLMENT_BROWSER==='1'){
  const browserEnv={...env,EVENTOR_EMAIL_ENROLLMENT_BASE_URL:base,EVENTOR_EMAIL_ENROLLMENT_FIXTURE:JSON.stringify({org,source,managerEmail,cfg,tag})};
  const code=await new Promise((resolve,reject)=>{const child=browserChild=spawn('bash',['scripts/dev/run-browser-smoke.sh','email-enrollment'],{env:browserEnv,stdio:'inherit'});child.on('error',reject);child.on('exit',resolve);});assert.equal(code,0,'Email enrollment browser acceptance failed');
 }
}finally{await cleanup();}
