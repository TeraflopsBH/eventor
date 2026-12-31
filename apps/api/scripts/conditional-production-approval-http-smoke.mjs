import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
import {PostgresStaffSessionAuth} from '../dist/src/session-auth.js';
import {conditionalProductionApprovalFixture,conditionalContentionFixture} from './conditional-production-approval-fixture.mjs';
import {productionApprovalEffects} from './production-approval-fixture.mjs';
import {verifyStagedProductionApprovalCache} from './staged-production-approval-cache-smoke.mjs';
export async function verifyConditionalProductionApprovalHttp({owner,env,browser=false}){
 const f=await conditionalProductionApprovalFixture(owner),pool=new pg.Pool({connectionString:env.RUNTIME_URL}),authPool=new pg.Pool({connectionString:env.AUTH_URL}),origin='http://localhost:4173';
 const auth=new PostgresStaffSessionAuth(authPool,{allowedOrigins:[origin],fingerprintKey:randomBytes(32)}),sessions=new Map();
 const app=buildApi({pool,privateFieldEncryptionKey:randomBytes(32),authenticateStaff:r=>auth.authenticateStaff(r),verifyMutationOrigin:(r,p)=>auth.verifyMutationOrigin(r,p),verifyLoginOrigin:r=>auth.verifyLoginOrigin(r),createStaffSession:async(r,b)=>{const value=await auth.createStaffSession(r,b);if(value.principal)sessions.set(value.principal.membershipId,value.principal.sessionId);return value;},getCurrentPrincipal:p=>auth.getCurrentPrincipal(p),revokeStaffSession:p=>auth.revokeStaffSession(p),updateUserLocale:(p,l)=>auth.updateUserLocale(p,l),switchStaffOrganization:(r,p,o)=>auth.switchStaffOrganization(r,p,o)});
 try{
  const base=await app.listen({host:'127.0.0.1',port:0}),clients={},root=`/organizations/${f.org}/events/${f.eventId}/production-approvals`;
  async function login(key){const response=await fetch(base+'/auth/session',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:f.actors[key].email,password:f.password,organizationId:f.org})});assert.equal(response.status,200);clients[key]={cookie:response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; '),csrf:(await response.json()).data.csrfToken};}
  for(const key of ['preparer','coordinator','replacement','performer','outsider'])await login(key);
  async function send(key,suffix,{method='GET',body,idempotency=randomUUID(),expected=200}={}){const client=clients[key],response=await fetch(base+root+suffix,{method,headers:{origin,cookie:client.cookie,...(method==='GET'?{}:{'content-type':'application/json','x-csrf-token':client.csrf,'idempotency-key':idempotency})},...(body===undefined?{}:{body:JSON.stringify(body)})}),result=await response.json();assert.equal(response.status,expected,JSON.stringify({suffix,status:response.status,code:result.code}));if(expected===200)assert.match(response.headers.get('cache-control')??'',/no-store/);return result;}
  const plan=await f.prepare(),facts={windowCount:plan.revision.windows.length,unplannedTaskCount:plan.revision.source.unplannedCount},conditions=[f.condition('windowCount','at_least',facts.windowCount),f.condition('unplannedTaskCount','at_most',facts.unplannedTaskCount)];
  const input={...await f.conditionalInput(conditions),conditions:conditions.map(condition=>({...condition,conditionId:condition.conditionId.toUpperCase()}))};
  await send('coordinator','/policy/conditions/preview',{method:'POST',body:{policy:input,facts},expected:403});await send('outsider','',{expected:403});
  const zero=await productionApprovalEffects(owner,f.org),synthetic=(await send('preparer','/policy/conditions/preview',{method:'POST',body:{policy:input,facts}})).data;
  assert.equal(synthetic.synthetic,true);assert.equal(synthetic.evaluation.allSatisfied,true);assert.deepEqual(synthetic.preview.document.conditions,conditions);assert.deepEqual(await productionApprovalEffects(owner,f.org),zero);
  assert.equal((await send('preparer','/policy/conditions/preview',{method:'POST',body:{policy:input,facts:{...facts,windowCount:0}}})).data.evaluation.allSatisfied,false);
  for(const body of [{policy:input,facts:{...facts,windowCount:'2'}},{policy:input,facts:{...facts,privateValue:1}},{policy:{...input,conditions:[{...conditions[0],threshold:'2'}]},facts},{policy:{...input,conditions:[{...conditions[0],fact:'bookingValue'}]},facts},{policy:{...input,conditions:[{...conditions[0],expression:'forbidden'}]},facts}])await send('preparer','/policy/conditions/preview',{method:'POST',body,expected:400});
  // A real selected administrative session may expire while qualified
  // reviewer resolution waits. The synthetic response must not disclose data.
  const blocker=new pg.Client({connectionString:env.ADMIN_URL});await blocker.connect();let pending;
  const selectedSession=sessions.get(f.actors.preparer.member);assert.ok(selectedSession&&selectedSession!==f.actors.preparer.session);
  const originalDeadline=(await owner.query('SELECT expires_at::text value FROM eogp.user_sessions WHERE id=$1',[selectedSession])).rows[0].value;
  try{
   const blockerPid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
   await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[selectedSession]);const effects=await productionApprovalEffects(owner,f.org);
   await blocker.query('BEGIN');await blocker.query('SELECT id FROM eogp.user_role_grants WHERE id=$1 FOR UPDATE',[f.reviewerGrants.replacement]);
   pending=send('preparer','/policy/conditions/preview',{method:'POST',body:{policy:input,facts},expected:403}).then(value=>({value}),error=>({error}));
   const wait=async(test,message)=>{const end=Date.now()+8000;while(Date.now()<end){if(await test())return;await new Promise(resolve=>setTimeout(resolve,15));}throw Error(message);};
   await wait(async()=>(await owner.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND query LIKE '%SELECT eogp.preview_production_approval_conditions%' AND wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))) seen",[blockerPid])).rows[0].seen,'Actual synthetic reviewer resolution wait absent');
   await wait(async()=>(await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.user_sessions WHERE id=$1',[selectedSession])).rows[0].expired,'Actual selected synthetic session deadline did not pass');
   await blocker.query('COMMIT');const outcome=await pending;if(outcome.error)throw outcome.error;assert.deepEqual(await productionApprovalEffects(owner,f.org),effects,'Denied synthetic preview made effects');
  }finally{await blocker.query('ROLLBACK');if(pending)await pending;await blocker.end();await owner.query('UPDATE eogp.user_sessions SET expires_at=$2::timestamptz WHERE id=$1',[selectedSession,originalDeadline]);}
  const policy={commandId:randomUUID(),input:{...input,reviewFingerprint:synthetic.preview.reviewFingerprint,reviewed:true,reason:'Synthetic reviewed explicit canonical fact conditions'}},policyKey=randomUUID();const policyReceipt=await send('preparer','/policy/commands',{method:'POST',body:policy,idempotency:policyKey});
  // A passing synthetic count must not mask a different reviewed actual source.
  await f.native('save',{expectedVersion:plan.headVersion,windows:[plan.revision.windows[0]],dependencyDocument:{schemaVersion:1,links:[]},reason:'Synthetic actual source differs from test facts'});
  let current=await f.plan();await f.native('review',{expectedVersion:current.headVersion,reviewFingerprint:current.reviewFingerprint,acknowledgedUnplanned:true,reason:'Synthetic explicitly reviewed actual smaller plan'});current=await f.plan();
  const id=randomUUID(),submit={commandId:randomUUID(),action:'submit',input:{...f.base(0),expectedPolicyVersion:1,expectedPlanVersion:current.headVersion,sourceFingerprint:current.revision.sourceFingerprint,validUntil:'2032-01-01T12:00:00.123456Z'}};
  assert.equal((await send('coordinator','')).data.policyConditionEvaluation.allSatisfied,false);const before=await productionApprovalEffects(owner,f.org);
  await send('coordinator','/'+id+'/commands',{method:'POST',body:submit,expected:409});assert.deepEqual(await productionApprovalEffects(owner,f.org),before,'HTTP failed conditions left effects');
  await send('coordinator','/'+id+'/commands',{method:'POST',body:{...submit,input:{...submit.input,facts}},expected:400});
  current=await f.prepare();const fresh={...submit,commandId:randomUUID(),input:{...submit.input,expectedPlanVersion:current.headVersion,sourceFingerprint:current.revision.sourceFingerprint}};
  await send('coordinator','/'+id+'/commands',{method:'POST',body:fresh});const read=async()=>(await send('coordinator','/'+id)).data;
  assert.equal((await read()).conditionEvaluation.allSatisfied,true);assert.deepEqual((await read()).conditionEvaluation.facts,facts);
  async function decide(key,version,index,decision='approve',expected=200){const detail=await read(),stage=detail.reviewSequence.stages[index];return send(key,'/'+id+'/commands',{method:'POST',body:{commandId:randomUUID(),action:'decide',input:{...f.base(version),decision,stageId:stage.stageId,stageFingerprint:stage.stageFingerprint}},expected});}
  await decide('performer',1,1,'approve',409);await decide('replacement',1,0);await decide('performer',2,1);
  const execute={commandId:randomUUID(),action:'execute',input:f.base(3)},executeKey=randomUUID();await send('performer','/'+id+'/commands',{method:'POST',body:execute,expected:409});
  const published=await send('coordinator','/'+id+'/commands',{method:'POST',body:execute,idempotency:executeKey});assert.equal(published.data.nativeReceipt.stage,'published');
  await login('coordinator');assert.deepEqual(await send('coordinator','/'+id+'/commands',{method:'POST',body:execute,idempotency:executeKey}),published);
  await login('preparer');assert.deepEqual(await send('preparer','/policy/commands',{method:'POST',body:policy,idempotency:policyKey}),policyReceipt);
  const conditionRecord=await read();assert.deepEqual(conditionRecord.policyDocument.conditions,conditions);assert.equal(conditionRecord.conditionEvaluation.allSatisfied,true);
  for(const table of ['production_approval_policy_revisions','production_approval_revisions'])assert.ok((await owner.query('SELECT staff_session_id FROM eogp.'+table+' WHERE organization_id=$1',[f.org])).rows.every(row=>!Object.values(f.actors).some(actor=>actor.session===row.staff_session_id)),'HTTP used fixture session');
  await verifyStagedProductionApprovalCache(owner,env,{baseUrl:base,origin,sessions,fixtureFactory:conditionalContentionFixture});
  console.log('PASS conditional actual-cookie HTTP: synthetic administration/type/identity/zero-effects, actual failing-source denial/correction, all-stage current review/publication, authenticated original recovery and full conditional completed/deferred cache rollback matrix');
  if(browser){const {verifyConditionalProductionApprovalBrowsers}=await import('./conditional-production-approval-browser-runner.mjs');await verifyConditionalProductionApprovalBrowsers(base,owner,env);}
 }finally{await app.close();await pool.end();await authPool.end();}
}
