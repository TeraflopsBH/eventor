import assert from "node:assert/strict";
import {createDecipheriv,createHmac} from "node:crypto";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";

const org="10000000-0000-0000-0000-00000000000a",actor="30000000-0000-0000-0000-00000000000a";
const event="79c00000-0000-4000-8000-00000000000a",requestId="79c00000-0000-4000-8000-00000000000b";
const key=Buffer.alloc(32,17),privateReason="Synthetic private withdrawal explanation";
const base=`/events/${event}/change-requests/${requestId}`;

for(const execute of [false,true])test(`reviewed event ${execute?"execution":"withdrawal"} binds scope, encrypts reasons and reauthorizes cached replies`,async()=>{
 let stored:{request_sha256:unknown;response_status:unknown;response_body:unknown}|null=null;
 let calls=0,revoked=false,cipher:Buffer|undefined;
 const client={async query(sql:string,values:readonly unknown[]=[]){
  if(sql.startsWith("SELECT request_sha256"))return{rows:stored?[stored]:[]};
  if(sql.startsWith("INSERT INTO eogp.idempotency_records")){stored={request_sha256:values[4],response_status:null,response_body:null};return{rows:[{id:requestId}]};}
  if(sql.startsWith("UPDATE eogp.idempotency_records")){stored={request_sha256:values[4],response_status:values[5],response_body:values[6]};assert.ok(!String(values[6]).includes(privateReason));}
  if(sql.includes("SELECT eogp.assert_event_change_")){
   assert.deepEqual(values,[org,event,actor,requestId,"cancel"]);
   assert.ok(sql.includes(execute?"execution_review_permission":"private_permission"));
   if(revoked)throw Object.assign(new Error("PRIVATE-AUTHORITY-CANARY"),{code:"42501"});
  }
  if(sql.includes(execute?"SELECT eogp.execute_reviewed_event_change":"SELECT eogp.withdraw_event_change_request")){
   calls++;assert.deepEqual(values.slice(0,5),[org,event,actor,requestId,"cancel"]);
   if(execute)assert.deepEqual(values.slice(5),[2,"a".repeat(64),false]);
   else{
    assert.equal(values[5],"approved");assert.ok(Buffer.isBuffer(values[6]));cipher=values[6] as Buffer;
    assert.equal(cipher.subarray(0,3).toString(),"EV1");
    const decipher=createDecipheriv("aes-256-gcm",createHmac("sha256",key).update("eventor:private-reason-encryption:v1").digest(),cipher.subarray(3,15));
    decipher.setAuthTag(cipher.subarray(15,31));assert.equal(Buffer.concat([decipher.update(cipher.subarray(31)),decipher.final()]).toString(),privateReason);
   }
   return{rows:[{result:execute?{status:"cancelled",notificationState:"not_requested"}:{status:"withdrawn",changeRequestId:requestId}}]};
  }
  if(sql.includes("SELECT eogp.read_event_change_")){
   assert.deepEqual(values,[org,actor,event,requestId,"cancel"]);
   if(revoked)throw Object.assign(new Error("PRIVATE-AUTHORITY-CANARY"),{code:"42501"});
   return{rows:[{result:{changeRequestId:requestId,withdrawalId:requestId,previousStatus:"approved",withdrawnAt:"2026-12-02T10:00:00Z",recordedByDisplayName:"Synthetic approver",reasonCiphertextHex:cipher?.toString("hex"),internalReasonCiphertextHex:cipher?.toString("hex"),unexpectedPrivateData:"PRIVATE-PROJECTION-CANARY"}}]};
  }
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,privateFieldEncryptionKey:key,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 const payload=execute?{changeKind:"cancel",expectedEventRevision:2,reviewFingerprint:"a".repeat(64),prepareNotifications:false}:{changeKind:"cancel",expectedStatus:"approved",reason:`  ${privateReason}  `};
 const mutation={method:"POST" as const,url:base+ (execute?"/execute-reviewed":"/withdraw"),headers:{"idempotency-key":`reviewed-event-${execute}`},payload};
 try{
  const first=await app.inject(mutation);assert.equal(first.statusCode,201,first.body);assert.match(first.headers["cache-control"]??"",/no-store/);
  const again=await app.inject({...mutation,url:mutation.url.replace(event,event.toUpperCase()).replace(requestId,requestId.toUpperCase())});
  assert.equal(again.statusCode,201,again.body);assert.deepEqual(again.json(),first.json());assert.equal(calls,1);
  const changed=await app.inject({...mutation,payload:execute?{...payload,prepareNotifications:true}:{...payload,reason:"Changed explanation"}});assert.equal(changed.statusCode,409);assert.equal(calls,1);
  if(!execute)for(const suffix of ["internal-reason","withdrawal"]){
   const read=await app.inject({method:"GET",url:base+`/${suffix}?changeKind=cancel`});assert.equal(read.statusCode,200,read.body);assert.equal(read.json().data[suffix==="withdrawal"?"reason":"internalReason"],privateReason);assert.ok(!read.body.includes("Ciphertext"));assert.ok(!read.body.includes("PRIVATE-PROJECTION-CANARY"));assert.match(read.headers["cache-control"]??"",/no-store/);
  }
  revoked=true;const denied=await app.inject(mutation);assert.equal(denied.statusCode,403,denied.body);assert.ok(!denied.body.includes("PRIVATE-AUTHORITY-CANARY"));assert.equal(calls,1);
 }finally{await app.close();}
});

test("reviewed event execution requires explicit communication choice and a valid review before database access",async()=>{
 let connections=0;
 const app=buildApi({pool:{connect:async()=>{connections++;throw new Error("unexpected database access");}} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 const payload={changeKind:"cancel",expectedEventRevision:1,reviewFingerprint:"a".repeat(64),prepareNotifications:false};
 try{
  for(const invalid of [{changeKind:"cancel",expectedEventRevision:1,reviewFingerprint:payload.reviewFingerprint},{...payload,reviewFingerprint:"invalid"},{...payload,expectedEventRevision:2147483647},{...payload,changeKind:"other"}]){
   const response=await app.inject({method:"POST",url:base+"/execute-reviewed",headers:{"idempotency-key":"invalid-reviewed-event"},payload:invalid});assert.equal(response.statusCode,400,response.body);
  }
  const blank=await app.inject({method:"POST",url:base+"/withdraw",headers:{"idempotency-key":"blank-withdrawal-reason"},payload:{changeKind:"cancel",expectedStatus:"approved",reason:"   "}});assert.equal(blank.statusCode,422,blank.body);
  assert.equal(connections,0);
 }finally{await app.close();}
});

test("private event explanation decryption fails closed and rolls back the read audit",async()=>{
 let rollback=false,commit=false;
 const client={async query(sql:string){
  if(sql==="ROLLBACK")rollback=true;if(sql==="COMMIT")commit=true;
  return{rows:sql.includes("SELECT eogp.read_event_change_private_reason")?[{result:{changeRequestId:requestId,internalReasonCiphertextHex:"455631"+"00".repeat(40)}}]:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,privateFieldEncryptionKey:key,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true});
 try{const response=await app.inject({method:"GET",url:base+"/internal-reason?changeKind=cancel"});assert.equal(response.statusCode,500,response.body);assert.equal(response.json().code,"EVENT_CHANGE_EXPLANATION_INVALID");assert.ok(rollback);assert.ok(!commit);assert.ok(!response.body.includes("455631"));}finally{await app.close();}
});
