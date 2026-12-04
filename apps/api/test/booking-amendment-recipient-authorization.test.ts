import assert from 'node:assert/strict';
import test from 'node:test';
import type {Pool} from 'pg';
import {buildApi} from '../src/server.js';
import {encryptContactValue} from '../src/contact-crypto.js';
import {projectBookingAmendmentRecipientReview,projectBookingAmendmentRecipientReceipt} from '../src/booking-amendment-recipient-authorization.js';
import {org,actor,offer,amendmentReviewRaw} from './fixtures/booking-amendment-review.js';
const key=Buffer.alloc(32,81),fingerprint='b'.repeat(64);
function raw(){return{reviewContext:amendmentReviewRaw(),contacts:[{contactId:org,partyRole:'payer',isPrimary:true,
 displayNameCiphertext:encryptContactValue('Synthetic authorized contact',key,{organizationId:org,contactKind:'other'}).toString('hex'),
 emailCiphertext:encryptContactValue('synthetic@example.test',key,{organizationId:org,contactKind:'email'}).toString('hex'),selectionFingerprint:fingerprint,authorized_actions:['PRIVATE-RECIPIENT-CANARY']}],
 nextOffset:null,latestSelection:null,withdrawalFingerprint:null,requiresExplicitAuthorization:true,linkIssued:false,effectiveAmendment:false,privateNotes:'PRIVATE-RECIPIENT-CANARY'};}
test('recipient review exposes only same-booking choices and exact staff context through purpose-bound contact decryption',async()=>{
 let calls=0,denied=false;const client={release:()=>{},query:async(sql:string,args?:unknown[])=>{if(sql.includes('read_booking_amendment_recipient_review')){calls++;assert.deepEqual(args,[org,actor,offer,0]);if(denied)throw Object.assign(new Error('PRIVATE-RECIPIENT-CANARY'),{code:'42501'});return{rows:[{result:raw()}]};}return{rows:[]};}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true,contactEncryptionKey:key});
 try{const url=`/booking-offers/${offer}/amendment-recipient-review`,response=await app.inject({method:'GET',url});assert.equal(response.statusCode,200,response.body);assert.match(response.headers['cache-control']??'',/no-store/);
  const data=response.json().data;assert.equal(data.contacts[0].displayName,'Synthetic authorized contact');assert.equal(data.contacts[0].email,'synthetic@example.test');assert.equal(data.latestSelection,null);assert.equal(data.requiresExplicitAuthorization,true);
  for(const secret of ['PRIVATE-RECIPIENT-CANARY','PRIVATE-REVIEW-CANARY','displayNameCiphertext','emailCiphertext','authorized_actions'])assert.ok(!response.body.includes(secret));
  const before=calls;for(const bad of ['?includeAll=true','?organizationId='+org,'?offset=-1'])assert.equal((await app.inject({method:'GET',url:url+bad})).statusCode,400);assert.equal(calls,before);
  denied=true;const rejected=await app.inject({method:'GET',url});assert.equal(rejected.statusCode,403);assert.ok(!rejected.body.includes('PRIVATE-RECIPIENT-CANARY'));assert.ok(!rejected.body.includes('synthetic@example.test'));
 }finally{await app.close();}
});
test('recipient projection never infers authority from primary status and rejects implied issuance or inconsistent selection state',()=>{
 const decode=()=>null;assert.equal(projectBookingAmendmentRecipientReview(raw(),decode).latestSelection,null);
 for(const change of [{requiresExplicitAuthorization:false},{linkIssued:true},{effectiveAmendment:true},{contacts:[raw().contacts[0],raw().contacts[0]]},{nextOffset:-1},{withdrawalFingerprint:fingerprint},{latestSelection:{eventId:org,action:'withdraw',contactId:org,offerRevisionId:org,recordedAt:'2026-12-04T12:00:00Z',displayNameCiphertext:'00',emailCiphertext:null,isCurrent:true}}])assert.throws(()=>projectBookingAmendmentRecipientReview({...raw(),...change},decode),TypeError);
 const receipt={eventId:org,action:'authorize',contactId:org,offerId:offer,offerRevisionId:org,recordedAt:'2026-12-04T12:00:00Z',linkIssued:false,effectiveAmendment:false,privateNotes:'PRIVATE-RECIPIENT-CANARY'};
 assert.ok(!JSON.stringify(projectBookingAmendmentRecipientReceipt(receipt)).includes('PRIVATE-RECIPIENT-CANARY'));assert.throws(()=>projectBookingAmendmentRecipientReceipt({...receipt,linkIssued:true}),TypeError);
});
test('recording requires explicit attestation, strict fields, authenticated staff and mutation-origin protection before database work',async()=>{
 let calls=0,origin=true;const app=buildApi({pool:{connect:async()=>{calls++;throw new Error('Unexpected database call');}} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>origin});
 const url=`/booking-offers/${offer}/amendment-recipient-authorizations`,headers={'idempotency-key':'recipient-test-key'};
 try{for(const payload of [{contactId:org,selectionFingerprint:fingerprint},{contactId:org,selectionFingerprint:fingerprint,authorizationConfirmed:false},{contactId:org,selectionFingerprint:fingerprint,authorizationConfirmed:true,actorMembershipId:actor}])assert.equal((await app.inject({method:'POST',url,headers,payload})).statusCode,400);
  origin=false;assert.equal((await app.inject({method:'POST',url,headers,payload:{contactId:org,selectionFingerprint:fingerprint,authorizationConfirmed:true}})).statusCode,403);assert.equal(calls,0);
 }finally{await app.close();}
 const anon=buildApi({pool:{connect:async()=>{calls++;throw new Error('Unexpected anonymous database call');}} as unknown as Pool,authenticateStaff:async()=>null,verifyMutationOrigin:async()=>true});
 try{assert.equal((await anon.inject({method:'GET',url:`/booking-offers/${offer}/amendment-recipient-review`,headers:{'x-external-booking-token':'A'.repeat(43)}})).statusCode,401);assert.equal(calls,0);}finally{await anon.close();}
});
