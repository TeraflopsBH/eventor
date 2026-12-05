// Synthetic private issuance. No runtime/public activation or fulfillment claim.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {createAmendmentCommercialFixture} from './booking-amendment-review-fixture.mjs';
import {encryptContactValue} from '../dist/src/contact-crypto.js';
assert.deepEqual(process.argv.slice(2),['--synthetic-only']);
const org='11111111-1111-4111-8111-111111111111',key=Buffer.alloc(32,82);
const runtimeUrl=process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL;
assert.ok(process.env.MIGRATOR_URL&&runtimeUrl);
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});
const contender=new pg.Client({connectionString:process.env.MIGRATOR_URL});
const runtime=new pg.Client({connectionString:runtimeUrl});
let source;
const hash=()=>randomBytes(32).toString('hex');
async function context(c,actor=source.creator){await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);}
async function tx(c,fn,actor=source.creator){await c.query('BEGIN');try{await context(c,actor);const r=await fn();await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}}
async function fixture(options={}){
 source=await createAmendmentCommercialFixture(owner,{org,key,...options});
 source.contact=randomUUID();
 await tx(owner,()=>owner.query("INSERT INTO eogp.booking_party_contacts(id,organization_id,booking_id,party_role,display_name_ciphertext,email_hash,email_ciphertext) VALUES($1,$2,$3,'authorized_booking_contact',$4,$5,$6)",[source.contact,org,source.booking,encryptContactValue('Synthetic amendment recipient',key,{organizationId:org,contactKind:'other'}),randomUUID(),encryptContactValue('synthetic-issue@example.invalid',key,{organizationId:org,contactKind:'email'})]));
 const review=await tx(runtime,async()=>(await runtime.query('SELECT eogp.read_booking_amendment_recipient_review($1,$2,$3,0) data',[org,source.offer,source.creator])).rows[0].data);
 await tx(runtime,()=>runtime.query("SELECT eogp.record_booking_amendment_recipient_authorization($1,$2,$3,'authorize',$4,$5,true)",[org,source.offer,source.creator,source.contact,review.contacts.find(c=>c.contactId===source.contact).selectionFingerprint]));
 return source;
}
async function issueContext(){return tx(owner,async()=>(await owner.query('SELECT eogp.booking_amendment_agreement_issue_context($1,$2,$3) data',[org,source.offer,source.creator])).rows[0].data);}
async function issue(c=owner,proof=null,token=hash()){proof??=(await issueContext()).reviewFingerprint;return tx(c,async()=>(await c.query('SELECT eogp.issue_booking_amendment_offer($1,$2,$3,$4,$5) data',[org,source.offer,source.creator,proof,token])).rows[0].data);}
async function originalDomain(){return tx(owner,async()=>{
 const r={};
 for(const name of ['booking_records','booking_confirmed_snapshots','booking_commercial_source_versions','booking_commercial_source_heads','venue_space_time_blocks','resource_reservations']){
  r[name]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) data FROM eogp.${name} t WHERE organization_id=$1 AND ${name==='booking_records'?'id':'booking_id'}=$2`,[org,source.booking])).rows[0].data;
 }
 r.originalOffer=(await owner.query('SELECT to_jsonb(r) data FROM eogp.booking_offer_revisions r JOIN eogp.booking_records b ON b.organization_id=r.organization_id AND b.source_offer_revision_id=r.id WHERE b.organization_id=$1 AND b.id=$2',[org,source.booking])).rows[0].data;
 return r;
});}
async function binding(){return tx(owner,async()=>(await owner.query('SELECT to_jsonb(i) data FROM eogp.booking_amendment_offer_issues i WHERE organization_id=$1 AND offer_id=$2',[org,source.offer])).rows[0]?.data);}
const manager={actor:randomUUID(),user:randomUUID(),role:randomUUID(),grant:randomUUID()};
async function waitCase(kind,deadline){
 await fixture(deadline==='source'?{sourceSeconds:8}:deadline==='proposal'?{targetSeconds:8}:{});
 if(deadline==='offer'){
  const repriced=await tx(owner,async()=>(await owner.query("SELECT eogp.save_booking_offer_revision($1,$2,$3,$4,$5,$6,$7,'USD','exclusive',clock_timestamp()+interval '8 seconds','[{\"itemCode\":\"ROOM\",\"quantity\":1}]','[]',0,'Synthetic issue deadline',true) data",[org,source.draftRevision,source.creator,source.offer,source.price,source.policy,source.approval])).rows[0].data);
  source.offerRevision=repriced.offerRevisionId;
  const review=await tx(runtime,async()=>(await runtime.query('SELECT eogp.read_booking_amendment_recipient_review($1,$2,$3,0) data',[org,source.offer,source.creator])).rows[0].data);
  await tx(runtime,()=>runtime.query("SELECT eogp.record_booking_amendment_recipient_authorization($1,$2,$3,'authorize',$4,$5,true)",[org,source.offer,source.creator,source.contact,review.contacts.find(c=>c.contactId===source.contact).selectionFingerprint]));
 }
 const proof=await tx(owner,async()=>(await owner.query('SELECT eogp.booking_amendment_agreement_issue_context($1,$2,$3) data',[org,source.offer,manager.actor])).rows[0].data.reviewFingerprint,manager.actor);
 const before=await originalDomain(),hook='ci_amendment_issue_'+randomUUID().replaceAll('-','').slice(0,10),lock=Math.floor(Math.random()*2147483647);
 if(kind==='audit')await tx(owner,async()=>{
  await owner.query(`CREATE FUNCTION eogp.${hook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN PERFORM pg_advisory_xact_lock(23956,${lock});RETURN NEW;END;$$`);
  await owner.query(`REVOKE ALL ON FUNCTION eogp.${hook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
  await owner.query(`CREATE TRIGGER ${hook} BEFORE INSERT ON eogp.audit_events FOR EACH ROW WHEN(NEW.action='booking.offer.issued' AND NEW.aggregate_id='${source.offer}'::uuid) EXECUTE FUNCTION eogp.${hook}()`);
 });
 const count=await tx(owner,async()=>(await owner.query('SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND actor_membership_id=$2',[org,manager.actor])).rows[0].n);
 if(deadline==='management')await tx(owner,()=>owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND id=$2",[org,manager.grant]));
 try{
  await owner.query('BEGIN');await context(owner);
  if(kind==='booking')await owner.query('SELECT id FROM eogp.booking_records WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,source.booking]);
  else await owner.query('SELECT pg_advisory_xact_lock(23956,$1)',[lock]);
  const pending=tx(contender,()=>contender.query('SELECT eogp.issue_booking_amendment_offer($1,$2,$3,$4,$5)',[org,source.offer,manager.actor,proof,hash()]),manager.actor).then(value=>({value}),error=>({error}));
  let observed=false;
  for(let i=0;i<200;i++){
   // An independent connection observes the actual server wait.
   if((await runtime.query('SELECT pg_blocking_pids($1) blockers',[contender.processID])).rows[0].blockers.includes(owner.processID)){observed=true;break;}
   await new Promise(resolve=>setTimeout(resolve,20));
  }
  assert.ok(observed,'Expected observed private issue wait');
  let until;
  if(deadline==='management')until=(await owner.query('SELECT expires_at::text until FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[org,manager.grant])).rows[0].until;
  else if(deadline==='source')until=(await owner.query("SELECT eogp.booking_date_change_source($1,$2)->>'referenceStartsAt' until",[org,source.booking])).rows[0].until;
  else if(deadline==='proposal')until=(await owner.query('SELECT requested_start::text until FROM eogp.booking_draft_revisions WHERE organization_id=$1 AND id=$2',[org,source.draftRevision])).rows[0].until;
  else until=(await owner.query('SELECT valid_until::text until FROM eogp.booking_offer_revisions WHERE organization_id=$1 AND id=$2',[org,source.offerRevision])).rows[0].until;
  const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())*1000)::float8 ms',[until])).rows[0].ms;
  await new Promise(resolve=>setTimeout(resolve,ms+80));await owner.query('ROLLBACK');
  assert.equal((await pending).error?.code,deadline==='management'?'42501':deadline==='source'?'40001':'55000');
  assert.equal(await binding(),undefined);assert.deepEqual(await originalDomain(),before);
  await tx(owner,async()=>{
   assert.equal((await owner.query('SELECT state FROM eogp.booking_offer_revisions WHERE organization_id=$1 AND id=$2',[org,source.offerRevision])).rows[0].state,'draft');
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.external_action_capabilities WHERE organization_id=$1 AND offer_revision_id=$2',[org,source.offerRevision])).rows[0].n,0);
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND actor_membership_id=$2',[org,manager.actor])).rows[0].n,count);
  });
  console.log(`PASS observed ${deadline} expiry behind private issue ${kind} wait; canonical issue, credential, binding and all nested audits roll back`);
 }finally{
  await owner.query('ROLLBACK');await contender.query('ROLLBACK');
  await tx(owner,()=>owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[org,manager.grant]));
  if(kind==='audit')await tx(owner,async()=>{await owner.query(`DROP TRIGGER IF EXISTS ${hook} ON eogp.audit_events`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${hook}()`);});
 }
}
async function revokeWait(kind){
 await fixture();const result=await issue(),row=await binding(),before=await originalDomain();
 const hook='ci_amendment_revoke_'+randomUUID().replaceAll('-','').slice(0,10),lock=Math.floor(Math.random()*2147483647);
 if(kind==='audit')await tx(owner,async()=>{
  await owner.query(`CREATE FUNCTION eogp.${hook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN PERFORM pg_advisory_xact_lock(23957,${lock});RETURN NEW;END;$$`);
  await owner.query(`REVOKE ALL ON FUNCTION eogp.${hook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
  await owner.query(`CREATE TRIGGER ${hook} BEFORE INSERT ON eogp.audit_events FOR EACH ROW WHEN(NEW.action='booking.amendment.offer_issue.revoked' AND NEW.aggregate_id='${source.offer}'::uuid) EXECUTE FUNCTION eogp.${hook}()`);
 });
 const count=await tx(owner,async()=>(await owner.query('SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND actor_membership_id=$2',[org,manager.actor])).rows[0].n);
 await tx(owner,()=>owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND id=$2",[org,manager.grant]));
 try{
  await owner.query('BEGIN');await context(owner);
  if(kind==='booking')await owner.query('SELECT id FROM eogp.booking_records WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,source.booking]);
  else if(kind==='offer')await owner.query('SELECT id FROM eogp.booking_offers WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,source.offer]);
  else if(kind==='capability')await owner.query('SELECT id FROM eogp.external_action_capabilities WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,result.capabilityId]);
  else await owner.query('SELECT pg_advisory_xact_lock(23957,$1)',[lock]);
  const pending=tx(contender,()=>contender.query('SELECT eogp.revoke_booking_amendment_offer_issue($1,$2,$3,$4)',[org,source.offer,row.id,manager.actor]),manager.actor).then(value=>({value}),error=>({error}));
  let observed=false;
  for(let i=0;i<200;i++){if((await runtime.query('SELECT pg_blocking_pids($1) blockers',[contender.processID])).rows[0].blockers.includes(owner.processID)){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}
  assert.ok(observed,'Expected observed retained revocation wait');
  const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[org,manager.grant])).rows[0].ms;
  await new Promise(resolve=>setTimeout(resolve,ms+80));await owner.query('ROLLBACK');assert.equal((await pending).error?.code,'42501');
  await tx(owner,async()=>{
   assert.equal((await owner.query('SELECT revoked_at FROM eogp.external_action_capabilities WHERE organization_id=$1 AND id=$2',[org,result.capabilityId])).rows[0].revoked_at,null);
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND actor_membership_id=$2',[org,manager.actor])).rows[0].n,count);
  });
  assert.deepEqual(await binding(),row);assert.deepEqual(await originalDomain(),before);
  console.log(`PASS observed retained revocation management expiry behind ${kind} wait; credential, immutable binding, audit and original facts preserved`);
 }finally{
  await owner.query('ROLLBACK');await contender.query('ROLLBACK');
  await tx(owner,()=>owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[org,manager.grant]));
  if(kind==='audit')await tx(owner,async()=>{await owner.query(`DROP TRIGGER IF EXISTS ${hook} ON eogp.audit_events`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${hook}()`);});
 }
}
try{
 await Promise.all([owner.connect(),contender.connect(),runtime.connect()]);
 await owner.query('SET ROLE eventor_owner');await contender.query('SET ROLE eventor_owner');
 for(const c of[owner,contender,runtime])await c.query("SET statement_timeout='20s'");
 await fixture();const before=await originalDomain(),ctx=await issueContext(),token=hash();
 await assert.rejects(tx(runtime,()=>runtime.query('SELECT eogp.issue_booking_amendment_offer($1,$2,$3,$4,$5)',[org,source.offer,source.creator,ctx.reviewFingerprint,token])),e=>e.code==='42501');
 await assert.rejects(tx(runtime,()=>runtime.query('SELECT eogp.issue_booking_offer($1,$2,$3,$4)',[org,source.offer,source.creator,token])),e=>e.code==='55000');
 await assert.rejects(issue(owner,hash(),token),e=>e.code==='40001');assert.equal(await binding(),undefined);
 const result=await issue(owner,ctx.reviewFingerprint,token),row=await binding();
 assert.equal(result.state,'issued');assert.equal(result.publicAccessEnabled,false);assert.equal(result.effectiveAmendment,false);
 assert.equal(row.token_sha256,token);assert.deepEqual(row.customer_preview,ctx.customerPreview);assert.equal(row.recipient_event_id,ctx.recipient.eventId);assert.equal(row.contact_id,source.contact);
 assert.equal(row.customer_locale,'en');assert.equal(row.issue_fingerprint,ctx.reviewFingerprint);assert.match(row.public_fingerprint,/^[a-f0-9]{64}$/);
 const cap=await tx(owner,async()=>(await owner.query('SELECT to_jsonb(c) data FROM eogp.external_action_capabilities c WHERE organization_id=$1 AND token_sha256=$2',[org,token])).rows[0].data);
 assert.equal(cap.action_code,'offer_accept');assert.equal(cap.booking_id,null);assert.equal(cap.booking_contact_id,null);assert.equal(cap.offer_revision_id,source.offerRevision);assert.equal(cap.expires_at,row.expires_at);
 await assert.rejects(tx(runtime,()=>runtime.query('SELECT eogp.get_public_booking_offer_with_capability($1,$2)',[source.offer,token])),e=>e.code==='55000');
 await assert.rejects(tx(runtime,()=>runtime.query("SELECT eogp.decide_booking_offer_with_capability($1,$2,'accepted',$3,$4,NULL,NULL,NULL,NULL)",[source.offer,token,hash(),hash()])),e=>e.code==='55000');
 assert.equal((await tx(owner,async()=>(await owner.query('SELECT use_count FROM eogp.external_action_capabilities WHERE organization_id=$1 AND token_sha256=$2',[org,token])).rows[0])).use_count,0);
 await assert.rejects(tx(owner,()=>owner.query('UPDATE eogp.booking_amendment_offer_issues SET customer_locale=customer_locale WHERE organization_id=$1 AND id=$2',[org,row.id])),e=>e.code==='55000');
 await assert.rejects(tx(owner,()=>owner.query('DELETE FROM eogp.booking_amendment_offer_issues WHERE organization_id=$1 AND id=$2',[org,row.id])),e=>e.code==='55000');
 for(const expression of["token_sha256=repeat('a',64)","expires_at=expires_at+interval '1 hour'","offer_revision_id=NULL","max_uses=2"]){
  await assert.rejects(tx(owner,()=>owner.query(`UPDATE eogp.external_action_capabilities SET ${expression} WHERE organization_id=$1 AND token_sha256=$2`,[org,token])),e=>e.code==='55000');
 }
 await assert.rejects(tx(owner,()=>owner.query('DELETE FROM eogp.external_action_capabilities WHERE organization_id=$1 AND token_sha256=$2',[org,token])),e=>e.code==='55000');
 assert.deepEqual(await originalDomain(),before);
 console.log('PASS exact private canonical issuance, immutable source/terms/recipient/locale/deadline binding, original capability shape and original booking preservation; runtime/ordinary/legacy-public issuance and decision remain closed');
 // Retained revocation deliberately survives identity changes and is monotonic.
 await tx(owner,()=>owner.query('UPDATE eogp.booking_party_contacts SET display_name_ciphertext=$3 WHERE organization_id=$1 AND id=$2',[org,source.contact,encryptContactValue('Synthetic edited contact',key,{organizationId:org,contactKind:'other'})]));
 const revoked=await tx(owner,async()=>(await owner.query('SELECT eogp.revoke_booking_amendment_offer_issue($1,$2,$3,$4) data',[org,source.offer,row.id,source.creator])).rows[0].data);
 assert.ok(revoked.revokedAt);assert.deepEqual(await binding(),row);
 await assert.rejects(tx(owner,()=>owner.query('UPDATE eogp.external_action_capabilities SET revoked_at=NULL WHERE organization_id=$1 AND token_sha256=$2',[org,token])),e=>e.code==='55000');
 assert.deepEqual(await originalDomain(),before);
 console.log('PASS retained revocation after contact change preserves binding and original booking; credential cannot be unrevoked');
 await fixture();const raceBefore=await originalDomain(),proof=(await issueContext()).reviewFingerprint;
 const race=await Promise.allSettled([issue(owner,proof),issue(contender,proof)]);
 assert.equal(race.filter(r=>r.status==='fulfilled').length,1);assert.equal(race.filter(r=>r.status==='rejected'&&r.reason.code==='55000').length,1);assert.deepEqual(await originalDomain(),raceBefore);
 console.log('PASS competing private issuers serialize before draft/offer share-lock upgrades; one canonical issue and no original-domain change');
 await fixture();
 const exact=await issueContext();
 const seed=await tx(owner,async()=>{
  const recipient=(await owner.query('SELECT contact_fingerprint FROM eogp.booking_amendment_recipient_events WHERE organization_id=$1 AND id=$2',[org,exact.recipient.eventId])).rows[0];
  const deadline=(await owner.query("SELECT least($3::timestamptz,$4::timestamptz,(eogp.booking_date_change_source($1,$2)->>'referenceStartsAt')::timestamptz)::text at",[org,source.booking,exact.reviewContext.validUntil,exact.reviewContext.requestedStart])).rows[0].at;
  return {id:randomUUID(),organization_id:org,booking_id:source.booking,offer_id:source.offer,offer_revision_id:source.offerRevision,source_version_id:exact.reviewContext.sourceVersionId,
   recipient_event_id:exact.recipient.eventId,contact_id:source.contact,issued_by_membership_id:source.creator,commercial_context:exact.reviewContext,customer_preview:exact.customerPreview,
   issue_fingerprint:exact.reviewFingerprint,public_fingerprint:(await owner.query("SELECT encode(sha256(convert_to($1::jsonb::text,'UTF8')),'hex') hash",[exact.customerPreview])).rows[0].hash,
   contact_fingerprint:recipient.contact_fingerprint,customer_locale:'en',token_sha256:hash(),expires_at:deadline,recorded_at:new Date().toISOString()};
 });
 if(await tx(owner,async()=>(await owner.query("SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='eogp.booking_amendment_offer_issues'::regclass AND attname='public_access_enabled' AND NOT attisdropped) present")).rows[0].present))seed.public_access_enabled=false;
 async function insertBinding(values){return tx(owner,()=>owner.query('INSERT INTO eogp.booking_amendment_offer_issues SELECT (jsonb_populate_record(NULL::eogp.booking_amendment_offer_issues,$1::jsonb)).*',[values]));}
 await assert.rejects(insertBinding({...seed,contact_id:randomUUID()}),e=>e.code==='40001');
 await assert.rejects(insertBinding({...seed,customer_locale:'bs-BA'}),e=>e.code==='40001');
 await assert.rejects(insertBinding({...seed,public_fingerprint:hash()}),e=>e.code==='40001');
 await assert.rejects(insertBinding(seed),e=>e.code==='23503');
 const ordinaryToken=await tx(owner,async()=>(await owner.query('SELECT c.token_sha256 FROM eogp.external_action_capabilities c JOIN eogp.booking_records b ON b.organization_id=c.organization_id AND b.source_offer_revision_id=c.offer_revision_id WHERE b.organization_id=$1 AND b.id=$2',[org,source.booking])).rows[0].token_sha256);
 await assert.rejects(insertBinding({...seed,token_sha256:ordinaryToken}),e=>e.code==='23503');
 assert.equal(await binding(),undefined);
 console.log('PASS exact binding guard rejects altered identity/locale/public proof; deferred organization/revision/token foreign key rejects orphan and unrelated ordinary credential at commit');
 await fixture();const changedBefore=await originalDomain();
 await tx(owner,async()=>{
  const r=(await owner.query(`SELECT r.*,(r.requested_start+interval '1 hour')::text start_text,(r.requested_end+interval '1 hour')::text end_text,d.current_revision_number,
   (SELECT jsonb_agg(jsonb_build_object('venueSpaceId',l.venue_space_id,'blockKind',l.block_kind,'startsAt',l.starts_at+interval '1 hour','endsAt',l.ends_at+interval '1 hour','requestedCapacity',l.requested_capacity) ORDER BY l.id) FROM eogp.booking_draft_space_lines l WHERE l.organization_id=$1 AND l.draft_revision_id=r.id) spaces,
   (SELECT jsonb_agg(jsonb_build_object('resourceTypeId',l.resource_type_id,'requestedQuantity',l.requested_quantity,'values',l.value_snapshot) ORDER BY l.id) FROM eogp.booking_resource_lines l WHERE l.organization_id=$1 AND l.draft_revision_id=r.id) resources
   FROM eogp.booking_drafts d JOIN eogp.booking_draft_revisions r ON r.organization_id=d.organization_id AND r.draft_id=d.id AND r.revision_number=d.current_revision_number WHERE d.organization_id=$1 AND d.id=$2`,[org,source.draft])).rows[0];
  const changed=(await owner.query("SELECT eogp.create_booking_draft_revision($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Synthetic changed issue plan') data",[org,source.draft,source.creator,r.current_revision_number,Buffer.from(r.values_snapshot.ciphertextBase64,'base64'),r.start_text,r.end_text,r.timezone_name,JSON.stringify(r.spaces),JSON.stringify(r.resources)])).rows[0].data;
  source.draftRevision=changed.revisionId;
  source.offerRevision=(await owner.query("SELECT eogp.save_booking_offer_revision($1,$2,$3,$4,$5,$6,$7,'USD','exclusive',clock_timestamp()+interval '2 days','[{\"itemCode\":\"ROOM\",\"quantity\":1}]','[]',0,'Synthetic changed plan prices',true) data",[org,source.draftRevision,source.creator,source.offer,source.price,source.policy,source.approval])).rows[0].data.offerRevisionId;
 });
 const changedReview=await tx(runtime,async()=>(await runtime.query('SELECT eogp.read_booking_amendment_recipient_review($1,$2,$3,0) data',[org,source.offer,source.creator])).rows[0].data);
 await tx(runtime,()=>runtime.query("SELECT eogp.record_booking_amendment_recipient_authorization($1,$2,$3,'authorize',$4,$5,true)",[org,source.offer,source.creator,source.contact,changedReview.contacts.find(c=>c.contactId===source.contact).selectionFingerprint]));
 assert.equal((await issueContext()).capacityReview.supported,false);await assert.rejects(issue(),e=>e.code==='55000');assert.equal(await binding(),undefined);assert.deepEqual(await originalDomain(),changedBefore);
 console.log('PASS fresh exact terms and recipient cannot authorize a uniformly shifted proposal outside the recorded request target');
 await tx(owner,async()=>{
  await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic issue manager','active')",[manager.user,manager.user+'@example.invalid']);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[manager.actor,org,manager.user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic issue manager','organization')",[manager.role,org,'CI-ISSUE-'+manager.role]);
  await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.manage')",[org,manager.role]);
  await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization',$5)",[manager.grant,org,manager.actor,manager.role,source.creator]);
 });
 for(const kind of ['booking','audit'])for(const deadline of ['management','source','proposal','offer'])await waitCase(kind,deadline);
 for(const kind of ['booking','offer','capability','audit'])await revokeWait(kind);
 await fixture({sourceSeconds:8});const expired=await issue(),expiredRow=await binding(),expiredBefore=await originalDomain();
 const remaining=await tx(owner,async()=>(await owner.query('SELECT greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())*1000)::float8 ms',[expired.expiresAt])).rows[0].ms);
 await new Promise(resolve=>setTimeout(resolve,remaining+80));
 const retained=await tx(owner,async()=>(await owner.query('SELECT eogp.revoke_booking_amendment_offer_issue($1,$2,$3,$4) data',[org,source.offer,expiredRow.id,manager.actor])).rows[0].data,manager.actor);
 assert.ok(retained.revokedAt);assert.deepEqual(await originalDomain(),expiredBefore);assert.deepEqual(await binding(),expiredRow);
 console.log('PASS current manager can revoke retained issue after natural original-source and credential expiry without changing recorded history or original booking');
 await tx(owner,async()=>{
  const names=['booking_amendment_issue_locale','guard_booking_amendment_offer_issue','assert_booking_amendment_issue_current','issue_booking_amendment_offer','guard_booking_amendment_issue_capability','revoke_booking_amendment_offer_issue'];
  const rows=(await owner.query("SELECT p.proname,has_function_privilege('eventor_runtime',p.oid,'EXECUTE') runtime,has_function_privilege('eventor_auth',p.oid,'EXECUTE') auth,has_function_privilege('eventor_worker',p.oid,'EXECUTE') worker,EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') public FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eogp' AND p.proname=ANY($1) ORDER BY p.proname",[names])).rows;
  assert.equal(rows.length,names.length);for(const r of rows)assert.deepEqual([r.runtime,r.auth,r.worker,r.public],[false,false,false,false],r.proname);
  for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])for(const verb of ['SELECT','INSERT','UPDATE','DELETE'])assert.equal((await owner.query("SELECT has_table_privilege($1,'eogp.booking_amendment_offer_issues',$2) allowed",[role,verb])).rows[0].allowed,false);
 });
 console.log('PASS exactly six new private signatures have no runtime/auth/worker/PUBLIC execution and no application role has binding table access');
}finally{await Promise.allSettled([owner,contender,runtime].map(c=>c.query('ROLLBACK')));await Promise.allSettled([owner.end(),contender.end(),runtime.end()]);}
