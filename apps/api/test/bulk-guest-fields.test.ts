import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import test from "node:test";
import type {Pool} from "pg";
import {buildApi} from "../src/server.js";
import {decryptContactValue} from "../src/contact-crypto.js";
const org="22222222-2222-4222-8222-222222222222",event="11000000-0000-4000-8000-000000000001",actor="bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb",session="11000000-0000-4000-8000-000000000002",field="11000000-0000-4000-8000-000000000003";
const first="11000000-0000-4000-8000-000000000004",second="11000000-0000-4000-8000-000000000005";
const guests=[{participationId:first,expectedRevision:1},{participationId:second,expectedRevision:2}];
const path=`/events/${event}/guest-custom-fields/${field}/bulk-values`,protection=Buffer.alloc(32,17);
function fixture(withSession=true){
 const state={writes:0,guards:0,connections:0,type:'text',denied:false,prepareError:'',value:undefined as unknown,sql:[] as string[],ciphers:[] as Buffer[]};
 const stored=new Map<string,{request_sha256:unknown;response_status:number|null;response_body:unknown}>();
 const client={async query(sql:string,values:unknown[]=[]){
  state.sql.push(sql);
  if(sql.startsWith('SELECT request_sha256')){const r=stored.get(String(values[3]));return{rows:r?[r]:[]};}
  if(sql.startsWith('INSERT INTO eogp.idempotency_records')){stored.set(String(values[3]),{request_sha256:values[4],response_status:null,response_body:null});return{rows:[{id:session}]};}
  if(sql.startsWith('UPDATE eogp.idempotency_records')){const r=stored.get(String(values[3]))!;r.response_status=Number(values[5]);r.response_body=JSON.parse(String(values[6]));}
  if(sql.includes('assert_bulk_guest_field_authority')){state.guards++;assert.deepEqual(values,[org,event,actor,session]);if(state.denied)throw Object.assign(Error('PRIVATE denied'),{code:'42501'});}
  if(sql.includes('prepare_bulk_guest_field_write')){assert.deepEqual(values.slice(0,5),[org,event,actor,session,field]);assert.deepEqual(JSON.parse(String(values[5])),guests);assert.equal(values[6],state.value===null);if(state.prepareError)throw Object.assign(Error('PRIVATE preparation'),{code:state.prepareError});return{rows:[{type:state.type}]};}
  if(sql.includes('write_event_guest_field_value')){
   const id=String(values[3]);assert.deepEqual(values.slice(0,3),[org,event,actor]);assert.equal(values[4],field);assert.equal(values[6],state.type);state.writes++;
   if(state.value===null)assert.equal(values[7],null);
   else{const encrypted=values[7] as Buffer;state.ciphers.push(encrypted);const key=createHmac('sha256',protection).update(`eventor:guest-custom-field:v1\0${event}\0${id}\0${field}`).digest();assert.deepEqual(JSON.parse(decryptContactValue(encrypted,key,{organizationId:org,contactKind:'other'})),state.value);}
   return{rows:[{result:{revision:Number(values[5])+(state.value===null?0:1)}}]};
  }
  return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>{state.connections++;return client;}} as unknown as Pool,privateFieldEncryptionKey:protection,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:actor,...(withSession?{sessionId:session}:{})}),verifyMutationOrigin:async()=>true});
 const request=(value:unknown,key='bulk-field-request-0001')=>{state.value=value;return app.inject({method:'PATCH',url:path,headers:{'idempotency-key':key},payload:{guests:[...guests].reverse(),value}});};
 return{app,state,request};
}
test('bulk fields bind current session, sort revisions, encrypt per participation and recover without another write',async()=>{
 const f=fixture();try{
  const response=await f.request('Synthetic bulk value');assert.equal(response.statusCode,200,response.body);assert.deepEqual(response.json().data,{processedCount:2,updatedCount:2});assert.equal(f.state.writes,2);assert.equal(f.state.guards,1);assert.match(response.headers['cache-control']??'',/no-store/);
  assert.ok(!f.state.ciphers[0]!.equals(f.state.ciphers[1]!));const wrong=createHmac('sha256',protection).update(`eventor:guest-custom-field:v1\0${event}\0${second}\0${field}`).digest();assert.throws(()=>decryptContactValue(f.state.ciphers[0]!,wrong,{organizationId:org,contactKind:'other'}));
  assert.ok(f.state.sql.indexOf('SET CONSTRAINTS ALL IMMEDIATE')>f.state.sql.findIndex(q=>q.startsWith('UPDATE eogp.idempotency_records')));
  const replay=await f.request('Synthetic bulk value');assert.equal(replay.statusCode,200);assert.deepEqual(replay.json(),response.json());assert.equal(f.state.writes,2);assert.equal(f.state.guards,2);
  assert.equal((await f.request('Changed choices')).statusCode,409);assert.equal(f.state.writes,2);
  f.state.denied=true;const denied=await f.request('Synthetic bulk value');assert.equal(denied.statusCode,403);assert.ok(!denied.body.includes('PRIVATE'));assert.equal(f.state.writes,2);
 }finally{await f.app.close();}
});
test('bulk field scalar type mismatch refuses all writes and explicit clears reuse canonical no-op revisions',async()=>{
 const f=fixture();try{
  let attempt=0;for(const [type,value] of [['text',' '],['text','bad\ncontrol'],['integer',1.5],['integer','42'],['boolean','false']]){f.state.type=String(type);const r=await f.request(value,'invalid-bulk-'+String(attempt++));assert.equal(r.statusCode,422,r.body);assert.equal(f.state.writes,0);}
  f.state.type='integer';const cleared=await f.request(null,'clear-bulk-0001');assert.equal(cleared.statusCode,200,cleared.body);assert.deepEqual(cleared.json().data,{processedCount:2,updatedCount:0});assert.equal(f.state.ciphers.length,0);
 }finally{await f.app.close();}
});
test('bulk fields reject caller sessions, unknown selection keys and duplicate IDs before database access',async()=>{
 const f=fixture();try{
  for(const payload of [{guests:[],value:'Synthetic'},{guests:Array.from({length:51},()=>guests[0]),value:'Synthetic'},{guests,value:[],sessionId:session},{guests,value:{unsupported:true}},{guests:[guests[0],guests[0]],value:'Synthetic'},{guests:[{...guests[0],permission:'guest.manage'}],value:'Synthetic'}]){const r=await f.app.inject({method:'PATCH',url:path,headers:{'idempotency-key':'strict-bulk-0001'},payload});assert.ok([400,422].includes(r.statusCode),r.body);}
  assert.equal(f.state.connections,0);
 }finally{await f.app.close();}
});
test('bulk field preparation conflict rolls back without invoking any per-guest writer',async()=>{
 const f=fixture();try{f.state.prepareError='40001';const r=await f.request('Synthetic');assert.equal(r.statusCode,412,r.body);assert.equal(f.state.writes,0);assert.equal(f.state.sql.at(-1),'ROLLBACK');assert.ok(!r.body.includes('PRIVATE'));}finally{await f.app.close();}
});
test('bulk fields require an actual session before opening a transaction',async()=>{
 const f=fixture(false);try{const r=await f.request('Synthetic');assert.equal(r.statusCode,401,r.body);assert.equal(f.state.connections,0);}finally{await f.app.close();}
});

test('bulk fields preserve typed zero and false as encrypted values, never as clears',async()=>{
 for(const [type,value] of [['integer',0],['boolean',false]] as const){const f=fixture();try{f.state.type=type;const r=await f.request(value);assert.equal(r.statusCode,200,r.body);assert.equal(f.state.ciphers.length,2);assert.deepEqual(r.json().data,{processedCount:2,updatedCount:2});}finally{await f.app.close();}}
});
