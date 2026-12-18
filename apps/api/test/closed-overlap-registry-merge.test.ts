import assert from "node:assert/strict";
import test from "node:test";
import type { Pool } from "pg";
import { buildApi } from "../src/server.js";

const org="10000000-0000-0000-0000-00000000000a",actor="30000000-0000-0000-0000-00000000000a",user="20000000-0000-0000-0000-00000000000a";
const source="75000000-0000-4000-8000-000000000001",destination="75000000-0000-4000-8000-000000000002";
const review="75000000-0000-4000-8000-000000000003",session="75000000-0000-4000-8000-000000000004",merge="75000000-0000-4000-8000-000000000005";
const principal={organizationId:org,membershipId:actor,userId:user,sessionId:session};
const choice={destinationPersonId:destination,sourceRevision:1,destinationRevision:1,reviewId:review,reason:"duplicate_profile",closedOverlapResolution:"preserve_both_closed_event_records",ongoingResolution:"preserve_ongoing_event_records",
  contactResolution:"retain_matching_contacts",referenceResolution:"move_to_destination",labelResolution:"move_to_destination",relationshipResolution:"move_to_destination"};
const args=[org,actor,session,source,destination,1,1,"duplicate_profile",review,"retain_matching_contacts","move_to_destination","move_to_destination","move_to_destination","preserve_both_closed_event_records","preserve_ongoing_event_records"];

