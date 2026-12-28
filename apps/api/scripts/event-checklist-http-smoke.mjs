import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
import {PostgresStaffSessionAuth} from '../dist/src/session-auth.js';
import {checklistFixture} from './event-checklist-fixture.mjs';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export async function verifyChecklistHttp(owner,env,{browser=false,browserOnly=false}={}){
 const f=await checklistFixture(owner),runtime=new pg.Pool({connectionString:env.RUNTIME_URL,options:'-c TimeZone=Pacific/Honolulu'}),authPool=new pg.Pool({connectionString:env.AUTH_URL});
 const origin='http://localhost:4173',sessions=new Map(),auth=new PostgresStaffSessionAuth(authPool,{allowedOrigins:[origin],fingerprintKey:randomBytes(32)});
 const app=buildApi({pool:runtime,privateFieldEncryptionKey:randomBytes(32),authenticateStaff:r=>auth.authenticateStaff(r),verifyMutationOrigin:(r,p)=>auth.verifyMutationOrigin(r,p),verifyLoginOrigin:r=>auth.verifyLoginOrigin(r),
  createStaffSession:async(r,b)=>{const value=await auth.createStaffSession(r,b);if(value.principal)sessions.set(value.principal.membershipId,value.principal.sessionId);return value;},
  getCurrentPrincipal:p=>auth.getCurrentPrincipal(p),revokeStaffSession:p=>auth.revokeStaffSession(p),updateUserLocale:(p,l)=>auth.updateUserLocale(p,l),switchStaffOrganization:(r,p,o)=>auth.switchStaffOrganization(r,p,o)});
 let blocker;
 try{
  const base=await app.listen({host:'127.0.0.1',port:0});
  if(browserOnly){assert.equal(browser,true);const {verifyChecklistBrowsers}=await import('./event-checklist-browser-runner.mjs');await verifyChecklistBrowsers(base,owner,env);return;}
  async function login(key){const a=f.actors[key];const r=await fetch(base+'/auth/session',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:a.email,password:f.password,organizationId:f.org})});assert.equal(r.status,200,'Actual synthetic checklist login failed');
   const csrf=(await r.json()).data.csrfToken,cookie=r.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
   const call=async(path,method='GET',body,key=randomUUID(),withCsrf=true)=>{const headers={origin,cookie,'idempotency-key':key};if(withCsrf)headers['x-csrf-token']=csrf;if(body!==undefined)headers['content-type']='application/json';
    const response=await fetch(base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});return{status:response.status,body:response.status===204?null:await response.json(),cache:response.headers.get('cache-control')};};
   call.session=sessions.get(a.member);assert.ok(call.session);return call;
  }
  const staff=await login('coordinator'),performer=await login('performer'),outsider=await login('outsider'),preparer=await login('preparer');
  const root=`/organizations/${f.org}/events/${f.eventId}/checklist`,index=`/organizations/${f.org}/checklist/events`,command=root+'/commands';
  const edit={label:'Prepare a synthetic meeting',dueAt:'2032-01-01T08:30:00Z',assigneeMembershipId:f.actors.performer.member,reason:'Synthetic explicitly reviewed work'};
  const body=(action,taskId,details)=>({commandId:randomUUID(),action,taskId,details}),create=body('create',null,edit);
  const effects=async()=>{const result={};for(const table of ['event_responsibility_assignments','event_checklist_commands','event_checklist_metadata','event_checklist_history','audit_events','outbox_events','idempotency_records'])result[table]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') rows FROM eogp.${table} t WHERE organization_id=$1`,[f.org])).rows[0].rows;return result;};
  assert.equal((await fetch(base+root)).status,401);assert.equal((await preparer(root)).status,403);assert.equal((await outsider(root)).status,403);
  assert.ok((await staff('/me/workspaces')).body.data.workspaces.includes('checklist'));assert.ok(!(await preparer('/me/workspaces')).body.data.workspaces.includes('checklist'));
  assert.deepEqual((await outsider(index)).body.data.events,[]);
  assert.equal((await staff(root+'?undocumented=true')).status,400);assert.equal((await staff(command,'POST',{...create,actorMembershipId:f.actors.preparer.member})).status,400);
  assert.equal((await staff(command,'POST',{...create,details:{...edit,approverMembershipId:f.actors.coordinator.member}})).status,400);
  assert.equal((await staff(command,'POST',create,randomUUID(),false)).status,403);assert.equal((await staff(command,'POST',create,'bad')).status,400);
  assert.equal((await staff(command,'POST',{...create,details:{...edit,dueAt:'tomorrow'}})).status,400);
  assert.equal((await staff(command.replace(f.org,randomUUID()),'POST',create)).status,403);
  const beforeReads=await effects();assert.equal((await staff(root)).status,200);assert.equal((await staff(root+'/members?q=Synthetic')).status,200);assert.deepEqual(await effects(),beforeReads,'Opening workspaces created domain/cache effects');
  const key=randomUUID();let response=await staff(command,'POST',create,key);assert.equal(response.status,200,JSON.stringify(response));assert.match(response.cache,/no-store/);
  const receipt=response.body,task=receipt.data.taskId,path=root+'/tasks/'+task;
  assert.deepEqual((await staff(command,'POST',create,key)).body,receipt);assert.deepEqual((await staff(command,'POST',create,randomUUID())).body,receipt);
  assert.equal((await outsider(path)).status,404);assert.equal((await outsider(root+'/tasks/'+randomUUID())).status,404);
  assert.equal((await staff(root+'/members')).body.data.members.some(m=>m.membershipId===f.actors.preparer.member),false);
  assert.ok(!(JSON.stringify((await staff(root+'/members')).body).includes('@example.invalid')),'Eligible member choices exposed email');
  const reason='Synthetic explicit assigned progress',progress=revision=>({expectedRevision:revision,reason,evidenceNote:'Synthetic task evidence'});
  assert.equal((await performer(command,'POST',body('start',task,progress(1)))).body.code,'CHECKLIST_ACKNOWLEDGEMENT_REQUIRED');
  for(const [action,details]of [['acknowledge',{expectedRevision:1,reason}],['start',progress(2)],['block',progress(3)],['resume',progress(4)],['complete',progress(5)]]){
   response=await performer(command,'POST',body(action,task,details));assert.equal(response.status,200,action+' '+JSON.stringify(response));
  }
  assert.equal((await performer(path)).body.data.task.status,'completed');assert.equal((await performer(path)).body.data.history.length,6);
  assert.deepEqual((await staff(command,'POST',create,key)).body,receipt,'Original creation replay overwrote later progress');
  await owner.query("UPDATE eogp.idempotency_records SET expires_at=created_at+(clock_timestamp()-created_at)/2 WHERE organization_id=$1 AND principal_id=$2 AND operation_id='event.checklist.create' AND idempotency_key=$3",[f.org,f.actors.coordinator.member,key]);
  assert.deepEqual((await staff(command,'POST',create,key)).body,receipt,'Cache expiry repeated creation');
  await owner.query("UPDATE eogp.idempotency_records SET response_body=jsonb_set(response_body,'{data,revision}','99999') WHERE organization_id=$1 AND principal_id=$2 AND operation_id='event.checklist.create' AND idempotency_key=$3",[f.org,f.actors.coordinator.member,key]);
  response=await staff(command,'POST',create,key);assert.equal(response.status,409);assert.equal(response.body.code,'CHECKLIST_RECOVERY_CONFLICT');
  await owner.query("UPDATE eogp.idempotency_records SET response_body=$4::jsonb WHERE organization_id=$1 AND principal_id=$2 AND operation_id='event.checklist.create' AND idempotency_key=$3",[f.org,f.actors.coordinator.member,key,JSON.stringify(receipt)]);
  console.log('PASS real checklist login/CSRF/strict boundaries/current workspace hints, all progress actions, minimal member choices, no-read effects, recorded receipt after later facts/cache expiry and tampered-cache refusal; canonical UTC projections under non-UTC connections');
  // The completed response cache UPDATE occurs AFTER SQL command effects.
  // Waiting on the initial INSERT would only test the reservation before work.
  const mutex='synthetic-checklist-http-final:'+f.org;
  await owner.query(`CREATE FUNCTION public.ci_checklist_cache_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='${f.org}'::uuid AND NEW.operation_id='event.checklist.create' AND NEW.response_status=200 THEN PERFORM pg_advisory_xact_lock(hashtextextended('${mutex}',0));END IF;RETURN NEW;END $$`);
  await owner.query('CREATE TRIGGER ci_checklist_cache_wait AFTER UPDATE ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION public.ci_checklist_cache_wait()');
  blocker=new pg.Client({connectionString:env.ADMIN_URL});await blocker.connect();const pid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  const actorGrant=(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,f.actors.coordinator.member,f.actors.coordinator.role])).rows[0].id;
  const targetGrant=(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,f.actors.replacement.member,f.actors.replacement.role])).rows[0].id;
  try{
   for(const kind of ['task.assign','target.task.perform','session']){
    const table=kind==='session'?'user_sessions':'user_role_grants',id=kind==='session'?staff.session:kind==='task.assign'?actorGrant:targetGrant;
    await owner.query(`UPDATE eogp.${table} SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1`,[id]);const before=await effects();
    await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[mutex]);
    const waiting=staff(command,'POST',body('create',null,{...edit,assigneeMembershipId:f.actors.replacement.member}));
    let observed=false;const end=Date.now()+8000;
    while(Date.now()<end){if((await owner.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))) observed",[pid])).rows[0].observed){observed=true;break;}await pause(10);}
    if(!observed){await blocker.query('ROLLBACK');await waiting;assert.fail('Actual completed-response cache UPDATE wait was not observed');}
    while(!(await owner.query(`SELECT expires_at<=clock_timestamp() expired FROM eogp.${table} WHERE id=$1`,[id])).rows[0].expired)await pause(20);
    await blocker.query('COMMIT');const denied=await waiting;assert.equal(denied.status,403,kind+' final cache expiry accepted '+JSON.stringify(denied));
    assert.deepEqual(await effects(),before,kind+' final cache expiry retained task/history/command/audit/outbox/cache effects');
    await owner.query(`UPDATE eogp.${table} SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1`,[id]);
   }
  }finally{await blocker.query('ROLLBACK').catch(()=>{});await owner.query('DROP TRIGGER ci_checklist_cache_wait ON eogp.idempotency_records');await owner.query('DROP FUNCTION public.ci_checklist_cache_wait()');}
  assert.equal((await staff(root)).status,200);
  console.log('PASS real HTTP observed completed-response cache UPDATE after business effects with natural coordinator/target/actual-session expiry; exact complete rollback');
  assert.equal((await staff('/auth/session','DELETE')).status,204);assert.equal((await staff(root)).status,401);
  if(browser){const {verifyChecklistBrowsers}=await import('./event-checklist-browser-runner.mjs');await verifyChecklistBrowsers(base,owner,env);}
 }finally{if(blocker){await blocker.query('ROLLBACK').catch(()=>{});await blocker.end();}await app.close();await runtime.end();await authPool.end();}
}
