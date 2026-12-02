import assert from "node:assert/strict";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";
const org="10000000-0000-0000-0000-00000000000a",actor="30000000-0000-0000-0000-00000000000a",booking="21400000-0000-4000-8000-00000000000a",requestId="21400000-0000-4000-8000-00000000000b";
const path=`/bookings/${booking}/date-change-requests`,target="2027-03-05T10:00:00.000Z",reason="Synthetic private date-change explanation\nSecond internal line";
test("date requests encrypt explanations, preserve exact retries and reauthorize cached replies",async()=>{
 let stored:{request_sha256:unknown;response_status:unknown;response_body:unknown}|null=null,calls=0,revoked=false,cipher:Buffer|undefined;
 const client={async query(sql:string,values:readonly unknown[]=[]){
  if(sql.startsWith("SELECT request_sha256"))return{rows:stored?[stored]:[]};
  if(sql.startsWith("INSERT INTO eogp.idempotency_records")){stored={request_sha256:values[4],response_status:null,response_body:null};return{rows:[{id:requestId}]};}
  if(sql.startsWith("UPDATE eogp.idempotency_records")){assert.ok(!JSON.stringify(values[6]).includes(reason));stored={request_sha256:values[4],response_status:values[5],response_body:values[6]};}
  if(sql.includes("SELECT eogp.assert_booking_date_change_permission")){assert.deepEqual(values,[org,booking,actor]);if(revoked)throw Object.assign(new Error("PRIVATE-DATE-AUTHORITY"),{code:"42501"});}
  if(sql.includes("SELECT eogp.record_booking_date_change")){calls++;assert.deepEqual(values.slice(0,5),[org,booking,actor,target,"a".repeat(64)]);assert.ok(Buffer.isBuffer(values[5]));cipher=values[5] as Buffer;assert.equal(cipher.subarray(0,3).toString(),"EV1");assert.ok(!cipher.includes(Buffer.from(reason)));return{rows:[{result:{requestId,bookingId:booking,status:"recorded",recordedAt:target,sourceReferenceStartsAt:"2027-02-02T10:00:00Z",proposedReferenceStartsAt:target,blockCount:3}}]};}
  if(sql.includes("SELECT eogp.read_booking_date_change_detail")){assert.deepEqual(values,[org,actor,booking,requestId]);return{rows:[{result:{requestId,bookingId:booking,bookingCode:"SYNTHETIC",status:"recorded",recordedAt:target,recordedByMembershipId:actor,sourceBookingRevision:1,sourceReferenceStartsAt:target,proposedReferenceStartsAt:target,blocks:[],reasonCiphertext:cipher?.toString("hex"),privateUnlisted:"NEVER-RETURN"}}]};}
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true,privateFieldEncryptionKey:Buffer.alloc(32,7)});
 const payload={proposedReferenceStartsAt:"2027-03-05T11:00:00+01:00",reviewFingerprint:"a".repeat(64),reason:` ${reason} `};
 const mutation={method:"POST" as const,url:path.replace(booking,booking.toUpperCase()),headers:{"idempotency-key":"synthetic-booking-date-request"},payload};
 try{
  const first=await app.inject(mutation);assert.equal(first.statusCode,201,first.body);assert.match(first.headers["cache-control"]??"",/no-store/);assert.ok(!first.body.includes(reason));
  const again=await app.inject({...mutation,url:path,payload:{...payload,reason,proposedReferenceStartsAt:target}});assert.equal(again.statusCode,201,again.body);assert.deepEqual(again.json(),first.json());assert.equal(calls,1);
  assert.equal((await app.inject({...mutation,payload:{...payload,reason:"A different explanation"}})).statusCode,409);
  const detail=await app.inject({method:"GET",url:`${path}/${requestId}`});assert.equal(detail.statusCode,200,detail.body);assert.equal(detail.json().data.reason,reason);assert.ok(!detail.body.includes("Ciphertext"));assert.ok(!detail.body.includes("NEVER-RETURN"));
  for(const invalid of [{...payload,reason:"  "},{...payload,reason:"bad\u0000reason"},{...payload,reviewFingerprint:"wrong"},{...payload,proposedReferenceStartsAt:"invalid"},{...payload,reason:"x".repeat(2001)}])assert.ok([400,422].includes((await app.inject({...mutation,payload:invalid})).statusCode));
  revoked=true;const denied=await app.inject(mutation);assert.equal(denied.statusCode,403,denied.body);assert.ok(!denied.body.includes("PRIVATE-DATE-AUTHORITY"));assert.equal(calls,1);
 }finally{await app.close();}
});
test("date review validates bounded input and keeps preview separate from commands",async()=>{
 let reads=0;
 const client={async query(sql:string,values:readonly unknown[]=[]){
  assert.ok(!sql.includes("idempotency_records"));
  if(sql.includes("SELECT eogp.read_booking_date_change_context")){reads++;assert.deepEqual(values,[org,actor,booking,50]);return{rows:[{result:{requests:[],nextOffset:null}}]};}
  if(sql.includes("SELECT eogp.preview_booking_date_change")){reads++;assert.deepEqual(values,[org,actor,booking,target]);return{rows:[{result:{available:true,blocks:[]}}]};}
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 try{
  const context=await app.inject({method:"GET",url:path+"?offset=50"});assert.equal(context.statusCode,200,context.body);assert.match(context.headers["cache-control"]??"",/no-store/);
  assert.equal((await app.inject({method:"GET",url:path+"?offset=100001"})).statusCode,400);
  const preview=await app.inject({method:"POST",url:path+"/preview",payload:{proposedReferenceStartsAt:target}});assert.equal(preview.statusCode,200,preview.body);assert.equal(reads,2);
 }finally{await app.close();}
});
