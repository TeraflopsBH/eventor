import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
import {PostgresStaffSessionAuth} from '../dist/src/session-auth.js';
import {taskAccessFixture} from './task-access-fixture.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function verifyTaskAccessHttp(owner,env,{browser=false,browserOnly=false}={}){
 const f=await taskAccessFixture(owner),runtime=new pg.Pool({connectionString:env.RUNTIME_URL,options:'-c TimeZone=Pacific/Honolulu'}),authPool=new pg.Pool({connectionString:env.AUTH_URL});
 const origin='http://localhost:4173',sessions=new Map(),auth=new PostgresStaffSessionAuth(authPool,{allowedOrigins:[origin],fingerprintKey:randomBytes(32)});
 const app=buildApi({pool:runtime,privateFieldEncryptionKey:randomBytes(32),authenticateStaff:r=>auth.authenticateStaff(r),verifyMutationOrigin:(r,p)=>auth.verifyMutationOrigin(r,p),verifyLoginOrigin:r=>auth.verifyLoginOrigin(r),
  createStaffSession:async(r,b)=>{const value=await auth.createStaffSession(r,b);if(value.principal)sessions.set(value.principal.membershipId,value.principal.sessionId);return value;},
  getCurrentPrincipal:p=>auth.getCurrentPrincipal(p),revokeStaffSession:p=>auth.revokeStaffSession(p),updateUserLocale:(p,l)=>auth.updateUserLocale(p,l),switchStaffOrganization:(r,p,o)=>auth.switchStaffOrganization(r,p,o)});
 let blocker;
 try{
  const base=await app.listen({host:'127.0.0.1',port:0});
  if(browserOnly){assert.equal(browser,true);const {verifyTaskAccessBrowsers}=await import('./task-access-browser-runner.mjs');await verifyTaskAccessBrowsers(base,owner,env);return;}
  async function login(key){const a=f.actors[key],r=await fetch(base+'/auth/session',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:a.email,password:f.password,organizationId:f.org})});assert.equal(r.status,200);
   const csrf=(await r.json()).data.csrfToken,cookie=r.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
   const call=async(path,method='GET',body,key=randomUUID(),withCsrf=true)=>{const headers={origin,cookie,'idempotency-key':key};if(withCsrf)headers['x-csrf-token']=csrf;if(body!==undefined)headers['content-type']='application/json';
    const response=await fetch(base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});return{status:response.status,body:response.status===204?null:await response.json(),cache:response.headers.get('cache-control')};};
   call.session=sessions.get(a.member);assert.ok(call.session);return call;}
  const staff=await login('coordinator'),performer=await login('performer'),outsider=await login('outsider');
  const root='/organizations/'+f.org+'/events/'+f.eventId+'/checklist';
  async function create(){const r=await staff(root+'/commands','POST',{commandId:randomUUID(),action:'create',taskId:null,details:{label:'Synthetic reviewed access task '+randomUUID(),dueAt:null,assigneeMembershipId:null,reason:'Synthetic separate task before access review'}});assert.equal(r.status,200,JSON.stringify(r));return r.body.data.taskId;}
  const path=task=>root+'/tasks/'+task+'/access';
  const effects=async()=>{const rows={};for(const table of ['roles','role_permissions','user_role_grants','event_responsibility_assignments','event_checklist_metadata','event_checklist_history','audit_events','outbox_events','idempotency_records'])rows[table]=(await owner.query("SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') rows FROM eogp."+table+" t WHERE organization_id=$1",[f.org])).rows[0].rows;return rows;};
  const request=(revision=1)=>({action:'grant',input:{membershipId:f.actors.performer.member,expectedRevision:revision,expiresAt:null,reason:'Synthetic reviewed task-only colleague access'}});
  const prepare=async(task,value)=>{const r=await staff(path(task)+'/review','POST',value);assert.equal(r.status,200,JSON.stringify(r));return r.body.data;};
  const body=(value,review)=>({...value,commandId:randomUUID(),reviewFingerprint:review.reviewFingerprint});
  const task=await create(),value=request(),accessPath=path(task),before=await effects();
  assert.equal((await fetch(base+accessPath)).status,401);assert.equal((await outsider(accessPath)).status,403);assert.equal((await performer(accessPath)).status,403);
  let response=await staff(accessPath);assert.equal(response.status,200);assert.match(response.cache,/no-store/);
  assert.ok(!JSON.stringify(response.body).includes('@example.invalid'));
  assert.equal((await staff(accessPath+'?actorMembershipId='+f.actors.outsider.member)).status,400);
  assert.equal((await staff(accessPath+'/review','POST',{...value,unexpected:true})).status,400);
  assert.equal((await staff(accessPath+'/review','POST',{...value,input:{...value.input,organizationManage:true}})).status,400);
  assert.equal((await staff(accessPath+'/review','POST',value,randomUUID(),false)).status,403);
  for(const invalid of [{...value,input:{...value.input,expectedRevision:'1'}},{...value,input:{...value.input,reason:123}},{...value,action:['grant']},{...value,input:{...value.input,expiresAt:false}}])
   assert.equal((await staff(accessPath+'/review','POST',invalid)).status,400,'JSON body values were silently coerced');
  const reviewed=await prepare(task,value);assert.ok(!('userId'in reviewed.proposal.recipient),'Review exposed global account ID');
  assert.deepEqual(await effects(),before,'Read/review/denial created domain or cache effects');
  const command=body(value,reviewed),key=randomUUID();
  response=await staff(accessPath+'/commands','POST',command,key);assert.equal(response.status,200,JSON.stringify(response));const original=response.body;
  assert.deepEqual((await staff(accessPath+'/commands','POST',command,key)).body,original);
  assert.deepEqual((await staff(accessPath+'/commands','POST',command,randomUUID())).body,original);
  assert.equal((await performer(root+'/tasks/'+task)).status,404,'Grant silently assigned task responsibility');
  const edit={label:'Synthetic reviewed access task',dueAt:null,assigneeMembershipId:f.actors.performer.member,expectedRevision:1,acknowledgedReassignment:true,reason:'Synthetic separate responsibility assignment'};
  assert.equal((await staff(root+'/commands','POST',{commandId:randomUUID(),action:'update',taskId:task,details:edit})).status,200);
  for(const [action,revision]of [['acknowledge',2],['start',3]])assert.equal((await performer(root+'/commands','POST',{commandId:randomUUID(),action,taskId:task,details:{expectedRevision:revision,reason:'Synthetic colleague explicit '+action,...(action==='start'?{evidenceNote:'Synthetic attributable access-controlled work'}:{})}})).status,200);
  const unrelated=await create();assert.equal((await performer(root+'/tasks/'+unrelated)).status,403,'Task-only access leaked to another task');
  assert.deepEqual((await staff(accessPath+'/commands','POST',command,key)).body,original,'Original receipt recovery overwrote later work');
  await owner.query("UPDATE eogp.idempotency_records SET expires_at=created_at+(clock_timestamp()-created_at)/2 WHERE organization_id=$1 AND idempotency_key=$2",[f.org,key]);
  assert.deepEqual((await staff(accessPath+'/commands','POST',command,key)).body,original,'Expired response cache repeated grant');
  const revocation={action:'revoke',input:{grantId:original.data.grantId,expectedRevision:4,reason:'Synthetic removal of this access source only'}},revokeReview=await prepare(task,revocation);
  assert.equal(revokeReview.proposal.hasOtherTaskAccess,false);
  const revokeCommand=body(revocation,revokeReview),revoked=await staff(accessPath+'/commands','POST',revokeCommand);assert.equal(revoked.status,200,JSON.stringify(revoked));
  assert.equal((await performer(root+'/tasks/'+task)).status,403);
  assert.deepEqual((await staff(accessPath+'/commands','POST',command,key)).body,original,'Original receipt reactivated revoked source');
  const retained=(await staff(root+'/tasks/'+task)).body.data;assert.equal(retained.task.status,'in_progress');assert.equal(retained.history.length,4);
  await owner.query("UPDATE eogp.idempotency_records SET response_body=jsonb_build_object('data',jsonb_build_object('tampered',true)) WHERE organization_id=$1 AND idempotency_key=$2",[f.org,key]);
  assert.equal((await staff(accessPath+'/commands','POST',command,key)).status,409,'Tampered cached reply was disclosed');
  console.log('PASS actual session/CSRF/strict HTTP/private projections and non-UTC pool; reviewed grant, separate actual colleague work, scoped denial, original receipt after later facts/cache expiry/revoke and tamper refusal');

  const mutex='synthetic-task-access-completed-cache:'+f.org;
  await owner.query("CREATE FUNCTION public.ci_task_access_cache_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid AND NEW.operation_id='event.task_access.grant' AND NEW.response_status=200 THEN IF NOT EXISTS(SELECT 1 FROM eogp.roles WHERE organization_id=NEW.organization_id AND id=(NEW.response_body->'data'->>'roleId')::uuid) OR NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=NEW.organization_id AND action='event.task_access.grant.v1' AND safe_metadata->>'commandId'=NEW.response_body->'data'->>'commandId') THEN RAISE EXCEPTION 'Synthetic completed cache was not after business effects';END IF;PERFORM pg_advisory_xact_lock(hashtextextended('"+mutex+"',0));END IF;RETURN NEW;END $$");
  await owner.query('CREATE TRIGGER ci_task_access_cache_wait AFTER UPDATE ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION public.ci_task_access_cache_wait()');
  blocker=new pg.Client({connectionString:env.ADMIN_URL});await blocker.connect();const blockerPid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  try{
   for(const kind of ['session','issuer','grant lifetime']){
    const task=await create(),value=request();
    if(kind==='issuer'){
     await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2.5 seconds' WHERE id=$1",[f.issuerGrant]);value.input.expiresAt=new Date(Date.now()+1800).toISOString();
    }else if(kind==='grant lifetime')value.input.expiresAt=new Date(Date.now()+2200).toISOString();
    const review=await prepare(task,value),cmd=body(value,review),table=kind==='session'?'user_sessions':'user_role_grants',id=kind==='session'?staff.session:f.issuerGrant;
    if(kind==='session')await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[id]);
    const before=await effects(),sessionBefore=(await owner.query("SELECT to_jsonb(s)-'expires_at' data FROM eogp.user_sessions s WHERE id=$1",[staff.session])).rows[0].data;
    await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[mutex]);
    const waiting=staff(path(task)+'/commands','POST',cmd);let observed=false,end=Date.now()+7000;
    while(Date.now()<end){const rows=(await owner.query("SELECT pid,query FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))",[blockerPid])).rows;if(rows.some(r=>r.query.includes('UPDATE eogp.idempotency_records'))){observed=true;break;}await pause(10);}
    if(!observed){await blocker.query('ROLLBACK');await waiting;assert.fail('Actual completed response-cache UPDATE wait not observed');}
    if(kind==='grant lifetime'){while(Date.now()<=Date.parse(value.input.expiresAt))await pause(20);}
    else{const until=Date.now()+6000;while(Date.now()<until){if((await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.'+table+' WHERE id=$1',[id])).rows[0].expired)break;await pause(20);}}
    await blocker.query('COMMIT');const denied=await waiting;assert.equal(denied.status,403,kind+' completed-cache expiry accepted '+JSON.stringify(denied));assert.deepEqual(await effects(),before,kind+' retained effects after late expiry');
    assert.deepEqual((await owner.query("SELECT to_jsonb(s)-'expires_at' data FROM eogp.user_sessions s WHERE id=$1",[staff.session])).rows[0].data,sessionBefore,'Session evidence was rewritten');
    if(kind!=='grant lifetime')await owner.query('UPDATE eogp.'+table+' SET expires_at='+(kind==='session'?"clock_timestamp()+interval '1 hour'":'NULL')+' WHERE id=$1',[id]);
   }
  }finally{await blocker.query('ROLLBACK');await owner.query('DROP TRIGGER ci_task_access_cache_wait ON eogp.idempotency_records');await owner.query('DROP FUNCTION public.ci_task_access_cache_wait()');}
  console.log('PASS observed actual completed-response cache UPDATE AFTER verified business effects; natural actual-session/issuer/new-grant expiry yields exact full rollback with unchanged session evidence');
  if(browser){const {verifyTaskAccessBrowsers}=await import('./task-access-browser-runner.mjs');await verifyTaskAccessBrowsers(base,owner,env);}
 }finally{if(blocker){await blocker.query('ROLLBACK').catch(()=>{});await blocker.end();}await app.close();await runtime.end();await authPool.end();}
}
