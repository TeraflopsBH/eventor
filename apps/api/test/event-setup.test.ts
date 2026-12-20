import assert from 'node:assert/strict';
import test from 'node:test';
import type {Pool} from 'pg';
import {buildApi} from '../src/server.js';
import type {EventSetupSaveBody} from '../../../packages/contracts/event-setup.js';
const org='10000000-0000-0000-0000-00000000000a',actor='30000000-0000-0000-0000-00000000000a',session='81000000-0000-4000-8000-000000000001';
const draft='81000000-0000-4000-8000-000000000002',review='81000000-0000-4000-8000-000000000003',event='81000000-0000-4000-8000-000000000004';
const path=`/organizations/${org}/event-setup/drafts/${draft}`;
const save:EventSetupSaveBody={expectedRevision:0,input:{title:'Synthetic private setup',eventCode:'',timezoneName:'Europe/Sarajevo',startsAtLocal:'',endsAtLocal:'',startsAt:null,endsAt:null,guestRegistryEnabled:false},mode:'quick',step:'basics'};
function fixture(){
 const calls:{sql:string;values:unknown[]}[]=[],cache=new Map<string,{request_sha256:unknown;response_status:number|null;response_body:unknown}>();
 const receipt={draftId:draft,eventId:event,title:'Synthetic private setup',eventCode:'SYNTHETIC',status:'draft',guestRegistryEnabled:false};
 let saves=0,applies=0,deny=false;
 const client={async query(sql:string,values:unknown[]=[]){
  calls.push({sql,values});
  if(sql.startsWith('SELECT request_sha256')){const row=cache.get(String(values[3]));return {rows:row?[row]:[]};}
  if(sql.startsWith('INSERT INTO eogp.idempotency_records')){cache.set(String(values[3]),{request_sha256:values[4],response_status:null,response_body:null});return {rows:[{id:'synthetic'}]};}
  if(sql.startsWith('UPDATE eogp.idempotency_records')){Object.assign(cache.get(String(values[3]))!,{response_status:values[5],response_body:values[6]});return {rows:[]};}
  if(sql.includes('eogp.save_event_setup(')){saves++;assert.deepEqual(values.slice(0,3),[org,actor,session]);return {rows:[{result:{draftId:draft,revision:1,savedAt:'2030-01-01T00:00:00Z',expiresAt:'2030-01-31T00:00:00Z'}}]};}
  if(sql.includes('eogp.apply_event_setup(')){
   assert.deepEqual(values.slice(0,3),[org,actor,session]);if(deny)throw Object.assign(new Error('PRIVATE DATABASE DETAIL'),{code:'42501'});
   if(values[8]===false)applies++;return {rows:[{result:{receipt,createdNow:values[8]===false&&applies===1}}]};
  }
  if(sql.includes('eogp.read_event_setup(')||sql.includes('eogp.assert_event_setup_final(')){
   if(deny)throw Object.assign(new Error('PRIVATE DATABASE DETAIL'),{code:'42501'});return {rows:[{result:{state:'editing'}}]};
  }
  return {rows:[]};
 },release(){}};
 let connections=0;
 const app=buildApi({pool:{connect:async()=>{connections++;return client;}} as unknown as Pool,
  authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:actor,sessionId:session}),verifyMutationOrigin:async()=>true});
 return {app,calls,cache,get saves(){return saves;},get applies(){return applies;},get connections(){return connections;},deny(){deny=true;}};
}
test('private setup save binds actual session and reauthorizes cached/final reads without repeating a write',async()=>{
 const f=fixture();try{
  const request={method:'PUT' as const,url:path,headers:{'idempotency-key':'synthetic-setup-save'},payload:save};
  const first=await f.app.inject(request);assert.equal(first.statusCode,200,first.body);assert.match(first.headers['cache-control']??'',/no-store/);assert.equal(f.saves,1);
  const sql=f.calls.find(c=>c.sql.includes('eogp.save_event_setup('))!;assert.equal(sql.values[3],draft);assert.deepEqual(JSON.parse(String(sql.values[5])),save.input);
  const cached=await f.app.inject(request);assert.deepEqual(cached.json(),first.json());assert.equal(f.saves,1);
  const cacheWrite=f.calls.findIndex(c=>c.sql.startsWith('UPDATE eogp.idempotency_records'));
  assert.ok(f.calls.findIndex((c,i)=>i>cacheWrite&&c.sql.includes('eogp.read_event_setup('))>cacheWrite,'missing post-cache authorization');
  f.deny();const denied=await f.app.inject(request);assert.equal(denied.statusCode,403);assert.ok(!denied.body.includes('PRIVATE'));assert.equal(f.saves,1);
  const deniedRead=await f.app.inject({method:'GET',url:path});assert.equal(deniedRead.statusCode,403);assert.ok(!deniedRead.body.includes('PRIVATE'));
 }finally{await f.app.close();}
});
test('setup apply unwraps a canonical receipt and checks retained recovery before final deadline authorization',async()=>{
 const f=fixture();try{
  const body={expectedRevision:1,reviewId:review,reviewFingerprint:'a'.repeat(64),confirmed:true};
  const request={method:'POST' as const,url:path+'/apply',headers:{'idempotency-key':'synthetic-setup-apply'},payload:body};
  const first=await f.app.inject(request);assert.equal(first.statusCode,201,first.body);assert.equal(first.json().data.eventId,event);assert.equal('createdNow' in first.json().data,false);
  const cacheWrite=f.calls.findIndex(c=>c.sql.startsWith('UPDATE eogp.idempotency_records'));
  const final=f.calls.findIndex((c,i)=>i>cacheWrite&&c.sql.includes('eogp.assert_event_setup_final('));assert.ok(final>cacheWrite);
  assert.equal(f.calls[final]!.values[4],true,'new creation skipped final editable deadline');
  assert.ok(f.calls.some((c,i)=>i>cacheWrite&&i<final&&c.sql.includes('eogp.apply_event_setup(')&&c.values[8]===true));
  const cached=await f.app.inject(request);assert.deepEqual(cached.json(),first.json());assert.equal(f.applies,1);
  assert.equal((await f.app.inject({...request,payload:{...body,reviewFingerprint:'b'.repeat(64)}})).statusCode,409);
  f.cache.clear();const recovered=await f.app.inject(request);assert.deepEqual(recovered.json(),first.json());
  assert.equal(f.calls.filter(c=>c.sql.includes('eogp.assert_event_setup_final(')).at(-1)!.values[4],false,'terminal recovery was treated as a new creation');
  f.deny();const denied=await f.app.inject(request);assert.equal(denied.statusCode,403);assert.ok(!denied.body.includes('Synthetic private setup'));
 }finally{await f.app.close();}
});
test('setup rejects supplied sessions, implicit confirmation, unknown fields and foreign scope before connecting',async()=>{
 const f=fixture();try{
  const headers={'idempotency-key':'synthetic-invalid-setup'};
  for(const payload of [{...save,sessionId:session},{...save,input:{...save.input,guestNames:['Synthetic']}},{...save,expectedRevision:-1},
   {...save,expectedRevision:2**40},{...save,input:{...save.input,title:'\ud800'}}])
   assert.equal((await f.app.inject({method:'PUT',url:path,headers,payload})).statusCode,400);
  assert.equal((await f.app.inject({method:'POST',url:path+'/apply',headers,payload:{expectedRevision:1,reviewId:review,reviewFingerprint:'a'.repeat(64),confirmed:false}})).statusCode,400);
  assert.equal((await f.app.inject({method:'GET',url:path+'?sessionId='+session})).statusCode,400);
  assert.equal((await f.app.inject({method:'GET',url:path.replace(org,event)})).statusCode,403);
  assert.equal(f.connections,0);
 }finally{await f.app.close();}
 const app=buildApi({pool:{connect:async()=>{throw Error('missing actual session connected');}} as unknown as Pool,
  authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:actor}),verifyMutationOrigin:async()=>true});
 try{assert.equal((await app.inject({method:'GET',url:path})).statusCode,401);}finally{await app.close();}
});
