import assert from "node:assert/strict";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";
import {projectBookingAmendmentCustomerPreview} from "../src/booking-amendment-customer-preview.js";
const org="10000000-0000-0000-0000-00000000000a",actor="30000000-0000-0000-0000-00000000000a",offer="23000000-0000-4000-8000-00000000000a";
function context(){return{bookingId:org,bookingCode:"SYNTHETIC-REVIEW",bookingRevision:1,requestId:org,preparationId:org,sourceVersionId:org,sourceSnapshotId:org,sourceOfferRevisionId:org,sourceDraftRevisionId:org,
 draftId:org,draftRevisionId:org,draftRevisionNumber:3,offerId:offer,offerRevisionId:org,offerRevisionNumber:2,priceListRevisionId:org,cancellationPolicyRevisionId:org,approvalPolicyRevisionId:org,
 priceSummary:{currency:"EUR",subtotal:"9007199254740993.01",taxAmount:"0.00",totalAmount:"9007199254740993.01",privateCanary:"PRIVATE-REVIEW-CANARY"},
 requestedStart:"2027-02-21T12:30:00.123456+00:00",requestedEnd:"2027-02-21T14:30:00+00:00",timezone:"Europe/Sarajevo",validUntil:"2027-01-01T00:00:00Z",reviewFingerprint:"a".repeat(64),advisoryOnly:true,effectiveAmendment:false,
 sourceData:{privateAnswers:"PRIVATE-REVIEW-CANARY"},privateExplanation:"PRIVATE-REVIEW-CANARY"};}
function raw(){const reviewContext=context();const terms={requestedStart:reviewContext.requestedStart,requestedEnd:reviewContext.requestedEnd,timezone:reviewContext.timezone,taxBasis:"exclusive",lineItems:[{label:"Synthetic room",unit:"day",quantity:1,unitAmount:100,lineTotal:100,privateNote:"PRIVATE-REVIEW-CANARY"}],adjustments:[],spaces:[{code:null,name:null,blockKind:"event",startsAt:reviewContext.requestedStart,endsAt:reviewContext.requestedEnd,requestedCapacity:20,venueSpaceId:"PRIVATE-REVIEW-CANARY"}],resources:[],cancellationTerms:"Synthetic recorded terms\nRetained paragraph",privateAnswers:"PRIVATE-REVIEW-CANARY"};const side={priceSummary:reviewContext.priceSummary,terms};return{reviewContext,customerPreview:{purpose:"booking_amendment",bookingCode:reviewContext.bookingCode,proposalOnly:true,original:side,proposal:side,recipientEmail:"PRIVATE-REVIEW-CANARY"},reviewFingerprint:"b".repeat(64),privateExplanation:"PRIVATE-REVIEW-CANARY"};}
test("customer preview requires staff/current exact scope and projects only original/proposed customer-visible facts",async()=>{
 let reads=0,denied=false;const client={release:()=>{},query:async(sql:string,values?:unknown[])=>{if(sql.includes("read_booking_amendment_customer_preview")){reads++;assert.deepEqual(values,[org,actor,offer]);if(denied)throw Object.assign(new Error("PRIVATE-REVIEW-DIAGNOSTIC"),{code:"42501"});return{rows:[{result:raw()}]};}return{rows:[]};}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 try{const url=`/booking-offers/${offer}/amendment-customer-preview`,response=await app.inject({method:"GET",url});assert.equal(response.statusCode,200,response.body);assert.match(response.headers["cache-control"]??"",/no-store/);assert.ok(!response.body.includes("PRIVATE-REVIEW-CANARY"));
  const data=response.json().data;assert.equal(data.customerPreview.proposal.priceSummary.totalAmount,"9007199254740993.01");assert.equal(data.customerPreview.original.terms.spaces[0].name,null);assert.equal(data.customerPreview.proposalOnly,true);assert.notEqual(data.reviewFingerprint,data.reviewContext.reviewFingerprint);
  const before=reads;for(const bad of [url+"?includePrivate=true",url+"?actorMembershipId="+actor,url.replace(offer,"invalid")])assert.equal((await app.inject({method:"GET",url:bad})).statusCode,400);assert.equal(reads,before);
  denied=true;const rejected=await app.inject({method:"GET",url});assert.equal(rejected.statusCode,403,rejected.body);assert.ok(!rejected.body.includes("PRIVATE-REVIEW-DIAGNOSTIC"));assert.ok(!rejected.body.includes("customerPreview"));
 }finally{await app.close();}
});
test("customer preview rejects malformed/public-authority/mismatched facts and preserves unknown labels/precise instants",()=>{
 assert.ok(projectBookingAmendmentCustomerPreview(raw()));
 for(const mutate of [(r:ReturnType<typeof raw>)=>{r.customerPreview.proposalOnly=false;},(r:ReturnType<typeof raw>)=>{r.customerPreview.purpose="initial_offer";},(r:ReturnType<typeof raw>)=>{r.reviewFingerprint="invalid";},(r:ReturnType<typeof raw>)=>{r.customerPreview.bookingCode="wrong-booking";},(r:ReturnType<typeof raw>)=>{r.customerPreview.proposal.terms.requestedStart="2027-02-21T12:30:00.123457Z";},(r:ReturnType<typeof raw>)=>{r.customerPreview.proposal.terms.spaces[0]!.requestedCapacity=-1;},(r:ReturnType<typeof raw>)=>{r.customerPreview.proposal.terms.lineItems[0]!.unitAmount=Infinity;}]){const value=structuredClone(raw());mutate(value);assert.throws(()=>projectBookingAmendmentCustomerPreview(value),TypeError);}
 const value=structuredClone(raw());value.customerPreview.proposal.terms.requestedStart="2027-02-21T12:30:00.123456Z";assert.ok(projectBookingAmendmentCustomerPreview(value));
});
test("external offer tokens do not authorize private amendment customer preview",async()=>{
 let connections=0;const app=buildApi({pool:{connect:async()=>{connections++;throw new Error("private preview reached DB without staff");}} as unknown as Pool,authenticateStaff:async()=>null,verifyMutationOrigin:async()=>true});try{const response=await app.inject({method:"GET",url:`/booking-offers/${offer}/amendment-customer-preview`,headers:{"x-external-booking-token":"A".repeat(43)}});assert.equal(response.statusCode,401);assert.equal(connections,0);}finally{await app.close();}
});
