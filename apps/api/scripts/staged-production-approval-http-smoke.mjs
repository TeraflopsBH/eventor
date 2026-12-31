import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
import {PostgresStaffSessionAuth} from '../dist/src/session-auth.js';
import {stagedProductionApprovalFixture} from './staged-production-approval-fixture.mjs';

export async function verifyStagedProductionApprovalHttp({owner,env,browser=false}){
 const f=await stagedProductionApprovalFixture(owner),pool=new pg.Pool({connectionString:env.RUNTIME_URL}),authPool=new pg.Pool({connectionString:env.AUTH_URL}),origin='http://localhost:4173';
 const auth=new PostgresStaffSessionAuth(authPool,{allowedOrigins:[origin],fingerprintKey:randomBytes(32)});
 const sessions=new Map();
 const app=buildApi({pool,privateFieldEncryptionKey:randomBytes(32),authenticateStaff:r=>auth.authenticateStaff(r),verifyMutationOrigin:(r,p)=>auth.verifyMutationOrigin(r,p),verifyLoginOrigin:r=>auth.verifyLoginOrigin(r),
  createStaffSession:async(r,b)=>{const value=await auth.createStaffSession(r,b);if(value.principal)sessions.set(value.principal.membershipId,value.principal.sessionId);return value;},getCurrentPrincipal:p=>auth.getCurrentPrincipal(p),revokeStaffSession:p=>auth.revokeStaffSession(p),updateUserLocale:(p,l)=>auth.updateUserLocale(p,l),switchStaffOrganization:(r,p,o)=>auth.switchStaffOrganization(r,p,o)});
 let base;
 try{
  base=await app.listen({host:'127.0.0.1',port:0});const clients={};
  async function login(key){
   const actor=f.actors[key],response=await fetch(base+'/auth/session',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:actor.email,password:f.password,organizationId:f.org})});assert.equal(response.status,200);
   clients[key]={cookie:response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; '),csrf:(await response.json()).data.csrfToken};
  }
  for(const key of ['preparer','coordinator','replacement','performer','outsider'])await login(key);
  const root=`/organizations/${f.org}/events/${f.eventId}/production-approvals`;
  async function send(key,suffix,{method='GET',body,idempotency=randomUUID(),expected=200}={}){
   const client=clients[key],response=await fetch(base+root+suffix,{method,headers:{origin,cookie:client.cookie,...(method==='GET'?{}:{'content-type':'application/json','x-csrf-token':client.csrf,'idempotency-key':idempotency})},...(body===undefined?{}:{body:JSON.stringify(body)})});
   const data=await response.json();assert.equal(response.status,expected,JSON.stringify({suffix,status:response.status,code:data.code}));if(expected===200)assert.match(response.headers.get('cache-control')??'',/no-store/);return data;
  }
  assert.equal((await send('coordinator','/policy')).data.canConfigure,false);
  const input={expectedVersion:0,enabled:true,format:2,stages:f.stages.map(stage=>({...stage,stageId:stage.stageId.toUpperCase(),reviewerMembershipIds:stage.reviewerMembershipIds.map(id=>id.toUpperCase())}))};
  await send('coordinator','/policy/preview',{method:'POST',body:input,expected:403});await send('outsider','',{expected:403});
  for(const invalid of [{...input,format:'2'},{...input,reviewerMembershipIds:[],quorum:1},{...input,stages:[{...input.stages[0],quorum:'1'}]},{...input,stages:[{...input.stages[0],condition:{arbitrary:true}}]}])await send('preparer','/policy/preview',{method:'POST',body:invalid,expected:400});
  const preview=(await send('preparer','/policy/preview',{method:'POST',body:input})).data;assert.equal(preview.document.format,2);assert.equal(preview.document.stages[0].stageId,f.stages[0].stageId);
  const reversed=(await send('preparer','/policy/preview',{method:'POST',body:{...input,stages:[...input.stages].reverse()}})).data;assert.notEqual(reversed.reviewFingerprint,preview.reviewFingerprint);
  const policy={commandId:randomUUID(),input:{...input,reviewFingerprint:preview.reviewFingerprint,reviewed:true,reason:'Synthetic reviewed exact stage order and reviewers'}};
  await send('preparer','/policy/commands',{method:'POST',body:policy});
  const plan=await f.prepare(),id=randomUUID(),submit={commandId:randomUUID(),action:'submit',input:{...f.base(0),expectedPolicyVersion:1,expectedPlanVersion:plan.headVersion,sourceFingerprint:plan.revision.sourceFingerprint,validUntil:'2032-01-01T12:00:00.123456Z'}};
  await send('coordinator','/'+id+'/commands',{method:'POST',body:submit});
  const read=async(key='coordinator')=>(await send(key,'/'+id)).data;
  const decision=async(key,version,index,value,expected=200)=>{
   const details=await read(),stage=details.reviewSequence.stages[index],body={commandId:randomUUID(),action:'decide',input:{...f.base(version),decision:value,stageId:stage.stageId,stageFingerprint:stage.stageFingerprint}},idempotency=randomUUID();
   return{body,idempotency,response:await send(key,'/'+id+'/commands',{method:'POST',body,idempotency,expected})};
  };
  assert.equal((await read()).reviewSequence.activeStageId,f.stages[0].stageId);
  await decision('performer',1,1,'approve',409);const first=await decision('replacement',1,0,'approve');
  assert.equal((await read()).reviewSequence.activeStageId,f.stages[1].stageId);await decision('replacement',2,1,'approve',403);await decision('performer',2,1,'approve');
  const blocked={commandId:randomUUID(),action:'execute',input:f.base(3)};await send('performer','/'+id+'/commands',{method:'POST',body:blocked,expected:409});
  await decision('replacement',3,0,'withdraw');await decision('replacement',4,0,'approve');assert.equal((await read()).reviewSequence.stages[1].hasStaleApprovals,true);
  await decision('performer',5,1,'approve');const execute={commandId:randomUUID(),action:'execute',input:f.base(6)},executeKey=randomUUID();
  const published=await send('coordinator','/'+id+'/commands',{method:'POST',body:execute,idempotency:executeKey});assert.equal(published.data.nativeReceipt.stage,'published');
  assert.deepEqual(await send('replacement','/'+id+'/commands',{method:'POST',body:first.body,idempotency:first.idempotency}),first.response);
  await login('replacement');assert.deepEqual(await send('replacement','/'+id+'/commands',{method:'POST',body:first.body}),first.response);
  await owner.query('RESET ROLE');
  await owner.query("UPDATE eogp.idempotency_records SET response_body=jsonb_set(response_body,'{data,version}','999'::jsonb) WHERE organization_id=$1 AND idempotency_key=$2",[f.org,executeKey]);
  await send('coordinator','/'+id+'/commands',{method:'POST',body:execute,idempotency:executeKey,expected:409});
  await owner.query('UPDATE eogp.idempotency_records SET response_body=$3::jsonb WHERE organization_id=$1 AND idempotency_key=$2',[f.org,executeKey,JSON.stringify(published)]);
  assert.deepEqual(await send('coordinator','/'+id+'/commands',{method:'POST',body:execute,idempotency:executeKey}),published);
  for(const table of ['production_approval_policy_revisions','production_approval_revisions']){
   const recorded=(await owner.query('SELECT staff_session_id FROM eogp.'+table+' WHERE organization_id=$1',[f.org])).rows;assert.ok(recorded.every(row=>!Object.values(f.actors).some(actor=>actor.session===row.staff_session_id)),'HTTP used fixture session');
  }
  const {verifyStagedProductionApprovalCache}=await import('./staged-production-approval-cache-smoke.mjs');await verifyStagedProductionApprovalCache(owner,env,{baseUrl:base,origin,sessions});
  if(browser){const {verifyStagedProductionApprovalBrowsers}=await import('./staged-production-approval-browser-runner.mjs');await verifyStagedProductionApprovalBrowsers(base,owner,env);}
  console.log('PASS actual-cookie ordered HTTP policy normalization/order digest, strict nested types, scoped administration/review, early/cross-stage denial, publisher separation, earlier withdrawal/re-review, explicit publication, original relogin recovery and cache tamper rejection');
 }finally{await app.close();await pool.end();await authPool.end();}
}
