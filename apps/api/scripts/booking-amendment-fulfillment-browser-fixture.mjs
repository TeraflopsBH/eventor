import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import pg from 'pg';
import argon2 from 'argon2';
import {approvalFixtureOrg as org,approvalFixtureTransaction as tx,createApprovalReviewFixture,createApprovalFixtureAudience,addApprovalFixtureMembership} from './booking-amendment-approval-review-fixture.mjs';
assert.deepEqual(process.argv.slice(2),['--synthetic-only']);
assert.ok(process.env.EVENTOR_FULFILLMENT_FIXTURE_FILE);
const runtimeUrl=process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL;assert.ok(runtimeUrl,'Select DATABASE_URL_RUNTIME or RUNTIME_URL for the isolated synthetic database');
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:runtimeUrl}),auth=new pg.Client({connectionString:process.env.AUTH_URL});
try{
 await owner.connect();await runtime.connect();await auth.connect();await owner.query('SET ROLE eventor_owner');
 const database=(await owner.query('SELECT current_database() name')).rows[0].name;assert.ok(/^eventor_fulfillment246_/.test(database)||(process.env.CI==='true'&&database==='eventor'),'use a disposable fulfillment database or the isolated CI database');
 await owner.query("SELECT set_config('app.organization_id',$1,false)",[org]);
 assert.equal((await owner.query("SELECT count(*)>0 AND coalesce(bool_and(slug ~ '^ci[-_]'),false) synthetic FROM eogp.organizations")).rows[0].synthetic,true);
 const fixtures=[],password=await argon2.hash('CI-only-password-2026',{type:argon2.argon2id});
 for(let n=0;n<2;n++){
  const source=await createApprovalReviewFixture(owner,runtime,{key:Buffer.alloc(32,88),...(n===1?{targetSeconds:10*86400+3600}:{})});
  const approvers=[];for(let j=0;j<2;j++)approvers.push(await createApprovalFixtureAudience(owner,source,'booking.approve'));
  const confirmer=await createApprovalFixtureAudience(owner,source,'booking.confirm'),foreign=await addApprovalFixtureMembership(owner,confirmer);
  for(const person of [source.creatorIdentity,...approvers,confirmer])await auth.query('UPDATE eogp.users SET password_hash=$1 WHERE id=$2',[password,person.userId]);
  const evidence=await tx(owner,source.creator,async()=>(await owner.query('SELECT eogp.read_booking_amendment_approval_evidence($1,$2,$3) data',[org,source.issue.issueId,source.creator])).rows[0].data);
  assert.ok(evidence.approvalRequirements.every(r=>r.requiredApprovals<=approvers.length));
  fixtures.push({offerId:source.offer,issueId:source.issue.issueId,bookingId:source.booking,token:source.token,organizationId:org,approverEmails:approvers.map(p=>p.email),confirmerEmail:confirmer.email,otherOrganizationId:foreign.organizationId,overlap:n===1});
 }
 writeFileSync(process.env.EVENTOR_FULFILLMENT_FIXTURE_FILE,JSON.stringify(fixtures),{mode:0o600});console.log('PASS synthetic customer/independent approver/confirmer browser fixtures');
}finally{await owner.end();await runtime.end();await auth.end();}
