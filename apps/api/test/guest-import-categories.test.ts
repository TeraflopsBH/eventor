import assert from "node:assert/strict";
import test from "node:test";
import type { Pool } from "pg";
import { buildApi } from "../src/server.js";
const org="22222222-2222-4222-8222-222222222222",actor="bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb",event="11000000-0000-4000-8000-000000000001",session="11000000-0000-4000-8000-000000000002",batch="11000000-0000-4000-8000-000000000003";
const body={csv:"Given,Surname,Class\nSynthetic,Category,VIP",mapping:{firstName:1,lastName:2,categoryCode:3}};
test("category import routes bind actual session, exact typed mapping and current cached/final authority",async()=>{
 let writes=0,guards=0,denied=false;
 const stored=new Map<string,{request_sha256:unknown;response_status:number|null;response_body:unknown}>();
 const client={async query(sql:string,values:readonly unknown[]=[]){
  if(sql.includes("assert_guest_import_category_session")){guards++;assert.deepEqual(values,[org,event,actor,session]);if(denied)throw Object.assign(new Error("PRIVATE denial"),{code:"42501"});}
  if(sql.startsWith("SELECT request_sha256")){const row=stored.get(String(values[3]));return{rows:row?[row]:[]};}
  if(sql.startsWith("INSERT INTO eogp.idempotency_records")){stored.set(String(values[3]),{request_sha256:values[4],response_status:null,response_body:null});return{rows:[{id:batch}]};}
  if(sql.startsWith("UPDATE eogp.idempotency_records")){const row=stored.get(String(values[3]))!;row.response_status=Number(values[5]);row.response_body=JSON.parse(String(values[6]));return{rows:[]};}
  if(sql.includes("prepare_category_guest_import_preview")){
   writes++;assert.deepEqual(values.slice(0,3),[org,event,actor]);assert.equal(values[10],session);assert.deepEqual(JSON.parse(String(values[5])),body.mapping);
   const rows=JSON.parse(String(values[4]));assert.equal(rows[0].categoryCode,"VIP");assert.equal(rows[0].firstName,"Synthetic");assert.ok(rows[0].namesCiphertext);return{rows:[{result:{batchId:batch,rowCount:1}}]};
  }
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,privateFieldEncryptionKey:Buffer.alloc(32,7),contactEncryptionKey:Buffer.alloc(32,8),authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org,sessionId:session}),verifyMutationOrigin:async()=>true});
 try{
  const post={method:"POST" as const,url:`/events/${event}/guest-imports`,headers:{"idempotency-key":"category-request-0001"},payload:body};
  for(const payload of [{...body,mapping:{...body.mapping,categoryCode:"3"}},{...body,mapping:{...body.mapping,extra:4}},{...body,sessionId:session},{...body,referenceMatch:{source:"REF",column:"4"}}])assert.equal((await app.inject({...post,payload})).statusCode,400);
  assert.equal(writes,0);const first=await app.inject(post);assert.equal(first.statusCode,201,first.body);assert.equal(writes,1);assert.ok(guards>=2);
  const retry=await app.inject(post);assert.equal(retry.statusCode,201,retry.body);assert.deepEqual(retry.json(),first.json());assert.equal(writes,1);
  denied=true;const forbidden=await app.inject(post);assert.equal(forbidden.statusCode,403,forbidden.body);assert.ok(!forbidden.body.includes("PRIVATE"));assert.equal(writes,1);
 }finally{await app.close();}
});
test("category mapping requires an actual session before connecting",async()=>{
 let connected=false;const app=buildApi({pool:{connect:async()=>{connected=true;throw Error("should not connect");}} as unknown as Pool,privateFieldEncryptionKey:Buffer.alloc(32,7),contactEncryptionKey:Buffer.alloc(32,8),authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 try{const response=await app.inject({method:"POST",url:`/events/${event}/guest-imports`,headers:{"idempotency-key":"category-request-0001"},payload:body});assert.equal(response.statusCode,401,response.body);assert.equal(connected,false);}finally{await app.close();}
});
