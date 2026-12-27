import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {PostgresStaffSessionAuth,STAFF_SESSION_COOKIE} from '../dist/src/session-auth.js';

export async function verifyAdmissionAuthentication(owner,env,f){
 const {org,members,password}=f,member=members.issuer;
 const pool=new pg.Pool({connectionString:env.AUTH_URL});
 const origin='https://staff.example.invalid';
 const auth=new PostgresStaffSessionAuth(pool,{allowedOrigins:[origin],fingerprintKey:randomBytes(32)});
 const request={headers:{origin},ip:'192.0.2.107'};
 const invoke=(session)=>owner.query('SELECT eogp.assert_admission_recent_signin($1,$2,$3) ceiling',[org,member.member,session]);
 async function tx(fn){await owner.query('BEGIN');try{
  await owner.query('SET LOCAL ROLE eventor_owner');
  await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,member.member]);
  const result=await fn();await owner.query('COMMIT');return result;
 }catch(error){await owner.query('ROLLBACK');throw error;}}
 try{
  const created=await auth.createStaffSession(request,{email:member.email,password});
  assert.ok(created.principal?.sessionId);
  const session=created.principal.sessionId;
  const read=async(id)=>(await owner.query('SELECT authenticated_at::text,created_at::text,expires_at::text,revoked_at::text FROM eogp.user_sessions WHERE id=$1',[id])).rows[0];
  const initial=await read(session);assert.ok(initial.authenticated_at);assert.ok(new Date(initial.authenticated_at).getTime()<=new Date(initial.created_at).getTime());
  const proof=(await tx(()=>invoke(session))).rows[0].ceiling;
  assert.ok(proof instanceof Date);assert.ok(proof.getTime()>Date.now());assert.ok(proof.getTime()<=Date.now()+15*60_000);
  // Another session's successful login/global timestamp supplies no proof here.
  await assert.rejects(tx(()=>invoke(member.session)),error=>error.code==='42501');
  const otherOrg=randomUUID(),otherMember=randomUUID();
  await owner.query('BEGIN');try{
   await owner.query('SET LOCAL ROLE eventor_owner');
   await owner.query("SELECT set_config('app.organization_id',$1,true)",[otherOrg]);
   await owner.query("INSERT INTO eogp.organizations(id,slug,name,operating_profile) VALUES($1,$2,'Synthetic second admission workspace','event_organizer')",[otherOrg,'ci-second-admission-'+otherOrg]);
   await owner.query('INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES($1,$2,$3)',[otherMember,otherOrg,member.user]);
   await owner.query('COMMIT');
  }catch(error){await owner.query('ROLLBACK');throw error;}
  const rotated=await auth.switchStaffOrganization(request,created.principal,otherOrg);
  const rotation=await read(rotated.principal.sessionId);
  assert.equal(rotation.authenticated_at,initial.authenticated_at);assert.equal(rotation.expires_at,initial.expires_at);
  assert.ok((await read(session)).revoked_at);
  const restored=await auth.switchStaffOrganization(request,rotated.principal,org);
  const restoration=await read(restored.principal.sessionId);
  assert.equal(restoration.authenticated_at,initial.authenticated_at);assert.equal(restoration.expires_at,initial.expires_at);
  await assert.rejects(tx(()=>owner.query('UPDATE eogp.user_sessions SET authenticated_at=clock_timestamp() WHERE id=$1',[restored.principal.sessionId])),error=>error.code==='55000');
  const cookies=STAFF_SESSION_COOKIE+'='+restored.sessionToken;
  assert.equal((await auth.authenticateStaff({...request,headers:{origin,cookie:cookies}}))?.sessionId,restored.principal.sessionId);
  const old=randomUUID();
  await tx(()=>owner.query("INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at,authenticated_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '1 hour',clock_timestamp()-interval '16 minutes')",
   [old,member.user,org,member.member,...[0,1].map(()=>createHash('sha256').update(randomBytes(32)).digest('hex'))]));
  await assert.rejects(tx(()=>invoke(old)),error=>error.code==='42501');
  // Rotation of a legacy session preserves missing proof instead of inventing it.
  const legacy=await auth.switchStaffOrganization(request,{userId:member.user,organizationId:org,membershipId:member.member,sessionId:member.session},otherOrg);
  assert.equal((await read(legacy.principal.sessionId)).authenticated_at,null);
  console.log('PASS real password login/session-local proof, exact cross-workspace inheritance, legacy NULL and stale-proof refusal; global login cannot refresh another device');
 }finally{await pool.end();}
}
