import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
import {PostgresStaffSessionAuth} from '../dist/src/session-auth.js';
import {productionApprovalFixture} from './production-approval-fixture.mjs';

export async function verifyEventSeriesHttp({owner,env,browser=false,cache=true}){
 const f=await productionApprovalFixture(owner);
 const pool=new pg.Pool({connectionString:env.RUNTIME_URL,options:'-c timezone=Europe/Sarajevo'});
 const authPool=new pg.Pool({connectionString:env.AUTH_URL,options:'-c timezone=Europe/Sarajevo'});
 const origin='http://localhost:4173';
 const auth=new PostgresStaffSessionAuth(authPool,{allowedOrigins:[origin],fingerprintKey:randomBytes(32)});
 const app=buildApi({pool,privateFieldEncryptionKey:randomBytes(32),authenticateStaff:r=>auth.authenticateStaff(r),
  verifyMutationOrigin:(r,p)=>auth.verifyMutationOrigin(r,p),verifyLoginOrigin:r=>auth.verifyLoginOrigin(r),
  createStaffSession:(r,b)=>auth.createStaffSession(r,b),getCurrentPrincipal:p=>auth.getCurrentPrincipal(p),
  revokeStaffSession:p=>auth.revokeStaffSession(p),updateUserLocale:(p,l)=>auth.updateUserLocale(p,l),
  switchStaffOrganization:(r,p,o)=>auth.switchStaffOrganization(r,p,o)});
 try{
  const base=await app.listen({host:'127.0.0.1',port:0}),clients={};
  const root=`/organizations/${f.org}/event-series`,series=randomUUID(),path=root+'/'+series;
  async function login(key){
   const response=await fetch(base+'/auth/session',{method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({email:f.actors[key].email,password:f.password,organizationId:f.org})});
   assert.equal(response.status,200);clients[key]={cookie:response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; '),csrf:(await response.json()).data.csrfToken};
  }
  for(const key of ['preparer','coordinator','outsider'])await login(key);
  async function send(key,url,{method='GET',body,idempotency=randomUUID(),expected=200}={}){
   const client=clients[key];const response=await fetch(base+url,{method,headers:{origin,cookie:client.cookie,
    ...(method==='GET'?{}:{'content-type':'application/json','x-csrf-token':client.csrf,'idempotency-key':idempotency})},
    body:body===undefined?undefined:JSON.stringify(body)});
   const result=await response.json();assert.equal(response.status,expected,JSON.stringify(result));
   if(expected===200)assert.match(response.headers.get('cache-control'),/no-store/);
   return result;
  }
  const configuration={title:'Synthetic independent weekly drafts',timezoneName:'Europe/Sarajevo',startsAtLocal:'2027-10-24T02:30',frequency:'weekly',interval:1,count:3,durationSeconds:3600,exclusions:[],overrides:[]};
  await send('coordinator',root,{expected:403});await send('outsider',root,{expected:403});
  await send('preparer',root+'?offset=01',{expected:400});await send('preparer',root+'?offset=0&offset=1',{expected:400});
  for(const patch of [{count:'3'},{count:null},{count:101},{people:[]},{overrides:[{ordinal:1,startsAtLocal:'2027-10-24T02:30',title:'Bad',durationSeconds:'60'}]}]){
   await send('preparer',path+'/preview',{method:'POST',body:{configuration:{...configuration,...patch},choices:[]},expected:400});
  }
  let preview=(await send('preparer',path+'/preview',{method:'POST',body:{configuration,choices:[]}})).data;
  assert.equal(preview.calendar[1].kind,'ambiguous');assert.equal(preview.calendar[1].options.length,2);assert.equal(preview.canApply,false);
  const choices=[{ordinal:1,startsAt:preview.calendar[0].options[0].startsAt},{ordinal:2,startsAt:preview.calendar[1].options[1].startsAt}];
  preview=(await send('preparer',path+'/preview',{method:'POST',body:{configuration,choices}})).data;
  assert.equal(preview.selected.length,2);
  const command={commandId:randomUUID(),input:{configuration:preview.configuration,choices:preview.choices,expectedVersion:preview.expectedVersion,
   sourceFingerprint:preview.sourceFingerprint,reviewFingerprint:preview.reviewFingerprint,reviewed:true,acknowledgedIndependentDrafts:true,reason:'Synthetic explicit selected occurrence review'}};
  const key=randomUUID();
  await send('preparer',path+'/commands',{method:'POST',body:{...command,input:{...command.input,reviewed:'true'}},expected:400});
  const applied=await send('preparer',path+'/commands',{method:'POST',body:command,idempotency:key});assert.equal(applied.data.created.length,2);
  assert.deepEqual(await send('preparer',path+'/commands',{method:'POST',body:command,idempotency:key}),applied);
  const detail=(await send('preparer',path)).data;assert.equal(detail.created.length,2);assert.equal(detail.history.length,1);
  assert.equal((await send('preparer',root)).data.series[0].createdCount,2);
  await login('preparer');assert.deepEqual(await send('preparer',path+'/commands',{method:'POST',body:command,idempotency:key}),applied);
  await f.owner(async()=>{await owner.query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_id=$2 AND operation_id='event.series.apply' AND idempotency_key=$3",[f.org,f.actors.preparer.member,key]);});
  assert.deepEqual(await send('preparer',path+'/commands',{method:'POST',body:command,idempotency:key}),applied);
  await f.owner(async()=>{await owner.query("UPDATE eogp.idempotency_records SET response_body=jsonb_build_object('data',jsonb_build_object('forged',true)) WHERE organization_id=$1 AND principal_id=$2 AND operation_id='event.series.apply' AND idempotency_key=$3",[f.org,f.actors.preparer.member,key]);});
  const tampered=await send('preparer',path+'/commands',{method:'POST',body:command,idempotency:key,expected:409});assert.equal(tampered.code,'EVENT_SERIES_RECOVERY_CONFLICT');
  const gap=(await send('preparer',root+'/'+randomUUID()+'/preview',{method:'POST',body:{configuration:{...configuration,startsAtLocal:'2027-03-28T02:30',count:1},choices:[]}})).data;
  assert.equal(gap.calendar[0].kind,'gap');assert.deepEqual(gap.calendar[0].options,[]);
  if(cache){const {verifyEventSeriesCache}=await import('./event-series-cache-smoke.mjs');await verifyEventSeriesCache(owner,env,{baseUrl:base,origin});}
  if(browser){const {verifyEventSeriesBrowsers}=await import('./event-series-browser-runner.mjs');await verifyEventSeriesBrowsers(base,owner,env);}
  console.log('PASS actual-cookie finite series: exact DST review, explicit partial selection, independent canonical drafts, strict normalization/scope, actual sessions, relogin/deleted-cache recovery, tampered-cache denial and visible spring gap. Requested cache/browser suites report their own completed results.');
 }finally{await app.close();await pool.end();await authPool.end();}
}
