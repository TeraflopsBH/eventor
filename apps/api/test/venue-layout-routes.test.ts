import assert from 'node:assert/strict';
import test from 'node:test';
import type {Pool} from 'pg';
import {buildApi} from '../src/server.js';
import type {VenueLayoutDocument} from '../../../packages/contracts/venue-layout.js';
const org='10000000-0000-0000-0000-00000000000a',actor='30000000-0000-0000-0000-00000000000a';
const session='85000000-0000-4000-8000-000000000001',revision='85000000-0000-4000-8000-000000000002';
const command='85000000-0000-4000-8000-000000000003',venue='85000000-0000-4000-8000-000000000004';
const root=`/organizations/${org}`,path=root+'/layouts/'+revision;
const doc:VenueLayoutDocument={schemaVersion:1,viewBox:{width:100,height:100},calibration:null,
 layers:[{id:'85000000-0000-4000-8000-000000000005',label:'Synthetic layer',visible:true,locked:false}],objects:[]};
function fixture(){
 const calls:{sql:string;values:unknown[]}[]=[],cache=new Map<string,{request_sha256:unknown;response_status:number|null;response_body:unknown}>();
 let writes=0,denied=false,failure:string|null=null,connections=0;
 const client={async query(sql:string,values:unknown[]=[]){
  calls.push({sql,values});
  if(sql.startsWith('SELECT request_sha256')){const row=cache.get(String(values[3]));return {rows:row?[row]:[]};}
  if(sql.startsWith('INSERT INTO eogp.idempotency_records')){cache.set(String(values[3]),{request_sha256:values[4],response_status:null,response_body:null});return {rows:[{id:'synthetic'}]};}
  if(sql.startsWith('UPDATE eogp.idempotency_records')){Object.assign(cache.get(String(values[3]))!,{response_status:values[5],response_body:values[6]});return {rows:[]};}
  if(sql.includes('eogp.')&&!sql.includes('idempotency_records')){
   assert.deepEqual(values.slice(0,3),[org,actor,session]);
   if(denied||failure)throw Object.assign(new Error('PRIVATE NATIVE SQL DETAIL'),{code:failure??'42501'});
   if(sql.includes('assert_venue_editor_command_final'))return {rows:[]};
   if(sql.includes('create_editor_venue')){writes++;return {rows:[{result:{venueId:venue,code:'SYNTHETIC',name:'Synthetic venue',timezoneName:'Europe/Sarajevo'}}]};}
   if(sql.includes('save_editor_layout')){writes++;return {rows:[{result:{revisionId:revision,revisionNumber:1,version:2}}]};}
   if(sql.includes('publish_editor_layout')){writes++;return {rows:[{result:{revisionId:revision,revisionNumber:1,publishedAt:'2031-01-01T12:00:00Z',contentHash:'a'.repeat(64)}}]};}
   return {rows:[{result:{revisionId:revision,revisionNumber:1,version:1,supported:true,document:doc}}]};
  }
  return {rows:[]};
 },release(){}};
 const app=buildApi({pool:{connect:async()=>{connections++;return client;}} as unknown as Pool,
  authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:actor,sessionId:session}),verifyMutationOrigin:async()=>true});
 return {app,calls,cache,get writes(){return writes;},get connections(){return connections;},deny(){denied=true;},fail(code:string){failure=code;}};
}

test('venue creation binds actual session and reauthorizes cached and post-cache results',async()=>{
 const f=fixture();try{
  const request={method:'POST' as const,url:root+'/venues',headers:{'idempotency-key':'synthetic-native-create'},
   payload:{commandId:command,name:'Synthetic venue',timezoneName:'Europe/Sarajevo'}};
  const first=await f.app.inject(request);assert.equal(first.statusCode,201,first.body);assert.match(first.headers['cache-control']??'',/no-store/);
  assert.equal(f.writes,1);assert.equal(f.calls.find(c=>c.sql.includes('create_editor_venue'))!.values[3],command);
  assert.deepEqual((await f.app.inject(request)).json(),first.json());assert.equal(f.writes,1);
  const cached=f.calls.findIndex(c=>c.sql.startsWith('UPDATE eogp.idempotency_records'));
  assert.ok(f.calls.some((c,i)=>i>cached&&c.sql.includes('assert_venue_editor_command_final')),'missing current authorization after cache write');
  assert.equal((await f.app.inject({...request,payload:{...request.payload,name:'Changed command meaning'}})).statusCode,409);
  f.deny();const denied=await f.app.inject(request);assert.equal(denied.statusCode,403);assert.ok(!denied.body.includes('Synthetic venue'));assert.ok(!denied.body.includes('PRIVATE'));assert.equal(f.writes,1);
 }finally{await f.app.close();}
});

