import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
import {PostgresStaffSessionAuth} from '../dist/src/session-auth.js';
import {timetableFixture,timetableEffects} from './production-timetable-fixture.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function verifyTimetableHttp(owner,env,{browser=false,browserOnly=false}={}){
 const f=await timetableFixture(owner),runtime=new pg.Pool({connectionString:env.RUNTIME_URL,options:'-c TimeZone=Pacific/Honolulu'}),authPool=new pg.Pool({connectionString:env.AUTH_URL});
 const origin='http://localhost:4173',sessions=new Map(),auth=new PostgresStaffSessionAuth(authPool,{allowedOrigins:[origin],fingerprintKey:randomBytes(32)});
 const app=buildApi({pool:runtime,privateFieldEncryptionKey:randomBytes(32),authenticateStaff:r=>auth.authenticateStaff(r),verifyMutationOrigin:(r,p)=>auth.verifyMutationOrigin(r,p),verifyLoginOrigin:r=>auth.verifyLoginOrigin(r),
  createStaffSession:async(r,b)=>{const v=await auth.createStaffSession(r,b);if(v.principal)sessions.set(v.principal.membershipId,v.principal.sessionId);return v;},
  getCurrentPrincipal:p=>auth.getCurrentPrincipal(p),revokeStaffSession:p=>auth.revokeStaffSession(p),updateUserLocale:(p,l)=>auth.updateUserLocale(p,l),switchStaffOrganization:(r,p,o)=>auth.switchStaffOrganization(r,p,o)});
 let blocker;
 try{
  const base=await app.listen({host:'127.0.0.1',port:0});
  if(browserOnly){assert.equal(browser,true);const {verifyTimetableBrowsers}=await import('./production-timetable-browser-runner.mjs');await verifyTimetableBrowsers(base,owner,env);return;}
  async function login(key){const a=f.actors[key],r=await fetch(base+'/auth/session',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:a.email,password:f.password,organizationId:f.org})});assert.equal(r.status,200);
   const csrf=(await r.json()).data.csrfToken,cookie=r.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
   const call=async(path,method='GET',body,key=randomUUID(),withCsrf=true)=>{const headers={origin,cookie,'idempotency-key':key};if(withCsrf)headers['x-csrf-token']=csrf;if(body!==undefined)headers['content-type']='application/json';
    const r=await fetch(base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});return{status:r.status,body:r.status===204?null:await r.json(),cache:r.headers.get('cache-control')};};
   call.session=sessions.get(a.member);assert.ok(call.session);return call;
  }
  const staff=await login('coordinator'),performer=await login('performer'),outsider=await login('outsider');
  const root='/organizations/'+f.org+'/events/'+f.eventId,plan=root+'/timetable',path=plan+'/commands',reason='Synthetic HTTP timetable decision';
  const save={commandId:randomUUID(),action:'save',input:{expectedVersion:0,windows:[{taskId:f.tasks[0],startsAt:'2032-01-01T08:00:00Z',endsAt:'2032-01-01T08:00:00Z'}],reason}};
  const before=await timetableEffects(owner,f.org);
  assert.equal((await fetch(base+plan)).status,401);
  assert.equal((await outsider(plan)).status,403);
  assert.deepEqual((await performer(plan)).body.data,{canManage:false});
  assert.equal((await performer(path,'POST',save)).status,403);
  assert.equal((await staff(path,'POST',save,randomUUID(),false)).status,403);
  for(const bad of [{...save,extra:true},{...save,commandId:123},{...save,input:{...save.input,expectedVersion:'0'}},{...save,input:{...save.input,reason:123}},{...save,input:{...save.input,windows:[{...save.input.windows[0],startsAt:true}]}},{...save,input:{...save.input,windows:[{...save.input.windows[0],extra:true}]}}])assert.equal((await staff(path,'POST',bad)).status,400);
  const empty=await staff(plan);assert.equal(empty.status,200);assert.match(empty.cache,/no-store/);assert.deepEqual(await timetableEffects(owner,f.org),before,'reads/denials mutated facts');
  const key=randomUUID(),saved=await staff(path,'POST',save,key);assert.equal(saved.status,200,JSON.stringify(saved));
  assert.deepEqual((await staff(path,'POST',save,key)).body,saved.body);assert.deepEqual((await staff(path,'POST',save)).body,saved.body);
  let context=(await staff(plan)).body.data;
  const reviewed=await staff(path,'POST',{commandId:randomUUID(),action:'review',input:{expectedVersion:1,reviewFingerprint:context.reviewFingerprint,acknowledgedUnplanned:true,reason}});assert.equal(reviewed.status,200,JSON.stringify(reviewed));
  const published=await staff(path,'POST',{commandId:randomUUID(),action:'publish',input:{expectedVersion:2,sourceFingerprint:reviewed.body.data.sourceFingerprint,reason}});assert.equal(published.status,200,JSON.stringify(published));
  const mine=await performer(root+'/checklist/tasks/'+f.tasks[0]+'/timetable');assert.equal(mine.status,200);assert.deepEqual(Object.keys(mine.body.data).sort(),['label','publishedWindow','taskId']);assert.equal(mine.body.data.publishedWindow.version,3);
  assert.equal((await performer(root+'/checklist/tasks/'+f.tasks[1]+'/timetable')).status,404);
  assert.ok(!JSON.stringify(mine.body).includes('Synthetic cleanup'));assert.ok(!JSON.stringify(mine.body).includes('sourceFingerprint'));
  await owner.query("UPDATE eogp.idempotency_records SET expires_at=created_at+(clock_timestamp()-created_at)/2 WHERE organization_id=$1 AND idempotency_key=$2",[f.org,key]);
  assert.deepEqual((await staff(path,'POST',save,key)).body,saved.body,'cache expiry repeated saved revision');
  await owner.query("UPDATE eogp.idempotency_records SET response_body=jsonb_build_object('data',jsonb_build_object('tampered',true)) WHERE organization_id=$1 AND idempotency_key=$2",[f.org,key]);
  assert.equal((await staff(path,'POST',save,key)).status,409,'tampered cache disclosed');
  console.log('PASS real staff sessions/CSRF/strict JSON/current task projection/non-UTC pool; explicit save/review/publish, zero-effect reads, exact receipt recovery after publication/cache expiry and tamper refusal');
  const mutex='synthetic-timetable-completed-cache:'+f.org;
  await owner.query("CREATE FUNCTION public.ci_timetable_cache_wait() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF NEW.organization_id='"+f.org+"'::uuid AND NEW.operation_id='event.timetable.save' AND NEW.response_status=200 THEN IF NOT EXISTS(SELECT 1 FROM eogp.event_timetable_revisions WHERE organization_id=NEW.organization_id AND command_id=(NEW.response_body->'data'->>'commandId')::uuid) OR NOT EXISTS(SELECT 1 FROM eogp.audit_events WHERE organization_id=NEW.organization_id AND action='event.timetable.draft.v1' AND safe_metadata=NEW.response_body->'data') THEN RAISE EXCEPTION 'Synthetic cache update not after actual effects';END IF;PERFORM pg_advisory_xact_lock(hashtextextended('"+mutex+"',0));END IF;RETURN NEW;END $$");
  await owner.query('CREATE TRIGGER ci_timetable_cache_wait AFTER UPDATE ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION public.ci_timetable_cache_wait()');
  blocker=new pg.Client({connectionString:env.ADMIN_URL});await blocker.connect();const pid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  try{
   const assign=(await owner.query("SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3",[f.org,f.actors.coordinator.member,f.actors.coordinator.role])).rows[0].id;
   for(const [kind,table,id]of [['session','user_sessions',staff.session],['event.manage','user_role_grants',f.plannerGrant],['task.assign','user_role_grants',assign]]){
    const cmd={...save,commandId:randomUUID(),input:{...save.input,expectedVersion:3}};
    await owner.query('UPDATE eogp.'+table+" SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[id]);
    const before=await timetableEffects(owner,f.org),sessionBefore=(await owner.query("SELECT to_jsonb(s)-'expires_at' data FROM eogp.user_sessions s WHERE id=$1",[staff.session])).rows[0].data;
    await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[mutex]);
    const waiting=staff(path,'POST',cmd);let observed=false;const end=Date.now()+8000;
    while(Date.now()<end){if((await owner.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid)) AND query LIKE '%UPDATE eogp.idempotency_records%'",[pid])).rowCount){observed=true;break;}await pause(10);}
    if(!observed){await blocker.query('ROLLBACK');const result=await waiting;assert.fail('Actual completed-cache UPDATE wait not observed: '+JSON.stringify(result));}
    while(!(await owner.query('SELECT expires_at<=clock_timestamp() expired FROM eogp.'+table+' WHERE id=$1',[id])).rows[0].expired)await pause(20);
    await blocker.query('COMMIT');const denied=await waiting;assert.equal(denied.status,403,kind+': '+JSON.stringify(denied));assert.deepEqual(await timetableEffects(owner,f.org),before);
    assert.deepEqual((await owner.query("SELECT to_jsonb(s)-'expires_at' data FROM eogp.user_sessions s WHERE id=$1",[staff.session])).rows[0].data,sessionBefore);
    await owner.query('UPDATE eogp.'+table+' SET expires_at='+(kind==='session'?"clock_timestamp()+interval '1 hour'":'NULL')+' WHERE id=$1',[id]);
   }
  }finally{await blocker.query('ROLLBACK');await owner.query('DROP TRIGGER ci_timetable_cache_wait ON eogp.idempotency_records');await owner.query('DROP FUNCTION public.ci_timetable_cache_wait()');}
  console.log('PASS observed completed-cache UPDATE after actual immutable revision/audit; natural session/event.manage/task.assign expiry fully rolls back revisions/items/audit/outbox/cache and preserves session evidence');
  const injected=randomUUID(),nested=randomUUID(),change={expectedRevision:1,label:'Synthetic late structural change',dueAt:null,assigneeMembershipId:f.actors.performer.member,acknowledgedReassignment:false,reason:'Synthetic final source-change probe'};
  const literal=value=>"'"+String(value).replaceAll("'","''")+"'";
  await owner.query("CREATE FUNCTION public.ci_timetable_cache_source_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF NEW.organization_id="+literal(f.org)+"::uuid AND NEW.operation_id='event.timetable.save' AND NEW.response_status=200 AND NEW.response_body->'data'->>'commandId'="+literal(injected)+" THEN IF NOT EXISTS(SELECT 1 FROM eogp.event_timetable_revisions WHERE organization_id=NEW.organization_id AND command_id="+literal(injected)+"::uuid) THEN RAISE EXCEPTION 'Synthetic source probe not after actual revision';END IF;PERFORM eogp.execute_event_checklist("+[f.org,f.actors.coordinator.member,staff.session,f.eventId,f.tasks[0],nested].map(v=>literal(v)+'::uuid').join(',')+",'update',"+literal(JSON.stringify(change))+"::jsonb);END IF;RETURN NEW;END $$");
  await owner.query('CREATE TRIGGER ci_timetable_cache_source_change AFTER UPDATE ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION public.ci_timetable_cache_source_change()');
  try{const before=await timetableEffects(owner,f.org);const denied=await staff(path,'POST',{...save,commandId:injected,input:{...save.input,expectedVersion:3}});
   assert.equal(denied.status,409,JSON.stringify(denied));assert.deepEqual(await timetableEffects(owner,f.org),before,'late source drift left timetable or nested canonical task effects');
  }finally{await owner.query('DROP TRIGGER ci_timetable_cache_source_change ON eogp.idempotency_records');await owner.query('DROP FUNCTION public.ci_timetable_cache_source_change()');}
  console.log('PASS actual canonical task structural change injected after completed response-cache UPDATE is detected; revision/items/cache and nested task command/history/audit/outbox all roll back');
  if(browser){const {verifyTimetableBrowsers}=await import('./production-timetable-browser-runner.mjs');await verifyTimetableBrowsers(base,owner,env);}
 }finally{if(blocker){await blocker.query('ROLLBACK').catch(()=>{});await blocker.end();}await app.close();await runtime.end();await authPool.end();}
}
