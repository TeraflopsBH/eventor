import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createServer as tlsServer} from 'node:tls';
import {createServer as httpServer} from 'node:http';
import {spawn} from 'node:child_process';
import pg from 'pg';
import argon2 from 'argon2';
import {categoryWorkbook} from './guest-import-category-fixture.mjs';
import {processPendingGuestInvitationEmailDeliveries} from '../dist/src/notification-worker.js';
assert.equal(process.env.EVENTOR_ONGOING_REGISTRY_SYNTHETIC,'1','Disposable synthetic opt-in required');
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});await owner.connect();
assert.match((await owner.query('SELECT current_database() name')).rows[0].name,/^eventor_ongoing_registry_[a-f0-9]+$/,'Never use the retained donor or preview');
const org=randomUUID(),actor=randomUUID(),user=randomUUID(),role=randomUUID(),eventRole=randomUUID(),cfg=randomUUID(),colleague=randomUUID(),colleagueUser=randomUUID();
const managerEmail=`ci-ongoing-manager-${user}@example.invalid`,colleagueEmail=`ci-ongoing-colleague-${colleagueUser}@example.invalid`;
const password='CI-only-password-2026',publicBase='https://guests.example.invalid',base='http://localhost:4173';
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
 const cert=await readFile(process.env.EVENTOR_ONGOING_REGISTRY_CERT),key=await readFile(process.env.EVENTOR_ONGOING_REGISTRY_CERT_KEY);
 smtp=tlsServer({cert,key},socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});socket.setEncoding('utf8');socket.write('220 localhost Eventor synthetic capture\r\n');let buffer='',data=false,content='',to='';
  socket.on('data',chunk=>{buffer+=chunk;while(buffer.includes('\r\n')){const end=buffer.indexOf('\r\n'),line=buffer.slice(0,end);buffer=buffer.slice(end+2);
   if(data){if(line==='.'){const normalized=content.replace(/=\r\n/g,''),token=normalized.match(/#token(?:=3D|=)([A-Za-z0-9_-]{43})/)?.[1];assert.ok(token,'Synthetic SMTP message lacks a guest capability');messages.push({recipient:to,token});data=false;content='';if(to.startsWith('ci-ongoing-uncertain-'))socket.destroy();else socket.write('250 2.0.0 captured\r\n');}else content+=line+'\r\n';continue;}
   if(/^EHLO|^HELO/i.test(line))socket.write('250-localhost\r\n250 SIZE 65536\r\n');else if(/^MAIL FROM:/i.test(line))socket.write('250 OK\r\n');else if(/^RCPT TO:/i.test(line)){to=line.match(/<([^>]+)>/)?.[1]??'';socket.write('250 OK\r\n');}else if(/^DATA$/i.test(line)){data=true;socket.write('354 End with dot\r\n');}else if(/^QUIT$/i.test(line)){socket.end('221 Bye\r\n');}else socket.write('250 OK\r\n');
  }});
 });
 await new Promise(r=>smtp.listen(0,'127.0.0.1',r));
 const smtpPort=smtp.address().port,passwordHash=await argon2.hash(password,{type:argon2.argon2id});
 await owner.query('BEGIN');await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);
 await owner.query("INSERT INTO eogp.organizations(id,slug,name,operating_profile) VALUES($1,$2,'Synthetic ongoing Registry workspace','event_organizer')",[org,'ci-ongoing-'+org]);
 for(const [id,email,name,member] of [[user,managerEmail,'Synthetic Registry manager',actor],[colleagueUser,colleagueEmail,'Synthetic event-only colleague',colleague]]){
  await owner.query("INSERT INTO eogp.users(id,email,display_name,password_hash,status) VALUES($1,$2,$3,$4,'active')",[id,email,name,passwordHash]);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[member,org,id]);
 }
 const colleagueRole=randomUUID();
 for(const [id,code,kind,permissions] of [
  [role,'CI-ONGOING-REGISTRY','organization',['event.manage','guest.registry.read','guest.registry.manage','guest.registry.merge','guest.registry.contacts.manage','guest.registry.contacts.verify','guest.registry.references.manage','guest.registry.relationships.manage']],
  [eventRole,'CI-ONGOING-EVENT','event',['guest.manage','guest.read','invitation.manage','rsvp.record','rsvp.correct']],
  [colleagueRole,'CI-ONGOING-COLLEAGUE','event',['guest.manage','guest.read','invitation.manage','rsvp.record']],
 ]){
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic ongoing Registry role',$4)",[id,org,code,kind]);
  await owner.query('INSERT INTO eogp.role_permissions SELECT $1,$2,c FROM unnest($3::text[]) c',[org,id,permissions]);
 }
 await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$2)",[org,actor,role]);
 const settings={host:'localhost',port:smtpPort,transportSecurity:'implicit_tls',authMode:'none',senderEmail:'ci-ongoing-sender@example.invalid',senderName:'Synthetic ongoing Registry',connectionTimeoutMs:5000};
 await owner.query("INSERT INTO eogp.organization_delivery_config_revisions(id,organization_id,channel,revision,provider,settings,created_by_membership_id) VALUES($1,$2,'email',1,'smtp',$3,$4)",[cfg,org,settings,actor]);
 await owner.query("INSERT INTO eogp.organization_delivery_config_heads(organization_id,channel,revision_id,delivery_enabled) VALUES($1,'email',$2,true)",[org,cfg]);
 await owner.query('COMMIT');
 workerPool=new pg.Pool({connectionString:process.env.WORKER_URL});
 // Real discovery and worker SQL, restricted to this newly created synthetic
 // tenant so old donor queues can never cause unrelated SMTP submissions.
 const scopedWorker={connect:()=>workerPool.connect(),async query(sql,args){const r=await workerPool.query(sql,args);return {...r,rows:r.rows.filter(row=>row.organization_id===org)};}};
 async function drain(){return processPendingGuestInvitationEmailDeliveries(scopedWorker,contactKey,deliveryKey,publicBase);}
 const env={...process.env,HOST:'127.0.0.1',PORT:'18180',EVENTOR_RUNTIME_DATABASE_URL:process.env.DATABASE_URL_RUNTIME,EVENTOR_AUTH_DATABASE_URL:process.env.AUTH_URL,EVENTOR_ALLOWED_ORIGINS:base,EVENTOR_PUBLIC_APP_BASE_URL:publicBase,EVENTOR_API_PROXY_TARGET:'http://127.0.0.1:18180',EVENTOR_CONTACT_ENCRYPTION_KEY:contactKey.toString('base64'),EVENTOR_DELIVERY_CREDENTIALS_KEY:deliveryKey.toString('base64')};
 for(const name of ['EVENTOR_AUTH_FINGERPRINT_KEY','EVENTOR_PUBLIC_INQUIRY_FINGERPRINT_KEY','EVENTOR_FIELD_ENCRYPTION_KEY','EVENTOR_BOOKING_CAPABILITY_KEY'])env[name]=randomBytes(32).toString('base64');
 apiChild=spawn(process.execPath,['apps/api/dist/src/main.js'],{env,stdio:['ignore','inherit','inherit']});await waitFor('http://localhost:18180/auth/session',401);
 webChild=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4173','--strictPort'],{cwd:'apps/staff-web',env,stdio:['ignore','inherit','inherit']});await waitFor(base+'/api/auth/session',401);
 const manager=jar(),eventStaff=jar();await login(manager,managerEmail,org);await login(eventStaff,colleagueEmail,org);
 async function api(client,path,method='GET',body,key){const r=await client.request(path,method,body,key??(method==='GET'?undefined:randomUUID()));assert.ok([200,201,204].includes(r.status),`${method} ${path}: ${r.status} ${r.json?.code??''}`);return r.json?.data;}
 async function createScenario(label){
  // Finish only this owned tenant's prior synthetic scenario queues before asserting this scenario's single initial send.
  await drain();
  const tag='OM-'+label+'-'+randomBytes(5).toString('hex'),sourceEmail='ci-ongoing-'+tag.toLowerCase()+'@example.invalid';
  const person=async firstName=>{const receipt=await api(manager,`/organizations/${org}/persons`,'POST',{firstName,lastName:tag,displayName:`Synthetic ${firstName} ${tag}`,preferredName:null});return api(manager,`/persons/${receipt.personId}`);};
  const source=await person('Source'),destination=await person('Destination'),related=await person('Related');
  const contact=await api(manager,`/persons/${source.personId}/contacts`,'POST',{kind:'email',value:sourceEmail,consent:'permitted',primary:true});
  await api(manager,`/persons/${source.personId}/contacts/${contact.contactId}/verification`,'PATCH',{expectedRevision:contact.revision,method:'in_person'});
  await api(manager,`/persons/${destination.personId}/contacts`,'POST',{kind:'phone',value:'+12025550123',consent:'restricted',primary:false});
  const ref=await api(manager,`/persons/${source.personId}/references`,'POST',{expectedRevision:source.revision,source:'CI_ONGOING',value:'SYNTHETIC-'+tag});
  const labelRow=await api(manager,`/organizations/${org}/persons/labels`,'POST',{label:'Synthetic internal VIP '+tag});
  const currentSource=await api(manager,`/persons/${source.personId}`);
  await api(manager,`/persons/${source.personId}/labels`,'PATCH',{expectedRevision:currentSource.revision,labelIds:[labelRow.labelId]});
  const relationship=await api(manager,`/persons/${source.personId}/relationships`,'POST',{relatedPersonId:related.personId,kind:'colleague',directionality:'directed'});
  const events=[];
  for(let n=0;n<3;n++){
   const startsAt=new Date(Date.now()+(7+n*7)*86400000).toISOString(),endsAt=new Date(Date.parse(startsAt)+7200000).toISOString();
   const event=await api(manager,`/organizations/${org}/events`,'POST',{eventCode:'CI-'+tag+'-'+n,title:'Synthetic ongoing '+n+' '+tag+' '+('LongTitle'.repeat(9)),startsAt,endsAt,timezoneName:'Europe/Sarajevo',venueSummary:{},scheduleSnapshot:{}});
   for(const [member,memberRole] of [[actor,eventRole],[colleague,colleagueRole]])await query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$5)",[org,member,memberRole,event.eventId,actor]);
   await api(manager,`/events/${event.eventId}/guest-registry/enable`,'POST',{});
   await api(manager,`/organizations/${org}/events/${event.eventId}/transition`,'POST',{action:'plan',expectedDetailsRevision:event.detailsRevision,expectedScheduleRevision:event.currentRevision});
   const rsvp=await api(manager,`/events/${event.eventId}/rsvp-settings`);
   const published=await api(manager,`/events/${event.eventId}/rsvp-settings`,'POST',{expectedTimezoneName:'Europe/Sarajevo',expectedRevisionId:rsvp.policy?.revisionId??null,allowedResponses:['accepted','declined','tentative'],responseDeadline:null,responseChangeAllowed:true});
   const schedule=(await query('SELECT eogp.current_event_schedule_revision_id($1,$2) id',[org,event.eventId]))[0].id;
   events.push({...event,policyId:published.policy.revisionId,scheduleId:schedule});
  }
  const p1=await api(manager,`/events/${events[0].eventId}/participations`,'POST',{personId:source.personId,status:'eligible'});
  const p2=await api(manager,`/events/${events[1].eventId}/participations`,'POST',{personId:source.personId,status:'eligible'});
  const pd=await api(manager,`/events/${events[2].eventId}/participations`,'POST',{personId:destination.personId,status:'ineligible'});
  const issueBody=n=>({scheduleRevisionId:events[n].scheduleId,rsvpPolicyRevisionId:events[n].policyId,locale:'en',expiresAt:new Date(Date.now()+30*86400000).toISOString(),presentationSnapshot:{greeting:'Synthetic guest welcome'}});
  const firstInvitation=await api(eventStaff,`/events/${events[0].eventId}/participations/${p1.participationId}/invitation`,'POST',issueBody(0));
  const sent=await drain();assert.equal(sent.guestInvitationEmailSent,1);
  const firstToken=messages.filter(m=>m.recipient===sourceEmail).at(-1)?.token;assert.ok(firstToken);
  const beforeGuest=await jar().request('/guest/invitation/me','GET',undefined,undefined,{'x-guest-invitation-token':firstToken});assert.equal(beforeGuest.status,200,beforeGuest.json?.code);
  const pendingInvitation=await api(eventStaff,`/events/${events[1].eventId}/participations/${p2.participationId}/invitation`,'POST',issueBody(1));
  const before=(await query("SELECT encode(sha256(convert_to(jsonb_agg(to_jsonb(p) ORDER BY id)::text,'UTF8')),'hex') hash FROM eogp.event_participations p WHERE organization_id=$1 AND id=ANY($2::uuid[])",[org,[p1.participationId,p2.participationId,pd.participationId]]))[0].hash;
  return {tag,source,destination,related,contact,referenceId:ref.referenceId,labelId:labelRow.labelId,relationshipId:relationship.relationshipId,sourceEmail,events,p1,p2,pd,firstInvitation,pendingInvitation,firstToken,before,issueBody:issueBody(1)};
 }
 const scenario=await createScenario('http');
 const {source,destination,events,p1,p2,pd,contact}=scenario;
 // Destination-only ongoing references also require the explicit reviewed mode.
 const independent=await api(manager,`/organizations/${org}/persons`,'POST',{firstName:'Synthetic',lastName:'Destination-only '+scenario.tag,displayName:'Synthetic destination-only source',preferredName:null});
 const legacy=await api(manager,`/persons/${independent.personId}/merge-preview`,'POST',{destinationPersonId:destination.personId});assert.equal(legacy.blocker,'ongoing_event_review_required');
 const legacyBody={destinationPersonId:destination.personId,sourceRevision:legacy.source.revision,destinationRevision:legacy.destination.revision,reviewId:legacy.reviewId,reason:'duplicate_profile'};
 assert.equal((await manager.request(`/persons/${independent.personId}/merge`,'POST',legacyBody,randomUUID())).status,409);
 await query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND scope_event_id=$3 AND revoked_at IS NULL',[org,actor,events[2].eventId]);
 try{assert.equal((await manager.request(`/persons/${independent.personId}/ongoing-merge-preview`,'POST',{destinationPersonId:destination.personId})).status,403);}finally{await query('UPDATE eogp.user_role_grants SET revoked_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND scope_event_id=$3',[org,actor,events[2].eventId]);}
 const destinationReview=await api(manager,`/persons/${independent.personId}/ongoing-merge-preview`,'POST',{destinationPersonId:destination.personId});assert.equal(destinationReview.blocker,null);assert.equal(destinationReview.ongoingEventCount,1);
 const destinationMerge=await api(manager,`/persons/${independent.personId}/ongoing-merge`,'POST',{destinationPersonId:destination.personId,sourceRevision:destinationReview.source.revision,destinationRevision:destinationReview.destination.revision,reviewId:destinationReview.reviewId,reason:'duplicate_profile',ongoingResolution:'preserve_ongoing_event_records'});
 await api(manager,`/organizations/${org}/persons/merges/${destinationMerge.mergeId}/restore`,'POST',{});assert.equal((await api(manager,`/persons/${independent.personId}`)).status,'active');
 const preview=await api(manager,`/persons/${source.personId}/ongoing-merge-preview`,'POST',{destinationPersonId:destination.personId});
 assert.equal(preview.blocker,null);assert.equal(preview.ongoingEventCount,3);assert.equal(preview.contactCount,1);assert.equal(preview.relationshipCount,1);assert.equal(preview.labelCount,1);assert.equal(preview.referenceCount,1);
 const body={destinationPersonId:destination.personId,sourceRevision:preview.source.revision,destinationRevision:preview.destination.revision,reviewId:preview.reviewId,reason:'duplicate_profile',contactResolution:'move_to_destination',referenceResolution:'move_to_destination',labelResolution:'move_to_destination',relationshipResolution:'move_to_destination',ongoingResolution:'preserve_ongoing_event_records'},nonce=randomUUID();
 const merged=await api(manager,`/persons/${source.personId}/ongoing-merge`,'POST',body,nonce);assert.equal(merged.ongoingReferencesPreserved,true);
 const after=(await query("SELECT encode(sha256(convert_to(jsonb_agg(to_jsonb(p) ORDER BY id)::text,'UTF8')),'hex') hash FROM eogp.event_participations p WHERE organization_id=$1 AND id=ANY($2::uuid[])",[org,[p1.participationId,p2.participationId,pd.participationId]]))[0].hash;assert.equal(after,scenario.before);
 assert.equal((await eventStaff.request(`/organizations/${org}/persons/search`,'POST',{query:scenario.tag,archived:false,offset:0})).status,403);
 const roster=await api(eventStaff,`/events/${events[0].eventId}/participations?offset=0`);assert.equal(roster.people.find(p=>p.participationId===p1.participationId).displayName,scenario.source.displayName);
 assert.equal((await manager.request(`/events/${events[0].eventId}/participations`,'POST',{personId:destination.personId,status:'eligible'},randomUUID())).status,409);
 const linkable=await api(manager,`/persons/${destination.personId}/linkable-events`);assert.ok(events.every(e=>!linkable.some(item=>item.eventId===e.eventId)));
 // Fresh CSV and XLSX reviews find the current root through the original alias name.
 const imports=`/events/${events[0].eventId}/guest-imports`,mapping={firstName:1,lastName:2,preferredName:3};
 for(const format of ['csv','xlsx']){
  const cells=[['Given','Surname','Preferred'],[source.firstName,source.lastName,'Synthetic '+format+' preferred name']];
  const payload=format==='csv'?{csv:cells.map(row=>row.join(',')).join('\n'),mapping}:{xlsx:categoryWorkbook(cells).toString('base64'),sheetIndex:1,headerRow:1,mapping};
  const staged=await api(manager,imports+(format==='xlsx'?'/xlsx':''),'POST',payload);
  const reviewed=await api(manager,imports+'/'+staged.batchId),row=reviewed.rows[0];
  assert.deepEqual(row.matches,[]);const match=row.updateMatches.find(p=>p.personId===destination.personId);assert.ok(match);assert.equal(match.onEvent,true);
  const applied=await api(manager,imports+'/'+staged.batchId+'/commit','POST',{updates:[{rowNumber:2,personId:match.personId,expectedRevision:match.revision}]});assert.equal(applied.importedCount,1);
  const linked=(await query('SELECT committed_participation_id id FROM eogp.guest_import_rows WHERE organization_id=$1 AND batch_id=$2 AND row_number=2',[org,staged.batchId]))[0];assert.equal(linked.id,p1.participationId);
 }
 assert.equal((await query("SELECT encode(sha256(convert_to(jsonb_agg(to_jsonb(p) ORDER BY id)::text,'UTF8')),'hex') hash FROM eogp.event_participations p WHERE organization_id=$1 AND id=ANY($2::uuid[])",[org,[p1.participationId,p2.participationId,pd.participationId]]))[0].hash,scenario.before);
 const guest=jar(),publicHeaders={'x-guest-invitation-token':scenario.firstToken};
 const publicRead=await guest.request('/guest/invitation/me','GET',undefined,undefined,publicHeaders);assert.equal(publicRead.status,200,publicRead.json?.code);
 assert.equal(JSON.stringify(publicRead.json).includes('Synthetic internal VIP'),false);assert.equal(JSON.stringify(publicRead.json).includes(scenario.sourceEmail),false);
 const response=await guest.request('/guest/invitation/me/rsvp','POST',{response:'accepted'},randomUUID(),publicHeaders);
 assert.equal(response.status,201,response.json?.code);
 const attribution=(await query("SELECT actor_kind,actor_external_capability_id,actor_guest_invitation_link_id FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='guest.rsvp.submitted' ORDER BY occurred_at DESC LIMIT 1",[org,scenario.firstInvitation.invitationId]))[0];assert.equal(attribution.actor_kind,'external_capability');assert.equal(attribution.actor_external_capability_id,null);assert.equal(attribution.actor_guest_invitation_link_id,scenario.firstInvitation.linkId);
 await owner.query('BEGIN');
 try{await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id','10000000-0000-0000-0000-00000000000a',true)");
  await assert.rejects(async()=>{await owner.query("INSERT INTO eogp.audit_events(organization_id,actor_kind,actor_guest_invitation_link_id,action,aggregate_type) VALUES('10000000-0000-0000-0000-00000000000a','external_capability',$1,'ci.foreign_guest_actor','invitation')",[scenario.firstInvitation.linkId]);await owner.query('SET CONSTRAINTS eogp.audit_events_guest_invitation_link_fk IMMEDIATE');},error=>error.code==='23503');
 }finally{await owner.query('ROLLBACK');}
 const countBefore=messages.length;await drain();assert.equal(messages.length,countBefore,'old queued recipient context must not submit');
 assert.equal((await query('SELECT status FROM eogp.invitation_deliveries WHERE organization_id=$1 AND id=$2',[org,scenario.pendingInvitation.deliveryId]))[0].status,'suppressed');
 const fresh=await api(eventStaff,`/events/${events[1].eventId}/participations/${p2.participationId}/invitation`,'POST',{...scenario.issueBody,invitationId:scenario.pendingInvitation.invitationId});
 await drain();assert.equal(messages.length,countBefore+1);
 const binding=(await query('SELECT recipient_identity_context context FROM eogp.invitation_revisions WHERE organization_id=$1 AND invitation_id=$2 ORDER BY revision_number DESC LIMIT 1',[org,fresh.invitationId]))[0].context;
 assert.equal(binding.personId,destination.personId);assert.equal(binding.originalPersonId,source.personId);assert.equal(binding.contactId,contact.contactId);assert.equal(binding.sourceMergeId,merged.mergeId);
 const freshToken=messages.at(-1).token;assert.equal((await guest.request('/guest/invitation/me','GET',undefined,undefined,{'x-guest-invitation-token':freshToken})).status,200);
 const later=(await query("SELECT encode(sha256(convert_to(jsonb_agg(to_jsonb(p) ORDER BY id)::text,'UTF8')),'hex') hash FROM eogp.event_participations p WHERE organization_id=$1 AND id=ANY($2::uuid[])",[org,[p1.participationId,p2.participationId,pd.participationId]]))[0].hash;
 await api(manager,`/organizations/${org}/persons/merges/${merged.mergeId}/restore`,'POST',{});
 assert.equal((await api(manager,`/persons/${source.personId}`)).status,'active');
 assert.equal((await query("SELECT encode(sha256(convert_to(jsonb_agg(to_jsonb(p) ORDER BY id)::text,'UTF8')),'hex') hash FROM eogp.event_participations p WHERE organization_id=$1 AND id=ANY($2::uuid[])",[org,[p1.participationId,p2.participationId,pd.participationId]]))[0].hash,later);
 await query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_id=$2 AND operation_id='guest.registry.ongoing_merge' AND idempotency_key=$3",[org,actor,nonce]);
 assert.deepEqual(await api(manager,`/persons/${source.personId}/ongoing-merge`,'POST',body,nonce),merged);
 assert.equal((await api(manager,`/persons/${source.personId}`)).status,'active');
 assert.equal((await guest.request('/guest/invitation/me','GET',undefined,undefined,publicHeaders)).status,200);
 // Exercise the API's final authorization after its response-cache UPDATE, beyond the SQL command boundary.
 const finalReview=await api(manager,`/persons/${source.personId}/ongoing-merge-preview`,'POST',{destinationPersonId:destination.personId});
 const finalBody={...body,reviewId:finalReview.reviewId,sourceRevision:finalReview.source.revision,destinationRevision:finalReview.destination.revision};
 const finalKey=randomUUID();
 const affectedTables=['persons','person_contact_points','person_identifiers','registry_person_label_assignments','person_relationships','event_participations','person_merge_records','person_merge_contact_transfers','person_merge_reference_transfers','person_merge_label_transfers','person_merge_relationship_transfers','audit_events','outbox_events','idempotency_records'];
 async function atomicSnapshot(){const result={};for(const table of affectedTables)result[table]=(await query(`SELECT md5(coalesce(string_agg(to_jsonb(t)::text,E'\\n' ORDER BY to_jsonb(t)::text),'')) hash FROM eogp.${table} t WHERE organization_id=$1`,[org]))[0].hash;return result;}
 const finalBefore=await atomicSnapshot();
 await query(`CREATE FUNCTION eogp.ci_ongoing_api_barrier() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.organization_id='${org}'::uuid AND NEW.operation_id='guest.registry.ongoing_merge' AND NEW.idempotency_key='${finalKey}' THEN PERFORM pg_advisory_xact_lock(259075260);END IF;RETURN NEW;END;$$`);
 await query('REVOKE ALL ON FUNCTION eogp.ci_ongoing_api_barrier() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker');
 await query('CREATE TRIGGER ci_ongoing_api_barrier BEFORE UPDATE ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION eogp.ci_ongoing_api_barrier()');
 const finalExpiry=new Date(Date.now()+2500).toISOString();await query('UPDATE eogp.user_sessions SET expires_at=$2 WHERE user_id=$1 AND organization_id=$3 AND revoked_at IS NULL',[user,finalExpiry,org]);
 try{
  await owner.query('BEGIN');await owner.query('SELECT pg_advisory_xact_lock(259075260)');
  const attempt=manager.request(`/persons/${source.personId}/ongoing-merge`,'POST',finalBody,finalKey);
  let observed=false;
  for(let n=0;n<150;n++){const waiting=await owner.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND $1::integer=ANY(pg_blocking_pids(pid))",[owner.processID]);if(waiting.rowCount){observed=true;break;}await new Promise(r=>setTimeout(r,20));}
  assert.ok(observed,'API response-cache update did not reach its observed final barrier');
  await new Promise(r=>setTimeout(r,Math.max(0,Date.parse(finalExpiry)-Date.now())+70));await owner.query('COMMIT');
  const denied=await attempt;assert.equal(denied.status,403,denied.json?.code);
  assert.deepEqual(await atomicSnapshot(),finalBefore,'Final API denial retained a partial transfer/audit/outbox/cache effect');
 }finally{await owner.query('ROLLBACK');await query('DROP TRIGGER IF EXISTS ci_ongoing_api_barrier ON eogp.idempotency_records');await query('DROP FUNCTION IF EXISTS eogp.ci_ongoing_api_barrier()');await query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE user_id=$1 AND organization_id=$2 AND revoked_at IS NULL",[user,org]);}
 console.log('PASS observed real HTTP response-cache UPDATE barrier, natural session expiry and full transfer/audit/outbox/idempotency rollback');
 console.log('PASS ongoing Registry HTTP merge, exact event authority, all transfers, unchanged roster/public capability, real TLS send, stale queue refusal, fresh event-only reissue, restoration and cache-deleted retained recovery');
 control=httpServer(async(req,res)=>{try{
  if(req.method==='POST'&&req.url==='/scenario'){res.setHeader('content-type','application/json');res.end(JSON.stringify(await createScenario('browser')));}
  else if(req.method==='POST'&&req.url==='/drain'){res.setHeader('content-type','application/json');res.end(JSON.stringify(await drain()));}
  else if(req.method==='GET'&&req.url==='/messages'){res.setHeader('content-type','application/json');res.end(JSON.stringify(messages));}
  else{res.statusCode=404;res.end();}
 }catch(error){res.statusCode=500;res.end(error?.code??'SYNTHETIC_SCENARIO_FAILED');}});
 await new Promise(r=>control.listen(18181,'127.0.0.1',r));
 if(process.env.EVENTOR_ONGOING_REGISTRY_BROWSER==='1'){
  const browserEnv={...env,EVENTOR_ONGOING_REGISTRY_FIXTURE:JSON.stringify({org,email:managerEmail,colleagueEmail,password,baseUrl:base})};
  browserChild=spawn('bash',['scripts/dev/run-browser-smoke.sh','ongoing-registry-merge'],{env:browserEnv,stdio:'inherit'});
  const code=await new Promise((resolve,reject)=>{browserChild.once('error',reject);browserChild.once('exit',resolve);});assert.equal(code,0,'Ongoing Registry browser workflow failed');
 }
}finally{await cleanup();}
