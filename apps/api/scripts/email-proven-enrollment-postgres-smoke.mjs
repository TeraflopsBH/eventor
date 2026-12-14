import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
assert.equal(process.env.EVENTOR_EMAIL_ENROLLMENT_SYNTHETIC,'1','Explicit disposable synthetic probe required');
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),observer=new pg.Client({connectionString:process.env.ADMIN_URL});await owner.connect();await observer.connect();
assert.match((await owner.query('SELECT current_database() name')).rows[0].name,/^eventor_(?:event_copy|email_enrollment)_[a-f0-9]+$/);
const digest=value=>createHash('sha256').update(value).digest('hex'),cipher=Buffer.from('ECP1'+'synthetic-enrollment-probe'.repeat(3));
async function tx(org,operation,client=owner){await client.query('BEGIN');try{await client.query('SET LOCAL ROLE eventor_owner');await client.query("SELECT set_config('app.organization_id',$1,true)",[org]);const result=await operation(client);await client.query('COMMIT');return result;}catch(error){await client.query('ROLLBACK');throw error;}}
async function setup({email=`ci-enrollment-race-${randomUUID()}@example.invalid`,duration=3600000}={}){
 const f={org:randomUUID(),actor:randomUUID(),user:randomUUID(),role:randomUUID(),session:randomUUID(),config:randomUUID(),email,hash:randomBytes(32).toString('hex'),nonce:randomUUID(),intent:randomBytes(32).toString('hex'),expires:new Date(Date.now()+duration).toISOString()};
 await tx(f.org,async c=>{
  await c.query('INSERT INTO eogp.organizations(id,slug,name) VALUES($1,$2,\'Synthetic enrollment race\')',[f.org,'ci-enroll-race-'+f.org]);
  await c.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic race issuer','active')",[f.user,'ci-enroll-issuer-'+f.user+'@example.invalid']);
  await c.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[f.actor,f.org,f.user]);
  await c.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,'CI-ENROLL-RACE','Synthetic race issuer','organization')",[f.role,f.org]);
  await c.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'organization.manage')",[f.org,f.role]);
  await c.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$2)",[f.org,f.actor,f.role]);
  await c.query('INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+interval \'1 hour\')',[f.session,f.user,f.org,f.actor,digest(f.session),digest(f.session+'csrf')]);
  await c.query("INSERT INTO eogp.organization_delivery_config_revisions(id,organization_id,channel,revision,provider,settings,created_by_membership_id) VALUES($1,$2,'email',1,'smtp','{}',$3)",[f.config,f.org,f.actor]);
  await c.query("INSERT INTO eogp.organization_delivery_config_heads(organization_id,channel,revision_id,delivery_enabled) VALUES($1,'email',$2,true)",[f.org,f.config]);
  await c.query("SELECT set_config('app.actor_membership_id',$1,true)",[f.actor]);
  const issued=(await c.query("SELECT eogp.queue_staff_email_enrollment($1,$2,$3,$4,$5,$6,$7,$8,$9,NULL,'en','https://staff.example.invalid',$10) result",[f.org,f.actor,f.session,f.hash,'ci-issue-'+f.nonce,digest(f.email),cipher,f.email,f.expires,f.config])).rows[0].result;f.invitation=issued.invitationId;
 });
 const runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME});await runtime.connect();try{f.review=(await runtime.query('SELECT eogp.review_staff_email_enrollment($1) result',[f.hash])).rows[0].result.reviewFingerprint;}finally{await runtime.end();}return f;
}
async function accept(f,client=null){const c=client??new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME});if(!client)await c.connect();
 try{await c.query('BEGIN');const result=await c.query('SELECT eogp.accept_staff_email_enrollment($1,$2,$3,$4,$5,$6,$7,NULL,NULL,NULL) result',[f.hash,f.review,f.nonce,f.intent,f.email,'Synthetic raced recipient','$argon2id$synthetic-race-only']);await c.query('COMMIT');return {result:result.rows[0].result};}
 catch(error){await c.query('ROLLBACK');return {code:error.code};}finally{if(!client)await c.end();}
}
async function noEffect(f){await tx(f.org,async c=>{assert.equal((await c.query('SELECT id FROM eogp.users WHERE lower(email)=$1',[f.email])).rowCount,0);assert.equal((await c.query('SELECT accepted_at FROM eogp.organization_staff_invitations WHERE id=$1',[f.invitation])).rows[0].accepted_at,null);assert.equal((await c.query("SELECT id FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='organization.staff_enrollment.accepted'",[f.org,f.invitation])).rowCount,0);});}
try{
 // The PID must actually be waiting on our blocker before authority expires.
 const f=await setup(),blocker=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME});await blocker.connect();await runtime.connect();
 try{await blocker.query('BEGIN');await blocker.query('SET LOCAL ROLE eventor_owner');await blocker.query("SELECT set_config('app.organization_id',$1,true)",[f.org]);await blocker.query('SELECT id FROM eogp.organization_staff_invitations WHERE id=$1 FOR UPDATE',[f.invitation]);
  const pid=(await runtime.query('SELECT pg_backend_pid() pid')).rows[0].pid,pending=accept(f,runtime);let blocked=false;
  for(let n=0;n<100;n++){if((await observer.query('SELECT cardinality(pg_blocking_pids($1))>0 blocked',[pid])).rows[0].blocked){blocked=true;break;}await new Promise(r=>setTimeout(r,10));}assert.equal(blocked,true,'Actual invitation wait not observed');
  await blocker.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '100 milliseconds' WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3",[f.org,f.actor,f.role]);await new Promise(r=>setTimeout(r,180));await blocker.query('COMMIT');assert.equal((await pending).code,'42501');await noEffect(f);
 }finally{await blocker.query('ROLLBACK');await blocker.end();await runtime.end();}
 const concurrent=await setup(),pair=await Promise.all([accept(concurrent),accept(concurrent)]);assert.ok(pair.every(r=>r.result),JSON.stringify(pair));assert.deepEqual(pair[0],pair[1]);
 await tx(concurrent.org,async c=>{assert.equal((await c.query('SELECT id FROM eogp.users WHERE email=$1',[concurrent.email])).rowCount,1);assert.equal((await c.query("SELECT id FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='organization.staff_enrollment.accepted'",[concurrent.org,concurrent.invitation])).rowCount,1);});
 const shared=`ci-email-enrollment-shared-${randomUUID()}@example.invalid`,left=await setup({email:shared}),right=await setup({email:shared}),race=await Promise.all([accept(left),accept(right)]);
 assert.equal(race.filter(r=>r.result).length,1);assert.equal(race.filter(r=>r.code==='P2561').length,1);
 assert.equal((await tx(left.org,c=>c.query('SELECT id FROM eogp.users WHERE email=$1',[shared]))).rowCount,1);
 // A natural deadline reached inside the final audit must roll everything back.
 const late=await setup({duration:2200});
 await tx(late.org,async c=>{
  await c.query("CREATE FUNCTION eogp.ci_email_enrollment_late_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='organization.staff_enrollment.accepted' AND NEW.organization_id='"+late.org+"'::uuid THEN PERFORM pg_sleep(3);END IF;RETURN NEW;END;$$");
  await c.query('REVOKE ALL ON FUNCTION eogp.ci_email_enrollment_late_audit() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker');await c.query('CREATE TRIGGER ci_email_enrollment_late_audit BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION eogp.ci_email_enrollment_late_audit()');
 });
 try{assert.ok(Date.parse(late.expires)-Date.now()>1000,'Probe missed its initial finite scope');assert.equal((await accept(late)).code,'42501');await noEffect(late);}finally{await tx(late.org,async c=>{await c.query('DROP TRIGGER ci_email_enrollment_late_audit ON eogp.audit_events');await c.query('DROP FUNCTION eogp.ci_email_enrollment_late_audit()');});}
 const revoked=await setup(),worker=new pg.Client({connectionString:process.env.WORKER_URL});await worker.connect();
 async function workerCall(sql,args){await worker.query('BEGIN');try{await worker.query("SELECT set_config('app.organization_id',$1,true)",[revoked.org]);const r=await worker.query(sql,args);await worker.query('COMMIT');return r.rows;}catch(error){await worker.query('ROLLBACK');throw error;}}
 try{
  const jobs=await workerCall('SELECT * FROM eogp.claim_staff_enrollment_email($1)',[revoked.org]);assert.equal(jobs.length,1);assert.equal(jobs[0].invitation_id,revoked.invitation);
  await tx(revoked.org,async c=>{await c.query("SELECT set_config('app.actor_membership_id',$1,true)",[revoked.actor]);await c.query('SELECT eogp.revoke_staff_membership_invitation($1,$2,$3)',[revoked.org,revoked.actor,revoked.invitation]);});
  await assert.rejects(workerCall('SELECT eogp.assert_staff_enrollment_email_submission($1,$2,$3)',[revoked.org,revoked.invitation,jobs[0].attempt_id]),{code:'42501'});
  await workerCall("SELECT eogp.complete_staff_enrollment_email($1,$2,$3,'failed','ENROLLMENT_UNAVAILABLE')",[revoked.org,revoked.invitation,jobs[0].attempt_id]);
  assert.equal((await workerCall('SELECT * FROM eogp.claim_staff_enrollment_email($1)',[revoked.org])).length,0);
  await assert.rejects(workerCall("SELECT eogp.complete_staff_enrollment_email($1,$2,$3,'submitted',NULL)",[revoked.org,revoked.invitation,jobs[0].attempt_id]),{code:'55000'});
 }finally{await worker.end();}
 console.log('PASS observed invitation wait/current issuer expiry; final-audit natural deadline rolls back account/membership/receipt; exact concurrent one effect; cross-organization email collision creates one identity without reset');
}finally{await owner.query('ROLLBACK');await owner.end();await observer.end();}
