import assert from "node:assert/strict";
import test from "node:test";
import type { Pool } from "pg";
import { buildApi } from "../src/server.js";
const org="22222222-2222-4222-8222-222222222222",actor="bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb",member="11000000-0000-4000-8000-000000000001",session="11000000-0000-4000-8000-000000000002",role="11000000-0000-4000-8000-000000000003";
const body={action:"create",choices:{name:"Synthetic event team",description:null,permissionCodes:["event.manage"],reviewed:true,resolution:"create_ordinary_operational_role"}};
test("operational roles bind exact typed choices, current session, scoped reads, commit and cached retry",async()=>{
 let connections=0,writes=0,checks=0,denied=false,failure="";
 const receipt={recordedAction:"create",roleId:role};
 const stored=new Map<string,{request_sha256:unknown;response_status:number|null;response_body:unknown}>();
 const client={async query(sql:string,values:readonly unknown[]=[]){
  if(sql.includes("read_operational_role_context")){assert.deepEqual(values,[org,actor,session,member,0,0]);return{rows:[{result:{available:true,roles:[]}}]};}
  if(sql.includes("review_operational_role_assignment")){assert.deepEqual(values,[org,actor,session,member,role,null]);return{rows:[{result:{reviewFingerprint:"a".repeat(64)}}]};}
  if(sql.startsWith("SELECT request_sha256")){const row=stored.get(String(values[3]));return{rows:row?[row]:[]};}
  if(sql.startsWith("INSERT INTO eogp.idempotency_records")){stored.set(String(values[3]),{request_sha256:values[4],response_status:null,response_body:null});return{rows:[{id:role}]};}
  if(sql.startsWith("UPDATE eogp.idempotency_records")){const row=stored.get(String(values[3]))!;row.response_status=Number(values[5]);row.response_body=JSON.parse(String(values[6]));return{rows:[]};}
  if(sql.includes("write_operational_role")||sql.includes("read_operational_role_receipt")){
   assert.deepEqual(values,[org,actor,session,"operational-request-0001","create",JSON.stringify(body.choices)]);
   if(sql.includes("write_operational_role")){writes++;if(failure)throw Object.assign(new Error("PRIVATE failure"),{code:failure});}
   else{checks++;if(denied)throw Object.assign(new Error("PRIVATE denial"),{code:"42501"});}
   return{rows:[{result:receipt}]};
  }
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>{connections++;return client;}} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org,sessionId:session}),verifyMutationOrigin:async()=>true});
 try{
  const path=`/organizations/${org}/operational-roles`;
  const read=await app.inject({method:"GET",url:path+`?membershipId=${member}`});assert.equal(read.statusCode,200,read.body);assert.match(read.headers["cache-control"]??"",/no-store/);
  const review=await app.inject({method:"POST",url:path+"/assignment-review",payload:{membershipId:member,roleId:role,expiresAt:null}});assert.equal(review.statusCode,200,review.body);
  const post={method:"POST" as const,url:path+"/commands",headers:{"idempotency-key":"operational-request-0001"},payload:body};
  for(const payload of [{...body,sessionId:session},{...body,action:"unknown"},{...body,choices:{...body.choices,reviewed:"true"}},{...body,choices:{...body.choices,reviewed:false}},{...body,choices:{...body.choices,permissionCodes:[3]}},{...body,choices:{...body.choices,name:3}},{...body,choices:{...body.choices,extra:true}}])assert.equal((await app.inject({...post,payload})).statusCode,400);
  assert.equal(writes,0);
  const first=await app.inject(post);assert.equal(first.statusCode,201,first.body);assert.deepEqual(first.json().data,receipt);assert.equal(writes,1);assert.equal(checks,1);
  const retry=await app.inject(post);assert.equal(retry.statusCode,201,retry.body);assert.deepEqual(retry.json(),first.json());assert.equal(writes,1);assert.equal(checks,2);
  const changed=await app.inject({...post,payload:{...body,choices:{...body.choices,name:"Other"}}});assert.equal(changed.statusCode,409);assert.equal(writes,1);
  const before=connections;assert.equal((await app.inject({...post,url:`/organizations/${role}/operational-roles/commands`})).statusCode,403);assert.equal(connections,before);
  denied=true;const forbidden=await app.inject(post);assert.equal(forbidden.statusCode,403,forbidden.body);assert.ok(!forbidden.body.includes("PRIVATE"));assert.equal(writes,1);
  denied=false;
  for(const [code,problem] of [["P2531","OPERATIONAL_ROLE_REVIEW_CHANGED"],["P2532","OPERATIONAL_ROLE_REQUEST_REUSED"],["P2533","OPERATIONAL_ROLE_EXPIRY_CEILING"],["P2534","OPERATIONAL_ROLE_DEFINITION_CHANGED"],["P2535","OPERATIONAL_ROLE_STATE_CHANGED"]] as const){
   stored.clear();failure=code;const response=await app.inject(post);assert.equal(response.statusCode,409,response.body);assert.equal(response.json().code,problem);assert.ok(!response.body.includes("PRIVATE"));
  }
 }finally{await app.close();}
});
test("operational role routes reject missing actual staff session before database access",async()=>{
 let connections=0;
 const app=buildApi({pool:{connect:async()=>{connections++;throw Error("should not connect");}} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 try{
  for(const request of [{method:"GET" as const,url:`/organizations/${org}/operational-roles`},{method:"POST" as const,url:`/organizations/${org}/operational-roles/assignment-review`,payload:{membershipId:member,roleId:role,expiresAt:null}},{method:"POST" as const,url:`/organizations/${org}/operational-roles/commands`,headers:{"idempotency-key":"operational-request-0001"},payload:body}])assert.equal((await app.inject(request)).statusCode,401);
  assert.equal(connections,0);
 }finally{await app.close();}
});
