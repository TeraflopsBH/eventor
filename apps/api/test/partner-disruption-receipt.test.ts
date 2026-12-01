import assert from "node:assert/strict";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";
const org="10000000-0000-0000-0000-00000000000b",actor="30000000-0000-0000-0000-00000000000b",event="79c00000-0000-4000-8000-00000000000a",publication="79c00000-0000-4000-8000-00000000000b",receipt="79c00000-0000-4000-8000-00000000000c";
test("partner receipt canonical cache rechecks event, association and notice grant authority",async()=>{
 let stored:{request_sha256:unknown;response_status:unknown;response_body:unknown}|null=null,calls=0,denied=false,checks=0;
 const scope=[org,event,actor,publication];
 const client={async query(sql:string,values:readonly unknown[]=[]){
  if(sql.startsWith("SELECT request_sha256"))return{rows:stored?[stored]:[]};
  if(sql.startsWith("INSERT INTO eogp.idempotency_records")){stored={request_sha256:values[4],response_status:null,response_body:null};return{rows:[{id:receipt}]};}
  if(sql.startsWith("UPDATE eogp.idempotency_records"))stored={request_sha256:values[4],response_status:values[5],response_body:values[6]};
  if(sql.includes("SELECT eogp.assert_partner_disruption_receipt")){checks++;assert.deepEqual(values,scope);if(denied)throw Object.assign(new Error("PRIVATE-SOURCE-CANARY"),{code:"42501"});}
  if(sql.includes("SELECT eogp.receive_partner_disruption")){calls++;assert.deepEqual(values,scope);return{rows:[{result:{noticeId:receipt,status:"received"}}]};}
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 const request={method:"POST" as const,url:`/events/${event.toUpperCase()}/partner-disruption-receipts`,headers:{"idempotency-key":"synthetic-partner-receipt"},payload:{publicationId:publication.toUpperCase()}};
 try{
  const first=await app.inject(request);assert.equal(first.statusCode,201,first.body);assert.match(first.headers["cache-control"]??"",/no-store/);
  const replay=await app.inject({...request,url:request.url.toLowerCase(),payload:{publicationId:publication}});assert.equal(replay.statusCode,201,replay.body);assert.equal(replay.json().data.noticeId,receipt);assert.equal(calls,1);assert.ok(checks>0);
  denied=true;const blocked=await app.inject(request);assert.equal(blocked.statusCode,403,blocked.body);assert.ok(!blocked.body.includes("PRIVATE-SOURCE-CANARY"));assert.equal(calls,1);
  assert.equal((await app.inject({...request,payload:{publicationId:"invalid"}})).statusCode,400);
  assert.equal((await app.inject({...request,payload:{}})).statusCode,400);
 }finally{await app.close();}
});
test("partner publication selection bounds and forwards the selected event only",async()=>{
 let reads=0;const client={async query(sql:string,values:readonly unknown[]=[]){
  if(sql.includes("SELECT eogp.list_event_partner_disruption_publications")){reads++;assert.deepEqual(values,[org,actor,event,50]);return{rows:[{result:{options:[{publicationId:publication,providerName:null}],nextOffset:null}}]};}return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 try{
  const result=await app.inject({method:"GET",url:`/events/${event}/partner-disruption-publications?offset=50`});assert.equal(result.statusCode,200,result.body);assert.match(result.headers["cache-control"]??"",/no-store/);assert.equal(result.json().data.options[0].publicationId,publication);
  assert.equal((await app.inject({method:"GET",url:`/events/${event}/partner-disruption-publications?offset=100001`})).statusCode,400);assert.equal(reads,1);
 }finally{await app.close();}
});
