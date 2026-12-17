import assert from "node:assert/strict";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";
const org="10000000-0000-0000-0000-00000000000a",actor="30000000-0000-0000-0000-00000000000a",session="74000000-0000-4000-8000-000000000002";
const path=`/organizations/${org}/profile`;
const body={name:"Synthetic organization",operatingProfile:"hybrid",defaultTimezone:"UTC",expectedRevision:1,contactDetails:{email:"ci-team@example.invalid",phone:null,website:"HTTP://organization.example.invalid",address:"Synthetic street\nSynthetic town"}};
test("organization contacts bind actual session, exact recovery, final authority and strict patches",async()=>{
 let writes=0,authorized=0,denied=false,connections=0;
 const receipt={...body,revision:2,canManage:true};
 const stored=new Map<string,{request_sha256:unknown;response_status:number|null;response_body:unknown}>();
 const queries:string[]=[];
 const client={async query(sql:string,values:unknown[]=[]){
  queries.push(sql);
  if(sql.startsWith('SELECT request_sha256')){const row=stored.get(String(values[3]));return{rows:row?[row]:[]};}
  if(sql.startsWith('INSERT INTO eogp.idempotency_records')){stored.set(String(values[3]),{request_sha256:values[4],response_status:null,response_body:null});return{rows:[{id:session}]};}
  if(sql.startsWith('UPDATE eogp.idempotency_records')){const row=stored.get(String(values[3]))!;row.response_status=Number(values[5]);row.response_body=JSON.parse(String(values[6]));return{rows:[]};}
  if(sql.includes('assert_organization_profile_update_authority')){authorized++;assert.deepEqual(values,[org,actor,session]);if(denied)throw Object.assign(new Error('PRIVATE authority'),{code:'42501'});}
  if(sql.includes('update_organization_profile')){writes++;assert.deepEqual(values.slice(0,3),[org,actor,session]);assert.deepEqual(values.slice(3,7),[1,body.name,'hybrid','UTC']);assert.deepEqual(JSON.parse(String(values[7])),body.contactDetails);return{rows:[{result:receipt}]};}
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>{connections++;return client;}} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:actor,sessionId:session}),verifyMutationOrigin:async()=>true});
 try{
  const request={method:'PATCH' as const,url:path,headers:{'idempotency-key':'contact-request-0001'},payload:body};
  for(const payload of [{...body,sessionId:session},{...body,contactDetails:null},{...body,contactDetails:[]},{...body,contactDetails:{email:42}},{...body,contactDetails:{phone:false}},{...body,contactDetails:{smtpPassword:'invalid'}},{...body,contactDetails:{website:'javascript:invalid'}},{...body,contactDetails:{website:'https://user:secret@example.invalid'}},{...body,contactDetails:{email:'invalid'}}])assert.equal((await app.inject({...request,payload})).statusCode,400,JSON.stringify(payload));
  assert.equal(connections,0);
  const first=await app.inject(request);assert.equal(first.statusCode,200,first.body);assert.match(first.headers['cache-control']??'',/no-store/);assert.equal(writes,1);assert.equal(authorized,1);assert.ok(queries.indexOf('SET CONSTRAINTS ALL IMMEDIATE')>queries.findIndex(q=>q.startsWith('UPDATE eogp.idempotency_records')));
  const retry=await app.inject(request);assert.equal(retry.statusCode,200,retry.body);assert.deepEqual(retry.json(),first.json());assert.equal(writes,1);assert.equal(authorized,2);
  assert.equal((await app.inject({...request,payload:{...body,contactDetails:{email:null}}})).statusCode,409);assert.equal(writes,1);
  denied=true;const revoked=await app.inject(request);assert.equal(revoked.statusCode,403);assert.ok(!revoked.body.includes('PRIVATE'));assert.equal(writes,1);
  const before=connections;assert.equal((await app.inject({...request,url:'/organizations/74000000-0000-4000-8000-000000000003/profile'})).statusCode,403);assert.equal(connections,before);
 }finally{await app.close();}
});
test("organization contact updates require an authenticated session before database access",async()=>{
 const app=buildApi({pool:{connect:async()=>{throw Error('missing session reached database');}} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:actor}),verifyMutationOrigin:async()=>true});
 try{const r=await app.inject({method:'PATCH',url:path,headers:{'idempotency-key':'missing-contact-session'},payload:body});assert.equal(r.statusCode,401,r.body);}finally{await app.close();}
});
