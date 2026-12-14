import assert from 'node:assert/strict';
import test from 'node:test';
import type {Pool} from 'pg';
import {buildApi} from '../src/server.js';
import {encryptContactValue} from '../src/contact-crypto.js';
import {deriveStaffInvitationToken,hashStaffInvitationToken,staffInvitationRecipientFingerprint} from '../src/staff-invitations.js';
import {deriveStaffEnrollmentToken,enrollmentDigest,enrollmentHmac,enrollmentNonce,enrollmentPublicBase,hashStaffEnrollmentToken,projectEnrollmentReview,renderStaffEnrollmentEmail,staffEnrollmentFailureIsUncertain,validateEnrollmentCredentials} from '../src/staff-email-enrollment.js';
const key=Buffer.alloc(32,47),org='11111111-1111-4111-8111-111111111111',actor='22222222-2222-4222-8222-222222222222';
const email='synthetic-enrollment@example.invalid',fp=staffInvitationRecipientFingerprint(key,org,email);
const context={organizationId:org,membershipId:actor,nonce:'synthetic-enrollment-nonce',expiresAt:'2032-02-01T14:30:00.000Z',recipientFingerprint:fp,replacesInvitationId:null};
const token=deriveStaffEnrollmentToken(key,context),hash=hashStaffEnrollmentToken(token)!;
test('email proof is purpose bound and unavailable through legacy invitation credentials',()=>{
 const legacy=deriveStaffInvitationToken(key,context);assert.notEqual(token.slice(6),legacy.slice(6));assert.equal(hashStaffInvitationToken(token),null);assert.equal(hashStaffEnrollmentToken(legacy),null);
 for(const changed of [{nonce:'different-enrollment-nonce'},{expiresAt:'2032-02-01T14:31:00.000Z'},{recipientFingerprint:'a'.repeat(64)},{organizationId:actor},{membershipId:org},{replacesInvitationId:org}])assert.notEqual(deriveStaffEnrollmentToken(key,{...context,...changed}),token);
 assert.notEqual(deriveStaffEnrollmentToken(Buffer.alloc(32,48),context),token);assert.equal(hashStaffEnrollmentToken(token+' '),null);
 assert.notEqual(enrollmentHmac(key,'registration-intent',[token,'first password']),enrollmentHmac(key,'registration-intent',[token,'second password']));
 assert.equal(enrollmentNonce('issuance-nonce','synthetic-request'),enrollmentNonce('issuance-nonce','synthetic-request'));
 assert.notEqual(enrollmentNonce('issuance-nonce','synthetic-request'),enrollmentNonce('registration-nonce','synthetic-request'));
 assert.notEqual(enrollmentHmac(key,'registration-intent','input'),enrollmentHmac(key,'client-attempt','input'));
});
test('recipient projection discloses no encrypted contacts or global-account availability',()=>{
 const raw={organizationId:org,invitationId:actor,organizationName:'Synthetic organization',recipientCiphertext:encryptContactValue(email,key,{organizationId:org,contactKind:'email'}).toString('base64'),recipientFingerprint:fp,recipientIdentitySha256:enrollmentDigest(email),locale:'bs-BA',expiresAt:context.expiresAt,reviewFingerprint:'a'.repeat(64),recipient_user_id:actor};
 const projected=projectEnrollmentReview(raw,key);assert.equal(projected.recipientEmail,email);
 for(const secret of ['recipientCiphertext','recipientFingerprint','recipientIdentitySha256','recipient_user_id'])assert.ok(!(secret in projected));
 assert.throws(()=>projectEnrollmentReview({...raw,recipientIdentitySha256:'0'.repeat(64)},key));assert.throws(()=>projectEnrollmentReview({...raw,organizationId:actor},key));
});
test('email renderer keeps proof in a fragment and formats Bosnian expiry with 24-hour UTC time',()=>{
 const facts={...context,locale:'bs-BA' as const,publicAppBaseUrl:'https://staff.example.invalid',organizationName:'Synthetic workplace',tokenSha256:hash};
 const message=renderStaffEnrollmentEmail(facts,token);assert.ok(message.text.includes('01.02.2032 14:30 UTC'));assert.ok(message.text.includes('/staff-enrollments#token='+token));assert.ok(!message.text.includes('?token='));
 assert.throws(()=>renderStaffEnrollmentEmail({...facts,tokenSha256:'0'.repeat(64)},token));assert.throws(()=>renderStaffEnrollmentEmail({...facts,organizationName:'Unsafe\r\nBcc: other@example.invalid'},token));
 for(const base of ['http://staff.example.invalid','https://user:secret@staff.example.invalid','https://staff.example.invalid/?token=secret','https://staff.example.invalid/#secret'])assert.throws(()=>enrollmentPublicBase(base));
});
test('recipient owns credential validation including UTF-8 byte limits',()=>{
 assert.equal(validateEnrollmentCredentials(' Synthetic colleague ','synthetic own password'),'Synthetic colleague');
 assert.throws(()=>validateEnrollmentCredentials('','synthetic own password'));assert.throws(()=>validateEnrollmentCredentials('Synthetic','short'));
 assert.throws(()=>validateEnrollmentCredentials('Synthetic','ž'.repeat(513)));assert.throws(()=>validateEnrollmentCredentials('Synthetic','synthetic\npassword'));
});
test('public enrollment routes require exact Origin and purpose without restoring staff cookies',async()=>{
 let authCalls=0,dbCalls=0;
 const app=buildApi({pool:{connect:async()=>{dbCalls++;throw new Error('No DB expected');}} as unknown as Pool,
  authenticateStaff:async()=>{authCalls++;return null;},verifyMutationOrigin:async()=>false,verifyLoginOrigin:req=>req.headers.origin==='https://staff.example.invalid',contactEncryptionKey:key});
 try{
  const noOrigin=await app.inject({method:'POST',url:'/public/staff-enrollments/review',payload:{enrollmentToken:token},headers:{cookie:'__Host-eventor_session=unrelated'}});
  assert.equal(noOrigin.statusCode,403);assert.equal(noOrigin.json().code,'ORIGIN_REJECTED');assert.equal(authCalls,0);assert.equal(dbCalls,0);assert.equal(noOrigin.headers['cache-control'],'no-store, private');
  for(const body of [{enrollmentToken:token,organizationId:org},{enrollmentToken:deriveStaffInvitationToken(key,context)},{enrollmentToken:123},null,[]]){
   const r=await app.inject({method:'POST',url:'/public/staff-enrollments/review',payload:JSON.stringify(body),headers:{origin:'https://staff.example.invalid','content-type':'application/json'}});assert.equal(r.statusCode,400);
  }
  const confirmation=await app.inject({method:'POST',url:'/public/staff-enrollments/register',headers:{origin:'https://staff.example.invalid','idempotency-key':'synthetic-request'},payload:{enrollmentToken:token,reviewFingerprint:'a'.repeat(64),acceptanceConfirmed:'true',displayName:'Synthetic',password:'synthetic own password'}});assert.equal(confirmation.statusCode,400);
  assert.equal(dbCalls,0);
  assert.equal((await app.inject({method:'POST',url:'/public/staff-enrollments/review/extra',payload:{enrollmentToken:token}})).statusCode,401);assert.equal(authCalls,1);
  assert.equal((await app.inject({method:'POST',url:'/staff-enrollments/accept',payload:{enrollmentToken:token}})).statusCode,401);
 }finally{await app.close();}
});

test('email enrollment never treats an ambiguous post-submission connection phase as proof of non-delivery',()=>{
 for(const error of [{code:'ECONNECTION',command:'CONN'},{code:'ECONNRESET',command:'CONN'},{code:'ETIMEDOUT',command:'CONN'},{code:'ESOCKET'},{}])assert.equal(staffEnrollmentFailureIsUncertain(error,true),true);
 for(const error of [{code:'ECONNREFUSED'},{code:'ENOTFOUND'},{command:'DATA',responseCode:451},{command:'DATA',responseCode:550}])assert.equal(staffEnrollmentFailureIsUncertain(error,true),false);
 assert.equal(staffEnrollmentFailureIsUncertain({},false),false);
});
