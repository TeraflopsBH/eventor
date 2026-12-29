import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
import {PostgresStaffSessionAuth} from '../dist/src/session-auth.js';
import {productionDependencyFixture} from './production-dependencies-fixture.mjs';
import {cueEffects} from './production-cues-fixture.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function verifyProductionCueHttp(owner,env,{browser=false,browserOnly=false}={}){
 const f=await productionDependencyFixture(owner),runtime=new pg.Pool({connectionString:env.RUNTIME_URL,options:'-c TimeZone=Pacific/Honolulu'}),authPool=new pg.Pool({connectionString:env.AUTH_URL});
 const origin='http://localhost:4173',sessions=new Map(),auth=new PostgresStaffSessionAuth(authPool,{allowedOrigins:[origin],fingerprintKey:randomBytes(32)});
 const app=buildApi({pool:runtime,privateFieldEncryptionKey:randomBytes(32),authenticateStaff:r=>auth.authenticateStaff(r),verifyMutationOrigin:(r,p)=>auth.verifyMutationOrigin(r,p),verifyLoginOrigin:r=>auth.verifyLoginOrigin(r),
  createStaffSession:async(r,b)=>{const value=await auth.createStaffSession(r,b);if(value.principal)sessions.set(value.principal.membershipId,value.principal.sessionId);return value;},
  getCurrentPrincipal:p=>auth.getCurrentPrincipal(p),revokeStaffSession:p=>auth.revokeStaffSession(p),updateUserLocale:(p,l)=>auth.updateUserLocale(p,l),switchStaffOrganization:(r,p,o)=>auth.switchStaffOrganization(r,p,o)});
 let blocker;
 try{
  const base=await app.listen({host:'127.0.0.1',port:0});
  if(browserOnly){assert.equal(browser,true);const {verifyProductionCueBrowsers}=await import('./production-cues-browser-runner.mjs');await verifyProductionCueBrowsers(base,owner,env);return;}
  async function login(key){const a=f.actors[key],r=await fetch(base+'/auth/session',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:a.email,password:f.password,organizationId:f.org})});assert.equal(r.status,200);
   const csrf=(await r.json()).data.csrfToken,cookie=r.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
   const call=async(path,method='GET',body,key=randomUUID(),withCsrf=true)=>{const headers={origin,cookie,'idempotency-key':key};if(withCsrf)headers['x-csrf-token']=csrf;if(body!==undefined)headers['content-type']='application/json';const response=await fetch(base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});return{status:response.status,body:response.status===204?null:await response.json(),cache:response.headers.get('cache-control')};};
   call.session=sessions.get(a.member);assert.ok(call.session);return call;
  }
  const staff=await login('coordinator'),performer=await login('performer'),outsider=await login('outsider');
  const root='/organizations/'+f.org+'/events/'+f.eventId,path=root+'/run-sheet';
  const reason='Synthetic explicit HTTP cue record',input={expectedVersion:0,timetableVersion:3,cues:f.tasks.map(taskId=>({taskId,sessionId:null,kind:'briefing',instruction:'Synthetic private cue instruction'})),reason},save={commandId:randomUUID(),action:'save',input};
  const before=await cueEffects(owner,f.org);
  for(const invalid of [{...save,actorMembershipId:f.actors.coordinator.member},{...save,input:{...input,expectedVersion:'0'}},{...save,input:{...input,cues:[{...input.cues[0],instruction:true}]}}])assert.equal((await staff(path+'/commands','POST',invalid)).status,400);
  assert.equal((await staff(path)).body.data.headVersion,0);assert.deepEqual(await cueEffects(owner,f.org),before);
  assert.equal((await performer(path)).body.data.canManage,false);assert.equal((await performer(path+'/commands','POST',save)).status,403);
  const key=randomUUID(),saved=await staff(path+'/commands','POST',save,key);assert.equal(saved.status,200,JSON.stringify(saved));assert.deepEqual((await staff(path+'/commands','POST',save,key)).body,saved.body);
  let state=(await staff(path)).body.data;
  assert.equal((await staff(path+'/commands','POST',{commandId:randomUUID(),action:'review',input:{expectedVersion:1,sourceFingerprint:state.revision.sourceFingerprint,reason}})).status,200);
  assert.equal((await staff(path+'/commands','POST',{commandId:randomUUID(),action:'publish',input:{expectedVersion:2,sourceFingerprint:state.revision.sourceFingerprint,reason}})).status,200);
  const start={commandId:randomUUID(),action:'start',input:{publicationVersion:3,taskId:f.tasks[0],expectedActualRevision:0,reason}},startKey=randomUUID();const started=await staff(path+'/commands','POST',start,startKey);assert.equal(started.status,200,JSON.stringify(started));
  for(const [action,revision]of [['hold',1],['start',2],['complete',3]])assert.equal((await staff(path+'/commands','POST',{commandId:randomUUID(),action,input:{...start.input,expectedActualRevision:revision}})).status,200);
  assert.deepEqual((await staff(path+'/commands','POST',start,startKey)).body,started.body);
  const history=(await staff(path+'/cues/'+f.tasks[0]+'/history')).body.data;assert.deepEqual(history.history.map(h=>h.action),['complete','start','hold','start']);
  for(const [action,revision]of [['acknowledge',1],['start',2]])assert.equal((await performer(root+'/checklist/commands','POST',{commandId:randomUUID(),action,taskId:f.tasks[0],details:{expectedRevision:revision,reason,...(action==='start'?{evidenceNote:'Synthetic independent actual task work'}:{})}})).status,200);
  assert.equal((await staff(path)).body.data.sourceChanged,false);
  const own=(await performer(root+'/checklist/tasks/'+f.tasks[0]+'/timetable')).body.data;assert.deepEqual(Object.keys(own).sort(),['label','publishedWindow','taskId']);assert.ok(!JSON.stringify(own).includes('instruction'));
  await owner.query("UPDATE eogp.idempotency_records SET expires_at=created_at+(clock_timestamp()-created_at)/2 WHERE organization_id=$1 AND idempotency_key=$2",[f.org,key]);assert.deepEqual((await staff(path+'/commands','POST',save,key)).body,saved.body);
  await owner.query("UPDATE eogp.idempotency_records SET response_body=jsonb_build_object('data',jsonb_build_object('tampered',true)) WHERE organization_id=$1 AND idempotency_key=$2",[f.org,key]);assert.equal((await staff(path+'/commands','POST',save,key)).status,409);
  console.log('PASS real-session/CSRF/strict non-UTC cue HTTP, private projection, separate publication/actuals/task work, exact original retry/cache expiry and tamper denial');
  const mutex='synthetic-cue-completed-cache:'+f.org;
  await owner.query("CREATE FUNCTION public.ci_cue_cache_wait() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid AND NEW.operation_id='event.run_sheet.save' AND NEW.response_status=200 THEN IF NOT EXISTS(SELECT 1 FROM eogp.event_run_sheet_revisions WHERE organization_id=NEW.organization_id AND command_id=(NEW.response_body->'data'->>'commandId')::uuid) THEN RAISE EXCEPTION 'Synthetic run-sheet cache was not after business effects';END IF;PERFORM pg_advisory_xact_lock(hashtextextended('"+mutex+"',0));END IF;RETURN NEW;END $$");
  await owner.query('CREATE TRIGGER ci_cue_cache_wait AFTER UPDATE ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION public.ci_cue_cache_wait()');
  blocker=new pg.Client({connectionString:env.ADMIN_URL});await blocker.connect();const pid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  try{
   const assign=(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,f.actors.coordinator.member,f.actors.coordinator.role])).rows[0].id;
   for(const [kind,table,id]of [['session','user_sessions',staff.session],['event.manage','user_role_grants',f.plannerGrant],['task.assign','user_role_grants',assign]]){
    const cmd={...save,commandId:randomUUID(),input:{...save.input,expectedVersion:3}};
    await owner.query('UPDATE eogp.'+table+" SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[id]);const before=await cueEffects(owner,f.org);
    const sessionBefore=(await owner.query("SELECT to_jsonb(s)-'expires_at' data FROM eogp.user_sessions s WHERE id=$1",[staff.session])).rows[0].data;
    await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[mutex]);
    const waiting=staff(path+'/commands','POST',cmd);let observed=false;const deadline=Date.now()+8000;
    while(Date.now()<deadline){if((await owner.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid)) AND query LIKE '%UPDATE eogp.idempotency_records%'",[pid])).rowCount){observed=true;break;}await pause(10);}
    if(!observed){await blocker.query('ROLLBACK');const result=await waiting;assert.fail('Actual graph completed-cache UPDATE wait not observed '+JSON.stringify(result));}
    const expiryDeadline=Date.now()+6000;while(Date.now()<expiryDeadline&&!(await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.'+table+' WHERE id=$1',[id])).rows[0].expired)await pause(20);
    assert.equal((await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.'+table+' WHERE id=$1',[id])).rows[0].expired,true);
    await blocker.query('COMMIT');const denied=await waiting;assert.equal(denied.status,403,kind+JSON.stringify(denied));assert.deepEqual(await cueEffects(owner,f.org),before);
    assert.deepEqual((await owner.query("SELECT to_jsonb(s)-'expires_at' data FROM eogp.user_sessions s WHERE id=$1",[staff.session])).rows[0].data,sessionBefore);
    await owner.query('UPDATE eogp.'+table+' SET expires_at='+(kind==='session'?"clock_timestamp()+interval '1 hour'":'NULL')+' WHERE id=$1',[id]);
   }
  }finally{await blocker.query('ROLLBACK');await owner.query('DROP TRIGGER ci_cue_cache_wait ON eogp.idempotency_records');await owner.query('DROP FUNCTION public.ci_cue_cache_wait()');}
  console.log('PASS observed actual completed-cache UPDATE after run-sheet revision effects; natural session/event.manage/task.assign expiry rolls back run-sheet revisions/actuals/audit/outbox/cache and preserves session evidence');
  const actualMutex='synthetic-cue-actual-cache:'+f.org;
  await owner.query("CREATE FUNCTION public.ci_cue_actual_cache_wait() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid AND NEW.operation_id='event.run_sheet.hold' AND NEW.response_status=200 THEN IF NOT EXISTS(SELECT 1 FROM eogp.event_cue_actual_revisions WHERE organization_id=NEW.organization_id AND command_id=(NEW.response_body->'data'->>'commandId')::uuid) THEN RAISE EXCEPTION 'Synthetic run-sheet cache was not after business effects';END IF;PERFORM pg_advisory_xact_lock(hashtextextended('"+actualMutex+"',0));END IF;RETURN NEW;END $$");
  await owner.query('CREATE TRIGGER ci_cue_actual_cache_wait AFTER UPDATE ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION public.ci_cue_actual_cache_wait()');
  const actualPid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  try{
   const assign=(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,f.actors.coordinator.member,f.actors.coordinator.role])).rows[0].id;
   for(const [kind,table,id]of [['session','user_sessions',staff.session],['event.manage','user_role_grants',f.plannerGrant],['task.assign','user_role_grants',assign]]){
    const cmd={commandId:randomUUID(),action:'hold',input:{publicationVersion:3,taskId:f.tasks[1],expectedActualRevision:0,reason}};
    await owner.query('UPDATE eogp.'+table+" SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[id]);const before=await cueEffects(owner,f.org);
    const sessionBefore=(await owner.query("SELECT to_jsonb(s)-'expires_at' data FROM eogp.user_sessions s WHERE id=$1",[staff.session])).rows[0].data;
    await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[actualMutex]);
    const waiting=staff(path+'/commands','POST',cmd);let observed=false;const deadline=Date.now()+8000;
    while(Date.now()<deadline){if((await owner.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid)) AND query LIKE '%UPDATE eogp.idempotency_records%'",[actualPid])).rowCount){observed=true;break;}await pause(10);}
    if(!observed){await blocker.query('ROLLBACK');const result=await waiting;assert.fail('Actual graph completed-cache UPDATE wait not observed '+JSON.stringify(result));}
    const expiryDeadline=Date.now()+6000;while(Date.now()<expiryDeadline&&!(await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.'+table+' WHERE id=$1',[id])).rows[0].expired)await pause(20);
    assert.equal((await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.'+table+' WHERE id=$1',[id])).rows[0].expired,true);
    await blocker.query('COMMIT');const denied=await waiting;assert.equal(denied.status,403,kind+JSON.stringify(denied));assert.deepEqual(await cueEffects(owner,f.org),before);
    assert.deepEqual((await owner.query("SELECT to_jsonb(s)-'expires_at' data FROM eogp.user_sessions s WHERE id=$1",[staff.session])).rows[0].data,sessionBefore);
    await owner.query('UPDATE eogp.'+table+' SET expires_at='+(kind==='session'?"clock_timestamp()+interval '1 hour'":'NULL')+' WHERE id=$1',[id]);
   }
  }finally{await blocker.query('ROLLBACK');await owner.query('DROP TRIGGER ci_cue_actual_cache_wait ON eogp.idempotency_records');await owner.query('DROP FUNCTION public.ci_cue_actual_cache_wait()');}
  console.log('PASS observed actual completed-cache UPDATE after separate cue actual effects; natural session/event.manage/task.assign expiry rolls back cue actual journal/audit/outbox/cache and preserves session evidence');
  const injected=randomUUID(),nested=randomUUID(),literal=value=>"'"+String(value).replaceAll("'","''")+"'";
  const change={expectedRevision:3,label:'Synthetic late graph structural change',dueAt:null,assigneeMembershipId:f.actors.performer.member,acknowledgedReassignment:false,reason:'Synthetic final graph source-change probe'};
  await owner.query("CREATE FUNCTION public.ci_cue_cache_source() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF NEW.organization_id="+literal(f.org)+"::uuid AND NEW.operation_id='event.run_sheet.save' AND NEW.response_status=200 AND NEW.response_body->'data'->>'commandId'="+literal(injected)+" THEN PERFORM eogp.execute_event_checklist("+[f.org,f.actors.coordinator.member,staff.session,f.eventId,f.tasks[0],nested].map(x=>literal(x)+'::uuid').join(',')+",'update',"+literal(JSON.stringify(change))+"::jsonb);END IF;RETURN NEW;END $$");
  await owner.query('CREATE TRIGGER ci_cue_cache_source AFTER UPDATE ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION public.ci_cue_cache_source()');
  try{const before=await cueEffects(owner,f.org),denied=await staff(path+'/commands','POST',{...save,commandId:injected,input:{...save.input,expectedVersion:3}});assert.equal(denied.status,409,JSON.stringify(denied));assert.deepEqual(await cueEffects(owner,f.org),before);}
  finally{await owner.query('DROP TRIGGER ci_cue_cache_source ON eogp.idempotency_records');await owner.query('DROP FUNCTION public.ci_cue_cache_source()');}
  console.log('PASS actual canonical structural change after completed run-sheet cache UPDATE triggers exact rollback including nested task command/history and run-sheet receipt/publication');
  if(browser){const {verifyProductionCueBrowsers}=await import('./production-cues-browser-runner.mjs');await verifyProductionCueBrowsers(base,owner,env);}
 }finally{if(blocker){await blocker.query('ROLLBACK').catch(()=>{});await blocker.end();}await app.close();await runtime.end();await authPool.end();}
}
