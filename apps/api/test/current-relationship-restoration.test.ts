import assert from "node:assert/strict";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";
const org="10000000-0000-0000-0000-00000000000a",actor="30000000-0000-0000-0000-00000000000a",user="20000000-0000-0000-0000-00000000000a";
const merge="71000000-0000-4000-8000-000000000001",review="71000000-0000-4000-8000-000000000002",session="71000000-0000-4000-8000-000000000003",label="71000000-0000-4000-8000-000000000004";
const path=`/organizations/${org}/persons/merges/${merge}/restore-current-relationships`;
const body={reviewId:review,returnContactIds:[],returnReferenceIds:[],keepRemovedReferences:false,returnLabelIds:[label],keepRemovedLabels:true,returnRelationshipIds:[merge],preserveEndedOrMissingRelationships:true};
for(const mode of ["normal","cached-denied","final-denied","missing-session"] as const){
 test(`current-relationship restoration ${mode} uses the trusted session and current authority`,async()=>{
  let denied=false,effect=0,authCalls=0,stored:{request_sha256:unknown;response_status:unknown;response_body:unknown}|null=null;
  const client={async query(sql:string,values:readonly unknown[]=[]){
   if(sql.includes("assert_current_label_restoration_authority")){authCalls++;assert.deepEqual(values,[org,actor,merge,session]);if(denied)throw Object.assign(new Error("current authority changed"),{code:"42501"});}
   if(sql.startsWith("SELECT request_sha256"))return{rows:stored?[stored]:[]};
   if(sql.startsWith("INSERT INTO eogp.idempotency_records")){stored={request_sha256:values[4],response_status:null,response_body:null};return{rows:[{id:merge}]};}
   if(sql.startsWith("UPDATE eogp.idempotency_records"))stored={request_sha256:values[4],response_status:values[5],response_body:values[6]};
   if(sql.includes("SELECT eogp.restore_current_registry_relationships(")){effect++;assert.deepEqual(values,[org,actor,merge,session,review,[],[],false,[label],true,[merge],true,"synthetic-current-relationship-key"]);if(mode==="final-denied")denied=true;return{rows:[{result:{mergeId:merge,labelRestoration:{returnedLabelIds:[label],keptLabelIds:[],removedLabelIds:[]}}}]};}
   return{rows:[]};
  },release(){}};
  const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:user,...(mode!=="missing-session"?{sessionId:session}:{})}),verifyMutationOrigin:async()=>true});
  try{
   const inject=()=>app.inject({method:"POST",url:path,headers:{"idempotency-key":"synthetic-current-relationship-key"},payload:body});
   const first=await inject();assert.equal(first.statusCode,mode==="missing-session"?401:mode==="final-denied"?403:200,first.body);
   if(mode==="cached-denied"){denied=true;const second=await inject();assert.equal(second.statusCode,403);assert.equal(effect,1);}
   if(mode==="missing-session")assert.equal(effect,0);else assert.ok(authCalls>=1);
  }finally{await app.close();}
 });
}
test("current-relationship requests reject coerced acknowledgement and caller session fields",async()=>{
 const app=buildApi({pool:{connect:async()=>{throw Error("invalid request reached database");}} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:user,sessionId:session}),verifyMutationOrigin:async()=>true});
 try{for(const invalid of [{...body,keepRemovedLabels:"true"},{...body,sessionId:session},{...body,returnLabelIds:[1]},{...body,preserveEndedOrMissingRelationships:"true"},{...body,returnRelationshipIds:[merge,merge]},{...body,returnRelationshipIds:[1]}]){
  const r=await app.inject({method:"POST",url:path,headers:{"idempotency-key":"synthetic-current-relationship-key"},payload:invalid});assert.equal(r.statusCode,400,r.body);
 }}finally{await app.close();}
});
