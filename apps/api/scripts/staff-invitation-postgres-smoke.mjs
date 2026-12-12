import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {encryptContactValue} from '../dist/src/contact-crypto.js';
import {staffInvitationRecipientFingerprint} from '../dist/src/staff-invitations.js';
assert.equal(process.env.EVENTOR_STAFF_INVITATION_SYNTHETIC,'1','Synthetic invitation fixtures are required');
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL,query_timeout:10000});
const runtime=new pg.Client({connectionString:process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,query_timeout:10000});
const second=new pg.Client({connectionString:process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,query_timeout:10000});
const source='11111111-1111-4111-8111-111111111111',target='22222222-2222-4222-8222-222222222222';
const member='7a660000-0000-4000-8000-000000000113',user='7a660000-0000-4000-8000-000000000013';
const actor=randomUUID(),issuerUser=randomUUID(),role=randomUUID(),session=randomUUID();
const hash=value=>createHash('sha256').update(value).digest('hex');
const contactKey=Buffer.from(process.env.EVENTOR_CONTACT_ENCRYPTION_KEY??'', 'base64');
assert.equal(contactKey.length,32,'Use the same synthetic contact key as the test API');
const fingerprint=staffInvitationRecipientFingerprint(contactKey,target,'ci-staff-invite-race@example.invalid'),cipher=encryptContactValue('ci-staff-invite-race@example.invalid',contactKey,{organizationId:target,contactKind:'email'});
let invitation,tokenHash,review,lateTrigger=false;
async function ownerBegin(org=target){await owner.query('BEGIN');await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);}
async function begin(client,org=source,who=member){await client.query('BEGIN');await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,who]);}
async function issue(milliseconds=3600000){
 await begin(runtime,target,actor);tokenHash=hash(randomUUID());
 invitation=(await runtime.query('SELECT eogp.issue_staff_membership_invitation($1,$2,$3,$4,$5,$6,$7,$8,NULL) AS result',[target,actor,tokenHash,randomUUID(),fingerprint,cipher,'ci-staff-invite-race@example.invalid',new Date(Date.now()+milliseconds).toISOString()])).rows[0].result;
 await runtime.query('COMMIT');await begin(runtime);
 review=(await runtime.query('SELECT eogp.preview_staff_membership_invitation($1,$2,$3,$4) AS result',[source,member,session,tokenHash])).rows[0].result;
 await runtime.query('COMMIT');
}
async function revoke(){await begin(runtime,target,actor);await runtime.query('SELECT eogp.revoke_staff_membership_invitation($1,$2,$3)',[target,actor,invitation.invitationId]);await runtime.query('COMMIT');}
const accept=(client,nonce)=>client.query('SELECT eogp.accept_staff_membership_invitation($1,$2,$3,$4,$5,$6) AS result',[source,member,session,tokenHash,review.reviewFingerprint,nonce]);
async function blocked(pid,blocker){const until=Date.now()+5000;while(Date.now()<until){if((await owner.query('SELECT $2::int=ANY(pg_blocking_pids($1::int)) AS waiting',[pid,blocker])).rows[0].waiting)return;await new Promise(resolve=>setTimeout(resolve,20));}throw new Error('Invitation did not reach its expected blocker');}
async function waitPast(deadline){assert.ok(Date.now()<Date.parse(deadline),'Natural deadline was already expired before the observed wait');await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(deadline)-Date.now()+50)));}
async function assertNoEffect(){await ownerBegin();assert.equal((await owner.query('SELECT count(*)::int AS count FROM eogp.organization_memberships WHERE organization_id=$1 AND user_id=$2',[target,user])).rows[0].count,0);assert.equal((await owner.query('SELECT accepted_at FROM eogp.organization_staff_invitations WHERE organization_id=$1 AND id=$2',[target,invitation.invitationId])).rows[0].accepted_at,null);assert.equal((await owner.query("SELECT count(*)::int AS count FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='organization.staff_invitation.accepted'",[target,invitation.invitationId])).rows[0].count,0);await owner.query('COMMIT');}
try{
 await Promise.all([owner.connect(),runtime.connect(),second.connect()]);
 assert.match((await owner.query('SELECT current_database() AS name')).rows[0].name,/^eventor(?:$|_)/);
 await ownerBegin(source);
 assert.equal((await owner.query("SELECT count(*)::int AS count FROM eogp.users WHERE id=$1 AND email='ci-staff-invite-race@example.invalid'",[user])).rows[0].count,1);
 await owner.query("INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()-interval '1 day',clock_timestamp()+interval '1 hour')",[session,user,source,member,hash('session '+session),hash('csrf '+session)]);
 await owner.query("SELECT set_config('app.organization_id',$1,true)",[target]);
 await owner.query("INSERT INTO eogp.users(id,display_name,status) VALUES($1,'Synthetic invitation contention issuer','active')",[issuerUser]);
 await owner.query('INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES($1,$2,$3)',[actor,target,issuerUser]);
 await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic invitation issuer','organization')",[role,target,'CI-INVITE-'+randomUUID()]);
 await owner.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'organization.manage')",[target,role]);
 await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization','bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb')",[target,actor,role]);await owner.query('COMMIT');
 const pid=(await runtime.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,blocker=(await owner.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
 const lock=()=>owner.query("SELECT pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||$1::text,0))",[target]);
 // Pending invitation expires naturally behind its owning organization lock.
 await issue(2500);await ownerBegin();await lock();await begin(runtime);
 let pending=accept(runtime,randomUUID()).then(result=>({result}),error=>({error}));
 await blocked(pid,blocker);await waitPast(invitation.expiresAt);await owner.query('COMMIT');assert.equal((await pending).error?.code,'42501');await runtime.query('ROLLBACK');await assertNoEffect();await revoke();
 // Source session can expire while waiting; a target link cannot substitute proof.
 await issue();await ownerBegin(source);const sessionEnd=new Date(Date.now()+2000).toISOString();await owner.query('UPDATE eogp.user_sessions SET expires_at=$2 WHERE id=$1',[session,sessionEnd]);await owner.query('COMMIT');
 await ownerBegin();await lock();await begin(runtime);pending=accept(runtime,randomUUID()).then(result=>({result}),error=>({error}));await blocked(pid,blocker);await waitPast(sessionEnd);await owner.query('COMMIT');assert.equal((await pending).error?.code,'42501');await runtime.query('ROLLBACK');await assertNoEffect();
 await ownerBegin(source);await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",[session]);await owner.query('COMMIT');
 // Issuer grant expires behind the invitation row, after source proof was checked.
 await ownerBegin();const issuerEnd=new Date(Date.now()+2000).toISOString();await owner.query('UPDATE eogp.user_role_grants SET expires_at=$3 WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL',[target,actor,issuerEnd]);await owner.query('COMMIT');
 await ownerBegin();await owner.query('SELECT id FROM eogp.organization_staff_invitations WHERE organization_id=$1 AND id=$2 FOR UPDATE',[target,invitation.invitationId]);await begin(runtime);pending=accept(runtime,randomUUID()).then(result=>({result}),error=>({error}));await blocked(pid,blocker);await waitPast(issuerEnd);await owner.query('COMMIT');assert.equal((await pending).error?.code,'42501');await runtime.query('ROLLBACK');await assertNoEffect();
 await ownerBegin();await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL',[target,actor]);await owner.query('COMMIT');
 // Revocation committed by the blocker wins over an already submitted acceptance.
 await ownerBegin();await lock();await begin(runtime);pending=accept(runtime,randomUUID()).then(result=>({result}),error=>({error}));await blocked(pid,blocker);
 await owner.query("SELECT set_config('app.actor_membership_id',$1,true)",[actor]);await owner.query('SELECT eogp.revoke_staff_membership_invitation($1,$2,$3)',[target,actor,invitation.invitationId]);await owner.query('COMMIT');assert.equal((await pending).error?.code,'42501');await runtime.query('ROLLBACK');await assertNoEffect();
 // Final storage can outlive the deadline after membership and receipt writes.
 await issue(2500);
 await ownerBegin();
 await owner.query(`CREATE FUNCTION eogp.ci_staff_invitation_audit_wait() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,eogp AS $test$ BEGIN IF NEW.action='organization.staff_invitation.accepted' THEN PERFORM pg_advisory_xact_lock(250066250);END IF;RETURN NEW;END;$test$`);
 await owner.query('CREATE TRIGGER ci_staff_invitation_audit_wait BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION eogp.ci_staff_invitation_audit_wait()');await owner.query('COMMIT');lateTrigger=true;
 await ownerBegin();await owner.query('SELECT pg_advisory_xact_lock(250066250)');await begin(runtime);
 pending=accept(runtime,randomUUID()).then(result=>({result}),error=>({error}));await blocked(pid,blocker);await waitPast(invitation.expiresAt);await owner.query('COMMIT');assert.equal((await pending).error?.code,'42501');await runtime.query('ROLLBACK');await assertNoEffect();
 await ownerBegin();await owner.query('DROP TRIGGER ci_staff_invitation_audit_wait ON eogp.audit_events');await owner.query('DROP FUNCTION eogp.ci_staff_invitation_audit_wait()');await owner.query('COMMIT');lateTrigger=false;await revoke();
 // Same submission concurrently creates one effect and returns one immutable receipt.
 await issue();await Promise.all([begin(runtime),begin(second)]);const nonce=randomUUID();
 const commit=async client=>{const result=(await accept(client,nonce)).rows[0].result;await client.query('COMMIT');return result;};
 const [first,repeated]=await Promise.all([commit(runtime),commit(second)]);assert.deepEqual(first,repeated);
 await ownerBegin();assert.equal((await owner.query('SELECT count(*)::int AS count FROM eogp.organization_memberships WHERE organization_id=$1 AND user_id=$2',[target,user])).rows[0].count,1);assert.equal((await owner.query("SELECT count(*)::int AS count FROM eogp.audit_events WHERE organization_id=$1 AND aggregate_id=$2 AND action='organization.staff_invitation.accepted'",[target,invitation.invitationId])).rows[0].count,1);assert.equal((await owner.query('SELECT count(*)::int AS count FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2',[target,first.membershipId])).rows[0].count,0);await owner.query('COMMIT');
 // Retire this synthetic issuer's authority without changing invitation history.
 // Later baseline administration tests must still have their original sole manager.
 await ownerBegin();await owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND membership_id=$2 AND revoked_at IS NULL',[target,actor]);await owner.query('COMMIT');
 await begin(runtime);assert.deepEqual((await accept(runtime,nonce)).rows[0].result,first);await runtime.query('COMMIT');
 console.log('PASS observed invitation/session/issuer deadline waits, committed revocation, late audit rollback and concurrent exact acceptance without implicit roles or partial effects');
}finally{await Promise.allSettled([owner.query('ROLLBACK'),runtime.query('ROLLBACK'),second.query('ROLLBACK')]);if(lateTrigger){await ownerBegin();await owner.query('DROP TRIGGER IF EXISTS ci_staff_invitation_audit_wait ON eogp.audit_events');await owner.query('DROP FUNCTION IF EXISTS eogp.ci_staff_invitation_audit_wait()');await owner.query('COMMIT');}await Promise.allSettled([owner.end(),runtime.end(),second.end()]);}
