import assert from 'node:assert/strict';
import test from 'node:test';
import type {Pool} from 'pg';
import {buildApi} from '../src/server.js';
const org='10000000-0000-0000-0000-00000000000a',actor='30000000-0000-0000-0000-00000000000a';
const session='86000000-0000-4000-8000-000000000001',revision='86000000-0000-4000-8000-000000000002';
const commandId='86000000-0000-4000-8000-000000000003',reviewId='86000000-0000-4000-8000-000000000004';
const path=`/organizations/${org}/layouts/${revision}/capacity`;
const document={schemaVersion:1,overallCapacity:5,sourceReference:'Synthetic venue evidence',overlapTreatment:'Synthetic independent room ceiling',limits:[]};
function fixture(){
 const calls:{sql:string;values:unknown[]}[]=[],cache=new Map<string,{request_sha256:unknown;response_status:number|null;response_body:unknown}>();let writes=0,connections=0,denied=false,recovered=false;
 const receipt={confirmationId:commandId,revisionId:revision,capacityVersion:1,confirmedAt:'2031-01-01T12:00:00Z',confirmedByMembershipId:actor,confirmedByName:'Synthetic manager',sourceHash:'a'.repeat(64),capacityHash:'b'.repeat(64)};
 const client={async query(sql:string,values:unknown[]=[]){
  calls.push({sql,values});
  if(sql.startsWith('SELECT request_sha256')){const row=cache.get(String(values[3]));return {rows:row?[row]:[]};}
  if(sql.startsWith('INSERT INTO eogp.idempotency_records')){cache.set(String(values[3]),{request_sha256:values[4],response_status:null,response_body:null});return {rows:[{id:'synthetic'}]};}
  if(sql.startsWith('UPDATE eogp.idempotency_records')){Object.assign(cache.get(String(values[3]))!,{response_status:values[5],response_body:values[6]});return {rows:[]};}
  if(sql.includes('eogp.')&&!sql.includes('idempotency_records')){
   assert.deepEqual(values.slice(0,3),[org,actor,session]);if(denied)throw Object.assign(new Error('PRIVATE CAPACITY SQL DETAIL'),{code:'42501'});
   if(sql.includes('assert_venue_capacity_command_final'))return {rows:[]};
   if(sql.includes('confirm_venue_capacity')){if(!recovered)writes++;return {rows:[{result:{receipt,createdNow:!recovered}}]};}
   if(sql.includes('review_venue_capacity'))return {rows:[{result:{revisionId:revision,expectedConfirmationId:null,reviewId,fingerprint:'a'.repeat(64),sourceHash:'a'.repeat(64),venueName:'Synthetic venue',spaceName:'Synthetic room',document}}]};
   return {rows:[{result:{revisionId:revision,sourceHash:'a'.repeat(64),currentConfirmationId:commandId,selected:{...receipt,previousConfirmationId:null,document},history:[receipt],nextOffset:null,canManage:true}}]};
  }
  return {rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>{connections++;return client;}} as unknown as Pool,
  authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:actor,sessionId:session}),verifyMutationOrigin:async()=>true});
 return {app,calls,get writes(){return writes;},get connections(){return connections;},deny(){denied=true;},recoverAfterCacheExpiry(){cache.clear();recovered=true;}};
}
test('capacity commands bind the actual session and distinguish fresh final checks from retained retries',async()=>{
 const f=fixture();try{
  const request={method:'POST' as const,url:path+'/confirm',headers:{'idempotency-key':'synthetic-capacity-command'},payload:{commandId,expectedConfirmationId:null,reviewId,fingerprint:'a'.repeat(64),document,confirmed:true}};
  const first=await f.app.inject(request);assert.equal(first.statusCode,200,first.body);assert.match(first.headers['cache-control']??'',/no-store/);
  assert.equal(f.writes,1);assert.deepEqual(f.calls.find(c=>c.sql.includes('confirm_venue_capacity'))!.values.slice(3,7),[revision,commandId,null,reviewId]);
  const cacheWrite=f.calls.findIndex(c=>c.sql.startsWith('UPDATE eogp.idempotency_records'));
  assert.ok(f.calls.some((c,i)=>i>cacheWrite&&c.sql.includes('assert_venue_capacity_command_final')&&c.values[4]===true),'fresh effects lacked post-cache current-source check');
  assert.deepEqual((await f.app.inject(request)).json(),first.json());assert.equal(f.writes,1);
  assert.equal(f.calls.at(-2)?.values[4],false,'retained recovery was treated as a new current approval');
  f.recoverAfterCacheExpiry();const afterExpiry=f.calls.length;
  assert.deepEqual((await f.app.inject(request)).json(),first.json());assert.equal(f.writes,1);
  const newCache=f.calls.findIndex((c,i)=>i>=afterExpiry&&c.sql.startsWith('UPDATE eogp.idempotency_records'));
  assert.ok(f.calls.some((c,i)=>i>newCache&&c.sql.includes('assert_venue_capacity_command_final')&&c.values[4]===false),'cache-expired retained recovery was treated as new approval');
  f.deny();const denied=await f.app.inject(request);assert.equal(denied.statusCode,403);assert.ok(!denied.body.includes('PRIVATE'));assert.ok(!denied.body.includes('confirmationId'));
 }finally{await f.app.close();}
});
test('capacity reads and fresh reviews retain private no-store projections',async()=>{
 const f=fixture();try{
  const read=await f.app.inject({method:'GET',url:path});assert.equal(read.statusCode,200);assert.deepEqual(read.json().data.selected.document,document);assert.match(read.headers['cache-control']??'',/no-store/);
  for(let i=0;i<2;i++)assert.equal((await f.app.inject({method:'POST',url:path+'/review',payload:{expectedConfirmationId:null,document}})).statusCode,200);
  assert.equal(f.calls.filter(c=>c.sql.includes('review_venue_capacity')).length,2,'review was recovered from a command cache');
  assert.equal(f.calls.filter(c=>c.sql.includes('idempotency_records')).length,0);
 }finally{await f.app.close();}
});
test('capacity boundaries reject caller identity, unsupported fields and implicit confirmation before connecting',async()=>{
 const f=fixture();try{
  for(const payload of [{expectedConfirmationId:null,document,sessionId:session},{expectedConfirmationId:null,document:{...document,derivedFromGeometry:true}},{expectedConfirmationId:null,document:{...document,overallCapacity:1.5}}])
   assert.equal((await f.app.inject({method:'POST',url:path+'/review',payload})).statusCode,400);
  assert.equal((await f.app.inject({method:'GET',url:path+'?sessionId='+session})).statusCode,400);
  assert.equal((await f.app.inject({method:'POST',url:path+'/confirm',headers:{'idempotency-key':'synthetic-invalid-capacity'},payload:{commandId,expectedConfirmationId:null,reviewId,fingerprint:'a'.repeat(64),document,confirmed:false}})).statusCode,400);
  assert.equal((await f.app.inject({method:'GET',url:path.replace(org,commandId)})).statusCode,403);
  assert.equal(f.connections,0);
 }finally{await f.app.close();}
});
