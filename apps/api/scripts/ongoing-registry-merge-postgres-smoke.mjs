import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
assert.equal(process.env.EVENTOR_ONGOING_REGISTRY_SYNTHETIC,'1');
assert.match(process.env.MIGRATOR_URL.split('/').at(-1),/^eventor_ongoing_registry_[a-f0-9]+$/);
const org='10000000-0000-0000-0000-00000000000a',actor=randomUUID(),user=randomUUID(),role=randomUUID(),sid=randomUUID();
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});
const runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME}),second=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME});
await Promise.all([owner.connect(),runtime.connect(),second.connect()]);let trigger=false;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function begin(c){await c.query('BEGIN');if(c===owner)await c.query('SET LOCAL ROLE eventor_owner');await c.query("SET LOCAL statement_timeout='15s'");await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);}
async function tx(c,fn){await begin(c);try{const r=await fn();await c.query('SET CONSTRAINTS ALL IMMEDIATE');await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}}
async function blocked(c){for(let n=0;n<150;n++){if((await owner.query('SELECT $2::integer=ANY(pg_blocking_pids($1::integer)) blocked',[c.processID,owner.processID])).rows[0].blocked)return;await sleep(20);}throw Error('Expected owning blocker was not observed');}
const commit=(c,p)=>c.query("SELECT eogp.commit_ongoing_registry_merge($1,$2,$3,$4,$5,1,1,'duplicate_profile',$6,NULL,NULL,NULL,NULL,'preserve_ongoing_event_records') result",[org,actor,sid,p.src,p.dst,p.review]);
async function seed(reverse=false,skipParticipation=false){return tx(owner,async()=>{
 const ids=[];for(const name of ['Original','Canonical'])ids.push((await owner.query("SELECT eogp.write_guest_registry_person($1,$2,NULL,NULL,'create',$3) result",[org,actor,{firstName:'Synthetic',lastName:name+randomUUID()}])).rows[0].result.personId);
 ids.sort();const [src,dst]=reverse?ids.reverse():ids,event=randomUUID();
 await owner.query("INSERT INTO eogp.events(id,organization_id,event_code,title,created_by_membership_id) VALUES($1,$2,$3,'Synthetic merge contention',$4)",[event,org,'CI-ONGOING-'+event,actor]);
 await owner.query("INSERT INTO eogp.event_capability_overrides(organization_id,event_id,capability_code,enabled,changed_by_membership_id) VALUES($1,$2,'guest_registry',true,$3)",[org,event,actor]);
 const part=skipParticipation?null:(await owner.query("SELECT eogp.link_registry_person_to_event($1,$2,$3,$4,'eligible') result",[org,event,actor,src])).rows[0].result.participationId;
 const review=(await owner.query('SELECT eogp.preview_ongoing_registry_merge($1,$2,$3,$4,$5) result',[org,actor,sid,src,dst])).rows[0].result.reviewId;
 return {src,dst,event,part,review};
});}
async function snapshot(p){return tx(owner,async()=>({
 people:(await owner.query('SELECT to_jsonb(p) data FROM eogp.persons p WHERE organization_id=$1 AND id=ANY($2::uuid[]) ORDER BY id',[org,[p.src,p.dst]])).rows,
 parts:(await owner.query('SELECT to_jsonb(p) data FROM eogp.event_participations p WHERE organization_id=$1 AND event_id=$2 ORDER BY id',[org,p.event])).rows,
 merges:(await owner.query('SELECT to_jsonb(m) data FROM eogp.person_merge_records m WHERE organization_id=$1 AND source_person_id=$2 ORDER BY id',[org,p.src])).rows,
 audit:(await owner.query('SELECT to_jsonb(a) data FROM eogp.audit_events a WHERE organization_id=$1 AND aggregate_id=ANY($2::uuid[]) ORDER BY id',[org,[p.src,p.dst]])).rows,
}));}
async function future(){await tx(owner,async()=>{await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",[sid]);await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,actor,role]);});}
try{
 await tx(owner,async()=>{
 await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic ongoing concurrency operator','active')",[user,'ci-ongoing-race-'+user+'@example.invalid']);
 await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,org,user]);
 await owner.query("INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 hour')",[sid,user,org,actor,randomUUID().replaceAll('-','').repeat(2),randomUUID().replaceAll('-','').repeat(2)]);
 await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic ongoing concurrency authority','organization')",[role,org,'CI-ONGOING-RACE-'+role]);
 await owner.query("INSERT INTO eogp.role_permissions SELECT $1,$2,code FROM unnest(ARRAY['guest.manage','guest.registry.read','guest.registry.manage','guest.registry.merge']) code",[org,role]);
 await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$2)",[org,actor,role]);
 });
 for(const reverse of [false,true]){
  // A once-valid legacy review must fail after waiting for a new ongoing destination link.
  const legacy=await seed(reverse,true);
  const legacyReview=await tx(owner,async()=>(await owner.query('SELECT eogp.preview_guest_registry_merge($1,$2,$3,$4) result',[org,actor,legacy.src,legacy.dst])).rows[0].result);
  assert.equal(legacyReview.blocker,null);
  await begin(owner);await owner.query("SELECT eogp.link_registry_person_to_event($1,$2,$3,$4,'eligible')",[org,legacy.event,actor,legacy.dst]);
  await begin(runtime);const oldCommand=runtime.query("SELECT eogp.commit_guest_registry_merge($1,$2,$3,$4,1,1,'duplicate_profile',$5,NULL,NULL,NULL,NULL) result",[org,actor,legacy.src,legacy.dst,legacyReview.reviewId]).then(r=>({r}),e=>({e}));
  try{await blocked(runtime);}finally{await owner.query('COMMIT');}
  assert.equal((await oldCommand).e?.code,'55000');await runtime.query('ROLLBACK');
  const legacyState=await snapshot(legacy);assert.equal(legacyState.merges.length,0);assert.equal(legacyState.people.find(row=>row.data.id===legacy.src).data.status,'active');assert.equal(legacyState.parts.length,1);
  // The real status writer owns the event lock; a waiting merge must reject its old review.
  const p=await seed(reverse);await begin(owner);
  await owner.query("SELECT eogp.update_guest_participation_status($1,$2,$3,$4,1,'waitlisted')",[org,p.event,actor,p.part]);
  await begin(runtime);const pending=commit(runtime,p).then(r=>({r}),e=>({e}));
  try{await blocked(runtime);}finally{await owner.query('COMMIT');}
  assert.equal((await pending).e?.code,'P2591');await runtime.query('ROLLBACK');
  assert.equal((await snapshot(p)).people.find(x=>x.data.id===p.src).data.status,'active');
  // A concurrent identical request waits and recovers exactly one retained effect.
  const exact=await seed(reverse),results=await Promise.all([tx(runtime,async()=>(await commit(runtime,exact)).rows[0].result),tx(second,async()=>(await commit(second,exact)).rows[0].result)]);
  assert.deepEqual(results[0],results[1]);assert.equal((await snapshot(exact)).merges.length,1);
  // A writer held behind a completed identity merge cannot create a canonical duplicate.
  const linking=await seed(reverse);await begin(owner);await commit(owner,linking);
  await begin(runtime);const link=runtime.query("SELECT eogp.link_registry_person_to_event($1,$2,$3,$4,'eligible')",[org,linking.event,actor,linking.dst]).then(r=>({r}),e=>({e}));
  try{await blocked(runtime);}finally{await owner.query('COMMIT');}
  assert.equal((await link).e?.code,'23505');await runtime.query('ROLLBACK');assert.equal((await snapshot(linking)).parts.length,1);
  // Retained recovery waits for restoration and must not re-merge the restored source.
  await begin(owner);await owner.query('SELECT eogp.restore_guest_registry_merge($1,$2,$3)',[org,actor,results[0].mergeId]);
  await begin(runtime);const recovered=commit(runtime,exact).then(r=>({r}),e=>({e}));
  try{await blocked(runtime);}finally{await owner.query('COMMIT');}
  const recovery=await recovered;assert.equal(recovery.e,undefined);assert.deepEqual(recovery.r.rows[0].result,results[0]);await runtime.query('COMMIT');
  assert.equal((await snapshot(exact)).people.find(x=>x.data.id===exact.src).data.status,'active');
  // A staged explicit Registry update waiting behind merge reuses the original event participation.
  const importing=await seed(reverse);
  const input=await tx(owner,async()=>{
   const person=(await owner.query('SELECT first_name,last_name FROM eogp.persons WHERE organization_id=$1 AND id=$2',[org,importing.dst])).rows[0];
   const rows=[{rowNumber:2,firstName:person.first_name,lastName:person.last_name,sourceCiphertext:Buffer.from('synthetic ongoing import source').toString('base64'),namesCiphertext:Buffer.from('synthetic ongoing import names').toString('base64'),errors:[]}];
   const batch=(await owner.query('SELECT eogp.prepare_guest_import_preview($1,$2,$3,$4,$5) result',[org,importing.event,actor,'a'.repeat(64),JSON.stringify(rows)])).rows[0].result.batchId;
   return {batch,rows:[{rowNumber:2,namesCiphertext:rows[0].namesCiphertext,names:{firstName:person.first_name,lastName:person.last_name,displayName:null,preferredName:'Synthetic imported preferred name'}}]};
  });
  await begin(owner);await commit(owner,importing);await begin(runtime);
  const imported=runtime.query("SELECT eogp.commit_reviewed_guest_import($1,$2,$3,$4,$5::jsonb,'[]','{}',$6::jsonb,'[]') result",[org,importing.event,actor,input.batch,JSON.stringify(input.rows),JSON.stringify([{rowNumber:2,personId:importing.dst,expectedRevision:1}])]).then(r=>({r}),e=>({e}));
  try{await blocked(runtime);}finally{await owner.query('COMMIT');}
  const importOutcome=await imported;assert.equal(importOutcome.e,undefined);assert.equal(importOutcome.r.rows[0].result.importedCount,1);await runtime.query('COMMIT');
  const importedState=await snapshot(importing);assert.equal(importedState.parts.length,1);assert.equal(importedState.parts[0].data.id,importing.part);assert.equal(importedState.parts[0].data.person_id,importing.src);

 }
 for(const type of ['session','grant']){
  const p=await seed(),before=await snapshot(p),end=new Date(Date.now()+2200).toISOString();
  await tx(owner,()=>owner.query(type==='session'?'UPDATE eogp.user_sessions SET expires_at=$2 WHERE id=$1':'UPDATE eogp.user_role_grants SET expires_at=$2 WHERE organization_id=$3 AND membership_id=$1 AND role_id=$4',type==='session'?[sid,end]:[actor,end,org,role]));
  await begin(owner);await owner.query('SELECT id FROM eogp.persons WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,p.dst]);
  await begin(runtime);const pending=commit(runtime,p).then(r=>({r}),e=>({e}));
  try{await blocked(runtime);await sleep(Math.max(0,Date.parse(end)-Date.now())+70);}finally{await owner.query('COMMIT');}
  assert.equal((await pending).e?.code,'42501');await runtime.query('ROLLBACK');await future();assert.deepEqual(await snapshot(p),before);
 }
 const late=await seed(),before=await snapshot(late);
 await tx(owner,async()=>{
  await owner.query(`CREATE FUNCTION eogp.ci_ongoing_merge_barrier() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.action='guest.registry.ongoing_merge.applied' THEN PERFORM pg_advisory_xact_lock(259075259);END IF;RETURN NEW;END;$$`);
  await owner.query('REVOKE ALL ON FUNCTION eogp.ci_ongoing_merge_barrier() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker');
  await owner.query('CREATE TRIGGER ci_ongoing_merge_barrier BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION eogp.ci_ongoing_merge_barrier()');trigger=true;
 });
 const end=new Date(Date.now()+2200).toISOString();await tx(owner,()=>owner.query('UPDATE eogp.user_sessions SET expires_at=$2 WHERE id=$1',[sid,end]));
 await begin(owner);await owner.query('SELECT pg_advisory_xact_lock(259075259)');await begin(runtime);const pending=commit(runtime,late).then(r=>({r}),e=>({e}));
 try{await blocked(runtime);await sleep(Math.max(0,Date.parse(end)-Date.now())+70);}finally{await owner.query('COMMIT');}
 assert.equal((await pending).e?.code,'42501');await runtime.query('ROLLBACK');await future();assert.deepEqual(await snapshot(late),before);
 console.log('PASS observed legacy destination-link drift rejection, event-status drift, both profile UUID orders, concurrent exact recovery and canonical duplicate linking, concurrent restoration/recovery and staged import reuse, natural session/grant expiry after waits, final-audit atomic rollback');
}finally{
 for(const c of [owner,runtime,second])await c.query('ROLLBACK').catch(()=>{});
 if(trigger)await tx(owner,async()=>{await owner.query('DROP TRIGGER IF EXISTS ci_ongoing_merge_barrier ON eogp.audit_events');await owner.query('DROP FUNCTION IF EXISTS eogp.ci_ongoing_merge_barrier()');});
 await Promise.all([owner.end(),runtime.end(),second.end()]);
}
