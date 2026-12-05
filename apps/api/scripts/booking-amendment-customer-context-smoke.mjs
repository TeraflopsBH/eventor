// Controlled private customer-boundary rehearsal. No public activation credit.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {createAmendmentCommercialFixture} from './booking-amendment-review-fixture.mjs';
import {encryptContactValue} from '../dist/src/contact-crypto.js';
assert.deepEqual(process.argv.slice(2),['--synthetic-only']);
const org='11111111-1111-4111-8111-111111111111',key=Buffer.alloc(32,83);
const runtimeUrl=process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL;
assert.ok(process.env.MIGRATOR_URL&&runtimeUrl);
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),other=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:runtimeUrl});
const hash=()=>randomBytes(32).toString('hex');let source;
async function tx(c,fn,actor=source.creator){await c.query('BEGIN');try{await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor??'']);const result=await fn();await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}}
async function fixture({quoteSeconds=null,...options}={}){
 source=await createAmendmentCommercialFixture(owner,{org,key,...options});source.contact=randomUUID();source.hash=hash();
 await tx(owner,()=>owner.query("INSERT INTO eogp.booking_party_contacts(id,organization_id,booking_id,party_role,display_name_ciphertext,email_hash,email_ciphertext) VALUES($1,$2,$3,'authorized_booking_contact',$4,$5,$6)",[source.contact,org,source.booking,encryptContactValue('Synthetic private selected recipient',key,{organizationId:org,contactKind:'other'}),randomUUID(),encryptContactValue('private-recipient@example.invalid',key,{organizationId:org,contactKind:'email'})]));
 if(quoteSeconds!==null)source.offerRevision=(await tx(owner,async()=>(await owner.query("SELECT eogp.save_booking_offer_revision($1,$2,$3,$4,$5,$6,$7,'USD','exclusive',clock_timestamp()+$8::interval,'[{\"itemCode\":\"ROOM\",\"quantity\":1}]','[]',0,'Synthetic customer quote deadline',true) data",[org,source.draftRevision,source.creator,source.offer,source.price,source.policy,source.approval,quoteSeconds+' seconds'])).rows[0].data)).offerRevisionId;
 const review=await tx(runtime,async()=>(await runtime.query('SELECT eogp.read_booking_amendment_recipient_review($1,$2,$3,0) data',[org,source.offer,source.creator])).rows[0].data);
 await tx(runtime,()=>runtime.query("SELECT eogp.record_booking_amendment_recipient_authorization($1,$2,$3,'authorize',$4,$5,true)",[org,source.offer,source.creator,source.contact,review.contacts.find(c=>c.contactId===source.contact).selectionFingerprint]));
 source.issue=await tx(owner,async()=>{
  const proof=(await owner.query('SELECT eogp.booking_amendment_agreement_issue_context($1,$2,$3) data',[org,source.offer,source.creator])).rows[0].data;
  return(await owner.query('SELECT eogp.issue_booking_amendment_offer($1,$2,$3,$4,$5) data',[org,source.offer,source.creator,proof.reviewFingerprint,source.hash])).rows[0].data;
 });
 return source;
}
async function view(){return tx(owner,async()=>(await owner.query('SELECT eogp.get_public_booking_offer_agreement($1,$2) data',[source.offer,source.hash])).rows[0].data,null);}
function acknowledgement(v,locale='en'){return{fingerprint:v.amendmentContext.fingerprint,locale,reviewedOriginalAndProposed:true};}
async function decide(ctx,{c=owner,decision='accepted',idempotency=hash(),request=hash()}={}){
 return tx(c,async()=>(await c.query('SELECT eogp.decide_booking_offer_agreement($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) data',[
  source.offer,source.hash,decision,idempotency,request,decision==='accepted'?encryptContactValue('Synthetic customer decision',key,{organizationId:org,contactKind:'other'}):null,null,
  decision==='rejected'?'customer_rejected':null,decision==='rejected'?encryptContactValue(JSON.stringify({reason:'Synthetic rejected proposal'}),key,{organizationId:org,contactKind:'other'}):null,ctx])).rows[0].data,null);
}
async function original(){return tx(owner,async()=>{
 const result={};for(const name of ['booking_records','booking_confirmed_snapshots','booking_commercial_source_versions','booking_commercial_source_heads','venue_space_time_blocks','resource_reservations'])result[name]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) data FROM eogp.${name} t WHERE organization_id=$1 AND ${name==='booking_records'?'id':'booking_id'}=$2`,[org,source.booking])).rows[0].data;
 return result;
});}
async function cap(){return tx(owner,async()=>(await owner.query('SELECT use_count,revoked_at FROM eogp.external_action_capabilities WHERE organization_id=$1 AND token_sha256=$2',[org,source.hash])).rows[0]);}
function noPrivate(value){if(Array.isArray(value)){for(const v of value)noPrivate(v);return;}if(!value||typeof value!=='object')return;for(const [k,v]of Object.entries(value)){assert.doesNotMatch(k,/cipher|contactId|recipient|membership|sourceVersion|reviewFingerprint|organizationId|token/i);noPrivate(v);}}
async function postDecisionWait(kind,deadline){
 await fixture(deadline==='source'?{sourceSeconds:8}:deadline==='proposal'?{targetSeconds:8}:{quoteSeconds:8});
 const publicView=await view(),ctx=acknowledgement(publicView),before=await original();
 const hook='ci_amendment_customer_'+randomUUID().replaceAll('-','').slice(0,10),lock=Math.floor(Math.random()*2147483647);
 if(kind!=='binding')await tx(owner,async()=>{
  await owner.query(`CREATE FUNCTION eogp.${hook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN PERFORM pg_advisory_xact_lock(24057,${lock});RETURN NEW;END;$$`);
  await owner.query(`REVOKE ALL ON FUNCTION eogp.${hook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
  const action=kind==='canonicalAudit'?'booking.offer.accepted':'booking.amendment.agreement_context.recorded';
  await owner.query(`CREATE TRIGGER ${hook} BEFORE INSERT ON eogp.audit_events FOR EACH ROW WHEN(NEW.action='${action}' AND NEW.aggregate_id='${source.offer}'::uuid) EXECUTE FUNCTION eogp.${hook}()`);
 });
 const auditCount=await tx(owner,async()=>(await owner.query('SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2',[org,source.offer])).rows[0].n);
 try{
  await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);
  if(kind==='binding')await owner.query('SELECT id FROM eogp.booking_amendment_offer_issues WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,source.issue.issueId]);
  else await owner.query('SELECT pg_advisory_xact_lock(24057,$1)',[lock]);
  const pending=decide(ctx,{c:other}).then(value=>({value}),error=>({error}));let observed=false;
  for(let i=0;i<200;i++){if((await runtime.query('SELECT pg_blocking_pids($1) blockers',[other.processID])).rows[0].blockers.includes(owner.processID)){observed=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}
  assert.ok(observed,'Expected observed customer post-decision wait');
  const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())*1000)::float8 ms',[source.issue.expiresAt])).rows[0].ms;
  await new Promise(resolve=>setTimeout(resolve,ms+80));await owner.query('ROLLBACK');
  assert.equal((await pending).error?.code,deadline==='source'?'40001':'55000');
  assert.deepEqual(await cap(),{use_count:0,revoked_at:null});assert.deepEqual(await original(),before);
  await tx(owner,async()=>{
   assert.equal((await owner.query('SELECT state FROM eogp.booking_offer_revisions WHERE organization_id=$1 AND id=$2',[org,source.offerRevision])).rows[0].state,'issued');
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.booking_offer_decision_history WHERE organization_id=$1 AND offer_revision_id=$2',[org,source.offerRevision])).rows[0].n,0);
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.booking_offer_capability_idempotency WHERE organization_id=$1 AND capability_id=$2',[org,source.issue.capabilityId])).rows[0].n,0);
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.booking_amendment_agreement_context_receipts WHERE organization_id=$1 AND issue_id=$2',[org,source.issue.issueId])).rows[0].n,0);
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2',[org,source.offer])).rows[0].n,auditCount);
  });
  assert.equal((await decide(ctx)).decision,'expired');assert.deepEqual(await original(),before);
  console.log(`PASS observed ${deadline} expiry behind customer ${kind} wait; whole canonical decision/terminal revocation/context/history/idempotency/audit rolls back, then a fresh retry records only expiry`);
 }finally{
  await owner.query('ROLLBACK');await other.query('ROLLBACK');
  if(kind!=='binding')await tx(owner,async()=>{await owner.query(`DROP TRIGGER IF EXISTS ${hook} ON eogp.audit_events`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${hook}()`);});
 }
}
try{
 await Promise.all([owner.connect(),other.connect(),runtime.connect()]);await owner.query('SET ROLE eventor_owner');await other.query('SET ROLE eventor_owner');for(const c of[owner,other,runtime])await c.query("SET statement_timeout='20s'");
 const gate="\n  IF EXISTS(SELECT 1 FROM eogp.booking_amendment_offer_issues WHERE organization_id=v_organization_id AND token_sha256=p_token_sha256) THEN\n    RAISE EXCEPTION 'amendment agreement requires its exact original and proposed context' USING ERRCODE='55000';\n  END IF;";
 const canonical=(await owner.query("SELECT prosrc FROM pg_proc WHERE oid='eogp.decide_booking_offer_with_capability(uuid,text,text,text,text,bytea,bytea,text,bytea)'::regprocedure")).rows[0].prosrc;
 assert.equal(canonical.split(gate).length,2);assert.equal((await owner.query("SELECT prosrc FROM pg_proc WHERE oid='eogp.decide_booking_offer_agreement_engine(uuid,text,text,text,text,bytea,bytea,text,bytea)'::regprocedure")).rows[0].prosrc,canonical.replace(gate,''),'Canonical customer engines drifted; review both owners before changing decision behavior');
 await fixture();let before=await original();
 await assert.rejects(tx(runtime,()=>runtime.query('SELECT eogp.get_public_booking_offer_agreement($1,$2)',[source.offer,source.hash]),null),e=>e.code==='42501');
 const v=await view();noPrivate(v);assert.equal(v.amendmentContext.purpose,'booking_amendment');assert.equal(v.amendmentContext.effectiveAmendment,false);assert.deepEqual(v.terms,v.amendmentContext.proposal.terms);assert.equal(v.customerLocale,'en');
 await assert.rejects(tx(owner,()=>owner.query('SELECT eogp.get_public_booking_offer_agreement($1,$2)',[randomUUID(),source.hash]),null),e=>e.code==='P0002');
 await assert.rejects(tx(owner,()=>owner.query('SELECT eogp.get_public_booking_offer_agreement($1,$2)',[source.offer,hash()]),null),e=>e.code==='P0002');
 await tx(owner,async()=>{
  const normal=(await owner.query('SELECT r.offer_id,c.token_sha256,i.idempotency_key_sha256,i.request_sha256 FROM eogp.booking_records b JOIN eogp.booking_offer_revisions r ON r.organization_id=b.organization_id AND r.id=b.source_offer_revision_id JOIN eogp.external_action_capabilities c ON c.organization_id=r.organization_id AND c.offer_revision_id=r.id JOIN eogp.booking_offer_capability_idempotency i ON i.organization_id=c.organization_id AND i.capability_id=c.id WHERE b.organization_id=$1 AND b.id=$2',[org,source.booking])).rows[0];
  const args=[normal.offer_id,normal.token_sha256,'accepted',normal.idempotency_key_sha256,normal.request_sha256,null,null,null,null];
  const old=(await owner.query('SELECT eogp.decide_booking_offer_with_capability($1,$2,$3,$4,$5,$6,$7,$8,$9) data',args)).rows[0].data;
  const current=(await owner.query('SELECT eogp.decide_booking_offer_agreement($1,$2,$3,$4,$5,$6,$7,$8,$9,NULL) data',args)).rows[0].data;assert.deepEqual(current,old);
 },null);
 assert.deepEqual(await cap(),{use_count:0,revoked_at:null});assert.deepEqual(await original(),before);
 const rollback=new Error('rollback synthetic terminal/consume rehearsal');
 await assert.rejects(tx(owner,async()=>{
  const first=(await owner.query('UPDATE eogp.external_action_capabilities SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND token_sha256=$2 RETURNING revoked_at::text at',[org,source.hash])).rows[0].at;
  const consumed=(await owner.query("UPDATE eogp.external_action_capabilities SET use_count=use_count+1,revoked_at=clock_timestamp()-interval '1 minute' WHERE organization_id=$1 AND token_sha256=$2 RETURNING revoked_at::text at,use_count",[org,source.hash])).rows[0];
  assert.equal(consumed.at,first);assert.equal(consumed.use_count,1);throw rollback;
 }),e=>e===rollback);
 assert.deepEqual(await cap(),{use_count:0,revoked_at:null});
 for(const ctx of[null,{},acknowledgement(v),{...acknowledgement(v),fingerprint:hash()},{...acknowledgement(v),reviewedOriginalAndProposed:false},{...acknowledgement(v),locale:'unsupported'},{...acknowledgement(v),internal:'not allowed'}]){
  if(ctx?.fingerprint===v.amendmentContext.fingerprint&&Object.keys(ctx).length===3&&ctx.reviewedOriginalAndProposed===true&&ctx.locale==='en')continue;
  await assert.rejects(decide(ctx),e=>e.code==='22023');
 }
 assert.deepEqual(await cap(),{use_count:0,revoked_at:null});assert.deepEqual(await original(),before);
 console.log('PASS private exact original/proposed public-safe projection, non-consuming view and strict explicit snapshot/locale acknowledgement; no application activation');
 await tx(owner,()=>owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2',[org,source.creator]));
 const independent=await view();assert.deepEqual(independent,v);
 const idempotency=hash(),request=hash(),ctx=acknowledgement(v,'bs-BA');
 const accepted=await decide(ctx,{idempotency,request});assert.equal(accepted.decision,'accepted');assert.equal(accepted.replayed,false);assert.equal((await cap()).use_count,1);assert.ok((await cap()).revoked_at);assert.deepEqual(await original(),before);
 const recorded=await tx(owner,async()=>(await owner.query('SELECT displayed_locale,public_fingerprint,decision_history_id FROM eogp.booking_amendment_agreement_context_receipts WHERE organization_id=$1 AND issue_id=$2',[org,source.issue.issueId])).rows);
 assert.equal(recorded.length,1);assert.equal(recorded[0].displayed_locale,'bs-BA');assert.equal(recorded[0].public_fingerprint,ctx.fingerprint);
 await assert.rejects(tx(owner,()=>owner.query('UPDATE eogp.booking_amendment_agreement_context_receipts SET displayed_locale=displayed_locale WHERE organization_id=$1 AND issue_id=$2',[org,source.issue.issueId])),e=>e.code==='55000');
 await assert.rejects(tx(owner,()=>owner.query('DELETE FROM eogp.booking_amendment_agreement_context_receipts WHERE organization_id=$1 AND issue_id=$2',[org,source.issue.issueId])),e=>e.code==='55000');
 await assert.rejects(tx(owner,()=>owner.query('INSERT INTO eogp.booking_amendment_agreement_context_receipts SELECT organization_id,issue_id,capability_id,idempotency_key_sha256,decision_history_id,$3,displayed_locale,clock_timestamp() FROM eogp.booking_amendment_agreement_context_receipts WHERE organization_id=$1 AND issue_id=$2',[org,source.issue.issueId,hash()])),e=>e.code==='40001');
 await tx(owner,()=>owner.query('UPDATE eogp.booking_party_contacts SET display_name_ciphertext=$3 WHERE organization_id=$1 AND id=$2',[org,source.contact,encryptContactValue('Synthetic changed identity',key,{organizationId:org,contactKind:'other'})]));
 await tx(owner,()=>owner.query('UPDATE eogp.booking_records SET revision_number=revision_number+1 WHERE organization_id=$1 AND id=$2',[org,source.booking]));
 before=await original();const replay=await decide(ctx,{idempotency,request});assert.deepEqual({...replay,replayed:false},accepted);assert.deepEqual(await original(),before);
 await assert.rejects(decide({...ctx,locale:'en'},{idempotency,request}),e=>e.code==='55000');
 await assert.rejects(decide(ctx,{idempotency,request:hash()}),e=>e.code==='55000');
 console.log('PASS bearer independence from historical issuer roles, actual bilingual decision locale and exact retained receipt after self-consumption/contact/source change; conflicting locale/body rejected');
 await fixture();before=await original();const racedView=await view();const race=await Promise.allSettled([decide(acknowledgement(racedView)),decide(acknowledgement(racedView),{c:other,decision:'rejected'})]);
 assert.equal(race.filter(r=>r.status==='fulfilled').length,1);assert.equal(race.filter(r=>r.status==='rejected'&&r.reason.code==='55000').length,1);assert.equal((await cap()).use_count,1);assert.deepEqual(await original(),before);
 console.log('PASS competing customer acceptance/rejection produces one canonical decision and leaves original confirmed source/reservations intact');
 await fixture();const stale=await view();await tx(owner,()=>owner.query('UPDATE eogp.booking_party_contacts SET display_name_ciphertext=$3 WHERE organization_id=$1 AND id=$2',[org,source.contact,encryptContactValue('Synthetic stale selected identity',key,{organizationId:org,contactKind:'other'})]));
 before=await original();await assert.rejects(view(),e=>e.code==='40001');await assert.rejects(decide(acknowledgement(stale)),e=>e.code==='40001');assert.deepEqual(await cap(),{use_count:0,revoked_at:null});assert.deepEqual(await original(),before);
 console.log('PASS changed selected identity blocks fresh read/decision without consuming credential or changing original booking');
 await fixture({sourceSeconds:8});const expires=await view(),expiresContext=acknowledgement(expires),expiryKey=hash(),expiryRequest=hash();
 const ms=await tx(owner,async()=>(await owner.query('SELECT greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())*1000)::float8 ms',[source.issue.expiresAt])).rows[0].ms);await new Promise(resolve=>setTimeout(resolve,ms+80));before=await original();
 const expired=await decide(expiresContext,{idempotency:expiryKey,request:expiryRequest});assert.equal(expired.decision,'expired');assert.deepEqual(await decide(expiresContext,{idempotency:expiryKey,request:expiryRequest}),{...expired,replayed:true});assert.deepEqual(await original(),before);
 assert.equal((await tx(owner,async()=>(await owner.query("SELECT count(*)::integer n FROM eogp.booking_offer_decision_history WHERE organization_id=$1 AND offer_revision_id=$2 AND decision IN('accepted','rejected')",[org,source.offerRevision])).rows[0])).n,0);
 console.log('PASS natural original-source/capability expiry records only canonical expired context and exact retry, with no agreement or original-domain mutation');
 for(const kind of ['binding','canonicalAudit','contextAudit'])for(const deadline of ['source','proposal','offer'])await postDecisionWait(kind,deadline);
 await tx(owner,async()=>{
  const names=['guard_booking_amendment_agreement_context_receipt','decide_booking_offer_agreement_engine','lock_booking_amendment_agreement_parents','assert_booking_amendment_agreement_current','get_public_booking_offer_agreement','decide_booking_offer_agreement'];
  const rows=(await owner.query("SELECT p.proname,has_function_privilege('eventor_runtime',p.oid,'EXECUTE') runtime,has_function_privilege('eventor_auth',p.oid,'EXECUTE') auth,has_function_privilege('eventor_worker',p.oid,'EXECUTE') worker,EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') public FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eogp' AND p.proname=ANY($1)",[names])).rows;
  assert.equal(rows.length,names.length);for(const r of rows)assert.deepEqual([r.runtime,r.auth,r.worker,r.public],[false,false,false,false],r.proname);
  for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])for(const verb of ['SELECT','INSERT','UPDATE','DELETE'])assert.equal((await owner.query("SELECT has_table_privilege($1,'eogp.booking_amendment_agreement_context_receipts',$2) allowed",[role,verb])).rows[0].allowed,false);
 });
 console.log('PASS immutable exact canonical context receipts and all six new private signatures/table grants; legacy public entrypoints remain separate');
}finally{await Promise.allSettled([owner,other,runtime].map(c=>c.query('ROLLBACK')));await Promise.allSettled([owner.end(),other.end(),runtime.end()]);}
