import assert from 'node:assert/strict';
import test from 'node:test';
import type {Pool} from 'pg';
import {buildApi} from '../src/server.js';
const org='10000000-0000-0000-0000-00000000000a',actor='30000000-0000-0000-0000-00000000000a';
const session='87000000-0000-4000-8000-000000000001',event='87000000-0000-4000-8000-000000000002',id='87000000-0000-4000-8000-000000000003';
const path='/organizations/'+org+'/events/'+event+'/production-plan';
const body={commandId:id,action:'save',input:{expectedVersion:0,windows:[],dependencyDocument:{schemaVersion:1,links:[]},reason:'Synthetic empty planning draft'}};
function fixture(){
 const calls:{sql:string;values:unknown[]}[]=[],cache=new Map<string,{request_sha256:unknown;response_status:number|null;response_body:unknown}>();let connections=0,denied=false,retained=false;
 const receipt={commandId:id,eventId:event,version:1,stage:'draft',recordedAt:'2031-01-01T12:00:00Z',recordedByName:'Synthetic planner',sourceFingerprint:'a'.repeat(64)};
 const client={async query(sql:string,values:unknown[]=[]){calls.push({sql,values});
  if(sql.startsWith('SELECT request_sha256')){const row=cache.get(String(values[3]));return{rows:row?[row]:[]};}
  if(sql.startsWith('INSERT INTO eogp.idempotency_records')){cache.set(String(values[3]),{request_sha256:values[4],response_status:null,response_body:null});return{rows:[{id:'synthetic'}]};}
  if(sql.startsWith('UPDATE eogp.idempotency_records')){Object.assign(cache.get(String(values[3]))!,{response_status:values[5],response_body:values[6]});return{rows:[]};}
  if(sql.includes('response_status=200 AND response_body='))return{rows:[{matches:true}]};
  if(sql.includes('eogp.')&&!sql.includes('idempotency_records')){
   assert.deepEqual(values.slice(0,4),[org,actor,session,event]);if(denied)throw Object.assign(Error('PRIVATE TIMETABLE DATABASE DETAIL'),{code:'42501'});
   if(sql.includes('execute_production_plan'))return{rows:[{result:{receipt,createdNow:!retained}}]};
   if(sql.includes('recover_event_timetable'))return{rows:[{result:receipt}]};
   return{rows:[{result:{canManage:false}}]};
  }return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>{connections++;return client;}} as unknown as Pool,
  authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:actor,sessionId:session}),verifyMutationOrigin:async()=>true});
 return{app,calls,get connections(){return connections;},deny(){denied=true;},recover(){retained=true;cache.clear();}};
}
test('graph-aware production authority and original-receipt equality are rechecked after completed cache writes',async()=>{
 const f=fixture();try{
  const req={method:'POST' as const,url:path+'/commands',headers:{'idempotency-key':'synthetic-timetable'},payload:body};
  const first=await f.app.inject(req);assert.equal(first.statusCode,200,first.body);assert.match(first.headers['cache-control']??'',/no-store/);
  const update=f.calls.findIndex(c=>c.sql.startsWith('UPDATE eogp.idempotency_records'));
  assert.ok(f.calls.some((c,i)=>i>update&&c.sql.includes('recover_event_timetable')&&c.values[7]===true),'fresh post-cache source/authority check missing');
  assert.deepEqual((await f.app.inject(req)).json(),first.json());
  f.recover();const start=f.calls.length;assert.deepEqual((await f.app.inject(req)).json(),first.json());
  assert.ok(f.calls.some((c,i)=>i>start&&c.sql.includes('recover_event_timetable')&&c.values[7]===false),'retained receipt must not rewrite current plan');
  f.deny();const denied=await f.app.inject(req);assert.equal(denied.statusCode,403);assert.ok(!denied.body.includes('PRIVATE'));assert.ok(!denied.body.includes('sourceFingerprint'));
 }finally{await f.app.close();}
});
test('graph-aware production rejects caller identity, unknown fields and JSON coercion before connecting',async()=>{
 const f=fixture();try{
  for(const value of [{...body,actorMembershipId:actor},{...body,commandId:123},{...body,input:{...body.input,expectedVersion:'0'}},{...body,input:{...body.input,reason:123}},{...body,input:{...body.input,windows:[{taskId:id,startsAt:true,endsAt:'2032-01-01T00:00:00Z'}]}},{commandId:id,action:'review',input:{expectedVersion:1,reviewFingerprint:'a'.repeat(64),acknowledgedUnplanned:'true',reason:'Synthetic explicit review'}}])assert.equal((await f.app.inject({method:'POST',url:path+'/commands',headers:{'idempotency-key':'synthetic-invalid'},payload:value})).statusCode,400);
  const preview={expectedVersion:0,windows:[],dependencyDocument:{schemaVersion:1,links:[]}};
  for(const value of [{...preview,actorMembershipId:actor},{...preview,expectedVersion:'0'},{...preview,dependencyDocument:{schemaVersion:'1',links:[]}},{...preview,dependencyDocument:{schemaVersion:1,links:[{id,predecessorTaskId:id,successorTaskId:event,kind:'finish_start',lagSeconds:'0'}]}},{...preview,dependencyDocument:{schemaVersion:1,links:[{id,predecessorTaskId:id,successorTaskId:event,kind:['finish_start'],lagSeconds:0}]}}])assert.equal((await f.app.inject({method:'POST',url:path+'/preview',payload:value})).statusCode,400);
  assert.equal((await f.app.inject({method:'GET',url:path+'?actorMembershipId='+actor})).statusCode,400);
  assert.equal((await f.app.inject({method:'GET',url:path.replace(org,id)})).statusCode,403);assert.equal(f.connections,0);
 }finally{await f.app.close();}
});
