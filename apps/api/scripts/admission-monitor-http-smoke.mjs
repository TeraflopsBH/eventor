import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
import {PostgresStaffSessionAuth,STAFF_SESSION_COOKIE,STAFF_CSRF_COOKIE} from '../dist/src/session-auth.js';
import {monitorFixture} from './admission-monitor-fixture.mjs';
import {verifyAdmissionMonitorBrowsers} from './admission-monitor-browser-runner.mjs';
export async function verifyAdmissionMonitorHttp(owner,env,{browser=false}={}){
 const f=await monitorFixture(owner),{org,eventId,sessionId,members,password}=f;
 const pool=new pg.Pool({connectionString:env.RUNTIME_URL}),authPool=new pg.Pool({connectionString:env.AUTH_URL}),origin='http://localhost:4173';
 const auth=new PostgresStaffSessionAuth(authPool,{allowedOrigins:[origin],fingerprintKey:randomBytes(32)});
 const dependencies={pool,authenticateStaff:r=>auth.authenticateStaff(r),verifyMutationOrigin:(r,p)=>auth.verifyMutationOrigin(r,p),verifyLoginOrigin:r=>auth.verifyLoginOrigin(r),createStaffSession:(r,b)=>auth.createStaffSession(r,b),getCurrentPrincipal:p=>auth.getCurrentPrincipal(p),revokeStaffSession:p=>auth.revokeStaffSession(p),updateUserLocale:(p,l)=>auth.updateUserLocale(p,l),switchStaffOrganization:(r,p,o)=>auth.switchStaffOrganization(r,p,o),privateFieldEncryptionKey:randomBytes(32)};
 const app=buildApi(dependencies);
 let stream,renewalPromise;
 try{
  const base=await app.listen({host:'127.0.0.1',port:0}),root=`/organizations/${org}/events/${eventId}/sessions/${sessionId}/admission`,monitor=root+'/monitor';
  async function login(member){const r=await fetch(base+'/auth/session',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email:member.email,password})});assert.equal(r.status,200);const cookies=r.headers.getSetCookie().map(v=>v.split(';')[0]);return{cookie:cookies.join('; '),csrf:cookies.find(c=>c.startsWith(STAFF_CSRF_COOKIE+'='))?.split('=')[1],device:''};}
  async function request(a,path,method='GET',body){const r=await fetch(base+path,{method,headers:{Origin:origin,Cookie:a.cookie+(a.device?'; '+a.device:''),...(body?{'Content-Type':'application/json','Idempotency-Key':randomUUID(),'X-CSRF-Token':a.csrf}:{})},...(body?{body:JSON.stringify(body)}:{})});return{status:r.status,body:await r.json(),cookies:r.headers.getSetCookie(),cache:r.headers.get('cache-control')};}
  const command=(a,action,details)=>request(a,root+'/'+action,'POST',{commandId:randomUUID(),details});
  const manager=await login(members.supervisor),gate=await login(members.gate),issuer=await login(members.issuer);
  for(const a of [gate,issuer])for(const suffix of ['', '/stream?cursor=0']){const r=await request(a,monitor+suffix);assert.equal(r.status,403);assert.equal(r.body.status,403);}
  assert.equal((await request(manager,monitor+'?actorMembershipId='+members.gate.member)).status,400);
  assert.equal((await request(manager,monitor+'/stream?cursor=9223372036854775808')).status,400);
  assert.equal((await request(manager,monitor+'/stream?cursor=-1')).status,400);
  const expiry=new Date(Date.now()+20*60_000).toISOString();
  let r=await command(manager,'purpose.assign',{membershipId:members.gate.member,purpose:'gate_operator',actions:['validate','arrive'],expiresAt:expiry});assert.equal(r.status,200);const purpose=r.body.data.purposeId;
  r=await command(manager,'purpose.assign',{membershipId:members.issuer.member,purpose:'pass_issuer',actions:['issue','revoke','replace'],expiresAt:expiry});assert.equal(r.status,200);const issuerPurpose=r.body.data.purposeId;
  r=await command(manager,'station.configure',{stationId:null,expectedRevision:0,name:'Synthetic monitored gate',opensAt:f.startsAt,closesAt:f.endsAt,operatorPurposeIds:[purpose],acknowledgedLeaseIds:[],validationLimitPerMinute:120,reason:'Synthetic reviewed monitor scenario',enabled:true,confirmed:true});assert.equal(r.status,200);const station=r.body.data;
  r=await command(manager,'device.enroll',{stationId:station.stationId,expectedRevision:1,label:'Synthetic monitored device',expiresAt:f.endsAt,confirmed:true});assert.equal(r.status,200);const device=r.body.data;gate.device=r.cookies.find(c=>c.startsWith('__Host-eventor_gate_device='))?.split(';')[0];assert.ok(gate.device);
  r=await command(gate,'lease.open',{stationId:station.stationId,deviceId:device.deviceId,purposeId:purpose,expectedPreviousLeaseId:null,durationSeconds:900});assert.equal(r.status,200);const lease=r.body.data;
  r=await command(issuer,'pass.issue',{purposeId:issuerPurpose,participationId:f.guests[0].participationId,expectedCredentialId:null,validFrom:f.startsAt,expiresAt:f.endsAt,reason:'Synthetic monitor issue',confirmed:true});assert.equal(r.status,200);const raw=r.body.oneShotCredential;
  r=await request(manager,monitor);assert.equal(r.status,200);assert.match(r.cache,/no-store/);assert.equal(r.body.data.counts.eligible,2);assert.equal(r.body.data.counts.everArrived,0);assert.equal(r.body.data.stations[0].recordedDevices,1);assert.equal(r.body.data.stations[0].recordedLeaseWindows,1);
  for(const value of [raw,...f.guests.flatMap(g=>[g.name,g.participationId]),members.gate.email])assert.ok(!JSON.stringify(r.body).includes(value));
  async function open(cursor,serverBase=base){const controller=new AbortController(),response=await fetch(serverBase+monitor+'/stream?cursor='+encodeURIComponent(cursor),{headers:{Origin:origin,Cookie:manager.cookie},signal:controller.signal});assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/text\/event-stream/);assert.match(response.headers.get('cache-control'),/no-store/);const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';return{controller,reader,async next(type,timeout=8000){const deadline=Date.now()+timeout;while(Date.now()<deadline){const match=buffer.match(/^event: ([^\n]+)\ndata: ([^\n]*)\n\n/);if(match){buffer=buffer.slice(match[0].length);assert.ok(match[0].length<1024);for(const v of [raw,f.guests[0].name,members.gate.email])assert.ok(!match[0].includes(v));if(match[1]===type)return JSON.parse(match[2]);continue;}const v=await Promise.race([reader.read(),new Promise((_,reject)=>{const t=setTimeout(()=>reject(Error('Monitor stream frame timeout')),Math.max(1,deadline-Date.now()));t.unref();})]);if(v.done)throw Error('Monitor stream ended before '+type);buffer+=decoder.decode(v.value,{stream:true});}throw Error('Monitor event timeout');},async close(){controller.abort();await reader.cancel().catch(()=>{});}};}
  stream=await open(r.body.data.cursor);await stream.next('ready');
  const second=await open(r.body.data.cursor);try{await second.next('ready');const excess=await request(manager,monitor+'/stream?cursor='+r.body.data.cursor);assert.equal(excess.status,429);assert.match(excess.cache,/no-store/);}finally{await second.close();}
  r=await request(gate,root+'/validate','POST',{requestId:randomUUID(),leaseId:lease.leaseId,credential:raw});assert.equal(r.status,200);assert.equal(r.body.data.outcome,'ready');
  assert.equal((await request(manager,monitor)).body.data.counts.everArrived,0,'Validation changed arrival metrics');
  r=await command(gate,'gate.arrive',{leaseId:lease.leaseId,reviewId:r.body.data.reviewId,confirmed:true});assert.equal(r.status,200);assert.equal(r.body.data.disposition,'accepted');
  const peer=buildApi(dependencies);let peerStream,peerClosed=false;
  try{const peerBase=await peer.listen({host:'127.0.0.1',port:0});const peerResponse=await fetch(peerBase+monitor,{headers:{Origin:origin,Cookie:manager.cookie}});assert.equal(peerResponse.status,200);const peerSnapshot=(await peerResponse.json()).data;assert.equal(peerSnapshot.counts.everArrived,1);
   peerStream=await open(peerSnapshot.cursor,peerBase);await peerStream.next('ready');
   await Promise.race([peer.close(),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('API close did not stop its active monitor stream')),5000);timer.unref();})]);
   peerClosed=true;
  }finally{if(peerStream)await peerStream.close();if(!peerClosed)await peer.close();}
  const event=await stream.next('invalidate');assert.match(event.cursor,/^\d+$/);r=await request(manager,monitor);assert.equal(r.body.data.counts.everArrived,1);
  r=await request(gate,root+'/validate','POST',{requestId:randomUUID(),leaseId:lease.leaseId,credential:raw});assert.equal(r.body.data.outcome,'duplicate');const duplicate=r.body.data;
  r=await request(manager,monitor);assert.equal(r.body.data.counts.duplicateValidations,1);assert.equal(r.body.data.counts.duplicateAttempts,0);assert.equal(r.body.data.counts.everArrived,1);
  r=await command(gate,'gate.arrive',{leaseId:lease.leaseId,reviewId:duplicate.reviewId,confirmed:true});assert.equal(r.status,200);assert.equal(r.body.data.disposition,'duplicate');await stream.next('invalidate');
  r=await request(gate,root+'/validate','POST',{requestId:randomUUID(),leaseId:lease.leaseId,credential:'not an admission credential'});assert.equal(r.status,200);assert.equal(r.body.data.outcome,'invalid');
  r=await request(manager,monitor);assert.equal(r.body.data.counts.invalidAttempts,1);assert.equal(r.body.data.counts.duplicateAttempts,1);assert.equal(r.body.data.counts.everArrived,1);
  await stream.close();stream=null;
  stream=await open(r.body.data.cursor);await stream.next('ready');
  try{await owner.query("UPDATE eogp.event_capability_overrides SET enabled=false,changed_at=clock_timestamp() WHERE organization_id=$1 AND event_id=$2 AND capability_code='checkin'",[org,eventId]);await stream.next('unavailable');assert.equal((await request(manager,monitor)).status,409);}
  finally{await owner.query("UPDATE eogp.event_capability_overrides SET enabled=true,changed_at=clock_timestamp() WHERE organization_id=$1 AND event_id=$2 AND capability_code='checkin'",[org,eventId]);await stream.close();stream=null;}
  r=await request(manager,monitor);assert.equal(r.status,200);assert.equal(r.body.data.counts.everArrived,1);
  stream=await open(r.body.data.cursor);await stream.next('ready');
  const original=(await owner.query('SELECT expires_at::text value FROM eogp.user_role_grants WHERE id=$1',[members.supervisor.grant])).rows[0].value;
  try{await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[members.supervisor.grant]);await stream.next('unavailable');assert.equal((await request(manager,monitor)).status,403);}
  finally{await owner.query('UPDATE eogp.user_role_grants SET expires_at=$2 WHERE id=$1',[members.supervisor.grant,original]);await stream.close();stream=null;}
  console.log('PASS actual staff HTTP/SSE, strict boundaries, separate supervisor/gate purposes, opaque committed invalidation, exact canonical counts, non-attendance validation, duplicates and current expiry denial');
  if(browser){r=await request(manager,monitor);const started=performance.now();stream=await open(r.body.data.cursor);await stream.next('ready');renewalPromise=stream.next('renew',75000);renewalPromise.catch(()=>{});await verifyAdmissionMonitorBrowsers(base,owner,env);await renewalPromise;assert.ok(performance.now()-started>=60000,'Stream renewal occurred before its real60-second deadline');await stream.close();stream=null;console.log('PASS real60-second stream renewal alongside both browser workflows; source authority remains independently checked');}
 }finally{if(stream)await stream.close();if(renewalPromise)await renewalPromise.catch(()=>{});await app.close();await pool.end();await authPool.end();}
}
