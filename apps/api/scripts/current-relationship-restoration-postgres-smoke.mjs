import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import pg from 'pg';
assert.equal(process.env.EVENTOR_CURRENT_RELATIONSHIP_SYNTHETIC,'1');
const folder=await mkdtemp('/tmp/eventor-label-fixture-'),file=folder+'/operator.json';
let fixture;
try{const seeded=spawnSync(process.execPath,['apps/api/scripts/current-relationship-restoration-fixture.mjs'],{env:{...process.env,EVENTOR_CURRENT_RELATIONSHIP_FIXTURE_FILE:file},encoding:'utf8'});assert.equal(seeded.status,0,seeded.stderr);fixture=JSON.parse(await readFile(file,'utf8'));}finally{await rm(folder,{recursive:true,force:true});}
const {org,actor,user,role}=fixture,sid=randomUUID();
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL}),second=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
await Promise.all([owner.connect(),runtime.connect(),second.connect()]);let trigger=false;
async function begin(c=runtime){await c.query('BEGIN');if(c===owner)await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);}
async function transaction(c,fn){await begin(c);try{const r=await fn();await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function blocked(pid,blocker){for(let i=0;i<150;i++){if((await owner.query('SELECT $2::integer=ANY(pg_blocking_pids($1::integer)) AS blocked',[pid,blocker])).rows[0].blocked)return;await sleep(20);}throw Error('Expected owning blocker was not observed');}
async function seed(){return transaction(owner,async()=>{
 const src=(await owner.query("SELECT eogp.write_guest_registry_person($1,$2,NULL,NULL,'create',$3) AS result",[org,actor,{firstName:'Synthetic',lastName:randomUUID()}])).rows[0].result.personId;
 const dst=(await owner.query("SELECT eogp.write_guest_registry_person($1,$2,NULL,NULL,'create',$3) AS result",[org,actor,{firstName:'Synthetic',lastName:randomUUID()}])).rows[0].result.personId;
 const label=(await owner.query('SELECT eogp.write_registry_label($1,$2,NULL,$3) AS result',[org,actor,'Synthetic label '+randomUUID()])).rows[0].result.labelId;
 await owner.query('SELECT eogp.set_registry_person_labels($1,$2,$3,1,$4)',[org,actor,src,[label]]);
 const other=(await owner.query("SELECT eogp.write_guest_registry_person($1,$2,NULL,NULL,'create',$3) AS result",[org,actor,{firstName:'Synthetic',lastName:randomUUID()}])).rows[0].result.personId;
 const relationship=(await owner.query("SELECT eogp.write_guest_registry_relationship($1,$2,$3,NULL,$4,'colleague','mutual') AS result",[org,actor,src,other])).rows[0].result.relationshipId;
 const review=(await owner.query('SELECT eogp.preview_guest_registry_merge($1,$2,$3,$4) AS result',[org,actor,src,dst])).rows[0].result;
 const merge=(await owner.query("SELECT eogp.commit_guest_registry_merge($1,$2,$3,$4,2,1,'duplicate_profile',$5,NULL,NULL,'move_to_destination','move_to_destination') AS result",[org,actor,src,dst,review.reviewId])).rows[0].result.mergeId;
 const current=(await owner.query('SELECT eogp.preview_current_registry_relationship_restoration($1,$2,$3,$4) AS result',[org,actor,merge,sid])).rows[0].result;
 return{src,dst,label,relationship,merge,review:current.reviewId,key:randomUUID()};
 });}
async function commit(c,p){return c.query("SELECT eogp.restore_current_registry_relationships($1,$2,$3,$4,$5,'{}','{}',false,$6,false,$7,true,$8) AS result",[org,actor,p.merge,sid,p.review,[p.label],[p.relationship],p.key]);}
async function snapshot(p){return transaction(owner,async()=>({relationships:(await owner.query('SELECT * FROM eogp.person_relationships WHERE organization_id=$1 AND id=$2',[org,p.relationship])).rows,people:(await owner.query('SELECT id,status,revision,merged_into_person_id FROM eogp.persons WHERE organization_id=$1 AND id=ANY($2) ORDER BY id',[org,[p.src,p.dst]])).rows,labels:(await owner.query('SELECT * FROM eogp.registry_person_label_assignments WHERE organization_id=$1 AND person_id=ANY($2) ORDER BY person_id,label_id',[org,[p.src,p.dst]])).rows,merge:(await owner.query('SELECT * FROM eogp.person_merge_records WHERE organization_id=$1 AND id=$2',[org,p.merge])).rows,effects:(await owner.query("SELECT safe_metadata FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='guest.registry.relationship_restoration.applied'",[org,p.merge])).rows,correction:(await owner.query('SELECT * FROM eogp.person_merge_restoration_records WHERE organization_id=$1 AND merge_id=$2',[org,p.merge])).rows}));}
async function future(){await transaction(owner,async()=>{await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",[sid]);await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,actor,role]);});}
try{
 await transaction(owner,()=>owner.query("INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 hour')",[sid,user,org,actor,randomUUID().replaceAll('-','').repeat(2),randomUUID().replaceAll('-','').repeat(2)]));
 const pid=(await runtime.query('SELECT pg_backend_pid() pid')).rows[0].pid,blocker=(await owner.query('SELECT pg_backend_pid() pid')).rows[0].pid;
 const stale=await seed();await begin(owner);await owner.query('SELECT id FROM eogp.persons WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,stale.dst]);await begin();let pending=commit(runtime,stale).then(r=>({r}),e=>({e}));await blocked(pid,blocker);await owner.query('SELECT eogp.write_registry_label($1,$2,$3,NULL)',[org,actor,stale.label]);await owner.query('COMMIT');assert.equal((await pending).e?.code,'P2571');await runtime.query('ROLLBACK');
 const changed=await seed(),unchanged=await snapshot(changed);
 await begin(owner);await owner.query('SELECT id FROM eogp.persons WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,changed.dst]);await begin();pending=commit(runtime,changed).then(r=>({r}),e=>({e}));await blocked(pid,blocker);
 await owner.query('SELECT eogp.write_guest_registry_relationship($1,$2,$3,$4,NULL,NULL,NULL)',[org,actor,changed.dst,changed.relationship]);await owner.query('COMMIT');assert.equal((await pending).e?.code,'P2571');await runtime.query('ROLLBACK');
 const afterChange=await snapshot(changed);assert.deepEqual(afterChange.people,unchanged.people);assert.deepEqual(afterChange.merge,unchanged.merge);assert.deepEqual(afterChange.effects,[]);assert.deepEqual(afterChange.correction,[]);assert.ok(afterChange.relationships[0].ended_at);
 for(const type of ['session','grant']){
  const p=await seed(),before=await snapshot(p),end=new Date(Date.now()+2200).toISOString();await transaction(owner,()=>owner.query(type==='session'?'UPDATE eogp.user_sessions SET expires_at=$2 WHERE id=$1':'UPDATE eogp.user_role_grants SET expires_at=$2 WHERE organization_id=$3 AND membership_id=$1 AND role_id=$4',type==='session'?[sid,end]:[actor,end,org,role]));
  await begin(owner);await owner.query('SELECT id FROM eogp.persons WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,p.dst]);await begin();pending=commit(runtime,p).then(r=>({r}),e=>({e}));await blocked(pid,blocker);await sleep(Math.max(0,Date.parse(end)-Date.now())+70);await owner.query('COMMIT');assert.equal((await pending).e?.code,'42501');await runtime.query('ROLLBACK');await future();assert.deepEqual(await snapshot(p),before);
 }
 const late=await seed(),before=await snapshot(late);await transaction(owner,async()=>{await owner.query(`CREATE FUNCTION eogp.ci_relationship_restoration_barrier() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.action='guest.registry.relationship_restoration.applied' AND NEW.aggregate_id='${late.merge}'::uuid THEN PERFORM pg_advisory_xact_lock(257073257);END IF;RETURN NEW;END;$$`);await owner.query('REVOKE ALL ON FUNCTION eogp.ci_relationship_restoration_barrier() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker');await owner.query('CREATE TRIGGER ci_relationship_restoration_barrier BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION eogp.ci_relationship_restoration_barrier()');trigger=true;});
 const end=new Date(Date.now()+2200).toISOString();await transaction(owner,()=>owner.query('UPDATE eogp.user_sessions SET expires_at=$2 WHERE id=$1',[sid,end]));await begin(owner);await owner.query('SELECT pg_advisory_xact_lock(257073257)');await begin();pending=commit(runtime,late).then(r=>({r}),e=>({e}));await blocked(pid,blocker);await sleep(Math.max(0,Date.parse(end)-Date.now())+70);await owner.query('COMMIT');assert.equal((await pending).e?.code,'42501');await runtime.query('ROLLBACK');await future();assert.deepEqual(await snapshot(late),before);
 const exact=await seed();const apply=async c=>transaction(c,async()=>(await commit(c,exact)).rows[0].result);const outcomes=await Promise.all([apply(runtime),apply(second)]);assert.deepEqual(outcomes[0],outcomes[1]);assert.equal((await snapshot(exact)).effects.length,1);
 console.log('PASS observed label-definition drift with combined relationship restoration, natural session/grant expiry behind parent locks, final-audit full rollback and concurrent exact one-effect restoration');
}finally{
 for(const c of [owner,runtime,second])await c.query('ROLLBACK').catch(()=>{});
 if(trigger)await transaction(owner,async()=>{await owner.query('DROP TRIGGER IF EXISTS ci_relationship_restoration_barrier ON eogp.audit_events');await owner.query('DROP FUNCTION IF EXISTS eogp.ci_relationship_restoration_barrier()');});
 await transaction(owner,()=>owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND revoked_at IS NULL',[org,actor,role]));await Promise.all([owner.end(),runtime.end(),second.end()]);
}
