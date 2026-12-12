import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';

assert.equal(process.env.EVENTOR_ROLE_EXPIRY_SYNTHETIC,'1','Explicit synthetic fixture opt-in is required');
const owner=new pg.Client({connectionTimeoutMillis:5000,query_timeout:10000,connectionString:process.env.MIGRATOR_URL});
const runtime=new pg.Client({connectionTimeoutMillis:5000,query_timeout:10000,connectionString:process.env.RUNTIME_URL ?? process.env.DATABASE_URL_RUNTIME});
const second=new pg.Client({connectionTimeoutMillis:5000,query_timeout:10000,connectionString:process.env.RUNTIME_URL ?? process.env.DATABASE_URL_RUNTIME});
const org='22222222-2222-4222-8222-222222222222',event='79000000-0000-4000-8000-000000000090';
const actor=randomUUID(),member=randomUUID(),role=randomUUID(),adminRole=randomUUID();
const users=[randomUUID(),randomUUID()];
let configured=false;
async function ownerBegin(){await owner.query('BEGIN');await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);}
async function runtimeBegin(client){await client.query('BEGIN');await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);}
async function blockedBy(pid,blocker){
  const end=Date.now()+5000;
  while(Date.now()<end){if((await owner.query('SELECT $2::int=ANY(pg_blocking_pids($1::int)) AS waiting',[pid,blocker])).rows[0].waiting)return;await new Promise(resolve=>setTimeout(resolve,20));}
  throw new Error('Synthetic assignment did not reach the expected organization lock');
}
try{
  await Promise.all([owner.connect(),runtime.connect(),second.connect()]);
  const db=(await owner.query('SELECT current_database() AS name')).rows[0].name;
  assert.match(db,/^eventor(?:$|_)/);
  await ownerBegin();
  assert.equal((await owner.query("SELECT count(*)::int AS count FROM eogp.events WHERE organization_id=$1 AND id=$2 AND event_code='CI-ACCESS-BROWSER'",[org,event])).rows[0].count,1);
  for(let i=0;i<2;i++){
    await owner.query("INSERT INTO eogp.users(id,display_name,status) VALUES($1,'Synthetic expiry concurrency staff','active')",[users[i]]);
    await owner.query('INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES($1,$2,$3)',[i===0?actor:member,org,users[i]]);
  }
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$3,$4,'Synthetic expiry issuer','organization'),($2,$3,$5,'Synthetic expiry crew','event')",[adminRole,role,org,'EXPI-'+randomUUID(),'EXPC-'+randomUUID()]);
  await owner.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'organization.manage'),($1,$3,'guest.read')",[org,adminRole,role]);
  await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb')",[org,actor,adminRole]);
  await owner.query('COMMIT');configured=true;
  const pid=(await runtime.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const blocker=(await owner.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const lock=()=>owner.query("SELECT pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||$1::text,0))",[org]);
  const issue=(client,expires)=>client.query('SELECT eogp.grant_member_event_role($1,$2,$3,$4,$5,$6) AS result',[org,actor,member,role,event,expires]);
  await ownerBegin();await lock();await runtimeBegin(runtime);
  let pending=issue(runtime,null).then(result=>({result}),error=>({error}));
  await blockedBy(pid,blocker);
  await owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL',[org,actor]);
  await owner.query('COMMIT');assert.equal((await pending).error?.code,'42501');await runtime.query('ROLLBACK');
  // Restore authority with a new independent fixture grant, preserving the revoked row.
  await ownerBegin();await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb')",[org,actor,adminRole]);await owner.query('COMMIT');
  await ownerBegin();await lock();await runtimeBegin(runtime);
  const requestedEnd=new Date(Date.now()+2000).toISOString();
  pending=issue(runtime,requestedEnd).then(result=>({result}),error=>({error}));
  await blockedBy(pid,blocker);assert.ok(Date.now()<Date.parse(requestedEnd),'requested expiry was not initially future');
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(requestedEnd)-Date.now()+50)));
  await owner.query('COMMIT');assert.equal((await pending).error?.code,'22023');await runtime.query('ROLLBACK');
  // Issuer authority may naturally expire while the target membership is locked.
  await ownerBegin();
  await owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL',[org,actor]);
  const issuerEnd=new Date(Date.now()+2000).toISOString();
  await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,expires_at,granted_by_membership_id) VALUES($1,$2,$3,'organization',$4,'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb')",[org,actor,adminRole,issuerEnd]);
  await owner.query('COMMIT');
  await ownerBegin();await owner.query('SELECT id FROM eogp.organization_memberships WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,member]);
  await runtimeBegin(runtime);pending=issue(runtime,null).then(result=>({result}),error=>({error}));
  await blockedBy(pid,blocker);assert.ok(Date.now()<Date.parse(issuerEnd),'issuer authority was not initially current');
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(issuerEnd)-Date.now()+50)));await owner.query('COMMIT');
  assert.equal((await pending).error?.code,'42501');await runtime.query('ROLLBACK');
  await ownerBegin();await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb')",[org,actor,adminRole]);await owner.query('COMMIT');
  await Promise.all([runtimeBegin(runtime),runtimeBegin(second)]);
  const expiry=new Date(Date.now()+3_600_000).toISOString();
  const issueAndCommit=async client=>{const r=await issue(client,expiry);await client.query('COMMIT');return r.rows[0].result;};
  const [a,b]=await Promise.all([issueAndCommit(runtime),issueAndCommit(second)]);assert.deepEqual(a,b);
  await ownerBegin();
  assert.equal((await owner.query('SELECT count(*)::int AS count FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2',[org,member])).rows[0].count,1);
  assert.equal((await owner.query("SELECT count(*)::int AS count FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='organization.event_role.granted'",[org,a.grantId])).rows[0].count,1);
  await owner.query('COMMIT');
  console.log('PASS event role expiry after waits, current issuer authority and concurrent exact assignment');
}finally{
  for(const client of [owner,runtime,second])await client.query('ROLLBACK').catch(()=>{});
  if(configured){
    await ownerBegin();
    await owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=ANY($2::uuid[]) AND revoked_at IS NULL',[org,[actor,member]]);
    await owner.query("UPDATE eogp.organization_memberships SET status='revoked',revoked_at=clock_timestamp() WHERE organization_id=$1 AND id=ANY($2::uuid[])",[org,[actor,member]]);
    await owner.query('COMMIT');
  }
  await Promise.all([owner.end(),runtime.end(),second.end()]);
}
