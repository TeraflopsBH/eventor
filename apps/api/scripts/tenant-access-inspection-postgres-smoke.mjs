import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import pg from 'pg';
assert.equal(process.env.EVENTOR_TENANT_ACCESS_SYNTHETIC,'1');
const folder=await mkdtemp('/tmp/eventor-access-fixture-'),file=folder+'/operator.json';let fixture;
try{const seeded=spawnSync(process.execPath,['apps/api/scripts/tenant-access-inspection-fixture.mjs'],{env:{...process.env,EVENTOR_TENANT_ACCESS_FIXTURE_FILE:file},encoding:'utf8'});assert.equal(seeded.status,0,seeded.stderr);fixture=JSON.parse(await readFile(file,'utf8'));}finally{await rm(folder,{recursive:true,force:true});}
const {org,viewer,targets}=fixture,target=targets.http,sid=randomUUID();
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});await Promise.all([owner.connect(),runtime.connect()]);let trigger=false;
async function begin(c){await c.query('BEGIN');if(c===owner)await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,viewer.actor]);}
async function tx(c,fn){await begin(c);try{const r=await fn();await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const read=()=>runtime.query('SELECT eogp.read_tenant_member_access_inspection($1,$2,$3,$4,NULL,0) result',[org,viewer.actor,sid,target.actor]);
async function auditCount(){return tx(owner,async()=>Number((await owner.query("SELECT count(*) n FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='organization.member_access.inspected'",[org,target.actor])).rows[0].n));}
async function blocked(pid,blocker){for(let n=0;n<150;n++){if((await owner.query('SELECT $2::integer=ANY(pg_blocking_pids($1::integer)) b',[pid,blocker])).rows[0].b)return;await sleep(20);}throw Error('Expected inspection blocker was not observed');}
async function reset(){await tx(owner,async()=>{await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",[sid]);await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,viewer.actor,viewer.role]);});}
try{
 await tx(owner,()=>owner.query("INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 hour')",[sid,viewer.user,org,viewer.actor,randomUUID().replaceAll('-','').repeat(2),randomUUID().replaceAll('-','').repeat(2)]));
 const pid=(await runtime.query('SELECT pg_backend_pid() pid')).rows[0].pid,blocker=(await owner.query('SELECT pg_backend_pid() pid')).rows[0].pid;
 for(const type of ['session','grant']){
  const before=await auditCount(),end=new Date(Date.now()+2200).toISOString();
  await tx(owner,()=>owner.query(type==='session'?'UPDATE eogp.user_sessions SET expires_at=$2 WHERE id=$1':'UPDATE eogp.user_role_grants SET expires_at=$2 WHERE organization_id=$3 AND membership_id=$1 AND role_id=$4',type==='session'?[sid,end]:[viewer.actor,end,org,viewer.role]));
  await begin(owner);await owner.query('SELECT id FROM eogp.organization_memberships WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,target.actor]);await begin(runtime);
  const pending=read().then(r=>({r}),e=>({e}));await blocked(pid,blocker);await sleep(Math.max(0,Date.parse(end)-Date.now())+70);await owner.query('COMMIT');assert.equal((await pending).e?.code,'42501');await runtime.query('ROLLBACK');await reset();assert.equal(await auditCount(),before);
 }
 // An inspected source may naturally expire while its account row is contended.
 const role=randomUUID(),grant=randomUUID(),end=new Date(Date.now()+2200).toISOString();
 await tx(owner,async()=>{await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic contended inspection source','organization')",[role,org,'CI-INSPECT-'+role]);await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'event.manage')",[org,role]);await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id,created_at,expires_at) VALUES($1,$2,$3,$4,'organization',$5,clock_timestamp()-interval '1 minute',$6)",[grant,org,target.actor,role,viewer.actor,end]);});
 await begin(owner);await owner.query('SELECT id FROM eogp.users WHERE id=$1 FOR UPDATE',[target.user]);await begin(runtime);let pending=read().then(r=>({r}),e=>({e}));await blocked(pid,blocker);await sleep(Math.max(0,Date.parse(end)-Date.now())+70);await owner.query('COMMIT');const expired=await pending;assert.equal(expired.e,undefined);assert.deepEqual(expired.r.rows[0].result.organizationPermissions,[]);assert.equal(expired.r.rows[0].result.sources.find(s=>s.grantId===grant).state,'expired');await runtime.query('COMMIT');
 await tx(owner,async()=>{await owner.query(`CREATE FUNCTION eogp.ci_access_inspection_barrier() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.action='organization.member_access.inspected' AND NEW.aggregate_id='${target.actor}'::uuid THEN PERFORM pg_advisory_xact_lock(258074258);END IF;RETURN NEW;END;$$`);await owner.query('REVOKE ALL ON FUNCTION eogp.ci_access_inspection_barrier() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker');await owner.query('CREATE TRIGGER ci_access_inspection_barrier BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION eogp.ci_access_inspection_barrier()');trigger=true;});
 const before=await auditCount(),late=new Date(Date.now()+2200).toISOString();await tx(owner,()=>owner.query('UPDATE eogp.user_sessions SET expires_at=$2 WHERE id=$1',[sid,late]));
 await begin(owner);await owner.query('SELECT pg_advisory_xact_lock(258074258)');await begin(runtime);pending=read().then(r=>({r}),e=>({e}));await blocked(pid,blocker);await sleep(Math.max(0,Date.parse(late)-Date.now())+70);await owner.query('COMMIT');assert.equal((await pending).e?.code,'42501');await runtime.query('ROLLBACK');await reset();assert.equal(await auditCount(),before);
 await tx(owner,async()=>{await owner.query('DROP TRIGGER ci_access_inspection_barrier ON eogp.audit_events');await owner.query('DROP FUNCTION eogp.ci_access_inspection_barrier()');trigger=false;await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[org,grant]);});
 // A projection relation lock occurs after audit and its pre-projection check.
 const projectionBefore=await auditCount(),projectionEnd=new Date(Date.now()+2200).toISOString();
 await tx(owner,()=>owner.query('UPDATE eogp.user_sessions SET expires_at=$2 WHERE id=$1',[sid,projectionEnd]));
 await begin(owner);await owner.query('LOCK TABLE eogp.permissions IN ACCESS EXCLUSIVE MODE');await begin(runtime);
 pending=read().then(r=>({r}),e=>({e}));await blocked(pid,blocker);await sleep(Math.max(0,Date.parse(projectionEnd)-Date.now())+70);await owner.query('COMMIT');
 assert.equal((await pending).e?.code,'42501','inspection returned after authority expired behind the projection lock');await runtime.query('ROLLBACK');await reset();assert.equal(await auditCount(),projectionBefore);
 // Revocation waits for a current-source read, then the next inspection loses it.
 await begin(runtime);const observed=(await read()).rows[0].result;assert.equal(observed.organizationPermissions.find(p=>p.code==='event.manage').sourceCount,1);
 await begin(owner);const revoke=owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND id=$2',[org,grant]);
 // Poll blocker state through the reader: the owner connection is busy updating.
 let seen=false;for(let n=0;n<150;n++){if((await runtime.query('SELECT $2::integer=ANY(pg_blocking_pids($1::integer)) b',[blocker,pid])).rows[0].b){seen=true;break;}await sleep(20);}assert.equal(seen,true);await runtime.query('COMMIT');await revoke;await owner.query('COMMIT');
 const after=await tx(runtime,async()=>(await read()).rows[0].result);assert.deepEqual(after.organizationPermissions,[]);assert.equal(after.sources.find(s=>s.grantId===grant).state,'revoked');
 console.log('PASS observed caller session/grant expiry behind target locks, target-source expiry after account contention, final-audit/projection expiry rollback and serialized source revocation with fresh inspection');
}finally{
 for(const c of [owner,runtime])await c.query('ROLLBACK').catch(()=>{});
 if(trigger)await tx(owner,async()=>{await owner.query('DROP TRIGGER IF EXISTS ci_access_inspection_barrier ON eogp.audit_events');await owner.query('DROP FUNCTION IF EXISTS eogp.ci_access_inspection_barrier()');});
 await Promise.all([owner.end(),runtime.end()]);
 const cleaned=spawnSync(process.execPath,['apps/api/scripts/tenant-access-inspection-fixture.mjs','--cleanup'],{env:{...process.env,EVENTOR_TENANT_ACCESS_FIXTURE:JSON.stringify(fixture)},encoding:'utf8'});assert.equal(cleaned.status,0,cleaned.stderr);
}
