// Synthetic publication boundary: real runtime execution; old engines stay private.
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import argon2 from 'argon2';
import {buildApi} from '../dist/src/server.js';
import {createAmendmentCommercialFixture} from './booking-amendment-review-fixture.mjs';
import {encryptContactValue} from '../dist/src/contact-crypto.js';
assert.deepEqual(process.argv.slice(2),['--synthetic-only']);
const org='11111111-1111-4111-8111-111111111111',key=Buffer.alloc(32,84),runtimeUrl=process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL;
assert.ok(process.env.MIGRATOR_URL&&runtimeUrl);
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:runtimeUrl}),observer=new pg.Client({connectionString:process.env.MIGRATOR_URL});let source,actorOverride=null;
const pool=new pg.Pool({connectionString:runtimeUrl});
const api=buildApi({pool,authenticateStaff:async()=>({organizationId:org,membershipId:actorOverride??source.creator,userId:actorOverride??source.creator}),verifyMutationOrigin:async()=>true,privateFieldEncryptionKey:key,contactEncryptionKey:key,bookingCapabilityKey:key});
const headers=()=>({'idempotency-key':source.nonce});
const hash=()=>randomBytes(32).toString('hex');
async function tx(c,fn,actor=source.creator){await c.query('BEGIN');try{await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor??'']);const result=await fn();await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}}
async function createManager(scope='organization'){
 const manager={user:randomUUID(),actor:randomUUID(),role:randomUUID(),email:'synthetic-manager-'+randomUUID()+'@example.invalid'};
 await tx(owner,async()=>{
  await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic retained link manager','active')",[manager.user,manager.email]);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[manager.actor,org,manager.user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic retained link management',$4)",[manager.role,org,'CI-LINKS-'+manager.role,scope]);
  await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.manage')",[org,manager.role]);
  await owner.query('INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES($1,$2,$3,$4,$5,$6)',[org,manager.actor,manager.role,scope,scope==='booking'?source.booking:null,source.creator]);
 });return manager;
}
async function authorityWait(operation,kind){
 const action=operation==='status'?'booking.amendment.offer_issues.read':operation==='reference'?'booking.amendment.issue_reference.read':'booking.amendment.offer_link.material_read',aggregate=operation==='reference'?source.booking:source.offer,hook='ci_publication_'+randomUUID().replaceAll('-',''),lock=Math.floor(Math.random()*2147483647);
 const grants=await tx(owner,async()=>(await owner.query("SELECT g.id,g.expires_at FROM eogp.user_role_grants g JOIN eogp.role_permissions p ON p.organization_id=g.organization_id AND p.role_id=g.role_id WHERE g.organization_id=$1 AND g.membership_id=$2 AND g.revoked_at IS NULL AND p.permission_code='booking.manage' AND g.scope_kind='organization'",[org,source.creator])).rows);
 assert.ok(grants.length);assert.ok(grants.every(g=>g.expires_at===null));
 const count=()=>tx(owner,async()=>(await owner.query('SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action=$3',[org,aggregate,action])).rows[0].n);
 let pending;
 try{
  if(kind==='audit')await tx(owner,async()=>{await owner.query(`CREATE FUNCTION eogp.${hook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN PERFORM pg_advisory_xact_lock(24154,${lock});RETURN NEW;END;$$`);await owner.query(`REVOKE ALL ON FUNCTION eogp.${hook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);await owner.query(`CREATE TRIGGER ${hook} BEFORE INSERT ON eogp.audit_events FOR EACH ROW WHEN(NEW.action='${action}' AND NEW.aggregate_id='${aggregate}'::uuid) EXECUTE FUNCTION eogp.${hook}()`);});
  await tx(owner,()=>owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND id=ANY($2::uuid[])",[org,grants.map(g=>g.id)]));const before=await count();
  await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);
  if(kind==='audit')await owner.query('SELECT pg_advisory_xact_lock(24154,$1)',[lock]);
  else if(kind==='booking')await owner.query('SELECT id FROM eogp.booking_records WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,source.booking]);
  else if(kind==='offer')await owner.query('SELECT id FROM eogp.booking_offers WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,source.offer]);
  else await owner.query('SELECT id FROM eogp.external_action_capabilities WHERE organization_id=$1 AND token_sha256=$2 FOR UPDATE',[org,source.hash]);
  pending=tx(runtime,()=>operation==='status'?runtime.query('SELECT eogp.read_booking_amendment_offer_issues($1,$2,$3,NULL)',[org,source.offer,source.creator]):operation==='reference'?runtime.query('SELECT eogp.read_booking_amendment_issue_reference($1,$2,$3,$4)',[org,source.booking,source.request,source.creator]):runtime.query('SELECT eogp.read_booking_amendment_offer_link_material($1,$2,$3,$4)',[org,source.offer,source.issue.issueId,source.creator])).then(value=>({value}),error=>({error}));
  let observed=false;for(let n=0;n<200;n++){if((await observer.query('SELECT pg_blocking_pids($1) blockers',[runtime.processID])).rows[0].blockers.includes(owner.processID)){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(observed,'Expected observed publication wait');
  const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM min(expires_at)-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=ANY($2::uuid[])',[org,grants.map(g=>g.id)])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+80));await owner.query('ROLLBACK');assert.equal((await pending).error?.code,'42501');assert.equal(await count(),before);
  console.log(`PASS current authority expires behind observed ${operation}/${kind} wait; no credential/read receipt or partial audit escapes`);
 }finally{
  await owner.query('ROLLBACK');if(pending)await pending;await runtime.query('ROLLBACK');
  await tx(owner,async()=>{await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=ANY($2::uuid[])',[org,grants.map(g=>g.id)]);if(kind==='audit'){await owner.query(`DROP TRIGGER IF EXISTS ${hook} ON eogp.audit_events`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${hook}()`);}});
 }
}
async function fixture(customer,prepareOnly=false,sourceSeconds=null){
 source=await createAmendmentCommercialFixture(owner,{org,key,sourceSeconds});source.hash=hash();source.contact=randomUUID();
 await tx(owner,()=>owner.query("INSERT INTO eogp.booking_party_contacts(id,organization_id,booking_id,party_role,display_name_ciphertext,email_hash,email_ciphertext) VALUES($1,$2,$3,'authorized_booking_contact',$4,$5,$6)",[source.contact,org,source.booking,encryptContactValue('Synthetic recorded publication recipient',key,{organizationId:org,contactKind:'other'}),randomUUID(),encryptContactValue('synthetic-publication@example.invalid',key,{organizationId:org,contactKind:'email'})]));
 const review=await tx(runtime,async()=>(await runtime.query('SELECT eogp.read_booking_amendment_recipient_review($1,$2,$3,0) data',[org,source.offer,source.creator])).rows[0].data);
 await tx(runtime,()=>runtime.query("SELECT eogp.record_booking_amendment_recipient_authorization($1,$2,$3,'authorize',$4,$5,true)",[org,source.offer,source.creator,source.contact,review.contacts.find(c=>c.contactId===source.contact).selectionFingerprint]));
 const issuer=customer?runtime:owner;
 source.nonce=randomUUID();
 if(prepareOnly)return;
 if(customer){
  const reviewed=await api.inject({method:'GET',url:`/booking-offers/${source.offer}/amendment-issue-review`});assert.equal(reviewed.statusCode,200);
  source.proof=reviewed.json().data.issueFingerprint;
  const input={method:'POST',url:`/booking-offers/${source.offer}/amendment-issue`,headers:headers(),payload:{reviewFingerprint:source.proof,publicationConfirmed:true}};
  const issued=await api.inject(input);assert.equal(issued.statusCode,201);source.issue=issued.json().data;source.token=source.issue.acceptanceToken;source.hash=createHash('sha256').update(source.token).digest('hex');
  const replay=await api.inject(input);assert.equal(replay.statusCode,201);assert.deepEqual(replay.json().data,source.issue);
  const cached=await tx(owner,async()=>(await owner.query('SELECT response_body FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_id=$2 AND idempotency_key=$3',[org,source.creator,source.nonce])).rows);
  assert.ok(cached.length);assert.ok(!JSON.stringify(cached).includes(source.token));assert.ok(!JSON.stringify(cached).includes('acceptanceToken'));
  const link=await api.inject({method:'POST',url:`/booking-offers/${source.offer}/amendment-issues/${source.issue.issueId}/link`,payload:{}});assert.equal(link.statusCode,200);assert.deepEqual(link.json().data,source.issue);
  assert.ok(!JSON.stringify(link.json()).includes('derivationNonce'));assert.ok(!JSON.stringify(link.json()).includes('expectedTokenHash'));assert.equal(link.headers['cache-control'],'no-store, private');
  const rotated=buildApi({pool,authenticateStaff:async()=>({organizationId:org,membershipId:source.creator,userId:source.creator}),verifyMutationOrigin:async()=>true,bookingCapabilityKey:Buffer.alloc(32,85)});
  try{const unavailable=await rotated.inject({method:'POST',url:`/booking-offers/${source.offer}/amendment-issues/${source.issue.issueId}/link`,payload:{}});assert.equal(unavailable.statusCode,503);assert.ok(!unavailable.body.includes(source.token));}finally{await rotated.close();}
  return;
 }
 source.issue=await tx(issuer,async()=>{
  const proof=(await issuer.query('SELECT eogp.read_booking_amendment_offer_issue_review($1,$2,$3) data',[org,source.offer,source.creator])).rows[0].data.reviewFingerprint;
  const command=customer?'SELECT eogp.issue_booking_amendment_offer_agreement($1,$2,$3,$4,$5,$6) data':'SELECT eogp.issue_booking_amendment_offer($1,$2,$3,$4,$5) data';
  return(await issuer.query(command,[org,source.offer,source.creator,proof,source.hash,...(customer?[source.nonce]:[])])).rows[0].data;
 });
}
async function view(version='amendment-v1'){return tx(runtime,async()=>(await runtime.query('SELECT eogp.get_public_booking_offer_with_agreement_context($1,$2,$3) data',[source.offer,source.hash,version])).rows[0].data,null);}
async function status(){return tx(runtime,async()=>(await runtime.query('SELECT eogp.read_booking_amendment_offer_issues($1,$2,$3,NULL) data',[org,source.offer,source.creator])).rows[0].data);}
try{
 await Promise.all([owner.connect(),runtime.connect(),observer.connect()]);await owner.query('SET ROLE eventor_owner');for(const client of [owner,runtime,observer])await client.query("SET statement_timeout='20s'");
 await fixture(false);assert.equal(source.issue.publicAccessEnabled,false);
 await assert.rejects(view(),e=>e.code==='55000');
 await assert.rejects(tx(owner,()=>owner.query('UPDATE eogp.booking_amendment_offer_issues SET public_access_enabled=true WHERE organization_id=$1 AND id=$2',[org,source.issue.issueId])),e=>e.code==='55000');
 await tx(owner,async()=>{
  const privateView=(await owner.query('SELECT eogp.get_public_booking_offer_agreement($1,$2) data',[source.offer,source.hash])).rows[0].data;
  const result=(await owner.query("SELECT eogp.decide_booking_offer_agreement($1,$2,'accepted',$3,$4,NULL,NULL,NULL,NULL,$5) data",[source.offer,source.hash,hash(),hash(),{fingerprint:privateView.amendmentContext.fingerprint,locale:'en',reviewedOriginalAndProposed:true}])).rows[0].data;
  assert.equal(result.decision,'accepted');
 },null);
 await assert.rejects(view(),e=>e.code==='55000');
 let rows=await status();assert.equal(rows.entries.length,1);assert.equal(rows.entries[0].publicAccessEnabled,false);assert.equal(rows.entries[0].customerDecision,null);
 const otherManager=source.creator;
 console.log('PASS old private issuer defaults closed, immutable publication cannot be promoted, retained status never claims a private issue is customer agreement');
 await fixture(true);assert.equal(source.issue.publicAccessEnabled,true);
 await assert.rejects(view(null),e=>e.code==='22023');await assert.rejects(view('unsupported'),e=>e.code==='22023');
 const publicView=await view();assert.equal(publicView.amendmentContext.purpose,'booking_amendment');
 for(const kind of ['booking','offer','audit'])await authorityWait('reference',kind);
 for(const kind of ['booking','offer','audit'])await authorityWait('status',kind);
 for(const kind of ['booking','capability','audit'])await authorityWait('link',kind);
 const material=await tx(runtime,async()=>(await runtime.query('SELECT eogp.read_booking_amendment_offer_link_material($1,$2,$3,$4) data',[org,source.offer,source.issue.issueId,source.creator])).rows[0].data);
 assert.equal(material.derivationNonce,source.nonce);assert.equal(material.expectedTokenHash,source.hash);assert.equal(material.receipt.issueId,source.issue.issueId);
 assert.equal((await status()).entries[0].canRequestLink,true);
 await assert.rejects(tx(runtime,()=>runtime.query('SELECT eogp.read_booking_amendment_offer_link_material($1,$2,$3,$4)',[org,source.offer,source.issue.issueId,otherManager]),otherManager),e=>e.code==='P0002');
 await assert.rejects(tx(runtime,()=>runtime.query('SELECT eogp.read_booking_amendment_offer_link_material($1,$2,$3,$4)',[org,source.offer,source.issue.issueId,randomUUID()])),e=>e.code==='42501');
 await assert.rejects(tx(runtime,()=>runtime.query('SELECT eogp.get_public_booking_offer_agreement($1,$2)',[source.offer,source.hash]),null),e=>e.code==='42501');
 await assert.rejects(tx(owner,()=>owner.query('UPDATE eogp.booking_amendment_offer_issues SET derivation_nonce=$3 WHERE organization_id=$1 AND id=$2',[org,source.issue.issueId,randomUUID()])),e=>e.code==='55000');

 await assert.rejects(tx(runtime,()=>runtime.query('SELECT eogp.get_public_booking_offer_with_capability($1,$2)',[source.offer,source.hash]),null),e=>e.code==='55000');
 const result=await tx(runtime,async()=>(await runtime.query("SELECT eogp.decide_booking_offer_with_agreement_context($1,$2,'accepted',$3,$4,NULL,NULL,NULL,NULL,$5) data",[source.offer,source.hash,hash(),hash(),{fingerprint:publicView.amendmentContext.fingerprint,locale:'bs-BA',reviewedOriginalAndProposed:true}])).rows[0].data,null);
 assert.equal(result.decision,'accepted');rows=await status();assert.equal(rows.entries.length,1);assert.equal(rows.entries[0].publicAccessEnabled,true);assert.equal(rows.entries[0].customerDecision.decision,'accepted');assert.equal(rows.entries[0].customerDecision.displayedLocale,'bs-BA');
 assert.equal(rows.entries[0].canRequestLink,false);
 await assert.rejects(tx(runtime,()=>runtime.query('SELECT eogp.read_booking_amendment_offer_link_material($1,$2,$3,$4)',[org,source.offer,source.issue.issueId,source.creator])),e=>e.code==='55000');
 const retained=await api.inject({method:'GET',url:`/booking-offers/${source.offer}/amendment-issues`});assert.equal(retained.statusCode,200);assert.equal(retained.json().data.entries[0].customerDecision.displayedLocale,'bs-BA');
 for(const secret of [source.token,source.nonce,source.hash,source.proof])assert.ok(!retained.body.includes(secret));
 const revoked=await api.inject({method:'POST',url:`/booking-offers/${source.offer}/amendment-issues/${source.issue.issueId}/revoke`,headers:{'idempotency-key':randomUUID()},payload:{}});assert.equal(revoked.statusCode,201);assert.equal(revoked.json().data.effectiveAmendment,false);
 const signatures=[
  'read_booking_amendment_issue_reference(uuid,uuid,uuid,uuid)','issue_booking_amendment_offer_agreement(uuid,uuid,uuid,text,text,text)','get_public_booking_offer_with_agreement_context(uuid,text,text)','decide_booking_offer_with_agreement_context(uuid,text,text,text,text,bytea,bytea,text,bytea,jsonb)',
  'read_booking_amendment_offer_issue_review(uuid,uuid,uuid)','read_booking_amendment_offer_issues(uuid,uuid,uuid,uuid)','revoke_booking_amendment_offer_agreement(uuid,uuid,uuid,uuid)','assert_booking_amendment_offer_issue_receipt(uuid,uuid,uuid,text)','read_booking_amendment_offer_link_material(uuid,uuid,uuid,uuid)'];
 for(const signature of signatures){const acl=(await runtime.query("SELECT has_function_privilege('eventor_runtime',$1,'EXECUTE') runtime,has_function_privilege('eventor_auth',$1,'EXECUTE') auth,has_function_privilege('eventor_worker',$1,'EXECUTE') worker,EXISTS(SELECT 1 FROM pg_proc p,LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=$1::regprocedure AND a.grantee=0 AND a.privilege_type='EXECUTE') public",['eogp.'+signature])).rows[0];assert.deepEqual(acl,{runtime:true,auth:false,worker:false,public:false});}
 console.log('PASS exact nine API adapter grants, original-issuer restriction, secret-safe retained status and actual runtime HTTP revocation');
 console.log('PASS explicit customer publication requires a version-aware original/proposed view, legacy SQL stays closed and exact canonical agreement appears in retained staff status');
 const retainedManager=await createManager();actorOverride=retainedManager.actor;
 try{
  const reference=await api.inject({method:'GET',url:`/bookings/${source.booking}/date-change-requests/${source.request}/amendment-issue-reference`});assert.equal(reference.statusCode,200);assert.equal(reference.json().data.canManageIssues,true);assert.equal(reference.json().data.offer.offerId,source.offer);assert.ok(!reference.body.includes('draftId'));
  assert.equal((await api.inject({method:'GET',url:`/booking-drafts/${source.draft}`})).statusCode,403);
  assert.equal((await api.inject({method:'GET',url:`/booking-offers/${source.offer}/amendment-issues`})).statusCode,200);
  const revoke=await api.inject({method:'POST',url:`/booking-offers/${source.offer}/amendment-issues/${source.issue.issueId}/revoke`,headers:{'idempotency-key':randomUUID()},payload:{}});assert.equal(revoke.statusCode,201);
 }finally{actorOverride=null;}
 const scopedManager=await createManager('booking');actorOverride=scopedManager.actor;
 try{const unavailable=await api.inject({method:'GET',url:`/bookings/${source.booking}/date-change-requests/${source.request}/amendment-issue-reference`});assert.equal(unavailable.statusCode,200);assert.equal(unavailable.json().data.canManageIssues,false);assert.equal(unavailable.json().data.offer,null);}finally{actorOverride=null;}
 console.log('PASS organization booking manager without draft access can locate/read/revoke retained issues; booking-scoped access gains no organization issue locator');
 await fixture(true,false,8);
 const deadlineHook='ci_link_deadline_'+randomUUID().replaceAll('-',''),deadlineLock=Math.floor(Math.random()*2147483647);
 const auditCount=()=>tx(owner,async()=>(await owner.query("SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='booking.amendment.offer_link.material_read'",[org,source.offer])).rows[0].n);
 const beforeDeadline=await auditCount();let deadlinePending;
 try{
  await tx(owner,async()=>{await owner.query(`CREATE FUNCTION eogp.${deadlineHook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN PERFORM pg_advisory_xact_lock(24155,${deadlineLock});RETURN NEW;END;$$`);await owner.query(`REVOKE ALL ON FUNCTION eogp.${deadlineHook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);await owner.query(`CREATE TRIGGER ${deadlineHook} BEFORE INSERT ON eogp.audit_events FOR EACH ROW WHEN(NEW.action='booking.amendment.offer_link.material_read' AND NEW.aggregate_id='${source.offer}'::uuid) EXECUTE FUNCTION eogp.${deadlineHook}()`);});
  await owner.query('BEGIN');await owner.query('SELECT pg_advisory_xact_lock(24155,$1)',[deadlineLock]);
  deadlinePending=tx(runtime,()=>runtime.query('SELECT eogp.read_booking_amendment_offer_link_material($1,$2,$3,$4)',[org,source.offer,source.issue.issueId,source.creator])).then(value=>({value}),error=>({error}));
  let blocked=false;for(let n=0;n<200;n++){if((await observer.query('SELECT pg_blocking_pids($1) blockers',[runtime.processID])).rows[0].blockers.includes(owner.processID)){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(blocked,'Expected observed active-link audit wait');
  const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())*1000)::float8 ms',[source.issue.expiresAt])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+80));await owner.query('ROLLBACK');assert.ok(['40001','55000'].includes((await deadlinePending).error?.code));assert.equal(await auditCount(),beforeDeadline);assert.equal((await status()).entries[0].canRequestLink,false);
  console.log('PASS active-link source deadline expires behind observed audit wait; link material and partial audit roll back, retained status remains readable');
 }finally{
  await owner.query('ROLLBACK');if(deadlinePending)await deadlinePending;await runtime.query('ROLLBACK');await tx(owner,async()=>{await owner.query(`DROP TRIGGER IF EXISTS ${deadlineHook} ON eogp.audit_events`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${deadlineHook}()`);});
 }
 if(process.env.EVENTOR_AMENDMENT_PUBLIC_FIXTURE_FILE){
  const fixtures=[];for(let n=0;n<4;n++){
   await fixture(true,n>=2);
   const info=await tx(owner,async()=>(await owner.query('SELECT b.booking_code,u.email,u.id FROM eogp.booking_records b JOIN eogp.organization_memberships m ON m.organization_id=b.organization_id AND m.id=$3 JOIN eogp.users u ON u.id=m.user_id WHERE b.organization_id=$1 AND b.id=$2',[org,source.booking,source.creator])).rows[0]);
   const manager=n>=2?await createManager():null;
   if(n>=2){const auth=new pg.Client({connectionString:process.env.AUTH_URL});try{await auth.connect();await auth.query('UPDATE eogp.users SET password_hash=$1 WHERE id=$2',[await argon2.hash('CI-only-password-2026',{type:argon2.argon2id}),info.id]);await auth.query('UPDATE eogp.users SET password_hash=$1 WHERE id=$2',[await argon2.hash('CI-only-password-2026',{type:argon2.argon2id}),manager.user]);}finally{await auth.end();}}
   fixtures.push({offerId:source.offer,token:source.token??null,bookingId:source.booking,bookingCode:info.booking_code,email:info.email,managerEmail:manager?.email??null});
  }
  writeFileSync(process.env.EVENTOR_AMENDMENT_PUBLIC_FIXTURE_FILE,JSON.stringify(fixtures),{mode:0o600});
 }

}finally{await api.close();await pool.end();await Promise.allSettled([owner,runtime,observer].map(c=>c.query('ROLLBACK')));await Promise.allSettled([owner.end(),runtime.end(),observer.end()]);}
