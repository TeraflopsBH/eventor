import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
import {PostgresStaffSessionAuth} from '../dist/src/session-auth.js';

/** Real cookies, CSRF, SQL journals, encrypted context and original cache recovery. */
export async function verifyOperationalIssueHttp({env,owner,fixture:f,browser=false}){
 assert.match((await owner.query('SELECT current_database() name')).rows[0].name,/^eventor_manual_[a-f0-9]{16}$/);
 const pool=new pg.Pool({connectionString:env.RUNTIME_URL}),authPool=new pg.Pool({connectionString:env.AUTH_URL});
 const origin='http://localhost:4173',auth=new PostgresStaffSessionAuth(authPool,{allowedOrigins:[origin],fingerprintKey:randomBytes(32)});
 const key=env.EVENTOR_FIELD_ENCRYPTION_KEY?Buffer.from(env.EVENTOR_FIELD_ENCRYPTION_KEY,'base64'):randomBytes(32),app=buildApi({pool,privateFieldEncryptionKey:key,
  authenticateStaff:r=>auth.authenticateStaff(r),verifyMutationOrigin:(r,p)=>auth.verifyMutationOrigin(r,p),verifyLoginOrigin:r=>auth.verifyLoginOrigin(r),
  createStaffSession:(r,b)=>auth.createStaffSession(r,b),getCurrentPrincipal:p=>auth.getCurrentPrincipal(p),revokeStaffSession:p=>auth.revokeStaffSession(p),updateUserLocale:(p,l)=>auth.updateUserLocale(p,l),switchStaffOrganization:(r,p,o)=>auth.switchStaffOrganization(r,p,o)});
 let base;
 const endpoint=`/organizations/${f.org}/events/${f.eventId}/issues`;
 try{
  base=await app.listen({host:'127.0.0.1',port:0});
  async function signIn(who){
   const a=f.actors[who],r=await fetch(base+'/auth/session',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:a.email,password:f.password,organizationId:f.org})});
   assert.equal(r.status,200);const login=await r.json(),cookie=r.headers.getSetCookie().map(v=>v.split(';')[0]).join('; '),csrf=login.data.csrfToken;
   return async(path,{method='GET',body,key:requestKey=randomUUID(),expected=200}={})=>{
    const response=await fetch(base+path,{method,headers:{origin,cookie,...(method==='GET'?{}:{'content-type':'application/json','x-csrf-token':csrf,'idempotency-key':requestKey})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const data=await response.json();assert.equal(response.status,expected,JSON.stringify({path,status:response.status,code:data.code}));
    if(expected===200)assert.match(response.headers.get('cache-control')??'',/no-store/);
    return {response,data};
   };
  }
  const coordinator=await signIn('coordinator'),performer=await signIn('performer'),outsider=await signIn('outsider');
  const source=(await coordinator(endpoint+'/source?taskId='+f.tasks[0])).data.data;
  const id=randomUUID(),secret='Synthetic author-only context '+randomUUID(),command=randomUUID(),requestKey=randomUUID();
  const report={commandId:command,action:'report',input:{expectedVersion:0,title:'Synthetic ordinary projector issue',summary:'Synthetic safe briefing coordination',taskId:f.tasks[0],sourceFingerprint:source.sourceFingerprint,privateContext:secret,reviewed:true,reason:'Synthetic explicit reviewed report'}};
  const first=(await coordinator(endpoint+'/'+id+'/commands',{method:'POST',body:report,key:requestKey})).data;
  assert.equal(first.data.receipt.version,1);assert.ok(!JSON.stringify(first).includes(secret));assert.deepEqual((await coordinator(endpoint+'/'+id+'/commands',{method:'POST',body:report,key:requestKey})).data,first);
  // Domain receipt recovery survives HTTP cache expiry and a new actual login session.
  await owner.query('SET ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,false)",[f.org]);
  await owner.query("UPDATE eogp.idempotency_records SET created_at=clock_timestamp()-interval '2 days',expires_at=clock_timestamp()-interval '1 day' WHERE organization_id=$1 AND principal_id=$2 AND operation_id='event.issue.command' AND idempotency_key=$3",[f.org,f.actors.coordinator.member,requestKey]);
  const newCoordinator=await signIn('coordinator');assert.deepEqual((await newCoordinator(endpoint+'/'+id+'/commands',{method:'POST',body:report,key:requestKey})).data,first);
  await owner.query("UPDATE eogp.idempotency_records SET response_body=jsonb_set(response_body,'{data,receipt,version}','999'::jsonb) WHERE organization_id=$1 AND principal_id=$2 AND operation_id='event.issue.command' AND idempotency_key=$3",[f.org,f.actors.coordinator.member,requestKey]);
  await newCoordinator(endpoint+'/'+id+'/commands',{method:'POST',body:report,key:requestKey,expected:409});
  await owner.query("UPDATE eogp.idempotency_records SET response_body=$4::jsonb WHERE organization_id=$1 AND principal_id=$2 AND operation_id='event.issue.command' AND idempotency_key=$3",[f.org,f.actors.coordinator.member,requestKey,JSON.stringify(first)]);
  assert.deepEqual((await newCoordinator(endpoint+'/'+id+'/commands',{method:'POST',body:report,key:requestKey})).data,first);
  const privateData=(await newCoordinator(endpoint+'/'+id+'/private-context')).data.data;assert.equal(privateData.context,secret);
  const safe=(await newCoordinator(endpoint+'/'+id)).data.data;assert.equal(safe.canReadPrivateContext,true);assert.ok(!JSON.stringify(safe).includes(secret));assert.ok(!Object.hasOwn(safe,'contextCiphertext'));
  await outsider(endpoint+'/'+id,{expected:404});
  async function run(actor,action,input){return(actor(endpoint+'/'+id+'/commands',{method:'POST',body:{commandId:randomUUID(),action,input:{...input,reviewed:true,reason:'Synthetic '+action}}}));}
  await run(newCoordinator,'triage',{expectedVersion:1,severityOptionId:null,expectedSeverityVersion:null,acknowledgedUnclassified:true});
  await run(newCoordinator,'assign',{expectedVersion:2,ownerMembershipId:f.actors.performer.member,sourceFingerprint:source.sourceFingerprint});
  const own=(await performer(endpoint+'/'+id)).data.data;assert.equal(own.canPropose,true);assert.equal(own.canReadPrivateContext,false);assert.ok(!JSON.stringify(own).includes(secret));
  await performer(endpoint+'/'+id+'/private-context',{expected:403});await outsider(endpoint+'/'+id,{expected:404});
  const before=(await owner.query("SELECT row_to_json(e) event FROM eogp.events e WHERE organization_id=$1 AND id=$2",[f.org,f.eventId])).rows[0].event;
  const tasksBefore=(await owner.query('SELECT to_jsonb(a) task FROM eogp.event_responsibility_assignments a WHERE organization_id=$1 AND event_id=$2 ORDER BY id',[f.org,f.eventId])).rows;
  await run(performer,'propose',{expectedVersion:3,sourceFingerprint:source.sourceFingerprint,summary:'Synthetic checked an existing spare.\nOwning actions remain separate.'});
  await run(newCoordinator,'review',{expectedVersion:4,sourceFingerprint:source.sourceFingerprint,decision:'approve'});
  await run(newCoordinator,'resolve',{expectedVersion:5,sourceFingerprint:source.sourceFingerprint,summary:'Synthetic coordination conclusion recorded'});
  await run(newCoordinator,'close',{expectedVersion:6});
  assert.deepEqual((await owner.query('SELECT row_to_json(e) event FROM eogp.events e WHERE organization_id=$1 AND id=$2',[f.org,f.eventId])).rows[0].event,before);
  assert.deepEqual((await owner.query('SELECT to_jsonb(a) task FROM eogp.event_responsibility_assignments a WHERE organization_id=$1 AND event_id=$2 ORDER BY id',[f.org,f.eventId])).rows,tasksBefore);
  await run(newCoordinator,'reopen',{expectedVersion:7});
  const reopened=(await newCoordinator(endpoint+'/'+id)).data.data;assert.equal(reopened.cycle,2);assert.equal(reopened.history.length,8);assert.equal(reopened.resolution,null);
  await performer(endpoint+'/'+id,{expected:404});
  // Reject coercion, extra fields, duplicate/unknown queries and read bodies.
  await newCoordinator(endpoint+'?unexpected=true',{expected:400});await newCoordinator(endpoint+'?offset=0&offset=1',{expected:400});
  for(const query of ['offset=01','offset=-1','offset=100001','includeClosed=1','includeClosed=FALSE'])await newCoordinator(endpoint+'?'+query,{expected:400});
  await newCoordinator(endpoint+'/'+id+'/commands',{method:'POST',body:{commandId:randomUUID(),action:'close',input:{expectedVersion:'8',reviewed:true,reason:'Synthetic invalid type'}},expected:400});
  await newCoordinator(endpoint+'/'+id+'/commands',{method:'POST',body:{commandId:randomUUID(),action:'close',input:{expectedVersion:8,reviewed:true,reason:'Synthetic invalid field',domainAction:'cancel_booking'}},expected:400});
  // A broad existing role does not confer somebody else's protected context.
  await owner.query('BEGIN');await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true)",[f.org]);
  await owner.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'task.assign') ON CONFLICT DO NOTHING",[f.org,f.actors.preparer.role]);await owner.query('COMMIT');
  const otherCoordinator=await signIn('preparer');assert.equal((await otherCoordinator(endpoint+'/'+id)).data.data.canManage,true);
  await otherCoordinator(endpoint+'/'+id+'/private-context',{expected:403});
  // Exercise actual legacy platform provisioning only inside this disposable database.
  await owner.query('RESET ROLE');await owner.query("UPDATE eogp.users SET is_platform_admin=true WHERE id=$1",[f.actors.outsider.user]);
  const managed=await signIn('outsider');assert.equal((await managed(endpoint+'/'+id)).data.data.canManage,true);
  await managed(endpoint+'/'+id+'/private-context',{expected:403});
  await owner.query('SET ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,false)",[f.org]);
  for(const table of ['event_issue_revisions','event_issue_commands','audit_events','outbox_events','idempotency_records']){
   const leaked=(await owner.query(`SELECT count(*)::int n FROM eogp.${table} r WHERE organization_id=$1 AND to_jsonb(r)::text LIKE $2`,[f.org,'%'+secret+'%'])).rows[0].n;assert.equal(leaked,0,table+' contains plaintext protected context');
  }
  const {verifyOperationalIssueCache}=await import('./operational-issue-cache-smoke.mjs');await verifyOperationalIssueCache({owner,env,base,origin});
  if(browser){const {verifyOperationalIssueBrowsers}=await import('./operational-issue-browser-runner.mjs');await verifyOperationalIssueBrowsers(base,owner,env);}
  console.log('PASS actual-session HTTP complete issue workflow, author-only encrypted context, strict boundaries, login/cache-independent original recovery, own-safe access and unchanged event/tasks');
 }finally{await app.close();await pool.end();await authPool.end();}
}