for(const denied of [false,true])test(`closed-overlap Registry preview uses actual session and private response (${denied?"denied":"current"})`,async()=>{
 let calls=0;
 const data={reviewId:review,closedOverlapReview:true,closedOverlapEventCount:1,closedOverlapEvents:[],ongoingEventCount:1,ongoingEvents:[]};
 const client={async query(sql:string,values:unknown[]=[]){
  if(sql.includes("preview_closed_overlap_registry_merge(")){
   calls+=1;assert.deepEqual(values,[org,actor,session,source,destination]);
   if(denied)throw Object.assign(new Error("current event authority required"),{code:"42501"});
   return {rows:[{result:data}]};
  }return {rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>principal,verifyMutationOrigin:async()=>true});
 try{
  const r=await app.inject({method:"POST",url:`/persons/${source}/closed-overlap-merge-preview`,payload:{destinationPersonId:destination}});
  assert.equal(r.statusCode,denied?403:200,r.body);assert.equal(r.headers["cache-control"],"no-store, private");assert.equal(calls,1);
  if(denied)assert.equal(r.json().data,undefined);else assert.deepEqual(r.json().data,data);
 }finally{await app.close();}
});

test("closed-overlap Registry commit uses retained-only replay, current session and final deferred-write authorization",async()=>{
 let stored:{request_sha256:unknown;response_status:unknown;response_body:unknown}|null=null;
 let writes=0,recoveries=0,denied=false;const sqlCalls:string[]=[];
 const receipt={mergeId:merge,sourcePersonId:source,destinationPersonId:destination,sourceRevision:2,status:"merged",closedOverlapRecordsPreserved:true,closedOverlapEventCount:1,ongoingReferencesPreserved:true};
 const client={async query(sql:string,values:unknown[]=[]){
  sqlCalls.push(sql);
  if(sql.startsWith("SELECT request_sha256"))return{rows:stored?[stored]:[]};
  if(sql.startsWith("INSERT INTO eogp.idempotency_records")){stored={request_sha256:values[4],response_status:null,response_body:null};return{rows:[{id:merge}]};}
  if(sql.startsWith("UPDATE eogp.idempotency_records"))stored={request_sha256:values[4],response_status:values[5],response_body:values[6]};
  if(sql.includes("commit_closed_overlap_registry_merge(")){writes+=1;assert.deepEqual(values,args);return{rows:[{result:receipt}]};}
  if(sql.includes("recover_closed_overlap_registry_merge(")){
   recoveries+=1;assert.deepEqual(values,args);
   if(denied)throw Object.assign(new Error("session or event grant expired"),{code:"42501"});
   return{rows:[{result:receipt}]};
  }
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>principal,verifyMutationOrigin:async()=>true});
 const request={method:"POST" as const,url:`/persons/${source}/closed-overlap-merge`,headers:{"idempotency-key":"ongoing-exact-choices"},payload:choice};
 try{
  const first=await app.inject(request);assert.equal(first.statusCode,201,first.body);assert.deepEqual(first.json().data,receipt);
  assert.equal(first.headers["cache-control"],"no-store, private");
  const update=sqlCalls.findIndex(sql=>sql.startsWith("UPDATE eogp.idempotency_records"));
  const constraints=sqlCalls.indexOf("SET CONSTRAINTS ALL IMMEDIATE");
  const recovered=sqlCalls.findIndex(sql=>sql.includes("recover_closed_overlap_registry_merge("));
  assert.ok(update>=0&&constraints>update&&recovered>constraints,"final authorization must follow the cached-response write and deferred checks");
  const again=await app.inject(request);assert.equal(again.statusCode,201,again.body);assert.deepEqual(again.json(),first.json());
  denied=true;const blocked=await app.inject(request);assert.equal(blocked.statusCode,403,blocked.body);
  assert.equal(blocked.headers["cache-control"],"no-store, private");assert.equal(blocked.json().data,undefined);
  assert.equal(writes,1,"a cached recovery must never invoke a new merge");assert.equal(recoveries,3);
 }finally{await app.close();}
});

test("closed-overlap Registry requests reject implicit acknowledgement, caller sessions and extra scope before database access",async()=>{
 const app=buildApi({pool:{connect:async()=>{throw Error("invalid request reached database");}} as unknown as Pool,authenticateStaff:async()=>principal,verifyMutationOrigin:async()=>true});
 try{
  for(const payload of [{...choice,closedOverlapResolution:undefined},{...choice,ongoingResolution:"auto_merge"},{...choice,sessionId:session}]){
   const r=await app.inject({method:"POST",url:`/persons/${source}/closed-overlap-merge`,headers:{"idempotency-key":"ongoing-invalid"},payload});assert.equal(r.statusCode,400,r.body);
  }
  for(const suffix of [`?sessionId=${session}`,"?scope=platform"]){
   const r=await app.inject({method:"POST",url:`/persons/${source}/closed-overlap-merge-preview${suffix}`,payload:{destinationPersonId:destination}});assert.equal(r.statusCode,400,r.body);
  }
  const legacy=await app.inject({method:"POST",url:`/persons/${source}/merge`,headers:{"idempotency-key":"ongoing-on-legacy"},payload:choice});assert.equal(legacy.statusCode,400,legacy.body);
 }finally{await app.close();}
});

test("closed-overlap Registry routes refuse a principal without an actual session",async()=>{
 let connections=0;
 const app=buildApi({pool:{connect:async()=>{connections+=1;throw Error("missing session reached database");}} as unknown as Pool,
  authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:user}),verifyMutationOrigin:async()=>true});
 try{
  for(const [suffix,payload] of [["closed-overlap-merge-preview",{destinationPersonId:destination}],["closed-overlap-merge",choice]] as const){
   const r=await app.inject({method:"POST",url:`/persons/${source}/${suffix}`,headers:{"idempotency-key":"ongoing-no-session"},payload});assert.equal(r.statusCode,401,r.body);assert.equal(r.headers["cache-control"],"no-store, private");
  }assert.equal(connections,0);
 }finally{await app.close();}
});


