import assert from "node:assert/strict";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";
import {projectBookingAmendmentCommercialReview} from "../src/booking-amendment-commercial-review.js";
const org="10000000-0000-0000-0000-00000000000a",actor="30000000-0000-0000-0000-00000000000a",offer="23000000-0000-4000-8000-00000000000a";
function raw(){return{bookingId:org,bookingCode:"SYNTHETIC-REVIEW",bookingRevision:1,requestId:org,preparationId:org,sourceVersionId:org,sourceSnapshotId:org,sourceOfferRevisionId:org,sourceDraftRevisionId:org,
 draftId:org,draftRevisionId:org,draftRevisionNumber:3,offerId:offer,offerRevisionId:org,offerRevisionNumber:2,priceListRevisionId:org,cancellationPolicyRevisionId:org,approvalPolicyRevisionId:org,
 priceSummary:{currency:"EUR",subtotal:"9007199254740993.01",taxAmount:"0.00",totalAmount:"9007199254740993.01",privateCanary:"PRIVATE-REVIEW-CANARY"},
 requestedStart:"2027-02-21T12:30:00.123456+00:00",requestedEnd:"2027-02-21T14:30:00+00:00",timezone:"Europe/Sarajevo",validUntil:"2027-01-01T00:00:00Z",reviewFingerprint:"a".repeat(64),advisoryOnly:true,effectiveAmendment:false,
 sourceData:{privateAnswers:"PRIVATE-REVIEW-CANARY"},privateExplanation:"PRIVATE-REVIEW-CANARY"};}
test("amendment commercial review scopes the actor, remains read-only/no-store and projects exact decimal metadata",async()=>{
 let reads=0,denied=false;
 const client={async query(sql:string,values:readonly unknown[]=[]){assert.ok(!sql.includes("idempotency_records"));
  if(sql.includes("SELECT eogp.read_booking_amendment_commercial_review")){reads++;assert.deepEqual(values,[org,actor,offer]);if(denied)throw Object.assign(new Error("PRIVATE-REVIEW-DIAGNOSTIC"),{code:"42501"});return{rows:[{result:raw()}]};}return{rows:[]};},release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 try{
  const url=`/booking-offers/${offer}/amendment-review`,response=await app.inject({method:"GET",url:url.replace(offer,offer.toUpperCase())});
  assert.equal(response.statusCode,200,response.body);assert.match(response.headers["cache-control"]??"",/no-store/);assert.ok(!response.body.includes("PRIVATE-REVIEW-CANARY"));
  const data=response.json().data;assert.equal(data.priceSummary.totalAmount,"9007199254740993.01");assert.equal(data.requestedStart,"2027-02-21T12:30:00.123456+00:00");assert.equal(data.advisoryOnly,true);assert.equal(data.effectiveAmendment,false);
  assert.deepEqual(Object.keys(data.priceSummary).sort(),["currency","subtotal","taxAmount","totalAmount"]);
  const before=reads;for(const bad of [url+"?actorMembershipId="+actor,url+"?includePrivate=true",url.replace(offer,"invalid")])assert.equal((await app.inject({method:"GET",url:bad})).statusCode,400);assert.equal(reads,before);
  denied=true;const blocked=await app.inject({method:"GET",url});assert.equal(blocked.statusCode,403,blocked.body);assert.ok(!blocked.body.includes("PRIVATE-REVIEW-DIAGNOSTIC"));assert.ok(!blocked.body.includes("reviewFingerprint"));
 }finally{await app.close();}
});
test("commercial review rejects unsupported/malformed metadata instead of coercing prices or effective authority",()=>{
 const valid=raw();assert.ok(projectBookingAmendmentCommercialReview(valid));
 const precise={...valid,requestedStart:"2027-02-21T12:30:00.123456Z",requestedEnd:"2027-02-21T12:30:00.123457Z"};assert.equal(projectBookingAmendmentCommercialReview(precise).requestedEnd,precise.requestedEnd);assert.throws(()=>projectBookingAmendmentCommercialReview({...precise,requestedEnd:"2027-02-21T12:30:00.123455Z"}),TypeError);
 for(const change of [{bookingCode:"   "},{effectiveAmendment:true},{advisoryOnly:false},{reviewFingerprint:"not-a-review"},{bookingRevision:0},{offerId:"invalid"},{requestedStart:"2027-02-31T12:30:00Z"},{requestedEnd:valid.requestedStart},{validUntil:"Infinity"},{timezone:"private\nvalue"}])assert.throws(()=>projectBookingAmendmentCommercialReview({...valid,...change}),TypeError);
 assert.throws(()=>projectBookingAmendmentCommercialReview({...valid,priceSummary:{...valid.priceSummary,totalAmount:123.45}}),TypeError);
 assert.throws(()=>projectBookingAmendmentCommercialReview({...valid,priceSummary:{...valid.priceSummary,currency:"unknown"}}),TypeError);
 const missing=raw();Reflect.deleteProperty(missing,"sourceVersionId");assert.throws(()=>projectBookingAmendmentCommercialReview(missing),TypeError);
});

test("amendment commercial review requires staff access even when an external offer token is supplied",async()=>{
 let connections=0;
 const app=buildApi({pool:{connect:async()=>{connections++;throw new Error("Unauthenticated review must not reach the database");}} as unknown as Pool,authenticateStaff:async()=>null,verifyMutationOrigin:async()=>true});
 try{const response=await app.inject({method:"GET",url:`/booking-offers/${offer}/amendment-review`,headers:{"x-external-booking-token":"A".repeat(43)}});assert.equal(response.statusCode,401,response.body);assert.equal(connections,0);}finally{await app.close();}
});
