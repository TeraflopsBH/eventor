import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import pg from 'pg';
import {STAFF_SESSION_COOKIE,STAFF_CSRF_COOKIE} from '../dist/src/session-auth.js';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function verifyAdmissionFinalRollback(owner,env,{f,actors,request,command,root,raw,issuerPurpose,leaseDetails}){
 assert.match((await owner.query('SELECT current_database() name')).rows[0].name,/^eventor_admission_[a-f0-9]{16}$/);
 const {org,eventId,sessionId,members}=f,{gate,issuer}=actors;
 const tables=['persons','event_participations','event_admission_commands','event_admission_purposes','admission_station_revisions','admission_station_devices','admission_operator_leases','admission_credentials','admission_credential_details','admission_credential_transitions','admission_validation_reviews','admission_validation_windows','admission_arrival_effects','checkin_attempts','attendance_records','audit_events','outbox_events','idempotency_records'];
 async function state(){const out={};for(const table of tables){const rows=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]')::text value FROM eogp.${table} t WHERE organization_id=$1`,[org])).rows[0].value;out[table]=createHash('sha256').update(rows).digest('hex');}return out;}
 let lease;
 async function renew(seconds=900){const response=await request(gate,root+'/gate');assert.equal(response.status,200);const d=response.body.data.devices.find(d=>d.thisDevice&&!d.revoked);assert.ok(d);
  const opened=await command(gate,'lease.open',{...leaseDetails,expectedPreviousLeaseId:d.previousLeaseId,durationSeconds:seconds});assert.equal(opened.status,200);lease=opened.body.data;return lease;}
 async function review(value=raw){const r=await request(gate,root+'/validate','POST',{requestId:randomUUID(),leaseId:lease.leaseId,credential:value});assert.equal(r.status,200);assert.equal(r.body.data.outcome,'ready');return r.body.data;}
 async function dropHooks(){for(const [table,name] of [['audit_events','test_admission_audit'],['outbox_events','test_admission_outbox'],['attendance_records','test_admission_deferred'],['idempotency_records','test_admission_cache']])await owner.query(`DROP TRIGGER IF EXISTS ${name} ON eogp.${table}`);await owner.query('DROP FUNCTION IF EXISTS eogp.test_admission_final_hook()');}
 async function hook(mode,operation='gate.arrive',key=null){await dropHooks();const condition=mode==='audit'?`NEW.organization_id='${org}'::uuid AND NEW.action='event.admission.${operation}'`:mode==='outbox'?`NEW.organization_id='${org}'::uuid AND NEW.topic='event.admission.changed.v1'`:mode==='deferred'?`NEW.organization_id='${org}'::uuid`:`NEW.organization_id='${org}'::uuid AND NEW.operation_id='event.online_admission.${operation}' AND NEW.response_status IS NOT NULL`;
  const effect=key?`PERFORM pg_advisory_xact_lock(${key}::bigint);`:`RAISE EXCEPTION 'synthetic mandatory admission effect failure' USING ERRCODE='P2699';`;
  await owner.query(`CREATE FUNCTION eogp.test_admission_final_hook() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$ BEGIN IF ${condition} THEN ${effect} END IF;RETURN NEW;END;$$`);
  const sql=mode==='cacheDeferred'?'CREATE CONSTRAINT TRIGGER test_admission_cache AFTER UPDATE ON eogp.idempotency_records DEFERRABLE INITIALLY DEFERRED':mode==='deferred'?'CREATE CONSTRAINT TRIGGER test_admission_deferred AFTER INSERT ON eogp.attendance_records DEFERRABLE INITIALLY DEFERRED':mode==='audit'?'CREATE TRIGGER test_admission_audit BEFORE INSERT ON eogp.audit_events':mode==='outbox'?'CREATE TRIGGER test_admission_outbox BEFORE INSERT ON eogp.outbox_events':'CREATE TRIGGER test_admission_cache BEFORE UPDATE ON eogp.idempotency_records';
  await owner.query(sql+' FOR EACH ROW EXECUTE FUNCTION eogp.test_admission_final_hook()');
 }
 const blocker=new pg.Client({connectionString:env.ADMIN_URL});await blocker.connect();const blockerPid=(await blocker.query('SELECT pg_backend_pid() id')).rows[0].id;
 async function observed(){const end=Date.now()+8000;while(Date.now()<end){const row=(await owner.query("SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))",[blockerPid])).rows[0];if(row)return;await pause(10);}throw Error('Actual final idempotency-cache wait was not observed');}
 async function expiresAt(value){while(!(await owner.query('SELECT clock_timestamp()>$1::timestamptz expired',[value])).rows[0].expired)await pause(20);}
 async function heldFailure(label,deadline,invoke,operation='gate.arrive',mode='cache'){
  const key=BigInt('0x'+randomUUID().replaceAll('-','').slice(0,14)).toString();await hook(mode,operation,key);
  const before=await state();await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock($1::bigint)',[key]);
  let pending;try{pending=invoke();await observed();await expiresAt(deadline);await blocker.query('COMMIT');const response=await pending;assert.ok([403,409].includes(response.status),label+' accepted or failed outside the expected current-source boundary');assert.deepEqual(await state(),before,label+' left durable effects');}
  finally{await blocker.query('ROLLBACK').catch(()=>{});if(pending)await pending.catch(()=>{});await dropHooks();}
  console.log('PASS observed final cache wait: '+label+' naturally expires; exact roster/credential/attempt/attendance/journal/audit/outbox/cache rollback');
 }
 async function newGuest(){const person=randomUUID(),participation=randomUUID();await owner.query('BEGIN');try{
  await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,members.supervisor.member]);
  await owner.query("INSERT INTO eogp.persons(id,organization_id,first_name,last_name,display_name,created_by_membership_id) VALUES($1,$2,'Synthetic','Final guard','Synthetic final guard guest',$3)",[person,org,members.supervisor.member]);
  await owner.query("INSERT INTO eogp.event_participations(id,organization_id,event_id,person_id,status,added_by_membership_id,person_identity_snapshot) VALUES($1,$2,$3,$4,'eligible',$5,$6::jsonb)",[participation,org,eventId,person,members.supervisor.member,JSON.stringify({firstName:'Synthetic',lastName:'Final guard',displayName:'Synthetic final guard guest'})]);await owner.query('COMMIT');return participation;
 }catch(error){await owner.query('ROLLBACK');throw error;}}
 const arrival=(r)=>command(gate,'gate.arrive',{leaseId:lease.leaseId,reviewId:r.reviewId,confirmed:true});
 try{
  await renew();
  for(const mode of ['audit','outbox','deferred','cache']){const r=await review();await hook(mode);const before=await state();const response=await arrival(r);assert.equal(response.status,500);assert.deepEqual(await state(),before,mode+' failure left effects');await dropHooks();}
  console.log('PASS mandatory audit/outbox/deferred/idempotency-cache failures roll back all online admission artifacts');
  const staffToken=gate.cookie.split('; ').find(c=>c.startsWith(STAFF_SESSION_COOKIE+'='))?.split('=')[1];assert.ok(staffToken);
  const staff=(await owner.query('SELECT id,expires_at FROM eogp.user_sessions WHERE organization_id=$1 AND membership_id=$2 AND session_token_sha256=$3',[org,members.gate.member,createHash('sha256').update(staffToken).digest('hex')])).rows[0];
  let r=await review();const sessionDeadline=(await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1 RETURNING expires_at",[staff.id])).rows[0].expires_at;
  try{await heldFailure('actual staff session',sessionDeadline,()=>arrival(r));}finally{await owner.query('UPDATE eogp.user_sessions SET expires_at=$2 WHERE id=$1',[staff.id,staff.expires_at]);}
  // Capture the short-lived authorization basis in a newly reviewed lease,
  // rather than mutating an immutable lease or pretending a stale one is valid.
  const grant=(await owner.query('SELECT expires_at FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[org,members.gate.grant])).rows[0];
  const roleDeadline=(await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '3 seconds' WHERE organization_id=$1 AND id=$2 RETURNING expires_at",[org,members.gate.grant])).rows[0].expires_at;
  try{await renew();r=await review();await heldFailure('supporting event permission and its bounded lease',roleDeadline,()=>arrival(r));}finally{await owner.query('UPDATE eogp.user_role_grants SET expires_at=$3 WHERE organization_id=$1 AND id=$2',[org,members.gate.grant,grant.expires_at]);}
  await renew(2);r=await review();await heldFailure('independently requested short operator lease',lease.expiresAt,()=>arrival(r));await renew();
  await renew(2);r=await review();await heldFailure('lease at deferred idempotency-cache constraint',lease.expiresAt,()=>arrival(r),'gate.arrive','cacheDeferred');await renew();
  const participation=await newGuest(),credentialDeadline=new Date(Date.now()+3000).toISOString();
  const issued=await command(issuer,'pass.issue',{purposeId:issuerPurpose,participationId:participation,expectedCredentialId:null,validFrom:f.startsAt,expiresAt:credentialDeadline,reason:'Synthetic expiring pass fixture',confirmed:true});assert.equal(issued.status,200);assert.equal(typeof issued.body.oneShotCredential,'string');
  r=await review(issued.body.oneShotCredential);await heldFailure('presented credential and its bounded review',credentialDeadline,()=>arrival(r));
  // A legitimate workspace-rotation lineage can inherit an older sign-in time.
  // This synthetic session fixture exercises that actual session's proof, even
  // though another real login has freshly updated the global account timestamp.
  const proofSession=randomUUID(),sessionToken=randomBytes(32).toString('base64url'),csrfToken=randomBytes(32).toString('base64url');
  const proof=(await owner.query("INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at,authenticated_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '1 hour',statement_timestamp()-interval '15 minutes'+interval '3 seconds') RETURNING authenticated_at+interval '15 minutes' deadline",[proofSession,members.issuer.user,org,members.issuer.member,createHash('sha256').update(sessionToken).digest('hex'),createHash('sha256').update(csrfToken).digest('hex')])).rows[0];
  const inherited={cookie:STAFF_SESSION_COOKIE+'='+sessionToken+'; '+STAFF_CSRF_COOKIE+'='+csrfToken,csrf:csrfToken,device:''},proofGuest=await newGuest();
  await heldFailure('session-specific recent sign-in proof',proof.deadline,()=>command(inherited,'pass.issue',{purposeId:issuerPurpose,participationId:proofGuest,expectedCredentialId:null,validFrom:f.startsAt,expiresAt:f.endsAt,reason:'Synthetic inherited near-expiry sign-in',confirmed:true}),'pass.issue');
  await renew();r=await review();console.log('Waiting for the real two-minute review deadline; no runtime clock or timeout override');
  while((await owner.query('SELECT extract(epoch FROM ($1::timestamptz-clock_timestamp())) seconds',[r.expiresAt])).rows[0].seconds>5)await pause(500);
  await heldFailure('real two-minute validation review (otherwise live lease/pass/session)',r.expiresAt,()=>arrival(r));
  await renew();return lease;
 }finally{await blocker.query('ROLLBACK').catch(()=>{});await blocker.end();await dropHooks();}
}
