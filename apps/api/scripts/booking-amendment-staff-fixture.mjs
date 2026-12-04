import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import {encryptContactValue} from '../dist/src/contact-crypto.js';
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
 await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);
 const policies=(await owner.query(`SELECT
 (SELECT n.id FROM eogp.booking_price_list_revisions n WHERE n.organization_id=$1 AND n.price_list_id=price.price_list_id AND n.state='published' ORDER BY n.revision_number DESC LIMIT 1) "priceRevisionId",
 (SELECT n.id FROM eogp.cancellation_policy_revisions n WHERE n.organization_id=$1 AND n.cancellation_policy_id=cancel.cancellation_policy_id AND n.state='published' ORDER BY n.revision_number DESC LIMIT 1) "cancellationRevisionId",
 (SELECT n.id FROM eogp.booking_approval_policy_revisions n WHERE n.organization_id=$1 AND n.policy_id=approval.policy_id AND n.state='published' ORDER BY n.revision_number DESC LIMIT 1) "approvalRevisionId"
 FROM eogp.booking_records b JOIN eogp.booking_offer_revisions original ON original.organization_id=b.organization_id AND original.id=b.source_offer_revision_id
 JOIN eogp.booking_price_list_revisions price ON price.organization_id=original.organization_id AND price.id=original.price_list_revision_id
 JOIN eogp.cancellation_policy_revisions cancel ON cancel.organization_id=original.organization_id AND cancel.id=original.cancellation_policy_revision_id
 JOIN eogp.booking_approval_policy_revisions approval ON approval.organization_id=original.organization_id AND approval.id=original.approval_policy_revision_id
 WHERE b.organization_id=$1 AND b.id=$2`,[org,fixture.bookingId])).rows[0];assert.ok(policies?.priceRevisionId&&policies.cancellationRevisionId&&policies.approvalRevisionId);await owner.query('ROLLBACK');
 const recipientContactId=randomUUID(),contactKey=Buffer.alloc(32,81),email=`agreement-${recipientContactId}@example.invalid`;
 await owner.query('BEGIN');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,fixture.membershipId]);
 await owner.query("INSERT INTO eogp.booking_party_contacts(id,organization_id,booking_id,party_role,display_name_ciphertext,email_hash,email_ciphertext,is_primary) VALUES($1,$2,$3,'payer',$4,$5,$6,true)",[recipientContactId,org,fixture.bookingId,encryptContactValue('Synthetic booking agreement contact',contactKey,{organizationId:org,contactKind:'other'}),createHmac('sha256',contactKey).update(email).digest('hex'),encryptContactValue(email,contactKey,{organizationId:org,contactKind:'email'})]);await owner.query('COMMIT');
 const json=JSON.stringify({...fixture,...policies,recipientContactId,organizationId:org});
 if(process.env.GITHUB_ENV)appendFileSync(process.env.GITHUB_ENV,'EVENTOR_AMENDMENT_BROWSER_FIXTURE='+json+'\n');
 if(process.env.EVENTOR_AMENDMENT_BROWSER_FIXTURE_FILE)writeFileSync(process.env.EVENTOR_AMENDMENT_BROWSER_FIXTURE_FILE,json+'\n',{mode:0o600});
 console.log('PASS server-derived proposal capability: independent organization draft authority required; exact-booking history retained; synthetic browser fixture ready');
}finally{await owner.query('ROLLBACK').catch(()=>{});await Promise.allSettled([owner.end(),auth.end()]);}
