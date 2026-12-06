import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {createAmendmentCommercialFixture} from './booking-amendment-review-fixture.mjs';
import {encryptContactValue} from '../dist/src/contact-crypto.js';
export const approvalFixtureOrg='11111111-1111-4111-8111-111111111111';
export async function approvalFixtureTransaction(client,actor,operation){await client.query('BEGIN');try{await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[approvalFixtureOrg,actor]);const value=await operation();await client.query('COMMIT');return value;}catch(error){await client.query('ROLLBACK');throw error;}}
export async function createApprovalReviewFixture(owner,runtime,{key,published=true,sourceSeconds=null,quoteSeconds=null,targetSeconds=null,multiInventory=false,beforeIssue=null}={}){
 const org=approvalFixtureOrg,source=await createAmendmentCommercialFixture(owner,{org,key,sourceSeconds,quoteSeconds,targetSeconds,multiInventory});if(beforeIssue)await beforeIssue(source);source.token=randomBytes(32).toString('base64url');source.hash=createHash('sha256').update(source.token).digest('hex');source.contact=randomUUID();
 await approvalFixtureTransaction(owner,source.creator,()=>owner.query("INSERT INTO eogp.booking_party_contacts(id,organization_id,booking_id,party_role,display_name_ciphertext,email_hash,email_ciphertext) VALUES($1,$2,$3,'authorized_booking_contact',$4,$5,$6)",[source.contact,org,source.booking,encryptContactValue('Synthetic private approval contact',key,{organizationId:org,contactKind:'other'}),randomUUID(),encryptContactValue('synthetic-private-approval@example.invalid',key,{organizationId:org,contactKind:'email'})]));
 const review=await approvalFixtureTransaction(runtime,source.creator,async()=>(await runtime.query('SELECT eogp.read_booking_amendment_recipient_review($1,$2,$3,0) data',[org,source.offer,source.creator])).rows[0].data);
 await approvalFixtureTransaction(runtime,source.creator,()=>runtime.query("SELECT eogp.record_booking_amendment_recipient_authorization($1,$2,$3,'authorize',$4,$5,true)",[org,source.offer,source.creator,source.contact,review.contacts.find(c=>c.contactId===source.contact).selectionFingerprint]));
 const proof=await approvalFixtureTransaction(runtime,source.creator,async()=>(await runtime.query('SELECT eogp.read_booking_amendment_offer_issue_review($1,$2,$3) data',[org,source.offer,source.creator])).rows[0].data.reviewFingerprint);
 const issuer=published?runtime:owner;source.issue=await approvalFixtureTransaction(issuer,source.creator,async()=>(await issuer.query(published?'SELECT eogp.issue_booking_amendment_offer_agreement($1,$2,$3,$4,$5,$6) data':'SELECT eogp.issue_booking_amendment_offer($1,$2,$3,$4,$5) data',[org,source.offer,source.creator,proof,source.hash,...(published?[randomUUID()]:[])])).rows[0].data);
 source.creatorIdentity=await approvalFixtureTransaction(owner,source.creator,async()=>(await owner.query('SELECT m.id,m.user_id "userId",u.email FROM eogp.organization_memberships m JOIN eogp.users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.id=$2',[org,source.creator])).rows[0]);return source;
}
export async function grantApprovalFixturePermission(owner,source,membership,permission){
 assert.ok(['booking.manage','booking.approve','booking.confirm','booking.draft.read'].includes(permission));const role=randomUUID(),grant=randomUUID(),org=approvalFixtureOrg;
 await approvalFixtureTransaction(owner,source.creator,async()=>{
  assert.match((await owner.query('SELECT slug FROM eogp.organizations WHERE id=$1',[org])).rows[0].slug,/^ci[-_]/);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic exact approval audience','organization')",[role,org,'CI-REVIEW-'+role]);
  await owner.query('INSERT INTO eogp.role_permissions VALUES($1,$2,$3)',[org,role,permission]);
  await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization',$5)",[grant,org,membership,role,source.creator]);
 });return{role,grant};
}
export async function createApprovalFixtureAudience(owner,source,permission){
 const value={id:randomUUID(),userId:randomUUID(),email:'synthetic-review-'+randomUUID()+'@example.invalid'};
 await approvalFixtureTransaction(owner,source.creator,async()=>{await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic approval review user','active')",[value.userId,value.email]);await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[value.id,approvalFixtureOrg,value.userId]);});
 return{...value,...await grantApprovalFixturePermission(owner,source,value.id,permission)};
}
// A second existing CI organization exercises real membership switching only.
export async function addApprovalFixtureMembership(owner,person){
 const otherOrg='22222222-2222-4222-8222-222222222222',id=randomUUID(),role=randomUUID(),grant=randomUUID();assert.match(person.email,/@example\.invalid$/);
 await owner.query('BEGIN');try{
  await owner.query("SELECT set_config('app.organization_id',$1,true)",[otherOrg]);assert.match((await owner.query('SELECT slug FROM eogp.organizations WHERE id=$1',[otherOrg])).rows[0]?.slug??'',/^ci[-_]/);
  await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[id,otherOrg,person.userId]);
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic foreign approval audience','organization')",[role,otherOrg,'CI-FOREIGN-'+role]);await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'booking.approve')",[otherOrg,role]);
  await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization',$3)",[grant,otherOrg,id,role]);await owner.query('COMMIT');
 }catch(error){await owner.query('ROLLBACK');throw error;}
 return{id,userId:person.userId,email:person.email,organizationId:otherOrg,role,grant};
}
