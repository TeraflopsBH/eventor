import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync,appendFileSync} from 'node:fs';
import pg from 'pg';
import argon2 from 'argon2';
const org='11111111-1111-4111-8111-111111111111';
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),auth=new pg.Client({connectionString:process.env.AUTH_URL});
try{
 await Promise.all([owner.connect(),auth.connect()]);await owner.query('SET ROLE eventor_owner');await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);
 const fixture=(await owner.query(`SELECT p.booking_id "bookingId",b.booking_code "bookingCode",p.prepared_by_membership_id "membershipId",m.user_id "userId",u.email
 FROM eogp.booking_date_amendment_preparations p JOIN eogp.booking_records b ON b.organization_id=p.organization_id AND b.id=p.booking_id
 JOIN eogp.organization_memberships m ON m.organization_id=p.organization_id AND m.id=p.prepared_by_membership_id JOIN eogp.users u ON u.id=m.user_id
 WHERE p.organization_id=$1 ORDER BY p.prepared_at DESC,p.id DESC LIMIT 1`,[org])).rows[0];
 assert.ok(fixture,'Run the genuine proposal runtime fixture first');assert.match(fixture.email,/^ci-[a-f0-9-]+commercial-creator@example\.invalid$/);
 await owner.query("SELECT set_config('app.actor_membership_id',$1,true)",[fixture.membershipId]);
 const read=async actor=>(await owner.query('SELECT eogp.read_booking_date_change_context($1,$2,$3,0) result',[org,fixture.bookingId,actor])).rows[0].result;
 const allowed=await read(fixture.membershipId);assert.equal(allowed.canPrepareAmendment,true);
 await owner.query('SAVEPOINT independent_draft_authority');
 await owner.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND permission_code='booking.draft.manage' AND role_id IN(SELECT role_id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2)",[org,fixture.membershipId]);
 assert.deepEqual(await read(fixture.membershipId),{...allowed,canPrepareAmendment:false});await owner.query('ROLLBACK TO SAVEPOINT independent_draft_authority');
 const user=randomUUID(),actor=randomUUID(),role=randomUUID();
 await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic scoped proposal reviewer','active')",[user,`ci-${user}@example.invalid`]);
 await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,org,user]);
 await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic scoped proposal review','booking')",[role,org,`CI-${role}`]);
 await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.manage')",[org,role]);
 await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES($1,$2,$3,'booking',$4,$2)",[org,actor,role,fixture.bookingId]);
 await owner.query("SELECT set_config('app.actor_membership_id',$1,true)",[actor]);assert.deepEqual(await read(actor),{...allowed,canPrepareAmendment:false});await owner.query('ROLLBACK');
 const hash=await argon2.hash('CI-only-password-2026',{type:argon2.argon2id});await auth.query('UPDATE eogp.users SET password_hash=$1 WHERE id=$2',[hash,fixture.userId]);
 const json=JSON.stringify({...fixture,organizationId:org});
 if(process.env.GITHUB_ENV)appendFileSync(process.env.GITHUB_ENV,'EVENTOR_AMENDMENT_BROWSER_FIXTURE='+json+'\n');
 if(process.env.EVENTOR_AMENDMENT_BROWSER_FIXTURE_FILE)writeFileSync(process.env.EVENTOR_AMENDMENT_BROWSER_FIXTURE_FILE,json+'\n',{mode:0o600});
 console.log('PASS server-derived proposal capability: independent organization draft authority required; exact-booking history retained; synthetic browser fixture ready');
}finally{await owner.query('ROLLBACK').catch(()=>{});await Promise.allSettled([owner.end(),auth.end()]);}
