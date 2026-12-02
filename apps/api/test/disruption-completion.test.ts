import assert from "node:assert/strict";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";
const org="10000000-0000-0000-0000-00000000000a",actor="30000000-0000-0000-0000-00000000000a";
const event="79c00000-0000-4000-8000-00000000000a",receipt="79c00000-0000-4000-8000-00000000000b",decision="79c00000-0000-4000-8000-00000000000c";
const path=`/events/${event}/disruption-notices/${receipt}/completion-evidence`;
test("disruption completion canonical retries retain evidence and recheck current event authority",async()=>{
 let stored:{request_sha256:unknown;response_status:unknown;response_body:unknown}|null=null,calls=0,revoked=false;
 const client={async query(sql:string,values:readonly unknown[]=[]){
  if(sql.startsWith("SELECT request_sha256"))return{rows:stored?[stored]:[]};
  if(sql.startsWith("INSERT INTO eogp.idempotency_records")){stored={request_sha256:values[4],response_status:null,response_body:null};return{rows:[{id:receipt}]};}
  if(sql.startsWith("UPDATE eogp.idempotency_records"))stored={request_sha256:values[4],response_status:values[5],response_body:values[6]};
  if(sql.includes("SELECT eogp.assert_event_disruption_response_permission")){assert.deepEqual(values,[org,event,actor,receipt]);if(revoked)throw Object.assign(new Error("PRIVATE-COMPLETION-AUTHORITY"),{code:"42501"});}
  if(sql.includes("SELECT eogp.record_event_disruption_completion")){calls++;assert.deepEqual(values,[org,event,actor,receipt,0,decision,"a".repeat(64)]);return{rows:[{result:{completionId:decision,status:"resolved",resolutionKind:"postpone"}}]};}
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 const payload={expectedPlanRevision:0,decisionId:decision,reviewFingerprint:"a".repeat(64)};
 const mutation={method:"POST" as const,url:path.replace(event,event.toUpperCase()).replace(receipt,receipt.toUpperCase()),headers:{"idempotency-key":"synthetic-disruption-completion"},payload:{...payload,decisionId:decision.toUpperCase()}};
 try{
  const first=await app.inject(mutation);assert.equal(first.statusCode,201,first.body);assert.match(first.headers["cache-control"]??"",/no-store/);
  const again=await app.inject({...mutation,url:path,payload});assert.equal(again.statusCode,201,again.body);assert.deepEqual(again.json(),first.json());assert.equal(calls,1);
  assert.equal((await app.inject({...mutation,payload:{...payload,expectedPlanRevision:1}})).statusCode,409);
  for(const invalid of [{decisionId:decision,reviewFingerprint:payload.reviewFingerprint},{...payload,decisionId:"invalid"},{...payload,expectedPlanRevision:-1},{...payload,expectedPlanRevision:2147483648},{...payload,reviewFingerprint:"invalid"}])assert.equal((await app.inject({...mutation,payload:invalid})).statusCode,400);
  assert.equal(calls,1);revoked=true;const denied=await app.inject(mutation);assert.equal(denied.statusCode,403,denied.body);assert.ok(!denied.body.includes("PRIVATE-COMPLETION-AUTHORITY"));assert.equal(calls,1);
 }finally{await app.close();}
});
test("disruption completion review is bounded, scoped and does not create an idempotent command",async()=>{
 let reads=0,revoked=false;
 const client={async query(sql:string,values:readonly unknown[]=[]){
  assert.ok(!sql.includes("idempotency_records"));
  if(sql.includes("SELECT eogp.read_event_disruption_completion")){reads++;assert.deepEqual(values,[org,actor,event,receipt,50]);if(revoked)throw Object.assign(new Error("PRIVATE-COMPLETION-CONTEXT"),{code:"42501"});return{rows:[{result:{completion:null,decisions:[],nextOffset:null}}]};}return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 try{
  const response=await app.inject({method:"GET",url:path+"?offset=50"});assert.equal(response.statusCode,200,response.body);assert.equal(response.json().data.completion,null);assert.match(response.headers["cache-control"]??"",/no-store/);
  assert.equal((await app.inject({method:"GET",url:path+"?offset=100001"})).statusCode,400);assert.equal(reads,1);revoked=true;
  const denied=await app.inject({method:"GET",url:path+"?offset=50"});assert.equal(denied.statusCode,403,denied.body);assert.ok(!denied.body.includes("PRIVATE-COMPLETION-CONTEXT"));
 }finally{await app.close();}
});
