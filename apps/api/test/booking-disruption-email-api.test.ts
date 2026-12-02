import assert from "node:assert/strict";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";
const org="10000000-0000-0000-0000-00000000000a",actor="30000000-0000-0000-0000-00000000000a",booking="f0000000-0000-0000-0000-00000000000a",notice="21600000-0000-4000-8000-000000000001",contact="21600000-0000-4000-8000-000000000002",delivery="21600000-0000-4000-8000-000000000003";
test("booking notice API rejects arbitrary recipients/messages, invalid review data and private query filters before database access",async()=>{
 let connections=0;
 const app=buildApi({pool:{connect:async()=>{connections++;throw new Error("Invalid delivery input reached the database.");}} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 const path=`/bookings/${booking}/disruption-notices/${notice}/email-deliveries`,queue={contactId:contact,locale:"bs-BA",reviewFingerprint:"a".repeat(64)};
 const cases=[
  {method:"POST",url:path,payload:{...queue,recipientEmail:"arbitrary@example.invalid"}},
  {method:"POST",url:path,payload:{...queue,message:"Client-authored message"}},
  {method:"POST",url:path,payload:{...queue,smtpSettings:{host:"arbitrary.example.invalid"}}},
  {method:"POST",url:path+"/preview",payload:{contactId:contact,locale:"en",recipientEmail:"arbitrary@example.invalid"}},
  {method:"POST",url:path+"/preview",payload:{contactId:"invalid",locale:"en"}},
  {method:"POST",url:path,payload:{...queue,reviewFingerprint:"invalid"}},
  {method:"POST",url:path,payload:{...queue,locale:"unsupported"}},
  {method:"GET",url:`/bookings/${booking}/notice-email-contacts?email=private@example.invalid`},
  {method:"GET",url:path+"?offset=100001"},
  {method:"GET",url:`/bookings/${booking}/notice-email-deliveries/${delivery}?privateReason=untrusted`},
 ];
 try{
  for(const item of cases){const response=await app.inject({...item,method:item.method as "GET"|"POST",headers:{"idempotency-key":"synthetic-notice-invalid"}});assert.equal(response.statusCode,400,response.body);}
  const reconcile=`/bookings/${booking}/notice-email-deliveries/${delivery}/reconcile`;
  for(const payload of [{outcome:"confirmed_sent",reviewFingerprint:queue.reviewFingerprint,reason:"   ",providerMessageReference:null},{outcome:"confirmed_not_sent",reviewFingerprint:queue.reviewFingerprint,reason:"Synthetic reason",providerMessageReference:"ref\nother"}]){
   const response=await app.inject({method:"POST",url:reconcile,headers:{"idempotency-key":"synthetic-notice-invalid"},payload});assert.equal(response.statusCode,422,response.body);
  }
  assert.equal(connections,0);
 }finally{await app.close();}
});
