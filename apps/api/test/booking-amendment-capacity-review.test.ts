import assert from 'node:assert/strict';
import test from 'node:test';
import type {Pool} from 'pg';
import {buildApi} from '../src/server.js';
import {projectBookingAmendmentCapacityReview} from '../src/booking-amendment-capacity-review.js';
import {org,actor,offer,amendmentReviewRaw} from './fixtures/booking-amendment-review.js';
const raw=()=>({reviewContext:amendmentReviewRaw(),supported:true,available:true,reasonCodes:[],reviewFingerprint:'c'.repeat(64),advisoryOnly:true,createsHold:false,sourceData:{privateAnswers:'PRIVATE-CAPACITY-CANARY'},conflictingBookingId:'PRIVATE-CAPACITY-CANARY'});
test('capacity review projects bounded advisory facts under exact current staff scope',async()=>{
 let reads=0,denied=false;const client={release:()=>{},query:async(sql:string,values?:unknown[])=>{if(sql.includes('read_booking_amendment_capacity_review')){reads++;assert.deepEqual(values,[org,actor,offer]);if(denied)throw Object.assign(new Error('PRIVATE-CAPACITY-DIAGNOSTIC'),{code:'42501'});return{rows:[{result:raw()}]};}return{rows:[]};}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 try{const url=`/booking-offers/${offer}/amendment-capacity-review`,response=await app.inject({method:'GET',url});assert.equal(response.statusCode,200,response.body);assert.match(response.headers['cache-control']??'',/no-store/);assert.ok(!response.body.includes('PRIVATE-CAPACITY-CANARY'));assert.ok(!response.body.includes('PRIVATE-REVIEW-CANARY'));assert.equal(response.json().data.createsHold,false);assert.equal(response.json().data.reviewContext.priceSummary.totalAmount,'9007199254740993.01');
  const before=reads;for(const bad of [url+'?includeConflicts=true',url+'?actorMembershipId='+actor,url.replace(offer,'invalid')])assert.equal((await app.inject({method:'GET',url:bad})).statusCode,400);assert.equal(reads,before);
  denied=true;const rejected=await app.inject({method:'GET',url});assert.equal(rejected.statusCode,403);assert.ok(!rejected.body.includes('PRIVATE-CAPACITY-DIAGNOSTIC'));assert.ok(!rejected.body.includes('reviewFingerprint'));
 }finally{await app.close();}
});
test('capacity review distinguishes unsupported/unknown from available and rejects implied holds or malformed facts',()=>{
 assert.equal(projectBookingAmendmentCapacityReview(raw()).available,true);assert.equal(projectBookingAmendmentCapacityReview({...raw(),supported:false,available:null,reasonCodes:['proposal_plan_changed']}).available,null);
 for(const change of [{createsHold:true},{advisoryOnly:false},{supported:'true'},{available:null},{reasonCodes:['proposal_plan_changed']},{reviewFingerprint:'invalid'},{supported:false,available:false,reasonCodes:['proposal_plan_changed']},{supported:false,available:null,reasonCodes:[]},{supported:false,available:null,reasonCodes:['unknown_new_authority']}])assert.throws(()=>projectBookingAmendmentCapacityReview({...raw(),...change}),TypeError);
});
test('an external offer credential does not authorize private capacity review',async()=>{
 let calls=0;const app=buildApi({pool:{connect:async()=>{calls++;throw new Error('Unauthenticated capacity lookup');}} as unknown as Pool,authenticateStaff:async()=>null,verifyMutationOrigin:async()=>true});try{assert.equal((await app.inject({method:'GET',url:`/booking-offers/${offer}/amendment-capacity-review`,headers:{'x-external-booking-token':'A'.repeat(43)}})).statusCode,401);assert.equal(calls,0);}finally{await app.close();}
});
