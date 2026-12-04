import {createAmendmentCommercialFixture} from './booking-amendment-review-fixture.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildApi} from '../dist/src/server.js';
import {encryptContactValue} from '../dist/src/contact-crypto.js';
assert.deepEqual(process.argv.slice(2),['--synthetic-only']);
const org='11111111-1111-4111-8111-111111111111',key=Buffer.alloc(32,81);
const runtimeUrl=process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL;
assert.ok(typeof runtimeUrl==='string'&&runtimeUrl.length>0,'Set DATABASE_URL_RUNTIME or RUNTIME_URL for the synthetic runtime role');
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});
const runtime=new pg.Client({connectionString:runtimeUrl});
const second=new pg.Client({connectionString:runtimeUrl});
let source,api,pool,apiPid;
const manager={actor:randomUUID(),user:randomUUID(),role:randomUUID(),grant:randomUUID()};
async function tx(client,operation,actor=source.creator){
 await client.query('BEGIN');try{
  await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);
  const value=await operation();await client.query('COMMIT');return value;
 }catch(error){await client.query('ROLLBACK');throw error;}
}
async function read(actor=source.creator){return tx(runtime,async()=>(await runtime.query('SELECT eogp.read_booking_amendment_recipient_review($1,$2,$3,0) data',[org,source.offer,actor])).rows[0].data,actor);}
async function domain(){return tx(owner,async()=>{
 const tables=(await owner.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='eogp' AND c.relkind IN('r','p')
  AND c.relname<>'booking_amendment_recipient_events' AND EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=c.oid AND attname='booking_id' AND NOT attisdropped)
  AND EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=c.oid AND attname='organization_id' AND NOT attisdropped) ORDER BY c.relname`)).rows;
 const result={booking:(await owner.query('SELECT to_jsonb(b) data FROM eogp.booking_records b WHERE organization_id=$1 AND id=$2',[org,source.booking])).rows[0].data};
 for(const {relname} of tables){assert.match(relname,/^[a-z0-9_]+$/);result[relname]=(await owner.query(`SELECT md5(coalesce(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text) digest FROM eogp.${relname} r WHERE organization_id=$1 AND booking_id=$2`,[org,source.booking])).rows[0].digest;}
 return result;
 });}
async function record(action,contact,proof,confirmed=action==='authorize',client=runtime,actor=source.creator){
 return tx(client,async()=>(await client.query('SELECT eogp.record_booking_amendment_recipient_authorization($1,$2,$3,$4,$5,$6,$7) data',[org,source.offer,actor,action,contact,proof,confirmed])).rows[0].data,actor);
}
async function protectedRecord(...args){const before=await domain();const result=await record(...args);assert.deepEqual(await domain(),before);assert.equal(result.linkIssued,false);assert.equal(result.effectiveAmendment,false);return result;}
async function managementPermission(permission='booking.manage'){
 await tx(owner,async()=>{await owner.query('DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2',[org,manager.role]);await owner.query('INSERT INTO eogp.role_permissions VALUES($1,$2,$3)',[org,manager.role,permission]);});
}
async function waitBlocked(pid){
 for(let n=0;n<200;n++){const row=(await second.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[pid])).rows[0];if(row?.wait_event_type==='Lock'&&row.blockers.includes(owner.processID))return;await new Promise(resolve=>setTimeout(resolve,20));}
 assert.fail('Expected independently observed recipient wait');
}
async function authorityWait(kind,contactId){
 const view=await read(manager.actor),choice=view.contacts.find(c=>c.contactId===contactId),before=await domain();
 const countBefore=await tx(owner,async()=>(await owner.query('SELECT count(*)::integer n FROM eogp.booking_amendment_recipient_events WHERE organization_id=$1 AND offer_id=$2',[org,source.offer])).rows[0].n);
 const hook='ci_recipient_wait_'+randomUUID().replaceAll('-','').slice(0,12),lockKey=parseInt(randomUUID().slice(0,8),16)%2147483647;
 try{
  if(kind==='audit')await tx(owner,async()=>{
   await owner.query(`CREATE FUNCTION eogp.${hook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN PERFORM pg_advisory_xact_lock(23401,${lockKey});RETURN NEW;END;$$`);
   await owner.query(`REVOKE ALL ON FUNCTION eogp.${hook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
   await owner.query(`CREATE TRIGGER ${hook} BEFORE INSERT ON eogp.audit_events FOR EACH ROW WHEN(NEW.action='booking.amendment.recipient.authorize' AND NEW.actor_membership_id='${manager.actor}'::uuid) EXECUTE FUNCTION eogp.${hook}()`);
  });
  await tx(owner,()=>owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '3 seconds' WHERE organization_id=$1 AND id=$2",[org,manager.grant]));
  await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);
  if(kind==='review-journal'||kind==='command-journal')await owner.query("SELECT pg_advisory_xact_lock(hashtextextended($1||':amendment-recipient:'||$2,0))",[org,source.offer]);
  if(kind==='contact')await owner.query('SELECT id FROM eogp.booking_party_contacts WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,contactId]);
  if(kind==='insert')await owner.query('LOCK TABLE eogp.booking_amendment_recipient_events IN SHARE MODE');
  if(kind==='audit')await owner.query('SELECT pg_advisory_xact_lock(23401,$1)',[lockKey]);
  await runtime.query('BEGIN');await runtime.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,manager.actor]);
  const pending=(kind==='review-journal'?runtime.query('SELECT eogp.read_booking_amendment_recipient_review($1,$2,$3,0)',[org,source.offer,manager.actor]):runtime.query("SELECT eogp.record_booking_amendment_recipient_authorization($1,$2,$3,'authorize',$4,$5,true)",[org,source.offer,manager.actor,contactId,choice.selectionFingerprint])).then(result=>({result}),error=>({error}));
  try{await waitBlocked(runtime.processID);const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[org,manager.grant])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+80));}finally{await owner.query('ROLLBACK');}
  assert.equal((await pending).error?.code,'42501',kind+' retained expired management authority');await runtime.query('ROLLBACK');
  assert.equal(await tx(owner,async()=>(await owner.query('SELECT count(*)::integer n FROM eogp.booking_amendment_recipient_events WHERE organization_id=$1 AND offer_id=$2',[org,source.offer])).rows[0].n),countBefore);assert.deepEqual(await domain(),before);
 }finally{
  await runtime.query('ROLLBACK');await owner.query('ROLLBACK');
  await tx(owner,async()=>{await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[org,manager.grant]);if(kind==='audit'){await owner.query(`DROP TRIGGER IF EXISTS ${hook} ON eogp.audit_events`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${hook}()`);}});
 }
 await read(manager.actor);console.log('PASS observed recipient '+kind+' wait rejects naturally expired authority without a partial journal record');
}
async function deadlineWait(expiry,kind){
 const prior=source;const hook='ci_recipient_deadline_'+randomUUID().replaceAll('-','').slice(0,10),lockKey=parseInt(randomUUID().slice(0,8),16)%2147483647;
 try{
  source=await createAmendmentCommercialFixture(owner,{org,key,...(expiry==='source'?{sourceSeconds:8}:expiry==='proposal'?{targetSeconds:8}:{})});
  if(expiry==='offer')await tx(owner,async()=>{const priced=(await owner.query("SELECT eogp.save_booking_offer_revision($1,$2,$3,$4,$5,$6,$7,'USD','exclusive',clock_timestamp()+interval '8 seconds','[{\"itemCode\":\"ROOM\",\"quantity\":1}]','[]',0,'Synthetic recipient deadline prices',true) data",[org,source.draftRevision,source.creator,source.offer,source.price,source.policy,source.approval])).rows[0].data;source.offerRevision=priced.offerRevisionId;},source.creator);
  const contactId=randomUUID();await tx(owner,()=>owner.query("INSERT INTO eogp.booking_party_contacts(id,organization_id,booking_id,party_role,display_name_ciphertext) VALUES($1,$2,$3,'payer',$4)",[contactId,org,source.booking,encryptContactValue('Synthetic deadline contact',key,{organizationId:org,contactKind:'other'})]));
  const view=await read(manager.actor),choice=view.contacts.find(c=>c.contactId===contactId),before=await domain();
  const deadline=expiry==='proposal'?view.reviewContext.requestedStart:expiry==='offer'?view.reviewContext.validUntil:await tx(owner,async()=>(await owner.query("SELECT eogp.booking_date_change_source($1,$2)->>'referenceStartsAt' AS reference_start",[org,source.booking])).rows[0].reference_start);
  if(kind==='audit')await tx(owner,async()=>{await owner.query(`CREATE FUNCTION eogp.${hook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN PERFORM pg_advisory_xact_lock(23402,${lockKey});RETURN NEW;END;$$`);await owner.query(`REVOKE ALL ON FUNCTION eogp.${hook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);await owner.query(`CREATE TRIGGER ${hook} BEFORE INSERT ON eogp.audit_events FOR EACH ROW WHEN(NEW.action='booking.amendment.recipient.authorize' AND NEW.actor_membership_id='${manager.actor}'::uuid) EXECUTE FUNCTION eogp.${hook}()`);});
  await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);
  if(kind==='review-journal'||kind==='command-journal')await owner.query("SELECT pg_advisory_xact_lock(hashtextextended($1||':amendment-recipient:'||$2,0))",[org,source.offer]);
  if(kind==='contact')await owner.query('SELECT id FROM eogp.booking_party_contacts WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,contactId]);
  if(kind==='insert')await owner.query('LOCK TABLE eogp.booking_amendment_recipient_events IN SHARE MODE');
  if(kind==='audit')await owner.query('SELECT pg_advisory_xact_lock(23402,$1)',[lockKey]);
  await runtime.query('BEGIN');await runtime.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,manager.actor]);
  const pending=(kind==='review-journal'?runtime.query('SELECT eogp.read_booking_amendment_recipient_review($1,$2,$3,0)',[org,source.offer,manager.actor]):runtime.query("SELECT eogp.record_booking_amendment_recipient_authorization($1,$2,$3,'authorize',$4,$5,true)",[org,source.offer,manager.actor,contactId,choice.selectionFingerprint])).then(result=>({result}),error=>({error}));
  try{await waitBlocked(runtime.processID);const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())*1000)::float8 ms',[deadline])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+80));}finally{await owner.query('ROLLBACK');}
  assert.equal((await pending).error?.code,expiry==='source'?'40001':'55000',expiry+'/'+kind+' retained expired context');await runtime.query('ROLLBACK');
  assert.equal(await tx(owner,async()=>(await owner.query('SELECT count(*)::integer n FROM eogp.booking_amendment_recipient_events WHERE organization_id=$1 AND offer_id=$2',[org,source.offer])).rows[0].n),0);assert.deepEqual(await domain(),before);
  console.log('PASS observed '+expiry+' deadline behind recipient '+kind+' wait rolls back all authorization effects');
 }finally{await runtime.query('ROLLBACK');await owner.query('ROLLBACK');if(kind==='audit')await tx(owner,async()=>{await owner.query(`DROP TRIGGER IF EXISTS ${hook} ON eogp.audit_events`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${hook}()`);});source=prior;}
}
try{
 await Promise.all([owner.connect(),runtime.connect(),second.connect()]);await owner.query('SET ROLE eventor_owner');
 for(const client of [owner,runtime,second])await client.query("SET statement_timeout='20s'");
 await owner.query("SELECT set_config('app.organization_id',$1,false)",[org]);
 assert.match((await owner.query('SELECT slug FROM eogp.organizations WHERE id=$1',[org])).rows[0]?.slug??'',/^ci[-_]/);
 source=await createAmendmentCommercialFixture(owner,{org,key});
 const contacts=[randomUUID(),randomUUID()];
 await tx(owner,async()=>{for(let i=0;i<contacts.length;i++)await owner.query(`INSERT INTO eogp.booking_party_contacts(id,organization_id,booking_id,party_role,display_name_ciphertext,email_hash,email_ciphertext,authorized_actions,is_primary)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[contacts[i],org,source.booking,i?'authorized_booking_contact':'payer',
  encryptContactValue('Synthetic amendment contact '+i,key,{organizationId:org,contactKind:'other'}),randomUUID(),
  encryptContactValue(`synthetic-${contacts[i]}@example.test`,key,{organizationId:org,contactKind:'email'}),i?['customer_cancel_request']:[],i===1]);});
 let review=await read();assert.equal(review.latestSelection,null);assert.equal(review.withdrawalFingerprint,null);
 assert.equal(review.requiresExplicitAuthorization,true);assert.equal(review.linkIssued,false);
 const choice=id=>review.contacts.find(c=>c.contactId===id);
 await assert.rejects(record('authorize',contacts[0],choice(contacts[0]).selectionFingerprint,false),e=>e.code==='22023');
 await assert.rejects(record('authorize',randomUUID(),choice(contacts[0]).selectionFingerprint),e=>e.code==='P0002');
 const stale=choice(contacts[1]).selectionFingerprint;
 const first=await protectedRecord('authorize',contacts[0],choice(contacts[0]).selectionFingerprint);
 review=await read();assert.equal(review.latestSelection.eventId,first.eventId);assert.equal(review.latestSelection.isCurrent,true);
 await assert.rejects(record('authorize',contacts[1],stale),e=>e.code==='40001');
 const withdrawn=await protectedRecord('withdraw',null,review.withdrawalFingerprint);
 review=await read();assert.equal(review.latestSelection.eventId,withdrawn.eventId);assert.equal(review.latestSelection.isCurrent,false);assert.equal(review.withdrawalFingerprint,null);
 await assert.rejects(record('withdraw',null,stale),e=>e.code==='55000');
 await protectedRecord('authorize',contacts[1],choice(contacts[1]).selectionFingerprint);review=await read();
 const beforeChange=choice(contacts[1]).selectionFingerprint,oldCipher=review.latestSelection.emailCiphertext;
 await tx(owner,()=>owner.query('UPDATE eogp.booking_party_contacts SET email_ciphertext=$3 WHERE organization_id=$1 AND id=$2',[org,contacts[1],encryptContactValue('changed@example.test',key,{organizationId:org,contactKind:'email'})]));
 review=await read();assert.equal(review.latestSelection.isCurrent,false);assert.equal(review.latestSelection.emailCiphertext,oldCipher);
 await assert.rejects(record('authorize',contacts[1],beforeChange),e=>e.code==='40001');
 await protectedRecord('authorize',contacts[1],choice(contacts[1]).selectionFingerprint);
 review=await read();const beforeRace=await domain();const outcomes=await Promise.all([
  record('authorize',contacts[0],choice(contacts[0]).selectionFingerprint).then(value=>({value}),error=>({error})),
  record('authorize',contacts[1],choice(contacts[1]).selectionFingerprint,true,second).then(value=>({value}),error=>({error})),
 ]);assert.equal(outcomes.filter(x=>x.value).length,1);assert.equal(outcomes.find(x=>x.error)?.error.code,'40001');assert.deepEqual(await domain(),beforeRace);
 await tx(owner,async()=>{
  const events=(await owner.query('SELECT id,previous_event_id,action FROM eogp.booking_amendment_recipient_events WHERE organization_id=$1 AND offer_id=$2 ORDER BY event_number',[org,source.offer])).rows;
  assert.equal(events.length,5);for(let i=1;i<events.length;i++)assert.equal(events[i].previous_event_id,events[i-1].id);
  assert.equal(events[1].action,'withdraw');
 });
 await assert.rejects(tx(owner,()=>owner.query('UPDATE eogp.booking_amendment_recipient_events SET action=action WHERE organization_id=$1 AND offer_id=$2',[org,source.offer])),e=>e.code==='42501'||e.code==='55000');
 await assert.rejects(tx(runtime,()=>runtime.query('SELECT * FROM eogp.booking_amendment_recipient_events')),e=>e.code==='42501');
 await tx(owner,async()=>{
  await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic recipient manager','active')",[manager.user,`recipient-${manager.user}@example.test`]);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[manager.actor,org,manager.user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic recipient management','organization')",[manager.role,org,'CI-RECIPIENT-'+manager.role]);
  await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization',$3)",[manager.grant,org,manager.actor,manager.role]);
 });
 for(const permission of ['booking.approve','booking.confirm']){
  await managementPermission(permission);await assert.rejects(read(manager.actor),e=>e.code==='42501');
  const commercial=await tx(runtime,async()=>(await runtime.query('SELECT eogp.read_booking_amendment_commercial_review($1,$2,$3) data',[org,source.offer,manager.actor])).rows[0].data,manager.actor);assert.equal(commercial.offerId,source.offer);
 }
 await managementPermission();const managerReview=await read(manager.actor);assert.notEqual(managerReview.contacts.find(c=>c.contactId===contacts[0]).selectionFingerprint,review.contacts.find(c=>c.contactId===contacts[0]).selectionFingerprint);
 await assert.rejects(record('authorize',contacts[0],review.contacts.find(c=>c.contactId===contacts[0]).selectionFingerprint,true,runtime,manager.actor),e=>e.code==='40001');
 await protectedRecord('authorize',contacts[0],managerReview.contacts.find(c=>c.contactId===contacts[0]).selectionFingerprint,true,runtime,manager.actor);
 await assert.rejects(tx(owner,()=>owner.query(`INSERT INTO eogp.booking_amendment_recipient_events(id,event_number,organization_id,booking_id,offer_id,offer_revision_id,contact_id,action,previous_event_id,
  commercial_context,scope_fingerprint,contact_fingerprint,display_name_ciphertext,email_ciphertext,authorization_confirmed,recorded_by_membership_id) OVERRIDING SYSTEM VALUE
  SELECT gen_random_uuid(),event_number,organization_id,booking_id,offer_id,offer_revision_id,contact_id,'authorize',id,
  commercial_context,scope_fingerprint,contact_fingerprint,display_name_ciphertext,email_ciphertext,true,recorded_by_membership_id
  FROM eogp.booking_amendment_recipient_events WHERE organization_id=$1 AND offer_id=$2 ORDER BY event_number DESC LIMIT 1`,[org,source.offer]),manager.actor),e=>e.code==='23514');
 await assert.rejects(tx(owner,()=>owner.query('DELETE FROM eogp.booking_amendment_recipient_events WHERE organization_id=$1 AND offer_id=$2',[org,source.offer])),e=>e.code==='42501'||e.code==='55000');
 // The separate retained-history smoke owns its explicit new reader ACL.
 await tx(owner,async()=>{const grants=(await owner.query("SELECT p.proname,has_function_privilege('eventor_runtime',p.oid,'EXECUTE') allowed FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eogp' AND p.proname LIKE '%amendment_recipient%' AND p.proname<>'read_booking_amendment_recipient_history' ORDER BY p.proname")).rows;assert.equal(grants.length,8);const callable=new Set(['read_booking_amendment_recipient_review','record_booking_amendment_recipient_authorization','assert_booking_amendment_recipient_receipt']);for(const row of grants)assert.equal(row.allowed,callable.has(row.proname),row.proname);assert.equal((await owner.query("SELECT has_sequence_privilege('eventor_runtime','eogp.booking_amendment_recipient_events_event_number_seq','USAGE') allowed")).rows[0].allowed,false);});
 const foreignFixture=await createAmendmentCommercialFixture(owner,{org,key}),foreign=randomUUID();
 await tx(owner,()=>owner.query("INSERT INTO eogp.booking_party_contacts(id,organization_id,booking_id,party_role,display_name_ciphertext) VALUES($1,$2,$3,'payer',$4)",[foreign,org,foreignFixture.booking,encryptContactValue('Synthetic other booking contact',key,{organizationId:org,contactKind:'other'})]),foreignFixture.creator);
 await assert.rejects(record('authorize',foreign,(await read(manager.actor)).contacts[0].selectionFingerprint,true,runtime,manager.actor),e=>e.code==='P0002');
 await assert.rejects(tx(runtime,()=>runtime.query('SELECT eogp.read_booking_amendment_recipient_review($1,$2,$3,0)',[randomUUID(),source.offer,manager.actor]),manager.actor),e=>e.code==='42501');
 for(const kind of ['review-journal','command-journal','contact','insert','audit'])await authorityWait(kind,contacts[0]);
 for(const expiry of ['source','proposal','offer'])for(const kind of ['review-journal','command-journal','contact','insert','audit'])await deadlineWait(expiry,kind);
 console.log('PASS management-only recipient authority without draft permissions; independent approval/confirmation reads unchanged; foreign booking/tenant and actor-proof isolation');
 pool=new pg.Pool({connectionString:runtimeUrl,max:1});
 pool.on('connect',client=>{apiPid=client.processID;});
 api=buildApi({pool,authenticateStaff:async()=>({organizationId:org,membershipId:manager.actor,userId:manager.user}),verifyMutationOrigin:async()=>true,contactEncryptionKey:key,privateFieldEncryptionKey:key});
 const url=`/booking-offers/${source.offer}/amendment-recipient-authorizations`,get=async()=>{const response=await api.inject({method:'GET',url:`/booking-offers/${source.offer}/amendment-recipient-review`});assert.equal(response.statusCode,200,response.body);assert.match(response.headers['cache-control'],/no-store/);assert.ok(!response.body.includes('Ciphertext'));return response.json().data;};
 let httpReview=await get();const httpChoice=httpReview.contacts.find(c=>c.contactId===contacts[0]);assert.equal(httpChoice.displayName,'Synthetic amendment contact 0');
 const body={contactId:contacts[0],selectionFingerprint:httpChoice.selectionFingerprint,authorizationConfirmed:true},headers={'idempotency-key':'recipient-http-'+randomUUID()},beforeHttp=await domain();
 const firstHttp=await api.inject({method:'POST',url,headers,payload:body});assert.equal(firstHttp.statusCode,201,firstHttp.body);
 const replay=await api.inject({method:'POST',url,headers,payload:body});assert.equal(replay.statusCode,201,replay.body);assert.deepEqual(replay.json(),firstHttp.json());
 assert.equal((await api.inject({method:'POST',url,headers,payload:{...body,contactId:contacts[1]}})).statusCode,409);
 httpReview=await get();const withdrawal=await api.inject({method:'POST',url:url+'/withdraw',headers:{'idempotency-key':'recipient-withdraw-'+randomUUID()},payload:{withdrawalFingerprint:httpReview.withdrawalFingerprint}});assert.equal(withdrawal.statusCode,201,withdrawal.body);
 assert.equal((await get()).latestSelection.action,'withdraw');const retained=await api.inject({method:'POST',url,headers,payload:body});assert.equal(retained.statusCode,201);assert.deepEqual(retained.json(),firstHttp.json());assert.equal((await get()).latestSelection.action,'withdraw');assert.deepEqual(await domain(),beforeHttp);
 await managementPermission('booking.approve');const deniedReplay=await api.inject({method:'POST',url,headers,payload:body});assert.equal(deniedReplay.statusCode,403);assert.ok(!deniedReplay.body.includes('eventId'));await managementPermission();
 await tx(owner,()=>owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '3 seconds' WHERE organization_id=$1 AND id=$2",[org,manager.grant]));
 await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);await owner.query('SELECT id FROM eogp.booking_offers WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,source.offer]);
 const replayWait=api.inject({method:'POST',url,headers,payload:body}).then(result=>result);
 try{await waitBlocked(apiPid);const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[org,manager.grant])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+80));}finally{await owner.query('ROLLBACK');}
 const expiredReplay=await replayWait;assert.equal(expiredReplay.statusCode,403,expiredReplay.body);assert.ok(!expiredReplay.body.includes('eventId'));
 await tx(owner,()=>owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[org,manager.grant]));assert.equal((await api.inject({method:'POST',url,headers,payload:body})).statusCode,201);
 console.log('PASS observed real HTTP receipt wait rejects naturally expired authority; restored authority retains the exact receipt');
 console.log('PASS real HTTP encrypted contact purposes, exact idempotent/retained receipts, conflicting retry rejection and current management authority');
 console.log('PASS explicit selection/attestation, immutable contact snapshots, withdrawal, stale proofs, serialized competing selections and unchanged original booking facts');
}finally{if(api)await api.close();if(pool)await pool.end();await Promise.allSettled([owner.end(),runtime.end(),second.end()]);}
