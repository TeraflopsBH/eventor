import assert from "node:assert/strict";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";
const org="10000000-0000-0000-0000-00000000000a",actor="30000000-0000-0000-0000-00000000000a",booking="f0000000-0000-0000-0000-00000000000a";
const notice="79c00000-0000-4000-8000-00000000000b",grant="79c00000-0000-4000-8000-00000000000c",publication="79c00000-0000-4000-8000-00000000000d";
test("partner publication canonical retries recheck current source, notice and grant authority",async()=>{
 let stored:{request_sha256:unknown;response_status:unknown;response_body:unknown}|null=null,calls=0,denied=false,checks=0;
 const scope=[org,booking,actor,notice,grant];
 const client={async query(sql:string,values:readonly unknown[]=[]){
  if(sql.startsWith("SELECT request_sha256"))return{rows:stored?[stored]:[]};
  if(sql.startsWith("INSERT INTO eogp.idempotency_records")){stored={request_sha256:values[4],response_status:null,response_body:null};return{rows:[{id:publication}]};}
  if(sql.startsWith("UPDATE eogp.idempotency_records"))stored={request_sha256:values[4],response_status:values[5],response_body:values[6]};
  if(sql.includes("SELECT eogp.assert_booking_disruption_publication")){checks++;assert.deepEqual(values,scope);if(denied)throw Object.assign(new Error("PRIVATE-GRANT-CANARY"),{code:"42501"});}
  if(sql.includes("SELECT eogp.publish_booking_disruption_for_partner")){calls++;assert.deepEqual(values,scope);return{rows:[{result:{publicationId:publication,bookingId:booking,sourceNoticeId:notice,grantId:grant}}]};}
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 const request={method:"POST" as const,url:`/bookings/${booking.toUpperCase()}/disruption-publications`,headers:{"idempotency-key":"synthetic-partner-publication"},payload:{sourceNoticeId:notice.toUpperCase(),grantId:grant.toUpperCase()}};
 try{
  const first=await app.inject(request);assert.equal(first.statusCode,201,first.body);assert.match(first.headers["cache-control"]??"",/no-store/);
  const replay=await app.inject({...request,url:request.url.toLowerCase(),payload:{sourceNoticeId:notice,grantId:grant}});assert.equal(replay.statusCode,201,replay.body);assert.equal(replay.json().data.publicationId,publication);assert.equal(calls,1);assert.ok(checks>0);
  denied=true;const blocked=await app.inject(request);assert.equal(blocked.statusCode,403,blocked.body);assert.ok(!blocked.body.includes("PRIVATE-GRANT-CANARY"));assert.equal(calls,1);
  assert.equal((await app.inject({...request,payload:{...request.payload,grantId:"invalid"}})).statusCode,400);
  assert.equal((await app.inject({...request,payload:{grantId:grant}})).statusCode,400);
  assert.equal((await app.inject({...request,headers:{}})).statusCode,400);
 }finally{await app.close();}
});