test('native layout save, publication and reads retain scoped command identity and safe error mapping',async()=>{
 const f=fixture();try{
  const save=await f.app.inject({method:'PUT',url:path,headers:{'idempotency-key':'synthetic-native-save'},payload:{commandId:command,expectedVersion:1,document:doc}});
  assert.equal(save.statusCode,200,save.body);assert.deepEqual(JSON.parse(String(f.calls.find(c=>c.sql.includes('save_editor_layout'))!.values[6])),doc);
  const publication={method:'POST' as const,url:path+'/publish',headers:{'idempotency-key':'synthetic-native-publish'},
   payload:{commandId:venue,expectedVersion:2,reviewId:revision,fingerprint:'a'.repeat(64),confirmed:true}};
  const published=await f.app.inject(publication);assert.equal(published.statusCode,200,published.body);
  assert.deepEqual(f.calls.find(c=>c.sql.includes('publish_editor_layout'))!.values.slice(3),[venue,revision,2,revision,'a'.repeat(64),true]);
  assert.deepEqual((await f.app.inject(publication)).json(),published.json());assert.equal(f.writes,2);
  const read=await f.app.inject({method:'GET',url:path});assert.equal(read.statusCode,200,read.body);assert.deepEqual(read.json().data.document,doc);assert.match(read.headers['cache-control']??'',/no-store/);
  f.fail('P2653');const changed=await f.app.inject({method:'GET',url:path});assert.equal(changed.statusCode,409);assert.equal(changed.json().code,'VENUE_LAYOUT_FORMAT_CHANGED');assert.ok(!changed.body.includes('PRIVATE'));
 }finally{await f.app.close();}
});

test('native routes reject caller identity, unknown geometry fields and implicit publication before connecting',async()=>{
 const f=fixture();try{
  const headers={'idempotency-key':'synthetic-invalid-native'};
  for(const payload of [
   {commandId:command,expectedVersion:1,document:doc,sessionId:session},
   {commandId:command,expectedVersion:1,document:{...doc,approvedCapacity:74}},
   {commandId:command,expectedVersion:2**40,document:doc},
   {commandId:command,expectedVersion:1,document:{...doc,layers:[{...doc.layers[0],label:'\ud800'}]}},
  ])assert.equal((await f.app.inject({method:'PUT',url:path,headers,payload})).statusCode,400);
  assert.equal((await f.app.inject({method:'POST',url:path+'/publish',headers,payload:{commandId:command,expectedVersion:1,reviewId:revision,fingerprint:'a'.repeat(64),confirmed:false}})).statusCode,400);
  assert.equal((await f.app.inject({method:'POST',url:root+'/venues',headers,payload:{commandId:command,name:'Synthetic venue',timezoneName:'UTC',actorMembershipId:actor}})).statusCode,400);
  assert.equal((await f.app.inject({method:'GET',url:path+'?sessionId='+session})).statusCode,400);
  assert.equal((await f.app.inject({method:'GET',url:path.replace(org,venue)})).statusCode,403);
  assert.equal(f.connections,0);
 }finally{await f.app.close();}
 const missing=buildApi({pool:{connect:async()=>{throw Error('Missing actual session connected');}} as unknown as Pool,
  authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:actor}),verifyMutationOrigin:async()=>true});
 try{assert.equal((await missing.inject({method:'GET',url:path})).statusCode,401);}finally{await missing.close();}
});
