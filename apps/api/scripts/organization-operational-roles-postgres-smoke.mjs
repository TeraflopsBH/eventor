import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
assert.equal(process.env.EVENTOR_OPERATIONAL_ROLES_SYNTHETIC,'1','Disposable synthetic fixture opt-in is required');
const org='22222222-2222-4222-8222-222222222222',actor=randomUUID(),member=randomUUID(),issuerRole=randomUUID(),issuerGrant=randomUUID(),session=randomUUID(),users=[randomUUID(),randomUUID()];
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL,query_timeout:15000}),runtime=new pg.Client({connectionString:process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,query_timeout:15000}),second=new pg.Client({connectionString:process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,query_timeout:15000});
async function ownerBegin(){await owner.query('BEGIN');await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);}
async function begin(client){await client.query('BEGIN');await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);}
async function blocked(pid,blocker){const end=Date.now()+5000;while(Date.now()<end){if((await owner.query('SELECT $2::int=ANY(pg_blocking_pids($1::int)) AS waiting',[pid,blocker])).rows[0].waiting)return;await new Promise(r=>setTimeout(r,20));}throw Error('Expected synthetic database wait was not observed');}
const create={name:'Synthetic concurrent operators',description:null,permissionCodes:['event.manage'],reviewed:true,resolution:'create_ordinary_operational_role'};
const write=(client,nonce,action,choices)=>client.query('SELECT eogp.write_operational_role($1,$2,$3,$4,$5,$6::jsonb) AS result',[org,actor,session,nonce,action,JSON.stringify(choices)]);
const review=(client,role)=>client.query('SELECT eogp.review_operational_role_assignment($1,$2,$3,$4,$5,NULL) AS result',[org,actor,session,member,role]);
let configured=false;
try{
 await Promise.all([owner.connect(),runtime.connect(),second.connect()]);assert.match((await owner.query('SELECT current_database() AS name')).rows[0].name,/^eventor(?:$|_)/);
 await ownerBegin();
 for(let i=0;i<2;i++){
  await owner.query("INSERT INTO eogp.users(id,display_name,status) VALUES($1,'Synthetic operational concurrency colleague','active')",[users[i]]);
  await owner.query('INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES($1,$2,$3)',[i?member:actor,org,users[i]]);
 }
 await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic independent operational issuer','organization')",[issuerRole,org,'OP-ISSUER-'+issuerRole]);
 await owner.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'organization.manage'),($1,$2,'event.manage')",[org,issuerRole]);
 await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb')",[issuerGrant,org,actor,issuerRole]);
 await owner.query("INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '1 hour')",[session,users[0],org,actor,randomUUID().replaceAll('-','').repeat(2),randomUUID().replaceAll('-','').repeat(2)]);
 await owner.query('COMMIT');configured=true;
 const pid=(await runtime.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,blocker=(await owner.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
 const lock=()=>owner.query("SELECT pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||$1::text,0))",[org]);
 // A real organization lock wait must observe revoked issuer authority.
 await ownerBegin();await lock();await begin(runtime);
 let pending=write(runtime,randomUUID(),'create',create).then(result=>({result}),error=>({error}));await blocked(pid,blocker);
 await owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND id=$2',[org,issuerGrant]);await owner.query('COMMIT');assert.equal((await pending).error?.code,'42501');await runtime.query('ROLLBACK');
 await ownerBegin();await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb')",[org,actor,issuerRole]);await owner.query('COMMIT');
 // Concurrent exact create and grant nonces retain one effect/audit each.
 const createNonce=randomUUID();await Promise.all([begin(runtime),begin(second)]);
 const finish=async(client,nonce,action,choices)=>{const r=await write(client,nonce,action,choices);await client.query('COMMIT');return r.rows[0].result;};
 const [a,b]=await Promise.all([finish(runtime,createNonce,'create',create),finish(second,createNonce,'create',create)]);assert.deepEqual(a,b);
 await begin(runtime);const reviewed=(await review(runtime,a.roleId)).rows[0].result;await runtime.query('COMMIT');
 const grant={membershipId:member,roleId:a.roleId,expiresAt:null,reviewFingerprint:reviewed.reviewFingerprint,reviewed:true,resolution:'assign_ordinary_organization_role'},grantNonce=randomUUID();
 await Promise.all([begin(runtime),begin(second)]);const [g,h]=await Promise.all([finish(runtime,grantNonce,'grant',grant),finish(second,grantNonce,'grant',grant)]);assert.deepEqual(g,h);
 await ownerBegin();assert.equal((await owner.query('SELECT count(*)::int AS count FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2',[org,member])).rows[0].count,1);
 assert.equal((await owner.query("SELECT count(*)::int AS count FROM eogp.audit_events WHERE organization_id=$1 AND actor_membership_id=$2 AND action='organization.operational_role.grant.v1'",[org,actor])).rows[0].count,1);await owner.query('COMMIT');
 // Session expires while the exact target member is locked: no role grant or audit.
 await ownerBegin();await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1",[session]);await owner.query('COMMIT');
 await ownerBegin();await owner.query('SELECT id FROM eogp.organization_memberships WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,member]);await begin(runtime);
 pending=review(runtime,a.roleId).then(result=>({result}),error=>({error}));await blocked(pid,blocker);await new Promise(r=>setTimeout(r,2100));await owner.query('COMMIT');assert.equal((await pending).error?.code,'42501');await runtime.query('ROLLBACK');
 // A final audit fault expires the valid session; the newly inserted role rolls back.
 await ownerBegin();await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",[session]);
 await owner.query(`CREATE FUNCTION eogp.ci_operational_expire_session() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.actor_membership_id='${actor}'::uuid AND NEW.action='organization.operational_role.create.v1' THEN
 UPDATE eogp.user_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id='${session}'::uuid; END IF;RETURN NEW;END;$$`);
 await owner.query('CREATE TRIGGER ci_operational_expire_session AFTER INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION eogp.ci_operational_expire_session()');await owner.query('COMMIT');
 await begin(runtime);await assert.rejects(write(runtime,randomUUID(),'create',{...create,name:'Synthetic must roll back'}),error=>error.code==='42501');await runtime.query('ROLLBACK');
 await ownerBegin();assert.equal((await owner.query("SELECT count(*)::int AS count FROM eogp.roles WHERE organization_id=$1 AND name='Synthetic must roll back'",[org])).rows[0].count,0);await owner.query('COMMIT');
 console.log('PASS observed issuer revocation and session expiry after waits, concurrent exact create/grant, one effect/audit and final-session rollback');
}finally{
 for(const client of [owner,runtime,second])await client.query('ROLLBACK').catch(()=>{});
 if(configured){await ownerBegin();await owner.query('DROP TRIGGER IF EXISTS ci_operational_expire_session ON eogp.audit_events');await owner.query('DROP FUNCTION IF EXISTS eogp.ci_operational_expire_session()');await owner.query('UPDATE eogp.user_sessions SET revoked_at=clock_timestamp() WHERE id=$1',[session]);await owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=ANY($2::uuid[]) AND revoked_at IS NULL',[org,[actor,member]]);await owner.query('COMMIT');}
 await Promise.all([owner.end(),runtime.end(),second.end()]);
}
