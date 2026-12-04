// Synthetic retained reads only; no public agreement or effective amendment.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createAmendmentCommercialFixture} from './booking-amendment-review-fixture.mjs';
import {encryptContactValue} from '../dist/src/contact-crypto.js';
import {buildApi} from '../dist/src/server.js';
assert.deepEqual(process.argv.slice(2),['--synthetic-only']);
const org='11111111-1111-4111-8111-111111111111',key=Buffer.alloc(32,81),runtimeUrl=process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL;
assert.ok(process.env.MIGRATOR_URL&&runtimeUrl);
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:runtimeUrl}),observer=new pg.Client({connectionString:process.env.MIGRATOR_URL});
const manager={actor:randomUUID(),user:randomUUID(),role:randomUUID(),grant:randomUUID()};let source,api,pool;
async function context(c,actor=source.creator){await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);}
async function tx(c,operation,actor=source.creator){await c.query('BEGIN');try{await context(c,actor);const result=await operation();await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}}
async function history(before=null,actor=manager.actor,offer=source.offer){return tx(runtime,async()=>(await runtime.query('SELECT eogp.read_booking_amendment_recipient_history($1,$2,$3,$4) data',[org,offer,actor,before])).rows[0].data,actor);}
async function record(contact,i=0){return tx(runtime,async()=>{const view=(await runtime.query('SELECT eogp.read_booking_amendment_recipient_review($1,$2,$3,0) data',[org,source.offer,source.creator])).rows[0].data,withdraw=i%3===2;
 return(await runtime.query('SELECT eogp.record_booking_amendment_recipient_authorization($1,$2,$3,$4,$5,$6,$7) data',[org,source.offer,source.creator,withdraw?'withdraw':'authorize',withdraw?null:contact,withdraw?view.withdrawalFingerprint:view.contacts.find(c=>c.contactId===contact).selectionFingerprint,!withdraw])).rows[0].data;
});}
async function domain(){return tx(owner,async()=>{const result={booking:(await owner.query('SELECT to_jsonb(b) data FROM eogp.booking_records b WHERE organization_id=$1 AND id=$2',[org,source.booking])).rows[0].data};
 for(const {name}of(await owner.query("SELECT c.relname name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='eogp' AND c.relkind IN('r','p') AND c.relname NOT IN('booking_party_contacts','booking_amendment_recipient_events') AND EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=c.oid AND attname='booking_id' AND NOT attisdropped) AND EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=c.oid AND attname='organization_id' AND NOT attisdropped) ORDER BY c.relname")).rows){assert.match(name,/^[a-z0-9_]+$/);result[name]=(await owner.query(`SELECT md5(coalesce(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text) digest FROM eogp.${name} r WHERE organization_id=$1 AND booking_id=$2`,[org,source.booking])).rows[0].digest;}return result;
});}
async function blocked(client){for(let i=0;i<200;i++){const r=(await observer.query('SELECT pg_blocking_pids($1) blockers',[client.processID])).rows[0];if(r.blockers.includes(owner.processID))return;await new Promise(resolve=>setTimeout(resolve,20));}assert.fail('Expected observed retained-history wait');}
async function permission(code='booking.manage'){await tx(owner,async()=>{await owner.query('DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2',[org,manager.role]);await owner.query('INSERT INTO eogp.role_permissions VALUES($1,$2,$3)',[org,manager.role,code]);});}
async function authorityWait(kind){
 const hook='ci_history_'+randomUUID().replaceAll('-','').slice(0,12),lock=Math.floor(Math.random()*2147483647);
 try{
  if(kind==='audit')await tx(owner,async()=>{await owner.query(`CREATE FUNCTION eogp.${hook}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN PERFORM pg_advisory_xact_lock(23754,${lock});RETURN NEW;END;$$`);await owner.query(`REVOKE ALL ON FUNCTION eogp.${hook}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);await owner.query(`CREATE TRIGGER ${hook} BEFORE INSERT ON eogp.audit_events FOR EACH ROW WHEN(NEW.action='booking.amendment.recipient_history.read' AND NEW.actor_membership_id='${manager.actor}'::uuid) EXECUTE FUNCTION eogp.${hook}()`);});
  await tx(owner,()=>owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND id=$2",[org,manager.grant]));
  const audits=await tx(owner,async()=>(await owner.query("SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND actor_membership_id=$2 AND action='booking.amendment.recipient_history.read'",[org,manager.actor])).rows[0].n);
  await owner.query('BEGIN');await context(owner);
  if(kind==='audit')await owner.query('SELECT pg_advisory_xact_lock(23754,$1)',[lock]);
  else await owner.query(kind==='booking'?'SELECT id FROM eogp.booking_records WHERE organization_id=$1 AND id=$2 FOR UPDATE':'SELECT id FROM eogp.booking_offers WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,kind==='booking'?source.booking:source.offer]);
  const pending=history().then(value=>({value}),error=>({error}));await blocked(runtime);
  const ms=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[org,manager.grant])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,ms+80));await owner.query('ROLLBACK');assert.equal((await pending).error?.code,'42501');
  assert.equal(await tx(owner,async()=>(await owner.query("SELECT count(*)::integer n FROM eogp.audit_events WHERE organization_id=$1 AND actor_membership_id=$2 AND action='booking.amendment.recipient_history.read'",[org,manager.actor])).rows[0].n),audits);
  console.log(`PASS retained history denies natural manager expiry after observed ${kind} wait with no partial read audit`);
 }finally{await runtime.query('ROLLBACK');await owner.query('ROLLBACK');await tx(owner,()=>owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[org,manager.grant]));if(kind==='audit')await tx(owner,async()=>{await owner.query(`DROP TRIGGER IF EXISTS ${hook} ON eogp.audit_events`);await owner.query(`DROP FUNCTION IF EXISTS eogp.${hook}()`);});}
}
try{
 await Promise.all([owner.connect(),runtime.connect(),observer.connect()]);await owner.query('SET ROLE eventor_owner');for(const c of[owner,runtime,observer])await c.query("SET statement_timeout='20s'");
 source=await createAmendmentCommercialFixture(owner,{org,key});const contact=randomUUID(),name=encryptContactValue('Synthetic retained contact',key,{organizationId:org,contactKind:'other'}),email=encryptContactValue('retained@example.invalid',key,{organizationId:org,contactKind:'email'});
 await tx(owner,async()=>{
  await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic history manager','active')",[manager.user,manager.user+'@example.invalid']);await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[manager.actor,org,manager.user]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic history manager','organization')",[manager.role,org,'CI-HISTORY-'+manager.role]);await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.manage')",[org,manager.role]);
  await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization',$5)",[manager.grant,org,manager.actor,manager.role,source.creator]);
  await owner.query("INSERT INTO eogp.booking_party_contacts(id,organization_id,booking_id,party_role,display_name_ciphertext,email_hash,email_ciphertext) VALUES($1,$2,$3,'authorized_booking_contact',$4,$5,$6)",[contact,org,source.booking,name,randomUUID(),email]);
 });
 await tx(owner,async()=>{
  assert.equal((await owner.query("SELECT count(*)::integer n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eogp' AND p.proname='read_booking_amendment_recipient_history'")).rows[0].n,1);
  const acl=(await owner.query("SELECT has_function_privilege('eventor_runtime',p.oid,'EXECUTE') runtime,has_function_privilege('eventor_auth',p.oid,'EXECUTE') auth,has_function_privilege('eventor_worker',p.oid,'EXECUTE') worker,EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') public FROM pg_proc p WHERE p.oid='eogp.read_booking_amendment_recipient_history(uuid,uuid,uuid,uuid)'::regprocedure")).rows[0];assert.deepEqual(acl,{runtime:true,auth:false,worker:false,public:false});
  assert.equal((await owner.query("SELECT has_table_privilege('eventor_runtime','eogp.booking_amendment_recipient_events','SELECT') allowed")).rows[0].allowed,false);
 });
 const before=await domain();assert.deepEqual((await history()).entries,[]);
 const events=[];for(let i=0;i<21;i++)events.push((await record(contact,i)).eventId);
 const first=await history();assert.equal(first.entries.length,20);assert.equal(first.nextBeforeEventId,events[1]);assert.deepEqual(first.entries.map(e=>e.eventId),events.slice(1).reverse());
 const ordinaryOffer=await tx(owner,async()=>(await owner.query('SELECT offer_id FROM eogp.booking_offer_revisions WHERE organization_id=$1 AND draft_revision_id=$2 ORDER BY revision_number DESC LIMIT 1',[org,source.originalRevision])).rows[0].offer_id);
 await assert.rejects(history(null,manager.actor,ordinaryOffer),e=>e.code==='P0002');
 const appended=await record(contact);const second=await history(first.nextBeforeEventId);assert.deepEqual(second.entries.map(e=>e.eventId),[events[0]]);assert.equal(second.nextBeforeEventId,null);assert.ok(!first.entries.some(e=>e.eventId===appended.eventId));assert.equal((await history()).entries[0].eventId,appended.eventId);
 await assert.rejects(history(randomUUID()),e=>e.code==='22023');
 for(const code of ['booking.approve','booking.confirm']){await permission(code);await assert.rejects(history(),e=>e.code==='42501');await assert.rejects(history(null,manager.actor,randomUUID()),e=>e.code==='42501');}await permission();
 await tx(owner,()=>owner.query('UPDATE eogp.booking_party_contacts SET display_name_ciphertext=$3,email_ciphertext=$4,email_hash=$5 WHERE organization_id=$1 AND id=$2',[org,contact,encryptContactValue('Synthetic changed identity',key,{organizationId:org,contactKind:'other'}),encryptContactValue('changed@example.invalid',key,{organizationId:org,contactKind:'email'}),randomUUID()]));
 const retained=await history();assert.equal(retained.entries[0].displayNameCiphertext,name.toString('hex'));assert.equal(retained.entries[0].emailCiphertext,email.toString('hex'));assert.ok(retained.entries.every(e=>e.offerRevisionNumber===1));
 const repriced=await tx(owner,async()=>(await owner.query("SELECT eogp.save_booking_offer_revision($1,$2,$3,$4,$5,$6,$7,'USD','exclusive',clock_timestamp()+interval '2 seconds','[{\"itemCode\":\"ROOM\",\"quantity\":1}]','[]',0,'Synthetic retained history reprice',true) data",[org,source.draftRevision,source.creator,source.offer,source.price,source.policy,source.approval])).rows[0].data);assert.notEqual(repriced.offerRevisionId,source.offerRevision);
 await new Promise(resolve=>setTimeout(resolve,2100));await assert.rejects(tx(runtime,()=>runtime.query('SELECT eogp.read_booking_amendment_recipient_review($1,$2,$3,0)',[org,source.offer,source.creator])),e=>['55000','40001'].includes(e.code));assert.equal((await history()).entries[0].offerRevisionId,source.offerRevision);
 console.log('PASS history retains exact recorded identity/revision after contact edits, repricing and natural offer expiry; cursor pages remain stable across append; manager needs no draft grant');
 const prior=source;
 try{
  source=await createAmendmentCommercialFixture(owner,{org,key,sourceSeconds:8});
  const c=await tx(runtime,async()=>(await runtime.query('SELECT eogp.read_booking_amendment_recipient_review($1,$2,$3,0) data',[org,source.offer,source.creator])).rows[0].data.contacts[0].contactId);
  const recorded=await record(c);await assert.rejects(history(events[0]),e=>e.code==='22023');
  const ms=await tx(owner,async()=>(await owner.query("SELECT greatest(0,extract(epoch FROM min(starts_at)-clock_timestamp())*1000)::float8 ms FROM eogp.venue_space_time_blocks WHERE organization_id=$1 AND booking_id=$2 AND status='confirmed'",[org,source.booking])).rows[0].ms);await new Promise(resolve=>setTimeout(resolve,ms+80));
  await assert.rejects(tx(runtime,()=>runtime.query('SELECT eogp.read_booking_amendment_recipient_review($1,$2,$3,0)',[org,source.offer,source.creator])),e=>['55000','40001'].includes(e.code));assert.equal((await history()).entries[0].eventId,recorded.eventId);
  console.log('PASS retained history survives natural original-source expiry; foreign-offer cursor is rejected');
 }finally{source=prior;}
 for(const kind of['booking','offer','audit'])await authorityWait(kind);
 pool=new pg.Pool({connectionString:runtimeUrl,max:1});api=buildApi({pool,authenticateStaff:async()=>({organizationId:org,membershipId:manager.actor,userId:manager.user}),verifyMutationOrigin:async()=>true,contactEncryptionKey:key,privateFieldEncryptionKey:key});
 const url=`/booking-offers/${source.offer}/amendment-recipient-history`,http=await api.inject({method:'GET',url});assert.equal(http.statusCode,200,http.body);assert.match(http.headers['cache-control'],/no-store/);assert.equal(http.json().data.entries[0].displayName,'Synthetic retained contact');assert.equal(http.json().data.entries[0].email,'retained@example.invalid');for(const term of['Ciphertext','selectionFingerprint','withdrawalFingerprint','commercialContext','changed@example.invalid'])assert.ok(!http.body.includes(term));
 await permission('booking.approve');assert.equal((await api.inject({method:'GET',url})).statusCode,403);await permission();
 await assert.rejects(tx(runtime,()=>runtime.query('SELECT eogp.read_booking_amendment_recipient_history($1,$2,$3,NULL)',['22222222-2222-4222-8222-222222222222',source.offer,manager.actor]),manager.actor),e=>e.code==='42501');
 assert.deepEqual(await domain(),before);
 console.log('PASS real HTTP retained snapshot decryption/no-store/denial and tenant binding; original booking/source/reservation/history facts unchanged');
}finally{await Promise.allSettled([owner,runtime,observer].map(c=>c.query('ROLLBACK')));if(api)await api.close();if(pool)await pool.end();await Promise.allSettled([owner.end(),runtime.end(),observer.end()]);}
