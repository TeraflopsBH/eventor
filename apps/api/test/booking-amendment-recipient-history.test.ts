import assert from 'node:assert/strict';
import test from 'node:test';
import type {Pool} from 'pg';
import {buildApi} from '../src/server.js';
import {encryptContactValue} from '../src/contact-crypto.js';
import {projectBookingAmendmentRecipientHistory} from '../src/booking-amendment-recipient-authorization.js';
import {org,actor,offer} from './fixtures/booking-amendment-review.js';
const key=Buffer.alloc(32,81);
function raw(){return{offerId:offer,bookingId:org,historicalOnly:true,nextBeforeEventId:null,entries:[{
 eventId:actor,action:'authorize',contactId:org,offerRevisionId:offer,offerRevisionNumber:1,recordedByMembershipId:actor,recordedAt:'2026-12-04T12:00:00Z',
 displayNameCiphertext:encryptContactValue('Synthetic recorded contact',key,{organizationId:org,contactKind:'other'}).toString('hex'),
 emailCiphertext:encryptContactValue('recorded@example.test',key,{organizationId:org,contactKind:'email'}).toString('hex'),selectionFingerprint:'PRIVATE-HISTORY-CANARY'}],commercialContext:'PRIVATE-HISTORY-CANARY'};}
test('retained recipient history projects recorded ciphertext purposes without action proofs and uses a bounded same-offer cursor',async()=>{
 let calls=0,denied=false;const client={release:()=>{},query:async(sql:string,args?:unknown[])=>{if(sql.includes('read_booking_amendment_recipient_history')){calls++;assert.deepEqual(args,[org,actor,offer,actor]);if(denied)throw Object.assign(new Error('PRIVATE-HISTORY-CANARY'),{code:'42501'});return{rows:[{result:raw()}]};}return{rows:[]};}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true,contactEncryptionKey:key});
 try{const url=`/booking-offers/${offer}/amendment-recipient-history`,response=await app.inject({method:'GET',url:url+'?beforeEventId='+actor});assert.equal(response.statusCode,200,response.body);assert.match(response.headers['cache-control']??'',/no-store/);
  const data=response.json().data;assert.equal(data.historicalOnly,true);assert.equal(data.entries[0].displayName,'Synthetic recorded contact');assert.equal(data.entries[0].email,'recorded@example.test');assert.equal(data.entries[0].offerRevisionNumber,1);
  for(const secret of ['PRIVATE-HISTORY-CANARY','Ciphertext','selectionFingerprint','commercialContext','withdrawalFingerprint'])assert.ok(!response.body.includes(secret));
  const before=calls;for(const bad of ['?includeAll=true','?organizationId='+org,'?beforeEventId=invalid','?beforeEventId='+actor+'&beforeEventId='+org,'?offset=1'])assert.equal((await app.inject({method:'GET',url:url+bad})).statusCode,400);assert.equal(calls,before);
  denied=true;const rejected=await app.inject({method:'GET',url:url+'?beforeEventId='+actor});assert.equal(rejected.statusCode,403);assert.ok(!rejected.body.includes('recorded@example.test'));assert.ok(!rejected.body.includes('PRIVATE-HISTORY-CANARY'));
 }finally{await app.close();}
});
test('history projection rejects live-authority flags, duplicate entries, invalid revision/time and unbound continuation cursors',()=>{
 assert.equal(projectBookingAmendmentRecipientHistory(raw(),()=>null).entries[0]!.displayName,null);
 for(const change of [{historicalOnly:false},{nextBeforeEventId:actor},{entries:[raw().entries[0],raw().entries[0]]},{entries:[{...raw().entries[0],offerRevisionNumber:0}]},{entries:[{...raw().entries[0],recordedAt:'not a timestamp'}]},{entries:Array(21).fill(raw().entries[0])}])assert.throws(()=>projectBookingAmendmentRecipientHistory({...raw(),...change},()=>null),TypeError);
});
test('a public booking token cannot read staff recipient history',async()=>{
 let calls=0;const app=buildApi({pool:{connect:async()=>{calls++;throw new Error('Unexpected database call');}} as unknown as Pool,authenticateStaff:async()=>null,verifyMutationOrigin:async()=>true});
 try{assert.equal((await app.inject({method:'GET',url:`/booking-offers/${offer}/amendment-recipient-history`,headers:{'x-external-booking-token':'A'.repeat(43)}})).statusCode,401);assert.equal(calls,0);}finally{await app.close();}
});
