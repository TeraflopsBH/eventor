import assert from "node:assert/strict";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";
import {projectBookingCommercialSource} from "../src/booking-commercial-source.js";
const org="10000000-0000-0000-0000-00000000000a",actor="30000000-0000-0000-0000-00000000000a",booking="f0000000-0000-0000-0000-00000000000a";
const path=`/bookings/${booking}/commercial-source`;
const raw=()=>({bookingId:booking,bookingCode:"SYNTHETIC-BOOKING",bookingStatus:"confirmed",bookingRevision:1,privateCanary:"PRIVATE-SOURCE-CANARY",
 currentSource:{versionId:"21700000-0000-4000-8000-000000000001",versionNumber:1,sourceKind:"initial_snapshot",initialSnapshotId:"21700000-0000-4000-8000-000000000002",
 offerId:"21700000-0000-4000-8000-000000000003",offerRevisionId:"21700000-0000-4000-8000-000000000004",draftRevisionId:"21700000-0000-4000-8000-000000000005",
 cancellationPolicyRevisionId:null,snapshotSha256:"a".repeat(64),ledgerRegisteredAt:"2026-12-02T12:30:00.123456+00:00",confirmationRecordedAt:"2026-11-01T10:00:00Z",
 priceSummary:{currency:"EUR",subtotal:"9007199254740993.00",taxAmount:"0.00",totalAmount:"9007199254740993.00",privateCanary:"PRIVATE-SOURCE-CANARY"},
 customerTerms:{contactCiphertext:"PRIVATE-SOURCE-CANARY"},privateReason:"PRIVATE-SOURCE-CANARY"}});
function harness(){
 let data:unknown=raw(),denied=false,connections=0,reads=0;
 const client={async query(sql:string,values:readonly unknown[]=[]){
  assert.ok(!sql.includes("idempotency_records"));
  if(sql.includes("SELECT eogp.read_booking_commercial_source")){reads++;assert.deepEqual(values,[org,actor,booking]);if(denied)throw Object.assign(new Error("PRIVATE-AUTHORITY-DIAGNOSTIC"),{code:"42501"});return{rows:[{result:data}]};}
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>{connections++;return client;}} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 return{app,set data(value:unknown){data=value;},set denied(value:boolean){denied=value;},get counts(){return{connections,reads};}};
}
test("commercial source read scopes the actor, preserves decimal strings and excludes arbitrary documents",async()=>{
 const h=harness();try{
  const response=await h.app.inject({method:"GET",url:path.replace(booking,booking.toUpperCase())});assert.equal(response.statusCode,200,response.body);
  assert.match(response.headers["cache-control"]??"",/no-store/);assert.ok(!response.body.includes("PRIVATE-SOURCE-CANARY"));
  const result=response.json().data;assert.equal(result.currentSource.priceSummary.subtotal,"9007199254740993.00");assert.equal(result.currentSource.ledgerRegisteredAt,"2026-12-02T12:30:00.123456+00:00");assert.equal(result.currentSource.confirmationRecordedAt,"2026-11-01T10:00:00Z");assert.equal(h.counts.reads,1);
  assert.deepEqual(Object.keys(result).sort(),["bookingCode","bookingId","bookingRevision","bookingStatus","currentSource"]);assert.deepEqual(Object.keys(result.currentSource.priceSummary).sort(),["currency","subtotal","taxAmount","totalAmount"]);
 }finally{await h.app.close();}
});
test("commercial source legacy absence remains absent and current SQL authority denial returns no protected facts",async()=>{
 const h=harness();try{
  h.data={bookingId:booking,bookingCode:null,bookingStatus:"closed",bookingRevision:2,currentSource:null};
  const legacy=await h.app.inject({method:"GET",url:path});assert.equal(legacy.statusCode,200,legacy.body);assert.equal(legacy.json().data.currentSource,null);assert.ok(!legacy.body.includes("priceSummary"));
  const source=raw();h.data={...source,currentSource:{...source.currentSource,priceSummary:null}};
  const partial=await h.app.inject({method:"GET",url:path});assert.equal(partial.statusCode,200,partial.body);assert.equal(partial.json().data.currentSource.priceSummary,null);
  h.denied=true;const denied=await h.app.inject({method:"GET",url:path});assert.equal(denied.statusCode,403,denied.body);assert.ok(!denied.body.includes("PRIVATE-AUTHORITY-DIAGNOSTIC"));assert.ok(!denied.body.includes("currentSource"));
 }finally{await h.app.close();}
});
test("commercial source rejects unknown kinds, unsafe projections and arbitrary query fields without a database lookup",async()=>{
 const h=harness();try{
  const counts=h.counts;for(const url of [path+"?actorMembershipId="+actor,path+"?includePrivate=true",path.replace(booking,"not-a-uuid")])assert.equal((await h.app.inject({method:"GET",url})).statusCode,400);assert.deepEqual(h.counts,counts);
  const future=raw();future.currentSource.sourceKind="future_amendment";h.data=future;const rejected=await h.app.inject({method:"GET",url:path});assert.equal(rejected.statusCode,500,rejected.body);assert.equal(rejected.json().code,"BOOKING_COMMERCIAL_SOURCE_INVALID");assert.ok(!rejected.body.includes("PRIVATE-SOURCE-CANARY"));
  const date=raw();date.currentSource.confirmationRecordedAt="2026-02-31T10:00:00Z";assert.throws(()=>projectBookingCommercialSource(date),TypeError);
  const numeric=raw();assert.throws(()=>projectBookingCommercialSource({...numeric,currentSource:{...numeric.currentSource,priceSummary:{...numeric.currentSource.priceSummary,totalAmount:9007199254740993}}}),TypeError);
  const missing=raw();Reflect.deleteProperty(missing.currentSource,"initialSnapshotId");assert.throws(()=>projectBookingCommercialSource(missing),TypeError);
 }finally{await h.app.close();}
});

test('current commercial terms accept only the reviewed source kind and version pairs',()=>{
 const original=raw();const amended={...original,currentSource:{...original.currentSource,versionNumber:2,sourceKind:'amendment_offer'}};
 assert.equal(projectBookingCommercialSource(amended).currentSource?.sourceKind,'amendment_offer');
 for(const [versionNumber,sourceKind] of [[1,'amendment_offer'],[2,'initial_snapshot'],[3,'amendment_offer']])assert.throws(()=>projectBookingCommercialSource({...original,currentSource:{...original.currentSource,versionNumber,sourceKind}}),TypeError);
});
