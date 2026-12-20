import assert from "node:assert/strict";
import test from "node:test";
import type { Pool } from "pg";
import { buildApi } from "../src/server.js";

const org="10000000-0000-0000-0000-00000000000a",actor="30000000-0000-0000-0000-00000000000a",user="20000000-0000-0000-0000-00000000000a";
const source="75000000-0000-4000-8000-000000000001",destination="75000000-0000-4000-8000-000000000002";
const review="75000000-0000-4000-8000-000000000003",session="75000000-0000-4000-8000-000000000004",merge="75000000-0000-4000-8000-000000000005";
const principal={organizationId:org,membershipId:actor,userId:user,sessionId:session};
const operationalChoices=[{eventId:"75000000-0000-4000-8000-000000000006",participationId:"75000000-0000-4000-8000-000000000007"}];
const choice={operationalChoices,operationalResolution:"preserve_reviewed_operational_record",destinationPersonId:destination,sourceRevision:1,destinationRevision:1,reviewId:review,reason:"duplicate_profile",closedOverlapResolution:"preserve_both_closed_event_records",ongoingResolution:"preserve_ongoing_event_records",
  contactResolution:"retain_matching_contacts",referenceResolution:"move_to_destination",labelResolution:"move_to_destination",relationshipResolution:"move_to_destination"};
const args=[org,actor,session,source,destination,1,1,"duplicate_profile",review,"retain_matching_contacts","move_to_destination","move_to_destination","move_to_destination",JSON.stringify(operationalChoices),"preserve_reviewed_operational_record","preserve_both_closed_event_records","preserve_ongoing_event_records"];

