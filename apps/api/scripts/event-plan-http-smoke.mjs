import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import argon2 from 'argon2';
import {buildApi} from '../dist/src/server.js';
import {PostgresStaffSessionAuth} from '../dist/src/session-auth.js';
export async function http(owner,env){
  assert.match((await owner.query('SELECT current_database() n')).rows[0].n,/^eventor_event_plan_[a-f0-9]{16}$/);
  const f=(await owner.query('SELECT value FROM ci_native_plan_fixture')).rows[0].value;
  const password='Synthetic-owned-adoption-only-2026';const encoded=await argon2.hash(password,{type:argon2.argon2id});
  await owner.query('RESET ROLE');let actors;
  try{
    actors=(await owner.query('SELECT m.id,u.email,u.id user_id FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.id=ANY($2::uuid[])',[f.org,[f.actor,f.sourceManager]])).rows;assert.equal(actors.length,2);
    await owner.query('UPDATE eogp.users SET password_hash=$1 WHERE id=ANY($2::uuid[])',[encoded,actors.map(a=>a.user_id)]);
  }finally{await owner.query('SET ROLE eventor_owner');}
  const runtime=new pg.Pool({connectionString:env.RUNTIME_URL}),authPool=new pg.Pool({connectionString:env.AUTH_URL});
  const origin='http://localhost:4173',auth=new PostgresStaffSessionAuth(authPool,{allowedOrigins:[origin],fingerprintKey:randomBytes(32)});
  const issuedSessions=new Map();
  const app=buildApi({pool:runtime,authenticateStaff:r=>auth.authenticateStaff(r),verifyMutationOrigin:(r,p)=>auth.verifyMutationOrigin(r,p),verifyLoginOrigin:r=>auth.verifyLoginOrigin(r),createStaffSession:async(r,b)=>{const result=await auth.createStaffSession(r,b);if(result.principal)issuedSessions.set(result.principal.membershipId,result.principal.sessionId);return result;},getCurrentPrincipal:p=>auth.getCurrentPrincipal(p),revokeStaffSession:p=>auth.revokeStaffSession(p),updateUserLocale:(p,l)=>auth.updateUserLocale(p,l),switchStaffOrganization:(r,p,o)=>auth.switchStaffOrganization(r,p,o)});
  try{
    const base=await app.listen({host:'127.0.0.1',port:0});
    async function login(actor){
      const email=actors.find(a=>a.id===actor).email;
      const response=await fetch(base+'/auth/session',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email,password,organizationId:f.org})});
      assert.equal(response.status,200,'Synthetic actual login failed');const body=await response.json();
      const cookie=response.headers.getSetCookie().map(x=>x.split(';')[0]).join('; '),csrf=body.data.csrfToken;
      const call=async(path,method='GET',value,key=randomUUID(),withCsrf=true)=>{
        const headers={origin,cookie,'idempotency-key':key};if(withCsrf)headers['x-csrf-token']=csrf;if(value!==undefined)headers['content-type']='application/json';
        const r=await fetch(base+path,{method,headers,...(value===undefined?{}:{body:JSON.stringify(value)})});return {status:r.status,body:await r.json(),cache:r.headers.get('cache-control')};
      };call.sessionId=issuedSessions.get(actor);assert.ok(call.sessionId);return call;
    }
    const staff=await login(f.actor),otherSession=await login(f.actor),venueOnly=await login(f.sourceManager);
    const root=`/organizations/${f.org}`,path=`${root}/events/${f.event}/sessions/${f.eventSession}/plan`;
    assert.equal((await fetch(base+path)).status,401);
    assert.equal((await venueOnly(path)).status,403);
    const changedTables=new Set(['event_native_plan_approvals','event_native_plan_reviews','venue_snapshot_shares','event_venue_snapshots','event_venue_snapshot_layers','event_venue_snapshot_objects','event_venue_snapshot_resources','event_session_spaces','audit_events','outbox_events','idempotency_records','user_sessions','user_role_grants']);
    async function unrelated(){
      await owner.query('RESET ROLE');
      try{
        const tables=(await owner.query("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='eogp' AND c.relkind IN('r','p') AND EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='organization_id' AND NOT a.attisdropped) ORDER BY c.relname")).rows.map(row=>row.relname).filter(name=>!changedTables.has(name)&&!name.startsWith('auth_'));
        const result={};for(const name of tables){assert.match(name,/^[a-z0-9_]+$/);result[name]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) data FROM eogp.${name} t WHERE organization_id=$1`,[f.org])).rows[0].data;}return result;
      }finally{await owner.query('SET ROLE eventor_owner');}
    }
    const originalUnrelated=await unrelated();
    const initial=await staff(path);assert.equal(initial.status,200,JSON.stringify(initial));assert.match(initial.cache,/no-store/);
    assert.ok(!JSON.stringify(initial.body).includes('HIDDEN_PROVIDER'));assert.ok(!JSON.stringify(initial.body).includes('PRIVATE unselected'));assert.ok(!JSON.stringify(initial.body).includes('sourceLinks'));
    let choices={revisionId:f.revision,capacityConfirmationId:f.capacity,layerIds:[f.layer],allocationMode:'zone',expectedApprovalId:initial.body.data.currentApprovalId};
    assert.equal((await staff(path+'/review','POST',choices,randomUUID(),false)).status,403,'Actual CSRF boundary absent');
    assert.equal((await staff(path+'/review','POST',{...choices,actorMembershipId:f.actor})).status,400);
    const reviewed=await staff(path+'/review','POST',choices);assert.equal(reviewed.status,200,JSON.stringify(reviewed));
    const firstBody={...choices,commandId:randomUUID(),reviewId:reviewed.body.data.reviewId,fingerprint:reviewed.body.data.fingerprint,confirmed:true},key=randomUUID();
    assert.equal((await otherSession(path+'/adopt','POST',firstBody)).status,409,'Actual independent session reused a review');
    async function business(){
      await owner.query('RESET ROLE');
      try{
        const result={};for(const name of ['event_native_plan_approvals','event_native_plan_reviews','venue_snapshot_shares','event_venue_snapshots','event_venue_snapshot_layers','event_venue_snapshot_objects','event_venue_snapshot_resources','event_session_spaces','audit_events','outbox_events','idempotency_records']){
          result[name]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) data FROM eogp.${name} t WHERE organization_id=$1`,[f.org])).rows[0].data;
        }return result;
      }finally{await owner.query('SET ROLE eventor_owner');}
    }
    assert.match(key,/^[a-f0-9-]{36}$/);
    await owner.query(`CREATE FUNCTION eogp.ci_native_plan_cache_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.operation_id='event.native_plan.adopt' AND NEW.idempotency_key='${key}' THEN RAISE EXCEPTION 'Synthetic cache final-effect failure' USING ERRCODE='XX999';END IF;RETURN NEW;END;$$;
      CREATE TRIGGER ci_native_plan_cache_failure BEFORE UPDATE ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION eogp.ci_native_plan_cache_failure()`);
    try{
      const before=await business();const failed=await staff(path+'/adopt','POST',firstBody,key);assert.equal(failed.status,500,'Forced post-domain cache failure did not occur');
      assert.deepEqual(await business(),before,'Post-domain cache failure retained partial plan/review/audit/outbox/idempotency effects; auth controls excluded');
    }finally{await owner.query('DROP TRIGGER ci_native_plan_cache_failure ON eogp.idempotency_records;DROP FUNCTION eogp.ci_native_plan_cache_failure()');}
    console.log('PASS forced actual HTTP post-domain cache failure: original review and scoped planning/audit/outbox/idempotency facts conserved; auth controls excluded');
    await owner.query('RESET ROLE');let venueGrant;
    try{venueGrant=(await owner.query(`SELECT g.id FROM eogp.user_role_grants g JOIN eogp.role_permissions p ON p.organization_id=g.organization_id AND p.role_id=g.role_id
      WHERE g.organization_id=$1 AND g.membership_id=$2 AND g.revoked_at IS NULL AND p.permission_code='venue.manage'`,[f.org,f.actor])).rows[0].id;}finally{await owner.query('SET ROLE eventor_owner');}
    await owner.query(`CREATE FUNCTION eogp.ci_native_plan_cache_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.operation_id='event.native_plan.adopt' AND NEW.idempotency_key='${key}' THEN PERFORM pg_sleep(1);END IF;RETURN NEW;END;$$;
      CREATE TRIGGER ci_native_plan_cache_wait BEFORE UPDATE ON eogp.idempotency_records FOR EACH ROW EXECUTE FUNCTION eogp.ci_native_plan_cache_wait()`);
    try{
      for(const [kind,table,id] of [['session','user_sessions',staff.sessionId],['event_grant','user_role_grants',f.eventGrant],['venue_grant','user_role_grants',venueGrant]]){
        await owner.query('RESET ROLE');let deadline;
        try{
          deadline=(await owner.query(`SELECT expires_at FROM eogp.${table} WHERE id=$1`,[id])).rows[0].expires_at;
          await owner.query(`UPDATE eogp.${table} SET expires_at=clock_timestamp()+interval '700 milliseconds' WHERE id=$1`,[id]);
        }finally{await owner.query('SET ROLE eventor_owner');}
        try{
          const before=await business();const started=Date.now();const denied=await staff(path+'/adopt','POST',firstBody,key);assert.ok(Date.now()-started>=900,kind+' did not reach the controlled post-domain cache wait');assert.equal(denied.status,403,kind+' natural expiry at actual post-domain cache wait was accepted: '+JSON.stringify(denied));
          assert.deepEqual(await business(),before,kind+' late expiry retained scoped planning/audit/outbox/review/cache effects; auth controls excluded');
        }finally{await owner.query('RESET ROLE');try{await owner.query(`UPDATE eogp.${table} SET expires_at=$1 WHERE id=$2`,[deadline,id]);}finally{await owner.query('SET ROLE eventor_owner');}}
        console.log('PASS actual HTTP '+kind+' natural expiry during post-domain cache wait; scoped final rollback with auth controls excluded');
      }
    }finally{await owner.query('DROP TRIGGER ci_native_plan_cache_wait ON eogp.idempotency_records;DROP FUNCTION eogp.ci_native_plan_cache_wait()');}
    const first=await staff(path+'/adopt','POST',firstBody,key);assert.equal(first.status,200,JSON.stringify(first));assert.ok(!('createdNow' in first.body.data));
    assert.deepEqual((await staff(path+'/adopt','POST',firstBody,key)).body,first.body);
    const resumed=await otherSession(path);assert.equal(resumed.status,200);assert.equal(resumed.body.data.currentApprovalId,first.body.data.approvalId);assert.equal(resumed.body.data.selected.objectBindings.length,1);
    choices={...choices,layerIds:[],expectedApprovalId:first.body.data.approvalId};
    const nextReview=await staff(path+'/review','POST',choices);assert.equal(nextReview.status,200,JSON.stringify(nextReview));
    const second=await staff(path+'/adopt','POST',{...choices,commandId:randomUUID(),reviewId:nextReview.body.data.reviewId,fingerprint:nextReview.body.data.fingerprint,confirmed:true});assert.equal(second.status,200,JSON.stringify(second));
    const usesPath=`${root}/layouts/${f.revision}/plan-approvals`,uses=await venueOnly(usesPath);assert.equal(uses.status,200,JSON.stringify(uses));
    assert.ok(uses.body.data.approvals.length>=2);for(const row of uses.body.data.approvals)assert.equal(row.target,null,'Venue-only login acquired target labels');
    const withdrawPath=`${root}/plan-approvals/${second.body.data.approvalId}/withdraw`,withdrawBody={commandId:randomUUID(),reason:'Synthetic HTTP source withdrawal',confirmed:true},withdrawKey=randomUUID();
    const withdrawn=await venueOnly(withdrawPath,'POST',withdrawBody,withdrawKey);assert.equal(withdrawn.status,200,JSON.stringify(withdrawn));assert.deepEqual((await venueOnly(withdrawPath,'POST',withdrawBody,withdrawKey)).body,withdrawn.body);
    const after=await staff(path);assert.equal(after.status,200);assert.equal(after.body.data.selected.sourceState,'withdrawn');assert.equal(after.body.data.selected.proposal.projection.document,null);assert.ok(after.body.data.history.some(h=>h.receipt.approvalId===first.body.data.approvalId));
    await owner.query('RESET ROLE');
    let sourceGrants;
    try{
      await owner.query('DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND idempotency_key=$2',[f.org,key]);
      sourceGrants=(await owner.query(`UPDATE eogp.user_role_grants g SET revoked_at=clock_timestamp() WHERE g.organization_id=$1 AND g.membership_id=$2 AND g.revoked_at IS NULL
        AND EXISTS(SELECT 1 FROM eogp.role_permissions p WHERE p.organization_id=g.organization_id AND p.role_id=g.role_id AND p.permission_code='venue.manage') RETURNING g.id`,[f.org,f.actor])).rows.map(g=>g.id);assert.ok(sourceGrants.length);
    }finally{await owner.query('SET ROLE eventor_owner');}
    const eventOnly=await staff(path);assert.equal(eventOnly.status,200,JSON.stringify(eventOnly));assert.equal(eventOnly.body.data.selected.canWithdraw,false);
    assert.equal((await staff(usesPath)).status,403);assert.equal((await staff(path+'/adopt','POST',firstBody,key)).status,403,'Historical recovery ignored current source authority');
    await owner.query('RESET ROLE');try{await owner.query('UPDATE eogp.user_role_grants SET revoked_at=NULL WHERE id=ANY($1::uuid[])',[sourceGrants]);}finally{await owner.query('SET ROLE eventor_owner');}
    const recovered=await staff(path+'/adopt','POST',firstBody,key);assert.equal(recovered.status,200,JSON.stringify(recovered));assert.deepEqual(recovered.body,first.body,'Expired-cache recovery overwrote later copy/withdrawal');
    const retained=await staff(path);assert.equal(retained.body.data.currentApprovalId,second.body.data.approvalId);assert.equal(retained.body.data.selected.sourceState,'withdrawn');
    assert.deepEqual(await unrelated(),originalUnrelated,'Adoption/withdrawal changed unrelated scoped source/booking/resource/event/capability/guest/allocation facts; auth controls excluded');
    if(process.argv.includes('--browser')){const {browser}=await import('./event-plan-browser-runner.mjs');await browser(base,f,actors,password);}
    console.log('PASS owned actual HTTP/runtime/auth-session/CSRF/canonical idempotency: explicit review/adopt, independent resume, replacement/history, source-only withdrawal and hidden event labels, EventManage-only copied read, current source recovery authority, original expired-cache receipt after later withdrawal');
  }finally{await app.close();await Promise.all([runtime.end(),authPool.end()]);}
}