test("closed-only overlap preserves the separate optional ongoing acknowledgement",async()=>{
 const calls:unknown[][]=[];const receipt={mergeId:merge,closedOverlapRecordsPreserved:true,closedOverlapEventCount:1};
 const client={async query(sql:string,values:unknown[]=[]){
  if(sql.includes("commit_closed_overlap_registry_merge(")||sql.includes("recover_closed_overlap_registry_merge(")){calls.push(values);return{rows:[{result:receipt}]};}
  if(sql.startsWith("INSERT INTO eogp.idempotency_records"))return{rows:[{id:merge}]};
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>principal,verifyMutationOrigin:async()=>true});
 try{const {ongoingResolution:unused,...closedOnly}=choice;const r=await app.inject({method:"POST",url:`/persons/${source}/closed-overlap-merge`,headers:{"idempotency-key":"closed-only-ack"},payload:closedOnly});assert.equal(r.statusCode,201,r.body);assert.equal(calls.length,2);for(const values of calls)assert.deepEqual(values,[...args.slice(0,-1),null]);}finally{await app.close();}
});

for(const finalDenied of [false,true])test(`new-mode restoration binds the trusted session at work/recovery/final cache boundary (${finalDenied?'final denial':'exact replay'})`,async()=>{
 let stored:{request_sha256:unknown;response_status:unknown;response_body:unknown}|null=null,writes=0,denied=false;const queries:string[]=[];const guards:unknown[][]=[];
 const result={mergeId:merge,sourcePersonId:source,destinationPersonId:destination,status:'restored'};
 const client={async query(sql:string,values:unknown[]=[]){
  queries.push(sql);
  if(sql.startsWith('SELECT request_sha256'))return{rows:stored?[stored]:[]};
  if(sql.startsWith('INSERT INTO eogp.idempotency_records')){stored={request_sha256:values[4],response_status:null,response_body:null};return{rows:[{id:merge}]};}
  if(sql.startsWith('UPDATE eogp.idempotency_records')){stored={request_sha256:values[4],response_status:values[5],response_body:values[6]};if(finalDenied)denied=true;}
  if(sql.includes('assert_closed_overlap_restore_authority(')){
   guards.push(values);assert.deepEqual(values,[org,actor,session,merge]);if(denied)throw Object.assign(Error('PRIVATE expired new-mode session'),{code:'42501'});
  }
  if(sql.includes('SELECT eogp.restore_guest_registry_merge(')){writes++;return{rows:[{result}]};}
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>principal,verifyMutationOrigin:async()=>true});
 const request={method:'POST' as const,url:`/organizations/${org}/persons/merges/${merge}/restore`,headers:{'idempotency-key':'closed-restore-key'},payload:{sessionId:'caller-must-not-select-session'}};
 try{
  const response=await app.inject(request);assert.equal(response.statusCode,finalDenied?403:200,response.body);assert.equal(writes,1);
  assert.equal(guards.length,2);const cache=queries.findIndex(sql=>sql.startsWith('UPDATE eogp.idempotency_records'));assert.ok(queries.indexOf('SET CONSTRAINTS ALL IMMEDIATE')>cache);
  if(finalDenied){assert.equal(queries.at(-1),'ROLLBACK');assert.ok(!queries.includes('COMMIT'));assert.ok(!response.body.includes('PRIVATE'));}
  else{assert.deepEqual(response.json().data,result);assert.equal((await app.inject(request)).statusCode,200);assert.equal(writes,1);denied=true;const blocked=await app.inject(request);assert.equal(blocked.statusCode,403);assert.equal(writes,1);}
 }finally{await app.close();}
});

test('restoration preview passes the actual session through the conditional current-session SQL envelope',async()=>{
 const client={async query(sql:string,values:unknown[]=[]){if(sql.includes('preview_registry_restoration_current_session(')){assert.deepEqual(values,[org,actor,merge,session]);return{rows:[{result:{reviewId:review,contacts:[],references:[]}}]};}return{rows:[]};},release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>principal,verifyMutationOrigin:async()=>true});
 try{const response=await app.inject({method:'POST',url:`/organizations/${org}/persons/merges/${merge}/restore-preview`,payload:{sessionId:'ignored-caller-session'}});assert.equal(response.statusCode,200,response.body);assert.equal(response.json().data.reviewId,review);}finally{await app.close();}
});
