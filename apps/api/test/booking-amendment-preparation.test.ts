import assert from "node:assert/strict";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";
import {encryptContactValue,decryptContactValue} from "../src/contact-crypto.js";
const org="10000000-0000-0000-0000-00000000000a",actor="30000000-0000-0000-0000-00000000000a",booking="22500000-0000-4000-8000-00000000000a",requestId="22500000-0000-4000-8000-00000000000b";
const path=`/bookings/${booking}/date-change-requests/${requestId}/amendment-draft`;
const key=Buffer.alloc(32,81),original={answer:"Synthetic retained answer",requested:{custom:"Preserve this",startAt:"2027-02-01T10:00:00Z"}};
const envelope={schemaVersion:1,encryption:"ECP1",contactKind:"other",ciphertextBase64:encryptContactValue(JSON.stringify(original),key,{organizationId:org,contactKind:"other"}).toString("base64")};
const context={bookingId:booking,bookingCode:"SYNTHETIC",requestId,canPrepare:true,existingDraft:null,sourceValuesSnapshot:envelope,requestedStart:"2027-03-01T10:00:00Z",requestedEnd:"2027-03-01T12:00:00Z",timezone:"Europe/Sarajevo",spaceLines:[],resourceLines:[],blocks:[],reviewFingerprint:"a".repeat(64),privateUnlisted:"DO-NOT-RETURN"};
test("amendment preparation omits source answers, shifts and re-encrypts values, and reauthorizes exact receipts",async()=>{
 let stored:{request_sha256:unknown;response_status:unknown;response_body:unknown}|null=null,creates=0,revoked=false,sourceReads=0;
 const client={async query(sql:string,values:readonly unknown[]=[]){
  if(sql.startsWith("SELECT request_sha256"))return{rows:stored?[stored]:[]};
  if(sql.startsWith("INSERT INTO eogp.idempotency_records")){stored={request_sha256:values[4],response_status:null,response_body:null};return{rows:[{id:requestId}]};}
  if(sql.startsWith("UPDATE eogp.idempotency_records"))stored={request_sha256:values[4],response_status:values[5],response_body:values[6]};
  if(sql.includes("SELECT eogp.read_booking_date_amendment_preparation")){
   sourceReads++;assert.deepEqual(values,sql.includes("false")?[org,actor,booking,requestId]:[org,booking,requestId,actor]);
   if(revoked)throw Object.assign(new Error("PRIVATE-AUTHORITY"),{code:"42501"});return{rows:[{result:context}]};
  }
  if(sql.includes("SELECT eogp.create_booking_date_amendment_draft")){
   creates++;assert.deepEqual(values.slice(0,5),[org,booking,requestId,actor,"a".repeat(64)]);assert.equal(values[6],"Prepare synthetic proposal");
   assert.ok(Buffer.isBuffer(values[5]));assert.notEqual((values[5] as Buffer).toString("base64"),envelope.ciphertextBase64);
   assert.deepEqual(JSON.parse(decryptContactValue(values[5] as Buffer,key,{organizationId:org,contactKind:"other"})),{...original,requested:{...original.requested,startAt:context.requestedStart,endAt:context.requestedEnd,timezone:context.timezone}});
   return{rows:[{result:{preparationId:requestId,bookingId:booking,requestId,draftId:org,status:"draft",effectiveAmendment:false}}]};
  }
  if(sql.includes("SELECT eogp.assert_booking_date_amendment_receipt")){assert.deepEqual(values,[org,booking,requestId,actor]);if(revoked)throw Object.assign(new Error("PRIVATE-AUTHORITY"),{code:"42501"});}
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true,contactEncryptionKey:key});
 const mutation={method:"POST" as const,url:path,headers:{"idempotency-key":"synthetic-amendment-preparation"},payload:{reviewFingerprint:"a".repeat(64),reason:" Prepare synthetic proposal "}};
 try{
  const preview=await app.inject({method:"GET",url:path+"-context"});assert.equal(preview.statusCode,200,preview.body);assert.match(preview.headers["cache-control"]??"",/no-store/);
  for(const forbidden of [original.answer,"sourceValuesSnapshot","ciphertextBase64","DO-NOT-RETURN","spaceLines","resourceLines"])assert.ok(!preview.body.includes(forbidden));
  const first=await app.inject(mutation);assert.equal(first.statusCode,201,first.body);assert.equal(creates,1);assert.match(first.headers["cache-control"]??"",/no-store/);
  const reads=sourceReads;const retry=await app.inject(mutation);assert.equal(retry.statusCode,201,retry.body);assert.deepEqual(retry.json(),first.json());assert.equal(sourceReads,reads);assert.equal(creates,1);
  assert.equal((await app.inject({...mutation,payload:{...mutation.payload,reason:"Different proposal reason"}})).statusCode,409);
  revoked=true;const denied=await app.inject(mutation);assert.equal(denied.statusCode,403,denied.body);assert.ok(!denied.body.includes("PRIVATE-AUTHORITY"));assert.equal(creates,1);
 }finally{await app.close();}
});
test("amendment preview rejects corrupt source answers and creation rejects extra or invalid input",async()=>{
 let creates=0;
 const client={async query(sql:string){if(sql.includes("SELECT eogp.read_booking_date_amendment_preparation"))return{rows:[{result:{...context,sourceValuesSnapshot:{...envelope,ciphertextBase64:"corrupt"}}}]};if(sql.includes("SELECT eogp.create_booking_date_amendment_draft"))creates++;return{rows:[]};},release(){}};
 const app=buildApi({pool:{connect:async()=>client} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:org}),verifyMutationOrigin:async()=>true,contactEncryptionKey:key});
 try{
  const read=await app.inject({method:"GET",url:path+"-context"});assert.equal(read.statusCode,409,read.body);assert.equal(read.json().code,"BOOKING_AMENDMENT_SOURCE_UNAVAILABLE");assert.ok(!read.body.includes("corrupt"));
  for(const payload of [{reason:"  ",reviewFingerprint:"a".repeat(64)},{reason:"bad\u0000reason",reviewFingerprint:"a".repeat(64)},{reason:"Prepare proposal",reviewFingerprint:"wrong"},{reason:"Prepare proposal",reviewFingerprint:"a".repeat(64),values:{injected:true}}])assert.ok([400,422].includes((await app.inject({method:"POST",url:path,headers:{"idempotency-key":"synthetic-invalid-preparation"},payload})).statusCode));
  assert.equal(creates,0);
 }finally{await app.close();}
});
