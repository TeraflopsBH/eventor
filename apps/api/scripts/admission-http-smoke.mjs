import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
import {PostgresStaffSessionAuth,STAFF_SESSION_COOKIE,STAFF_CSRF_COOKIE} from '../dist/src/session-auth.js';
import {admissionFixture} from './admission-fixture.mjs';
import {verifyAdmissionBrowsers} from './admission-browser-runner.mjs';
import {verifyAdmissionFinalRollback} from './admission-final-smoke.mjs';

export async function verifyAdmissionHttp(owner,env){
 const f=await admissionFixture(owner,{live:true}),{org,eventId,sessionId,members,startsAt,endsAt,password}=f;
 const runtime=new pg.Pool({connectionString:env.RUNTIME_URL}),authPool=new pg.Pool({connectionString:env.AUTH_URL});
 const origin='http://localhost:4173',auth=new PostgresStaffSessionAuth(authPool,{allowedOrigins:[origin],fingerprintKey:randomBytes(32)});
 const app=buildApi({pool:runtime,authenticateStaff:r=>auth.authenticateStaff(r),verifyMutationOrigin:(r,p)=>auth.verifyMutationOrigin(r,p),verifyLoginOrigin:r=>auth.verifyLoginOrigin(r),createStaffSession:(r,b)=>auth.createStaffSession(r,b),getCurrentPrincipal:p=>auth.getCurrentPrincipal(p),revokeStaffSession:p=>auth.revokeStaffSession(p),updateUserLocale:(p,l)=>auth.updateUserLocale(p,l),switchStaffOrganization:(r,p,o)=>auth.switchStaffOrganization(r,p,o),privateFieldEncryptionKey:randomBytes(32)});
 try{
  const base=await app.listen({host:'127.0.0.1',port:0}),root=`/organizations/${org}/events/${eventId}/sessions/${sessionId}/admission`;
  async function login(email){const r=await fetch(base+'/auth/session',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);
   const cookies=r.headers.getSetCookie().map(v=>v.split(';')[0]);
   const cookie=cookies.join('; '),csrf=cookies.find(c=>c.startsWith(STAFF_CSRF_COOKIE+'='))?.split('=')[1];assert.ok(csrf);assert.ok(cookie.includes(STAFF_SESSION_COOKIE));
   return{cookie,csrf,device:''};}
  const supervisor=await login(members.supervisor.email),issuer=await login(members.issuer.email),gate=await login(members.gate.email);
  async function request(actor,path,method='GET',body,key=randomUUID(),csrf=true){
   const response=await fetch(base+path,{method,headers:{Origin:origin,Cookie:actor.cookie+(actor.device?'; '+actor.device:''),...(csrf?{'X-CSRF-Token':actor.csrf}:{}),...(method==='POST'?{'Content-Type':'application/json','Idempotency-Key':key}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
   return{status:response.status,body:await response.json(),cookies:response.headers.getSetCookie(),cache:response.headers.get('Cache-Control'),retryAfter:response.headers.get('Retry-After')};
  }
  const command=(actor,action,details,id=randomUUID(),key=randomUUID(),csrf=true)=>request(actor,root+'/'+action,'POST',{commandId:id,details},key,csrf);
  let r=await request(supervisor,root);assert.equal(r.status,200);assert.equal(r.body.data.supervisor,true);assert.equal(r.body.data.guests.length,0);
  assert.ok(r.body.data.members.some(m=>m.membershipId===members.gate.member));assert.ok(!JSON.stringify(r.body).includes('@example.invalid'));
  const expiry=new Date(Date.now()+25*60_000).toISOString();
  r=await command(supervisor,'purpose.assign',{membershipId:members.gate.member,purpose:'gate_operator',actions:['validate','arrive'],expiresAt:expiry});assert.equal(r.status,200);const gatePurpose=r.body.data.purposeId;
  r=await command(supervisor,'purpose.assign',{membershipId:members.issuer.member,purpose:'pass_issuer',actions:['issue','revoke','replace'],expiresAt:expiry});assert.equal(r.status,200);const issuerPurpose=r.body.data.purposeId;
  r=await command(supervisor,'station.configure',{stationId:null,expectedRevision:0,name:'Synthetic HTTP gate',opensAt:startsAt,closesAt:endsAt,operatorPurposeIds:[gatePurpose],acknowledgedLeaseIds:[],validationLimitPerMinute:120,reason:'Synthetic reviewed gate configuration',enabled:true,confirmed:true});assert.equal(r.status,200);const station=r.body.data;
  r=await command(supervisor,'device.enroll',{stationId:station.stationId,expectedRevision:1,label:'Synthetic HTTP scanner',expiresAt:endsAt,confirmed:true});assert.equal(r.status,200);const device=r.body.data;
  const deviceCookie=r.cookies.find(c=>c.startsWith('__Host-eventor_gate_device='));assert.ok(deviceCookie);assert.match(deviceCookie,/HttpOnly/);assert.match(deviceCookie,/Secure/);assert.match(deviceCookie,/SameSite=Strict/);gate.device=deviceCookie.split(';')[0];
  const leaseDetails={stationId:station.stationId,deviceId:device.deviceId,purposeId:gatePurpose,expectedPreviousLeaseId:null,durationSeconds:900};
  r=await command(gate,'lease.open',leaseDetails);assert.equal(r.status,200);let lease=r.body.data;
  const person=randomUUID(),participation=randomUUID();await owner.query('BEGIN');try{
   await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,members.supervisor.member]);
   await owner.query("INSERT INTO eogp.persons(id,organization_id,first_name,last_name,display_name,created_by_membership_id) VALUES($1,$2,'Synthetic','HTTP guest','Synthetic HTTP guest',$3)",[person,org,members.supervisor.member]);
   await owner.query("INSERT INTO eogp.event_participations(id,organization_id,event_id,person_id,status,added_by_membership_id,person_identity_snapshot) VALUES($1,$2,$3,$4,'eligible',$5,$6::jsonb)",[participation,org,eventId,person,members.supervisor.member,JSON.stringify({firstName:'Synthetic',lastName:'HTTP guest',displayName:'Synthetic HTTP guest'})]);await owner.query('COMMIT');
  }catch(error){await owner.query('ROLLBACK');throw error;}
  r=await request(gate,root);assert.equal(r.status,200);assert.equal(r.body.data.guests.length,0);assert.equal(r.body.data.members.length,0);assert.equal(r.body.data.purposes.length,0);
  r=await request(issuer,root+'/gate');assert.equal(r.status,200);assert.equal(r.body.data.guests.length,0);assert.equal(r.body.data.members.length,0);assert.equal(r.body.data.supervisor,false);
  r=await request(issuer,root);assert.equal(r.status,200);assert.equal(r.body.data.guests[0].participationId,participation);
  const issue={purposeId:issuerPurpose,participationId:participation,expectedCredentialId:null,validFrom:startsAt,expiresAt:endsAt,reason:'Synthetic explicit HTTP issue',confirmed:true};
  const issueId=randomUUID(),issueKey=randomUUID();r=await command(issuer,'pass.issue',issue,issueId,issueKey);assert.equal(r.status,200);assert.match(r.cache,/no-store/);assert.equal(typeof r.body.oneShotCredential,'string');
  const raw=r.body.oneShotCredential,receipt=r.body.data;
  r=await command(issuer,'pass.issue',issue,issueId,issueKey);assert.equal(r.status,200);assert.equal(r.body.oneShotCredential,null);assert.equal(r.body.oneShotUnavailable,true);assert.deepEqual(r.body.data,receipt);
  r=await command(issuer,'pass.issue',{...issue,reason:'Changed intent under original key'},issueId,issueKey);assert.equal(r.status,409);
  r=await command(gate,'pass.issue',{...issue,purposeId:gatePurpose});assert.equal(r.status,403);
  r=await command(issuer,'pass.issue',{...issue,actorMembershipId:members.supervisor.member});assert.equal(r.status,400);
  r=await command(gate,'lease.open',leaseDetails,randomUUID(),randomUUID(),false);assert.equal(r.status,403);
  // The budget is explicit reviewed configuration, never an assumed default.
  // Changing it invalidates old leases and requires an explicit current renewal.
  const configureBudget=async(expectedRevision,budget)=>command(supervisor,'station.configure',{stationId:station.stationId,expectedRevision,name:'Synthetic HTTP gate',opensAt:startsAt,closesAt:endsAt,operatorPurposeIds:[gatePurpose],acknowledgedLeaseIds:[lease.leaseId],validationLimitPerMinute:budget,reason:'Synthetic explicit per-device/operator scan budget',enabled:true,confirmed:true});
  r=await configureBudget(1,2);assert.equal(r.status,200);
  r=await command(gate,'lease.open',{...leaseDetails,expectedPreviousLeaseId:lease.leaseId});assert.equal(r.status,200);lease=r.body.data;
  for(let i=0;i<2;i++){r=await request(gate,root+'/validate','POST',{requestId:randomUUID(),leaseId:lease.leaseId,credential:'non-live malformed scan '+i});assert.equal(r.status,200);assert.equal(r.body.data.outcome,'invalid');}
  r=await request(gate,root+'/validate','POST',{requestId:randomUUID(),leaseId:lease.leaseId,credential:raw});assert.equal(r.status,429);assert.equal(r.retryAfter,'60');
  assert.equal((await owner.query('SELECT count(*)::integer count FROM eogp.attendance_records WHERE organization_id=$1',[org])).rows[0].count,0);
  r=await configureBudget(2,120);assert.equal(r.status,200);
  r=await command(gate,'lease.open',{...leaseDetails,expectedPreviousLeaseId:lease.leaseId});assert.equal(r.status,200);lease=r.body.data;
  console.log('PASS explicit reviewed quota shared across leases; excess validation is429 with Retry-After and never attendance');
  r=await request(gate,root+'/validate','POST',{requestId:randomUUID(),leaseId:lease.leaseId,credential:raw});assert.equal(r.status,200);assert.equal(r.body.data.outcome,'ready');let review=r.body.data;
  assert.equal((await owner.query('SELECT count(*)::integer count FROM eogp.attendance_records WHERE organization_id=$1',[org])).rows[0].count,0);
  if(env.EVENTOR_ADMISSION_FINAL_PROBES==='1'){
   lease=await verifyAdmissionFinalRollback(owner,env,{f,actors:{supervisor,issuer,gate},request,command,root,raw,issuerPurpose,leaseDetails});
   const refreshed=await request(gate,root+'/validate','POST',{requestId:randomUUID(),leaseId:lease.leaseId,credential:raw});assert.equal(refreshed.status,200);review=refreshed.body.data;
  }
  const arriveId=randomUUID(),arriveKey=randomUUID(),arrive={leaseId:lease.leaseId,reviewId:review.reviewId,confirmed:true};
  r=await command(gate,'gate.arrive',arrive,arriveId,arriveKey);assert.equal(r.status,200);assert.equal(r.body.data.disposition,'accepted');const arrival=r.body.data;
  r=await command(gate,'gate.arrive',arrive,arriveId,arriveKey);assert.equal(r.status,200);assert.deepEqual(r.body.data,arrival);
  await owner.query("UPDATE eogp.event_capability_overrides SET enabled=false,changed_at=clock_timestamp() WHERE organization_id=$1 AND event_id=$2 AND capability_code='checkin'",[org,eventId]);
  r=await command(gate,'gate.arrive',arrive,arriveId,arriveKey);assert.equal(r.status,409);
  await owner.query("UPDATE eogp.event_capability_overrides SET enabled=true,changed_at=clock_timestamp() WHERE organization_id=$1 AND event_id=$2 AND capability_code='checkin'",[org,eventId]);
  r=await request(gate,root+'/validate','POST',{requestId:randomUUID(),leaseId:lease.leaseId,credential:raw});assert.equal(r.status,403);
  r=await command(gate,'gate.arrive',arrive,arriveId,arriveKey);assert.equal(r.status,403);
  r=await request(gate,root+'/gate');assert.equal(r.status,200);const changedDevice=r.body.data.devices.find(d=>d.thisDevice);assert.equal(changedDevice.ownLease,null);
  r=await command(gate,'lease.open',{...leaseDetails,expectedPreviousLeaseId:changedDevice.previousLeaseId});assert.equal(r.status,200);lease=r.body.data;
  assert.equal((await owner.query('SELECT count(*)::integer count FROM eogp.attendance_records WHERE organization_id=$1',[org])).rows[0].count,1);
  console.log('PASS required capability disable/re-enable requires explicit lease renewal; stale cached acceptance is denied and original arrival remains');
  r=await request(gate,root+'/validate','POST',{requestId:randomUUID(),leaseId:lease.leaseId,credential:raw});assert.equal(r.status,200);assert.equal(r.body.data.outcome,'duplicate');
  for(const table of ['idempotency_records','event_admission_commands','audit_events','outbox_events']){
   const serialized=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]')::text body FROM eogp.${table} t WHERE organization_id=$1`,[org])).rows[0].body;
   assert.ok(!serialized.includes(raw),'Raw pass appeared in durable command metadata');assert.ok(!serialized.includes(gate.device.split('=')[1]),'Raw device credential appeared in durable command metadata');
  }
  r=await command(issuer,'pass.replace',{...issue,expectedCredentialId:receipt.credentialId,reason:'Synthetic controlled recovery'});assert.equal(r.status,200);assert.equal(typeof r.body.oneShotCredential,'string');const replacement=r.body;
  r=await request(gate,root+'/validate','POST',{requestId:randomUUID(),leaseId:lease.leaseId,credential:raw});assert.equal(r.status,200);assert.equal(r.body.data.outcome,'invalid');
  r=await command(issuer,'pass.revoke',{purposeId:issuerPurpose,participationId:participation,expectedCredentialId:replacement.data.credentialId,reason:'Synthetic HTTP revoke',confirmed:true});assert.equal(r.status,200);
  r=await command(supervisor,'device.revoke',{deviceId:device.deviceId,reason:'Synthetic HTTP device loss',confirmed:true});assert.equal(r.status,200);
  r=await request(gate,root+'/validate','POST',{requestId:randomUUID(),leaseId:lease.leaseId,credential:replacement.oneShotCredential});assert.equal(r.status,403);
  assert.equal((await owner.query('SELECT count(*)::integer count FROM eogp.attendance_records WHERE organization_id=$1',[org])).rows[0].count,1);
  if(env.EVENTOR_ADMISSION_BROWSERS==='1')await verifyAdmissionBrowsers(base,owner,env);
  console.log('PASS real HTTP/auth/CSRF/runtime: complete station/device/lease/issuer/gate journey, narrow gate projection, raw one-shot non-retention, exact recovery and revocation');
 }finally{await app.close();await runtime.end();await authPool.end();}
}
