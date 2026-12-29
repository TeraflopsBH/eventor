import assert from 'node:assert/strict';
import test from 'node:test';
import type {Pool} from 'pg';
import {buildApi} from '../src/server.js';
const org='10000000-0000-0000-0000-00000000000a',actor='30000000-0000-0000-0000-00000000000a';
const session='87000000-0000-4000-8000-000000000001',event='87000000-0000-4000-8000-000000000002',id='87000000-0000-4000-8000-000000000003';
const path='/organizations/'+org+'/events/'+event+'/readiness/'+id;
const body={commandId:id,action:'configure',input:{expectedVersion:0,taskId:id,expectedTaskRevision:1,title:'Synthetic task check',verifierMembershipId:actor,required:true,independent:false,evidenceRequired:true,reason:'Synthetic explicit check'}};
function fixture(){
 const calls:{sql:string;values:unknown[]}[]=[],cache=new Map<string,{request_sha256:unknown;response_status:number|null;response_body:unknown}>();let connections=0,denied=false,retained=false;
 const receipt={commandId:id,eventId:event,requirementId:id,version:1,stage:'configured',recordedAt:'2031-01-01T12:00:00Z',recordedByName:'Synthetic planner'};
 const client={async query(sql:string,values:unknown[]=[]){calls.push({sql,values});
  if(sql.startsWith('SELECT request_sha256')){const row=cache.get(String(values[3]));return{rows:row?[row]:[]};}
  if(sql.startsWith('INSERT INTO eogp.idempotency_records')){cache.set(String(values[3]),{request_sha256:values[4],response_status:null,response_body:null});return{rows:[{id:'synthetic'}]};}
  if(sql.startsWith('UPDATE eogp.idempotency_records')){Object.assign(cache.get(String(values[3]))!,{response_status:values[5],response_body:values[6]});return{rows:[]};}
  if(sql.includes('response_status=200 AND response_body='))return{rows:[{matches:true}]};
  if(sql.includes('eogp.')&&!sql.includes('idempotency_records')){
   assert.deepEqual(values.slice(0,4),[org,actor,session,event]);if(denied)throw Object.assign(Error('PRIVATE READINESS DATABASE DETAIL'),{code:'42501'});
   if(sql.includes('execute_event_readiness'))return{rows:[{result:{receipt,createdNow:!retained}}]};
   if(sql.includes('recover_event_readiness'))return{rows:[{result:receipt}]};
   return{rows:[{result:{canManage:false}}]};
  }return{rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>{connections++;return client;}} as unknown as Pool,
  authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:actor,sessionId:session}),verifyMutationOrigin:async()=>true});
 return{app,calls,get connections(){return connections;},deny(){denied=true;},recover(){retained=true;cache.clear();}};
}
test('internal readiness authority and original-receipt equality are rechecked after completed cache writes',async()=>{
 const f=fixture();try{
  const req={method:'POST' as const,url:path+'/commands',headers:{'idempotency-key':'synthetic-readiness'},payload:body};
  const first=await f.app.inject(req);assert.equal(first.statusCode,200,first.body);assert.match(first.headers['cache-control']??'',/no-store/);
  const update=f.calls.findIndex(c=>c.sql.startsWith('UPDATE eogp.idempotency_records'));
  assert.ok(f.calls.some((c,i)=>i>update&&c.sql.includes('recover_event_readiness')&&c.values[8]===true),'fresh post-cache source/authority check missing');
  assert.deepEqual((await f.app.inject(req)).json(),first.json());
  f.recover();const start=f.calls.length;assert.deepEqual((await f.app.inject(req)).json(),first.json());
  assert.ok(f.calls.some((c,i)=>i>start&&c.sql.includes('recover_event_readiness')&&c.values[8]===false),'retained receipt must not rewrite current plan');
  f.deny();const denied=await f.app.inject(req);assert.equal(denied.statusCode,403);assert.ok(!denied.body.includes('PRIVATE'));assert.ok(!denied.body.includes('recordedByName'));
 }finally{await f.app.close();}
});
test('internal readiness rejects caller identity, unknown fields and JSON coercion before connecting',async()=>{
 const f=fixture();try{
  for(const value of [{...body,actorMembershipId:actor},{...body,commandId:123},{...body,input:{...body.input,expectedVersion:'0'}},{...body,input:{...body.input,expectedTaskRevision:'1'}},{...body,input:{...body.input,required:'false'}},{...body,input:{...body.input,independent:1}},{...body,input:{...body.input,evidenceRequired:null}},{...body,input:{...body.input,title:7}},{...body,input:{...body.input,verifierMembershipId:true}},{...body,input:{...body.input,source:{forged:true}}},{commandId:id,action:'verify',input:{expectedVersion:2,validUntil:123,reason:'Synthetic explicit decision'}},{commandId:id,action:'submit',input:{expectedVersion:1,expectedTaskRevision:4,evidenceNote:true,reason:'Synthetic explicit submission'}},{commandId:id,action:'retire',input:{expectedVersion:1,reason:123}}])assert.equal((await f.app.inject({method:'POST',url:path+'/commands',headers:{'idempotency-key':'synthetic-invalid'},payload:value})).statusCode,400);
  assert.equal((await f.app.inject({method:'POST',url:path+'/commands',headers:{'idempotency-key':'synthetic-large'},payload:{...body,padding:'x'.repeat(40000)}})).statusCode,413);
  assert.equal((await f.app.inject({method:'GET',url:path+'?actorMembershipId='+actor})).statusCode,400);
  assert.equal((await f.app.inject({method:'GET',url:path.replace(org,id)})).statusCode,403);assert.equal(f.connections,0);
 }finally{await f.app.close();}
});