for(const denied of [false,true])test(`operational-overlap Registry preview uses actual session and private response (${denied?"denied":"current"})`,async()=>{
 let calls=0;
 const data={reviewId:review,operationalOverlapReview:true,operationalOverlapEventCount:1,operationalOverlapEvents:[],ongoingEventCount:1,ongoingEvents:[]};
 const client={async query(sql:string,values:unknown[]=[]){
  if(sql.includes("preview_operational_overlap_registry_merge(")){
   calls+=1;assert.deepEqual(values,[org,actor,session,source,destination,JSON.stringify(operationalChoices)]);
   if(denied)throw Object.assign(new Error("current event authority required"),{code:"42501"});
   return {rows:[{result:data}]};
  }return {rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>principal,verifyMutationOrigin:async()=>true});
 try{
  const r=await app.inject({method:"POST",url:`/persons/${source}/operational-overlap-merge-preview`,payload:{destinationPersonId:destination,operationalChoices}});
  assert.equal(r.statusCode,denied?403:200,r.body);assert.equal(r.headers["cache-control"],"no-store, private");assert.equal(calls,1);
  if(denied)assert.equal(r.json().data,undefined);else assert.deepEqual(r.json().data,data);
 }finally{await app.close();}
});

test("operational-overlap Registry commit uses retained-only replay, current session and final deferred-write authorization",async()=>{
 let stored:{request_sha256:unknown;response_status:unknown;response_body:unknown}|null=null;
 let writes=0,recoveries=0,denied=false;const sqlCalls:string[]=[];
 const receipt={mergeId:merge,sourcePersonId:source,destinationPersonId:destination,sourceRevision:2,status:"merged",operationalRecordsPreserved:true,operationalOverlapEventCount:1,ongoingReferencesPreserved:true};
 const client={async query(sql:string,values:unknown[]=[]){
  sqlCalls.push(sql);
  if(sql.startsWith("SELECT request_sha256"))return{rows:stored?[stored]:[]};
  if(sql.startsWith("INSERT INTO eogp.idempotency_records")){stored={request_sha256:values[4],response_status:null,response_body:null};return{rows:[{id:merge}]};}
  if(sql.startsWith("UPDATE eogp.idempotency_records"))stored={request_sha256:values[4],response_status:values[5],response_body:values[6]};
  if(sql.includes("commit_operational_overlap_registry_merge(")){writes+=1;assert.deepEqual(values,args);return{rows:[{result:receipt}]};}
  if(sql.includes("recover_operational_overlap_registry_merge(")){
   recoveries+=1;assert.deepEqual(values,args);
   if(denied)throw Object.assign(new Error("session or event grant expired"),{code:"42501"});
   return{rows:[{result:receipt}]};
  }
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>principal,verifyMutationOrigin:async()=>true});
 const request={method:"POST" as const,url:`/persons/${source}/operational-overlap-merge`,headers:{"idempotency-key":"ongoing-exact-choices"},payload:choice};
 try{
  const first=await app.inject(request);assert.equal(first.statusCode,201,first.body);assert.deepEqual(first.json().data,receipt);
  assert.equal(first.headers["cache-control"],"no-store, private");
  const update=sqlCalls.findIndex(sql=>sql.startsWith("UPDATE eogp.idempotency_records"));
  const constraints=sqlCalls.indexOf("SET CONSTRAINTS ALL IMMEDIATE");
  const recovered=sqlCalls.findIndex(sql=>sql.includes("recover_operational_overlap_registry_merge("));
  assert.ok(update>=0&&constraints>update&&recovered>constraints,"final authorization must follow the cached-response write and deferred checks");
  const again=await app.inject(request);assert.equal(again.statusCode,201,again.body);assert.deepEqual(again.json(),first.json());
  denied=true;const blocked=await app.inject(request);assert.equal(blocked.statusCode,403,blocked.body);
  assert.equal(blocked.headers["cache-control"],"no-store, private");assert.equal(blocked.json().data,undefined);
  assert.equal(writes,1,"a cached recovery must never invoke a new merge");assert.equal(recoveries,3);
 }finally{await app.close();}
});

test("operational-overlap Registry requests reject implicit acknowledgement, caller sessions and extra scope before database access",async()=>{
 const app=buildApi({pool:{connect:async()=>{throw Error("invalid request reached database");}} as unknown as Pool,authenticateStaff:async()=>principal,verifyMutationOrigin:async()=>true});
 try{
  for(const payload of [{...choice,operationalResolution:undefined},{...choice,ongoingResolution:"auto_merge"},{...choice,sessionId:session},{...choice,operationalChoices:[{...operationalChoices[0],sessionId:session}]}]){
   const r=await app.inject({method:"POST",url:`/persons/${source}/operational-overlap-merge`,headers:{"idempotency-key":"ongoing-invalid"},payload});assert.equal(r.statusCode,400,r.body);
  }
  for(const suffix of [`?sessionId=${session}`,"?scope=platform"]){
   const r=await app.inject({method:"POST",url:`/persons/${source}/operational-overlap-merge-preview${suffix}`,payload:{destinationPersonId:destination,operationalChoices}});assert.equal(r.statusCode,400,r.body);
  }
  const legacy=await app.inject({method:"POST",url:`/persons/${source}/merge`,headers:{"idempotency-key":"ongoing-on-legacy"},payload:choice});assert.equal(legacy.statusCode,400,legacy.body);
 }finally{await app.close();}
});

test("operational-overlap Registry routes refuse a principal without an actual session",async()=>{
 let connections=0;
 const app=buildApi({pool:{connect:async()=>{connections+=1;throw Error("missing session reached database");}} as unknown as Pool,
  authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:user}),verifyMutationOrigin:async()=>true});
 try{
  for(const [suffix,payload] of [["operational-overlap-merge-preview",{destinationPersonId:destination,operationalChoices}],["operational-overlap-merge",choice]] as const){
   const r=await app.inject({method:"POST",url:`/persons/${source}/${suffix}`,headers:{"idempotency-key":"ongoing-no-session"},payload});assert.equal(r.statusCode,401,r.body);assert.equal(r.headers["cache-control"],"no-store, private");
  }assert.equal(connections,0);
 }finally{await app.close();}
});
