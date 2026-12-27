import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
import {PostgresStaffSessionAuth} from '../dist/src/session-auth.js';
import {manualFixture} from './manual-allocation-fixture.mjs';
import {verifyManualBrowsers} from './manual-allocation-browser-runner.mjs';
import {verifyManualScale} from './manual-allocation-scale-smoke.mjs';

export async function verifyManualHttp(owner,env){
 assert.match((await owner.query('SELECT current_database() name')).rows[0].name,/^eventor_manual_[a-f0-9]+$/);
 const f=await manualFixture(owner,{seating:false});
 await owner.query("SELECT set_config('app.organization_id',$1,false),set_config('app.actor_membership_id',$2,false)",[f.org,f.actor]);
 const runtime=new pg.Pool({connectionString:env.RUNTIME_URL}),authPool=new pg.Pool({connectionString:env.AUTH_URL});
 const origin='http://localhost:4173',auth=new PostgresStaffSessionAuth(authPool,{allowedOrigins:[origin],fingerprintKey:randomBytes(32)});
 const issued=new Map();
 const app=buildApi({pool:runtime,authenticateStaff:r=>auth.authenticateStaff(r),verifyMutationOrigin:(r,p)=>auth.verifyMutationOrigin(r,p),verifyLoginOrigin:r=>auth.verifyLoginOrigin(r),
  createStaffSession:async(r,b)=>{const result=await auth.createStaffSession(r,b);if(result.principal)issued.set(result.principal.membershipId,result.principal.sessionId);return result;},
  getCurrentPrincipal:p=>auth.getCurrentPrincipal(p),revokeStaffSession:p=>auth.revokeStaffSession(p),updateUserLocale:(p,l)=>auth.updateUserLocale(p,l),switchStaffOrganization:(r,p,o)=>auth.switchStaffOrganization(r,p,o)});
 try{
  const base=await app.listen({host:'127.0.0.1',port:0});
  async function login(email,member,fixture=f){
   const r=await fetch(base+'/auth/session',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email,password:fixture.password,organizationId:fixture.org})});assert.equal(r.status,200,'Actual synthetic login failed');
   const csrf=(await r.json()).data.csrfToken,cookie=r.headers.getSetCookie().map(x=>x.split(';')[0]).join('; '),sessionId=issued.get(member);assert.ok(sessionId);
   const call=async(path,method='GET',body,key=randomUUID(),withCsrf=true)=>{
    const headers={origin,cookie,'idempotency-key':key};if(withCsrf)headers['x-csrf-token']=csrf;if(body!==undefined)headers['content-type']='application/json';
    const response=await fetch(base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});return{status:response.status,body:await response.json(),cache:response.headers.get('cache-control')};
   };call.sessionId=sessionId;return call;
  }
  const staff=await login(f.email,f.actor),other=await login(f.email,f.actor),prep=await login(f.prepEmail,f.prep);
  const org='/organizations/'+f.org,event=org+'/events/'+f.eventId,path=event+'/sessions/'+f.sessionId+'/manual-allocation';
  assert.equal((await fetch(base+path)).status,401);assert.equal((await prep(path)).status,403,'EventManage alone gained allocation authority');
  assert.equal((await staff(event+'/seating')).status,403,'Allocator gained EventManage');assert.equal((await staff(event+'/seating/enable','POST',{commandId:randomUUID(),confirmed:true})).status,403);
  let response=await prep(event+'/seating');assert.equal(response.status,200);assert.equal(response.body.data.enabled,false);
  response=await prep(event+'/seating/enable','POST',{commandId:randomUUID(),confirmed:true});assert.equal(response.status,200,JSON.stringify(response));
  response=await staff(org+'/allocation/events');assert.equal(response.status,200,JSON.stringify(response));assert.ok(response.body.data.events.some(e=>e.eventId===f.eventId));
  response=await staff(event+'/allocation/sessions');assert.equal(response.status,200);assert.ok(response.body.data.sessions.some(s=>s.sessionId===f.sessionId));
  assert.equal((await staff('/organizations/'+randomUUID()+'/allocation/events')).status,403);
  const firstWorkspace=await staff(path);assert.equal(firstWorkspace.status,200,JSON.stringify(firstWorkspace));assert.match(firstWorkspace.cache,/no-store/);
  const initial=firstWorkspace.body.data;assert.ok(initial.model.seatingEnabled);assert.equal(initial.model.roster.length,4);
  assert.ok(!JSON.stringify(initial).includes('PRIVATE_SYNTHETIC'));assert.ok(initial.model.roster.every(g=>!Object.hasOwn(g,'rootPersonId')));
  const placement=(i,target)=>({participationId:f.guests[i].participationId,targetId:target});
  const fields={expectedHeadRevisionId:null,expectedPublishedRevisionId:null,expectedContextHash:initial.model.contextHash,assignments:[placement(0,f.seats[0]),placement(1,f.seats[1])]};
  for(const malformed of [{...fields,actorMembershipId:f.prep},{...fields,assignments:[{...fields.assignments[0],admin:true}]},{...fields,expectedContextHash:'nope'}])
   assert.equal((await staff(path+'/preview','POST',malformed)).status,400);
  assert.equal((await staff(path+'?actorId='+f.prep)).status,400);
  assert.equal((await staff(path+'/preview','POST',fields,randomUUID(),false)).status,403);
  response=await staff(path+'/preview','POST',{...fields,assignments:[placement(0,f.seats[0]),placement(1,f.seats[0])]});assert.equal(response.status,200);assert.equal(response.body.data.valid,false);assert.ok(response.body.data.issues.some(i=>i.code==='target_capacity'));
  const body={...fields,commandId:randomUUID(),reason:'Synthetic initial seating review'},key=randomUUID();
  response=await staff(path+'/draft','POST',body,key);assert.equal(response.status,200,JSON.stringify(response));const first=response.body;assert.equal(first.data.assignedCount,2);assert.equal(first.data.unassignedCount,1);assert.equal(Object.hasOwn(first.data,'createdNow'),false);
  assert.deepEqual((await other(path+'/draft','POST',body,key)).body,first,'Exact recovery from another actual session failed');
  let current=(await staff(path)).body.data;
  const reviewFields={expectedHeadRevisionId:current.expectedHeadRevisionId.toUpperCase(),expectedPublishedRevisionId:null,expectedContextHash:current.model.contextHash};
  response=await staff(path+'/review','POST',reviewFields);assert.equal(response.status,200,JSON.stringify(response));const reviewed=response.body.data;assert.equal(reviewed.analysis.unassigned.length,1);
  const pubBody={...reviewFields,commandId:randomUUID(),reviewId:reviewed.reviewId.toUpperCase(),fingerprint:reviewed.fingerprint,acknowledgedUnassignedIds:reviewed.analysis.unassigned.map(g=>g.participationId),confirmed:true},pubKey=randomUUID();
  assert.equal((await other(path+'/publish','POST',pubBody)).status,409,'Review from a different actual session accepted');
  assert.equal((await staff(path+'/publish','POST',{...pubBody,acknowledgedUnassignedIds:[]})).status,409,'Unreviewed unassigned guests accepted');
  response=await staff(path+'/publish','POST',pubBody,pubKey);assert.equal(response.status,200,JSON.stringify(response));const published=response.body;
  current=(await staff(path)).body.data;assert.equal(current.published.revisionId,published.data.revisionId);assert.equal(current.draft,null);
  assert.equal((await staff(path+'/revisions/'+first.data.revisionId)).body.data.analysis.assignments.length,2);
  assert.equal((await staff(path+'/revisions/'+randomUUID())).status,404);
  const history=await staff(path+'/revisions/'+first.data.revisionId);assert.equal(history.body.data.changes[0].reason,body.reason);
  const lockBody={commandId:randomUUID(),expectedHeadRevisionId:current.expectedHeadRevisionId.toUpperCase(),expectedPublishedRevisionId:current.expectedPublishedRevisionId.toUpperCase(),participationId:f.guests[0].participationId.toUpperCase(),targetId:f.seats[0],expectedLockId:null,reason:'Synthetic protected place',confirmed:true};
  response=await staff(path+'/placements/lock','POST',lockBody);assert.equal(response.status,200,JSON.stringify(response));const lockId=response.body.data.lockId;
  current=(await staff(path)).body.data;assert.equal(current.model.locks.length,1);
  const newFields={...fields,expectedHeadRevisionId:current.expectedHeadRevisionId,expectedPublishedRevisionId:current.expectedPublishedRevisionId,expectedContextHash:current.model.contextHash};
  response=await staff(path+'/draft','POST',{...newFields,assignments:[placement(0,f.seats[3])],commandId:randomUUID(),reason:'Synthetic blocked move'});assert.equal(response.status,409);
  const unlockBody={...lockBody,commandId:randomUUID(),expectedLockId:lockId.toUpperCase(),reason:'Synthetic explicit release'};
  response=await staff(path+'/placements/unlock','POST',unlockBody);assert.equal(response.status,200,JSON.stringify(response));
  current=(await staff(path)).body.data;assert.equal(current.model.locks.length,0);
  // Erase only cache rows. Original command journals must still recover after
  // a later publication, lock and release without repeating any business effect.
  await owner.query('RESET ROLE');
  await owner.query('DELETE FROM eogp.idempotency_records WHERE organization_id=$1',[f.org]);
  await owner.query('SET ROLE eventor_owner');
  assert.deepEqual((await other(path+'/draft','POST',body,key)).body,first);
  assert.deepEqual((await other(path+'/publish','POST',pubBody,pubKey)).body,published);
  current=(await staff(path)).body.data;assert.equal(current.expectedPublishedRevisionId,published.data.revisionId);
  assert.equal((await staff(path+'/draft','POST',{...body,reason:'Different command meaning'},randomUUID())).status,409);
  await owner.query('RESET ROLE');
  await owner.query("UPDATE eogp.idempotency_records SET response_body=jsonb_build_object('data',jsonb_build_object('commandId',$3::text)),response_status=200 WHERE organization_id=$1 AND idempotency_key=$2",[f.org,key,randomUUID()]);
  await owner.query('SET ROLE eventor_owner');
  response=await staff(path+'/draft','POST',body,key);assert.equal(response.status,409);assert.equal(response.body.code,'MANUAL_ALLOCATION_RECOVERY_CONFLICT');
  const before=(await owner.query('SELECT count(*)::integer n FROM eogp.event_allocation_revisions WHERE organization_id=$1',[f.org])).rows[0].n;
  await owner.query('RESET ROLE');
  try{
   await owner.query("CREATE FUNCTION public.ci_fail_manual_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='event.manual_allocation.draft.save' THEN RAISE EXCEPTION 'synthetic forced audit failure';END IF;RETURN NEW;END $$");
   await owner.query('CREATE TRIGGER ci_fail_manual_audit BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION public.ci_fail_manual_audit()');
   const failedBody={...newFields,expectedContextHash:current.model.contextHash,assignments:[placement(0,f.seats[3]),placement(1,f.seats[1]),placement(2,f.seats[2])],commandId:randomUUID(),reason:'Synthetic transaction rollback'};
   const failedKey=randomUUID();response=await staff(path+'/draft','POST',failedBody,failedKey);assert.equal(response.status,500,JSON.stringify(response));
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.event_allocation_revisions WHERE organization_id=$1',[f.org])).rows[0].n,before);
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.event_manual_allocation_commands WHERE organization_id=$1 AND command_id=$2',[f.org,failedBody.commandId])).rows[0].n,0);
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.idempotency_records WHERE organization_id=$1 AND idempotency_key=$2',[f.org,failedKey])).rows[0].n,0);
  }finally{await owner.query('DROP TRIGGER IF EXISTS ci_fail_manual_audit ON eogp.audit_events');await owner.query('DROP FUNCTION IF EXISTS public.ci_fail_manual_audit()');await owner.query('SET ROLE eventor_owner');}
  for(const point of ['outbox','deferred','cache']){
   await owner.query('RESET ROLE');const beforeEffects=await effects();
   const table=point==='outbox'?'outbox_events':point==='cache'?'idempotency_records':'event_manual_allocation_metadata';
   try{
    await owner.query(`CREATE FUNCTION public.ci_fail_manual_effect() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic forced ${point} failure';END $$`);
    const condition=point==='outbox'?"NEW.topic='event.manual_allocation.changed.v1'":point==='cache'?"NEW.operation_id='event.manual_allocation.draft.save'":'true';
    await owner.query(`CREATE ${point==='deferred'?'CONSTRAINT ':''}TRIGGER ci_fail_manual_effect ${point==='deferred'?'AFTER':'BEFORE'} INSERT ON eogp.${table} ${point==='deferred'?'DEFERRABLE INITIALLY DEFERRED':''} FOR EACH ROW WHEN (NEW.organization_id='${f.org}'::uuid AND ${condition}) EXECUTE FUNCTION public.ci_fail_manual_effect()`);
    const failedBody={...newFields,expectedContextHash:current.model.contextHash,assignments:[placement(0,f.seats[3]),placement(1,f.seats[1]),placement(2,f.seats[2])],commandId:randomUUID(),reason:'Synthetic forced '+point+' rollback'};
    const refused=await staff(path+'/draft','POST',failedBody,randomUUID());assert.equal(refused.status,500,JSON.stringify(refused));assert.deepEqual(await effects(),beforeEffects,point+' failure retained a business/audit/outbox/cache effect');
   }finally{await owner.query(`DROP TRIGGER IF EXISTS ci_fail_manual_effect ON eogp.${table}`);await owner.query('DROP FUNCTION IF EXISTS public.ci_fail_manual_effect()');await owner.query('SET ROLE eventor_owner');}
   console.log('PASS real HTTP forced '+point+' failure rolls back complete command/artifact/audit/outbox/cache effects');
  }
  // Exercise the API's final check after the generic idempotency cache write,
  // rather than only the SQL function's earlier final check.
  await owner.query('RESET ROLE');
  await owner.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='guest.read'",[f.org,f.role]);
  const readRole=randomUUID();await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,'CI-HTTP-GUEST','Synthetic independent guest reader','event')",[readRole,f.org]);
  await owner.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'guest.read')",[f.org,readRole]);
  const readGrant=(await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$5) RETURNING id",[f.org,f.actor,readRole,f.eventId,f.prep])).rows[0].id;
  const allocationGrant=(await owner.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL',[f.org,f.actor,f.role])).rows[0].id;
  const blocker=new pg.Client({connectionString:env.ADMIN_URL});await blocker.connect();const blockerPid=(await blocker.query('SELECT pg_backend_pid() id')).rows[0].id;
  const pause=ms=>new Promise(r=>setTimeout(r,ms)),mutex='ci:manual-cache-final:'+f.org;
  async function effects(){const value={};for(const table of ['event_allocation_revisions','event_allocations','event_allocation_locks','event_manual_allocation_commands','event_manual_allocation_metadata','event_manual_allocation_reviews','audit_events','outbox_events','idempotency_records'])value[table]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') rows FROM eogp.${table} t WHERE organization_id=$1`,[f.org])).rows[0].rows;return value;}
  try{
   await owner.query(`CREATE FUNCTION public.ci_manual_cache_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='${f.org}'::uuid AND NEW.operation_id='event.manual_allocation.draft.save' THEN PERFORM pg_advisory_xact_lock(hashtextextended('${mutex}',0));END IF;RETURN NEW;END $$`);
   await owner.query('CREATE TRIGGER ci_manual_cache_wait BEFORE INSERT ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION public.ci_manual_cache_wait()');
   for(const kind of ['session','allocation.manage','guest.read']){
    const table=kind==='session'?'user_sessions':'user_role_grants',id=kind==='session'?staff.sessionId:kind==='allocation.manage'?allocationGrant:readGrant;
    await owner.query(`UPDATE eogp.${table} SET expires_at=clock_timestamp()+interval '2500 milliseconds' WHERE id=$1`,[id]);const beforeEffects=await effects();
    await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[mutex]);
    const finalBody={...newFields,expectedContextHash:current.model.contextHash,assignments:[placement(0,f.seats[3]),placement(1,f.seats[1]),placement(2,f.seats[2])],commandId:randomUUID(),reason:'Synthetic final cache wait '+kind};
    const waiting=staff(path+'/draft','POST',finalBody,randomUUID());let observed=false;const until=Date.now()+6000;
    while(Date.now()<until){if((await owner.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))) waiting",[blockerPid])).rows[0].waiting){observed=true;break;}await pause(10);}
    if(!observed){await blocker.query('ROLLBACK');await waiting;assert.fail('Final cache lock wait was not observed for '+kind);}
    while(!(await owner.query(`SELECT expires_at<=clock_timestamp() expired FROM eogp.${table} WHERE id=$1`,[id])).rows[0].expired)await pause(20);
    await blocker.query('COMMIT');const refused=await waiting;assert.equal(refused.status,403,kind+' expired at final cache wait was accepted: '+JSON.stringify(refused));assert.deepEqual(await effects(),beforeEffects,kind+' final expiry retained a draft/journal/audit/outbox/cache effect');
    await owner.query(`UPDATE eogp.${table} SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1`,[id]);
    console.log('PASS real HTTP observed final cache wait and natural '+kind+' expiry; complete command/artifact/audit/outbox/cache rollback');
   }
   // Give a newly inserted synthetic review a short remaining lifetime, then
   // observe its natural expiry while the publication waits at its cache write.
   const draftBody={...newFields,expectedContextHash:current.model.contextHash,commandId:randomUUID(),reason:'Synthetic review-expiry prerequisite draft'};
   let r=await staff(path+'/draft','POST',draftBody);assert.equal(r.status,200,JSON.stringify(r));const expiringHead=r.body.data.revisionId;
   await owner.query("CREATE FUNCTION public.ci_manual_short_review() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.reviewed_at:=clock_timestamp()-interval '15 minutes'+interval '2 seconds';RETURN NEW;END $$");
   let reviewed;
   try{
    await owner.query(`CREATE TRIGGER ci_manual_short_review BEFORE INSERT ON eogp.event_manual_allocation_reviews FOR EACH ROW WHEN (NEW.organization_id='${f.org}'::uuid) EXECUTE FUNCTION public.ci_manual_short_review()`);
    r=await staff(path+'/review','POST',{expectedHeadRevisionId:expiringHead,expectedPublishedRevisionId:current.expectedPublishedRevisionId,expectedContextHash:current.model.contextHash});assert.equal(r.status,200,JSON.stringify(r));reviewed=r.body.data;
   }finally{await owner.query('DROP TRIGGER IF EXISTS ci_manual_short_review ON eogp.event_manual_allocation_reviews');await owner.query('DROP FUNCTION IF EXISTS public.ci_manual_short_review()');}
   await owner.query(`CREATE OR REPLACE FUNCTION public.ci_manual_cache_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id='${f.org}'::uuid AND NEW.operation_id='event.manual_allocation.plan.publish' THEN PERFORM pg_advisory_xact_lock(hashtextextended('${mutex}',0));END IF;RETURN NEW;END $$`);
   const beforeReviewExpiry=await effects();await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[mutex]);
   const waiting=staff(path+'/publish','POST',{expectedHeadRevisionId:expiringHead,expectedPublishedRevisionId:current.expectedPublishedRevisionId,expectedContextHash:current.model.contextHash,commandId:randomUUID(),reviewId:reviewed.reviewId,fingerprint:reviewed.fingerprint,acknowledgedUnassignedIds:reviewed.analysis.unassigned.map(g=>g.participationId),confirmed:true});
   let observed=false;const until=Date.now()+6000;while(Date.now()<until){if((await owner.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))) waiting",[blockerPid])).rows[0].waiting){observed=true;break;}await pause(10);}
   if(!observed){await blocker.query('ROLLBACK');await waiting;assert.fail('Publication final-cache wait was not observed');}
   while(!(await owner.query("SELECT reviewed_at+interval '15 minutes'<=clock_timestamp() expired FROM eogp.event_manual_allocation_reviews WHERE organization_id=$1 AND review_id=$2",[f.org,reviewed.reviewId])).rows[0].expired)await pause(20);
   await blocker.query('COMMIT');const refused=await waiting;assert.equal(refused.status,409,JSON.stringify(refused));assert.equal(refused.body.code,'MANUAL_ALLOCATION_CHANGED');assert.deepEqual(await effects(),beforeReviewExpiry,'Expired publication review retained final effects');
   r=await staff(path+'/draft/discard','POST',{commandId:randomUUID(),expectedHeadRevisionId:expiringHead,expectedPublishedRevisionId:current.expectedPublishedRevisionId,reason:'Synthetic expired-review draft cleanup',confirmed:true});assert.equal(r.status,200,JSON.stringify(r));current=(await staff(path)).body.data;
   console.log('PASS real HTTP observed publication final-cache wait and natural review expiry with complete publication/audit/outbox/cache rollback and retained draft');
  }finally{await blocker.query('ROLLBACK').catch(()=>{});await blocker.end();await owner.query('DROP TRIGGER IF EXISTS ci_manual_cache_wait ON eogp.idempotency_records');await owner.query('DROP FUNCTION IF EXISTS public.ci_manual_cache_wait()');await owner.query('SET ROLE eventor_owner');}
  const cleanup={commandId:randomUUID(),expectedHeadRevisionId:current.expectedHeadRevisionId,expectedPublishedRevisionId:current.expectedPublishedRevisionId,reason:'Synthetic publication withdrawal',confirmed:true};
  response=await staff(path+'/publication/withdraw','POST',cleanup);assert.equal(response.status,200,JSON.stringify(response));
  assert.equal((await staff(path)).body.data.published,null);
  assert.equal((await staff(path+'/revisions/'+published.data.revisionId)).body.data.analysis.assignments.length,2);
  await owner.query('RESET ROLE');
  await owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL',[f.org,f.actor]);
  await owner.query('SET ROLE eventor_owner');
  assert.equal((await staff(path)).status,403);assert.equal((await staff(path+'/publish','POST',pubBody,pubKey)).status,403,'Lost authority recovered private cache');
  console.log('PASS actual HTTP/login/CSRF, independent scoped indexes, explicit seating, capacity diagnostics, reasoned saved draft, exact review/unassigned publication, uppercase UUIDs, history, locks, later cache-expired recovery, cache-integrity refusal, audit rollback and revoked authority');
  await verifyManualScale(owner,login);
  if(env.EVENTOR_MANUAL_ALLOCATION_BROWSERS==='1')await verifyManualBrowsers(base,owner,env);
  return f;
 }finally{await app.close();await runtime.end();await authPool.end();}
}
