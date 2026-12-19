import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createServer as tlsServer} from 'node:tls';
import {createServer as httpServer} from 'node:http';
import {spawn} from 'node:child_process';
import pg from 'pg';
import argon2 from 'argon2';
import {verifyClosedOverlapContention,verifyStatusRestoreDrift} from './closed-event-registry-overlap-contention.mjs';
import {verifyOperationalOverlapWorkflow} from './operational-event-registry-overlap-http-smoke.mjs';
import {processPendingGuestInvitationEmailDeliveries} from '../dist/src/notification-worker.js';
assert.equal(process.env.EVENTOR_CLOSED_OVERLAP_SYNTHETIC,'1','Disposable synthetic opt-in required');
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});await owner.connect();
assert.match((await owner.query('SELECT current_database() name')).rows[0].name,/^eventor_closed_overlap_[a-f0-9]+$/,'Never use the retained donor or preview');
const org=randomUUID(),actor=randomUUID(),user=randomUUID(),role=randomUUID(),eventRole=randomUUID(),cfg=randomUUID(),colleague=randomUUID(),colleagueUser=randomUUID();
const managerEmail=`ci-closed-overlap-manager-${user}@example.invalid`,colleagueEmail=`ci-closed-overlap-colleague-${colleagueUser}@example.invalid`;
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
 const cert=await readFile(process.env.EVENTOR_CLOSED_OVERLAP_CERT),key=await readFile(process.env.EVENTOR_CLOSED_OVERLAP_CERT_KEY);
 smtp=tlsServer({cert,key},socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});socket.setEncoding('utf8');socket.write('220 localhost Eventor synthetic capture\r\n');let buffer='',data=false,content='',to='';
  socket.on('data',chunk=>{buffer+=chunk;while(buffer.includes('\r\n')){const end=buffer.indexOf('\r\n'),line=buffer.slice(0,end);buffer=buffer.slice(end+2);
   if(data){if(line==='.'){const normalized=content.replace(/=\r\n/g,''),token=normalized.match(/#token(?:=3D|=)([A-Za-z0-9_-]{43})/)?.[1];assert.ok(token,'Synthetic SMTP message lacks a guest capability');messages.push({recipient:to,token});data=false;content='';if(to.startsWith('ci-closed-overlap-uncertain-'))socket.destroy();else socket.write('250 2.0.0 captured\r\n');}else content+=line+'\r\n';continue;}
   if(/^EHLO|^HELO/i.test(line))socket.write('250-localhost\r\n250 SIZE 65536\r\n');else if(/^MAIL FROM:/i.test(line))socket.write('250 OK\r\n');else if(/^RCPT TO:/i.test(line)){to=line.match(/<([^>]+)>/)?.[1]??'';socket.write('250 OK\r\n');}else if(/^DATA$/i.test(line)){data=true;socket.write('354 End with dot\r\n');}else if(/^QUIT$/i.test(line)){socket.end('221 Bye\r\n');}else socket.write('250 OK\r\n');
  }});
 });
 await new Promise(r=>smtp.listen(0,'127.0.0.1',r));
 const smtpPort=smtp.address().port,passwordHash=await argon2.hash(password,{type:argon2.argon2id});
 await owner.query('BEGIN');await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);
 await owner.query("INSERT INTO eogp.organizations(id,slug,name,operating_profile) VALUES($1,$2,'Synthetic closed-history Registry workspace','event_organizer')",[org,'ci-closed-overlap-'+org]);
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
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic closed-history Registry role',$4)",[id,org,code,kind]);
  await owner.query('INSERT INTO eogp.role_permissions SELECT $1,$2,c FROM unnest($3::text[]) c',[org,id,permissions]);
 }
 await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$2)",[org,actor,role]);
 const settings={host:'localhost',port:smtpPort,transportSecurity:'implicit_tls',authMode:'none',senderEmail:'ci-closed-overlap-sender@example.invalid',senderName:'Synthetic closed-history Registry',connectionTimeoutMs:5000};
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
 async function createScenario(label,order,includeOngoing=false,includeClosedHistory=true,matchingContact=false){
  const tag='CO-'+label+'-'+randomBytes(4).toString('hex');
  async function person(firstName){const made=await api(manager,`/organizations/${org}/persons`,'POST',{firstName,lastName:tag,displayName:`Synthetic ${firstName} ${tag}`});return api(manager,`/persons/${made.personId}`);}
  let source=await person('Source'),destination=await person('Destination');
  if(order&&((source.personId<destination.personId)!==(order==='asc')))[source,destination]=[destination,source];
  const related=await person('Related');
  const emails=[];
  for(const [n,p] of [source,destination].entries()){
   const email=`ci-closed-overlap-${matchingContact?0:n}-${tag.toLowerCase()}@example.invalid`;emails.push(email);
   const contact=await api(manager,`/persons/${p.personId}/contacts`,'POST',{kind:'email',value:email,consent:'permitted',primary:true});
   await api(manager,`/persons/${p.personId}/contacts/${contact.contactId}/verification`,'PATCH',{expectedRevision:contact.revision,method:'in_person'});
  }
  await api(manager,`/persons/${source.personId}/references`,'POST',{expectedRevision:source.revision,source:'CI_CLOSED',value:'SYNTHETIC-'+tag});
  const classification=await api(manager,`/organizations/${org}/persons/labels`,'POST',{label:'Synthetic closed VIP '+tag});
  const current=await api(manager,`/persons/${source.personId}`);
  await api(manager,`/persons/${source.personId}/labels`,'PATCH',{expectedRevision:current.revision,labelIds:[classification.labelId]});
  await api(manager,`/persons/${source.personId}/relationships`,'POST',{relatedPersonId:related.personId,kind:'colleague',directionality:'directed'});
  const events=[],tokens=[],guestBefore=[];
  for(const [index,status] of (includeClosedHistory?['completed','cancelled','archived']:[]).entries()){
   const startsAt=new Date(Date.now()+(index+7)*86400000).toISOString(),endsAt=new Date(Date.parse(startsAt)+7200000).toISOString();
   const event=await api(manager,`/organizations/${org}/events`,'POST',{eventCode:'CI-'+tag+'-'+index,title:'Synthetic closed '+status+' '+tag,startsAt,endsAt,timezoneName:'Europe/Sarajevo'});
   for(const [member,memberRole] of [[actor,eventRole]])await query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$5)",[org,member,memberRole,event.eventId,actor]);
   await api(manager,`/events/${event.eventId}/guest-registry/enable`,'POST',{});
   await api(manager,`/organizations/${org}/events/${event.eventId}/transition`,'POST',{action:'plan',expectedDetailsRevision:event.detailsRevision,expectedScheduleRevision:event.currentRevision});
   const sessionRow=await api(manager,`/organizations/${org}/events/${event.eventId}/sessions`,'POST',{code:'CI_SESSION',title:'Synthetic preserved attendance session',startsAt,endsAt});
   const rsvp=await api(manager,`/events/${event.eventId}/rsvp-settings`);
   const published=await api(manager,`/events/${event.eventId}/rsvp-settings`,'POST',{expectedTimezoneName:'Europe/Sarajevo',expectedRevisionId:rsvp.policy?.revisionId??null,allowedResponses:['accepted','declined','tentative'],responseDeadline:null,responseChangeAllowed:true});
   const schedule=(await query('SELECT eogp.current_event_schedule_revision_id($1,$2) id',[org,event.eventId]))[0].id;
   const participations=[];
   for(const [n,p] of [source,destination].entries()){
    const participation=await api(manager,`/events/${event.eventId}/participations`,'POST',{personId:p.personId,status:'eligible'});participations.push(participation);
    if(index===0){
     await api(manager,`/events/${event.eventId}/participations/${participation.participationId}/invitation`,'POST',{scheduleRevisionId:schedule,rsvpPolicyRevisionId:published.policy.revisionId,locale:'en',expiresAt:new Date(Date.now()+30*86400000).toISOString(),presentationSnapshot:{greeting:'Synthetic preserved original guest'}});
     await drain();const token=messages.filter(m=>m.recipient===emails[n]).at(-1)?.token;assert.ok(token);tokens.push(token);
     const guest=jar(),headers={'x-guest-invitation-token':token};
     const decision=await guest.request('/guest/invitation/me/rsvp','POST',{response:n===0?'accepted':'declined'},randomUUID(),headers);assert.ok([200,201].includes(decision.status),decision.text);
     const projection=await guest.request('/guest/invitation/me','GET',undefined,undefined,headers);assert.equal(projection.status,200,projection.text);guestBefore.push(projection.json.data);
    }
    // Synthetic historical facts, not an admission/scanning workflow claim.
    await query("INSERT INTO eogp.attendance_records(organization_id,event_id,session_id,participation_id,attendance_action,attendance_state,actor_membership_id,reason) VALUES($1,$2,$3,$4,'manual_arrival',$5,$6,'Synthetic preserved historical attendance')",[org,event.eventId,sessionRow.sessionId,participation.participationId,n===0?'present':'not_present',actor]);
   }
   await query('UPDATE eogp.events SET status=$3,details_revision=details_revision+1 WHERE organization_id=$1 AND id=$2',[org,event.eventId,status]);
   events.push({...event,status,participations});
  }
  if(includeOngoing){
   const event=await api(manager,`/organizations/${org}/events`,'POST',{eventCode:'CI-'+tag+'-LIVE',title:'Synthetic separate ongoing '+tag,startsAt:new Date(Date.now()+30*86400000).toISOString(),endsAt:new Date(Date.now()+30*86400000+7200000).toISOString(),timezoneName:'Europe/Sarajevo'});
   await query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$2)",[org,actor,eventRole,event.eventId]);
   await query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$5)",[org,colleague,colleagueRole,event.eventId,actor]);
   await api(manager,`/events/${event.eventId}/guest-registry/enable`,'POST',{});
   const participation=await api(manager,`/events/${event.eventId}/participations`,'POST',{personId:source.personId,status:'eligible'});
   events.push({...event,status:'draft',participations:[participation]});
  }
  const destinationContacts=await api(manager,`/persons/${destination.personId}/contacts`);
  const destinationContact=destinationContacts.contacts.find(c=>c.value===emails[1]);assert.ok(destinationContact);
  await api(manager,`/persons/${destination.personId}/contacts/${destinationContact.contactId}`,'PATCH',{expectedRevision:destinationContact.revision,consent:destinationContact.consent,primary:false});
  guestBefore.length=0;
  for(const token of tokens){const r=await jar().request('/guest/invitation/me','GET',undefined,undefined,{'x-guest-invitation-token':token});guestBefore.push({status:r.status,data:r.json?.data??null,code:r.json?.code??null});}
  return{tag,source,destination,related,sourceEmail:emails[0],events,tokens,guestBefore};
 }
 const affected=['event_participations','participation_status_history','invitations','invitation_revisions','invitation_links','invitation_deliveries','rsvp_responses','attendance_records','admission_credentials'];
 async function preserved(){const result={};for(const table of affected)result[table]=(await query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) data FROM eogp.${table} t WHERE organization_id=$1`,[org]))[0].data;return result;}
 async function review(s){return api(manager,`/persons/${s.source.personId}/closed-overlap-merge-preview`,'POST',{destinationPersonId:s.destination.personId});}
 function choice(r){return{destinationPersonId:r.destination.personId,sourceRevision:r.source.revision,destinationRevision:r.destination.revision,reviewId:r.reviewId,reason:'duplicate_profile',closedOverlapResolution:'preserve_both_closed_event_records',contactResolution:'move_to_destination',referenceResolution:'move_to_destination',labelResolution:'move_to_destination',relationshipResolution:'move_to_destination',...(r.ongoingEventCount>0?{ongoingResolution:'preserve_ongoing_event_records'}:{})};}
 if(process.env.EVENTOR_OPERATIONAL_OVERLAP_ONLY!=='1'){
 const scenario=await createScenario('http'),before=await preserved();
 const strict=await api(manager,`/persons/${scenario.source.personId}/ongoing-merge-preview`,'POST',{destinationPersonId:scenario.destination.personId});assert.equal(strict.blocker,'event_history_overlap');
 await query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='guest.manage'",[org,eventRole]);
 const compared=await review(scenario);assert.equal(compared.blocker,null);assert.equal(compared.closedOverlapEventCount,3);assert.equal(compared.ongoingEventCount,0);assert.equal(compared.contactCount,1);assert.equal(compared.referenceCount,1);assert.equal(compared.labelCount,1);assert.equal(compared.relationshipCount,1);
 const body=choice(compared),nonce=randomUUID(),path=`/persons/${scenario.source.personId}/closed-overlap-merge`;
 const missing={...body};delete missing.closedOverlapResolution;assert.equal((await manager.request(path,'POST',missing,randomUUID())).status,400);
 assert.equal((await eventStaff.request(`/persons/${scenario.source.personId}/closed-overlap-merge-preview`,'POST',{destinationPersonId:scenario.destination.personId})).status,403);
 const merged=await api(manager,path,'POST',body,nonce);assert.equal(merged.closedOverlapRecordsPreserved,true);assert.equal(merged.closedOverlapEventCount,3);assert.deepEqual(await preserved(),before);
 await query("INSERT INTO eogp.role_permissions VALUES($1,$2,'guest.manage')",[org,eventRole]);
 const future=await api(manager,`/organizations/${org}/events`,'POST',{eventCode:'CI-'+scenario.tag+'-FUTURE',title:'Synthetic future use after closed merge',startsAt:new Date(Date.now()+40*86400000).toISOString(),endsAt:new Date(Date.now()+40*86400000+7200000).toISOString(),timezoneName:'Europe/Sarajevo'});
 await query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$2)",[org,actor,eventRole,future.eventId]);
 await api(manager,`/events/${future.eventId}/guest-registry/enable`,'POST',{});
 const available=await api(manager,`/persons/${scenario.destination.personId}/linkable-events`);assert.ok(available.some(e=>e.eventId===future.eventId));assert.ok(scenario.events.every(e=>!available.some(candidate=>candidate.eventId===e.eventId)));
 const futureLink=await api(manager,`/events/${future.eventId}/participations`,'POST',{personId:scenario.destination.personId,status:'eligible'});
 const laterEventFacts=await preserved();

 for(const e of scenario.events){const roster=await api(manager,`/events/${e.eventId}/participations?offset=0`);assert.equal(roster.people.length,2);for(const p of e.participations)assert.ok(roster.people.some(row=>row.participationId===p.participationId));}
 for(const [n,token] of scenario.tokens.entries()){const response=await jar().request('/guest/invitation/me','GET',undefined,undefined,{'x-guest-invitation-token':token});assert.deepEqual({status:response.status,data:response.json?.data??null,code:response.json?.code??null},scenario.guestBefore[n]);}
 const history=await api(manager,`/organizations/${org}/persons/merges?offset=0`);assert.equal(history.merges.find(m=>m.mergeId===merged.mergeId).closedOverlapEventCount,3);
 // Later ordinary contact edits require the existing explicit current-record
 // correction; historical event facts must still remain untouched.
 const transferred=(await api(manager,`/persons/${scenario.destination.personId}/contacts`)).contacts.find(c=>c.value===scenario.sourceEmail);assert.ok(transferred);
 await api(manager,`/persons/${scenario.destination.personId}/contacts/${transferred.contactId}`,'PATCH',{expectedRevision:transferred.revision,consent:'restricted',primary:transferred.primary});
 const restorePath=`/organizations/${org}/persons/merges/${merged.mergeId}`;
 assert.equal((await manager.request(restorePath+'/restore','POST',{},randomUUID())).status,409);
 const correction=await api(manager,restorePath+'/restore-preview','POST',{});assert.ok(correction.contacts.some(c=>c.contactId===transferred.contactId&&c.changed));
 const restored=await api(manager,restorePath+'/restore-reviewed','POST',{reviewId:correction.reviewId,returnContactIds:correction.contacts.map(c=>c.contactId),returnReferenceIds:correction.references.filter(r=>!r.missing).map(r=>r.referenceId),keepRemovedReferences:false,resolution:'return_selected_current_records'});
 assert.equal(restored.mergeId,merged.mergeId);assert.deepEqual(await preserved(),laterEventFacts);
 const returned=(await api(manager,`/persons/${scenario.source.personId}/contacts`)).contacts.find(c=>c.contactId===transferred.contactId);assert.equal(returned.consent,'restricted');assert.equal(returned.verified,true);
 await query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_id=$2 AND operation_id='guest.registry.closed_overlap_merge' AND idempotency_key=$3",[org,actor,nonce]);
 assert.deepEqual(await api(manager,path,'POST',body,nonce),merged);assert.equal((await api(manager,`/persons/${scenario.source.personId}`)).status,'active');assert.deepEqual(await preserved(),laterEventFacts);
 assert.ok((await api(manager,`/events/${future.eventId}/participations?offset=0`)).people.some(p=>p.participationId===futureLink.participationId));
 assert.equal((await query('SELECT person_id FROM eogp.event_participations WHERE organization_id=$1 AND id=$2',[org,futureLink.participationId]))[0].person_id,scenario.destination.personId);
 const freshReview=await review(scenario);await query("UPDATE eogp.events SET status='active',details_revision=details_revision+1 WHERE organization_id=$1 AND id=$2",[org,scenario.events[0].eventId]);
 assert.equal((await manager.request(path,'POST',choice(freshReview),randomUUID())).status,412);
 const blocked=await review(scenario);assert.equal(blocked.blocker,'event_history_overlap');assert.deepEqual(blocked.closedOverlapEvents,[]);
 await query("UPDATE eogp.events SET status='completed',details_revision=details_revision+1 WHERE organization_id=$1 AND id=$2",[org,scenario.events[0].eventId]);
 console.log('PASS real HTTP closed-overlap three terminal states, all four transfers, distinct original invitations/RSVP/attendance, unchanged historical rosters/public capabilities, explicit current-record restoration preserving later contact consent and cache-deleted exact recovery without remerge; ongoing overlap and stale review refused');
 const changed=await createScenario('current-correction'),changedBefore=await preserved(),changedReview=await review(changed);
 const changedMerge=await api(manager,`/persons/${changed.source.personId}/closed-overlap-merge`,'POST',choice(changedReview));
 const keptProfile=await api(manager,`/persons/${changed.destination.personId}`);
 await api(manager,`/persons/${changed.destination.personId}/labels`,'PATCH',{expectedRevision:keptProfile.revision,labelIds:[]});
 const currentLinks=await api(manager,`/persons/${changed.destination.personId}/relationships`),ended=currentLinks.relationships.find(r=>r.endedAt===null);assert.ok(ended);
 await api(manager,`/persons/${changed.destination.personId}/relationships/${ended.relationshipId}/end`,'POST',{});
 const endedBefore=(await query('SELECT to_jsonb(r) data FROM eogp.person_relationships r WHERE organization_id=$1 AND id=$2',[org,ended.relationshipId]))[0].data;
 const currentPath=`/organizations/${org}/persons/merges/${changedMerge.mergeId}`,currentReview=await api(manager,currentPath+'/restore-relationships-preview','POST',{});
 assert.equal(currentReview.endedRelationshipCount,1);assert.equal(currentReview.missingLabelCount,1);
 const currentChoice={reviewId:currentReview.reviewId,returnContactIds:currentReview.contacts.map(c=>c.contactId),returnReferenceIds:currentReview.references.filter(r=>!r.missing).map(r=>r.referenceId),keepRemovedReferences:false,returnLabelIds:[],keepRemovedLabels:true,returnRelationshipIds:[],preserveEndedOrMissingRelationships:true},currentKey=randomUUID();
 const corrected=await api(manager,currentPath+'/restore-current-relationships','POST',currentChoice,currentKey);
 assert.ok(corrected.relationshipRestoration.endedRelationshipIds.includes(ended.relationshipId));assert.equal(corrected.labelRestoration.removedLabelIds.length,1);
 assert.deepEqual((await query('SELECT to_jsonb(r) data FROM eogp.person_relationships r WHERE organization_id=$1 AND id=$2',[org,ended.relationshipId]))[0].data,endedBefore);
 assert.equal((await api(manager,`/persons/${changed.source.personId}/labels`)).assignedLabelIds.length,0);assert.deepEqual(await preserved(),changedBefore);
 assert.deepEqual(await api(manager,currentPath+'/restore-current-relationships','POST',currentChoice,currentKey),corrected);
 const correctedHistory=await api(manager,`/organizations/${org}/persons/merges?offset=0`);assert.ok(correctedHistory.merges.find(m=>m.mergeId===changedMerge.mergeId).relationshipRestoration.endedRelationshipIds.includes(ended.relationshipId));
 await query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='guest.registry.relationships.manage'",[org,role]);
 try{assert.equal((await manager.request(currentPath+'/restore-current-relationships','POST',currentChoice,currentKey)).status,403);}finally{await query("INSERT INTO eogp.role_permissions VALUES($1,$2,'guest.registry.relationships.manage')",[org,role]);}
 console.log('PASS new closed-overlap record current-state restoration preserves removed labels and ended relationships, exact correction recovery/history and independent current relationship authority');
 const mixed=await createScenario('mixed',undefined,true),live=mixed.events.at(-1),liveGuest=live.participations[0];
 const readerRole=randomUUID();await query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,'CI-CLOSED-LIVE-READER','Synthetic ongoing read without management','event')",[readerRole,org]);
 await query("INSERT INTO eogp.role_permissions VALUES($1,$2,'guest.read')",[org,readerRole]);
 await query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$2)",[org,actor,readerRole,live.eventId]);
 await query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND scope_event_id=$4',[org,actor,eventRole,live.eventId]);
 try{assert.equal((await manager.request(`/persons/${mixed.source.personId}/closed-overlap-merge-preview`,'POST',{destinationPersonId:mixed.destination.personId})).status,403);}finally{await query('UPDATE eogp.user_role_grants SET revoked_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND scope_event_id=$4',[org,actor,eventRole,live.eventId]);}
 const mixedReview=await review(mixed);assert.equal(mixedReview.ongoingEventCount,1);assert.equal(mixedReview.closedOverlapEventCount,3);
 const mixedBody=choice(mixedReview),mixedPath=`/persons/${mixed.source.personId}/closed-overlap-merge`,noLiveAck={...mixedBody};delete noLiveAck.ongoingResolution;
 assert.equal((await manager.request(mixedPath,'POST',noLiveAck,randomUUID())).status,422);
 const mixedMerge=await api(manager,mixedPath,'POST',mixedBody);assert.equal(mixedMerge.ongoingReferencesPreserved,true);
 assert.equal((await eventStaff.request(`/persons/${mixed.destination.personId}`)).status,403);
 const updated=await api(eventStaff,`/events/${live.eventId}/participations/${liveGuest.participationId}`,'PATCH',{expectedRevision:1,status:'waitlisted'});assert.equal(updated.participationId,liveGuest.participationId);
 const liveBefore=await api(manager,`/events/${live.eventId}/participations?offset=0`);
 await api(manager,`/organizations/${org}/persons/merges/${mixedMerge.mergeId}/restore`,'POST',{});
 const liveAfter=await api(manager,`/events/${live.eventId}/participations?offset=0`);assert.deepEqual(liveAfter.people,liveBefore.people);assert.equal(liveAfter.people[0].status,'waitlisted');
 const driftReview=await review(mixed),driftMerge=await api(manager,mixedPath,'POST',choice(driftReview));
 await verifyStatusRestoreDrift({owner,query,manager,eventStaff,api,org,mixed,merged:driftMerge,live,liveGuest,revision:updated.revision});
 console.log('PASS actual mixed-history independent ongoing guest.manage and separate acknowledgement, current-identity status edit on the original preserved participation and restoration retaining the later operation');
 await verifyClosedOverlapContention({owner,query,manager,api,createScenario,review,choice,org,actor,user,role});
 }
 const operational=await verifyOperationalOverlapWorkflow({api,manager,eventStaff,query,createScenario,choice,org,actor,eventRole,messages,drain,jar,preserved,owner,user,role,colleague,colleagueRole});
 control=httpServer(async(req,res)=>{try{
  if(req.method==='POST'&&req.url==='/scenario'){res.setHeader('content-type','application/json');res.end(JSON.stringify(await createScenario('browser')));}
  else if(req.method==='POST'&&req.url==='/operational-scenario'){res.setHeader('content-type','application/json');res.end(JSON.stringify(await operational.createOperationalScenario('browser')));}
  else if(req.method==='POST'&&req.url==='/operational-matching-scenario'){res.setHeader('content-type','application/json');res.end(JSON.stringify(await operational.createOperationalScenario('browser-matching',undefined,false,true,true)));}
  else if(req.method==='POST'&&req.url==='/operational-pure-scenario'){res.setHeader('content-type','application/json');res.end(JSON.stringify(await operational.createOperationalScenario('browser-pure',undefined,false,false)));}
  else if(req.method==='POST'&&req.url==='/operational-ready-scenario'){res.setHeader('content-type','application/json');res.end(JSON.stringify(await operational.readyScenario('browser-ready','asc')));}
  else{res.statusCode=404;res.end();}
 }catch(error){res.statusCode=500;res.end(error?.message??'SYNTHETIC_SCENARIO_FAILED');}});
 await new Promise(r=>control.listen(18181,'127.0.0.1',r));
 if(process.env.EVENTOR_CLOSED_OVERLAP_BROWSER==='1'){
  const browserEnv={...env,EVENTOR_CLOSED_OVERLAP_FIXTURE:JSON.stringify({org,email:managerEmail,colleagueEmail,password,baseUrl:base})};
  const journeys=process.env.EVENTOR_OPERATIONAL_OVERLAP_ONLY==='1'?['operational-event-registry-overlap']:['closed-event-registry-overlap','operational-event-registry-overlap'];
  for(const journey of journeys){
   browserChild=spawn('bash',['scripts/dev/run-browser-smoke.sh',journey],{env:browserEnv,stdio:'inherit'});
   const code=await new Promise((resolve,reject)=>{browserChild.once('error',reject);browserChild.once('exit',resolve);});assert.equal(code,0,`${journey} browser workflow failed`);
  }
 }
}finally{await cleanup();}
