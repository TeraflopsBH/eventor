import assert from 'node:assert/strict';
import test from 'node:test';
import type {Pool} from 'pg';
import {buildApi} from '../src/server.js';

const org='10000000-0000-4000-8000-000000000001';
const member='10000000-0000-4000-8000-000000000002';
const session='10000000-0000-4000-8000-000000000003';
const event='10000000-0000-4000-8000-000000000004';
const issue='10000000-0000-4000-8000-000000000005';
const root=`/organizations/${org}/events/${event}/issues`;
const body={commandId:issue,action:'report',input:{expectedVersion:0,title:'Synthetic ordinary issue',summary:'Synthetic safe summary',taskId:null,sourceFingerprint:'a'.repeat(64),privateContext:null,reviewed:true,reason:'Synthetic explicit report'}};

function fixture(){
 let connections=0;
 const app=buildApi({pool:{connect:async()=>{connections++;throw Error('A rejected boundary must not reach the database');}} as unknown as Pool,
  authenticateStaff:async()=>({organizationId:org,membershipId:member,userId:member,sessionId:session}),verifyMutationOrigin:async()=>true});
 return{app,get connections(){return connections;}};
}

test('ordinary issue boundary rejects identity injection, coercion and untrusted action fields before any connection',async()=>{
 const f=fixture();
 try{
  const inputs=[
   {...body,organizationId:org}, {...body,actorMembershipId:member}, {...body,commandId:42},
   {...body,action:'cancel_booking'}, {...body,action:'toString'}, {...body,input:null},
   ...['0',false,null,[],{}].map(expectedVersion=>({...body,input:{...body.input,expectedVersion}})),
   ...['true',1,null].map(reviewed=>({...body,input:{...body.input,reviewed}})),
   ...[true,0,[]].map(taskId=>({...body,input:{...body.input,taskId}})),
   {...body,input:{...body.input,privateContext:123}}, {...body,input:{...body.input,source:{forged:true}}},
   {...body,input:{...body.input,title:'Invalid\nmultiline title'}}, {...body,input:{...body.input,summary:'Invalid\u0000control'}},
  ];
  for(const payload of inputs){const response=await f.app.inject({method:'POST',url:root+'/'+issue+'/commands',headers:{'idempotency-key':'synthetic-boundary'},payload});assert.equal(response.statusCode,400,response.body);}
  assert.equal(f.connections,0);
 }finally{await f.app.close();}
});

test('issue reads reject bodies, duplicated/unknown query fields and noncanonical filters before SQL',async()=>{
 const f=fixture();
 try{
  for(const query of ['?offset=0&offset=1','?offset=01','?offset=-1','?includeClosed=1','?includeClosed=FALSE','?actorMembershipId='+member]){
   assert.equal((await f.app.inject({method:'GET',url:root+query})).statusCode,400,query);
  }
  assert.equal((await f.app.inject({method:'GET',url:root,payload:{internal:true},headers:{'content-type':'application/json'}})).statusCode,400);
  assert.equal(f.connections,0);
 }finally{await f.app.close();}
});

test('protected issue creation requires configured encryption; invalid Unicode and foreign workspaces never connect',async()=>{
 const f=fixture();
 try{
  const request={method:'POST' as const,url:root+'/'+issue+'/commands',headers:{'idempotency-key':'synthetic-protected-boundary'}};
  const missingKey=await f.app.inject({...request,payload:{...body,input:{...body.input,privateContext:'Synthetic protected context'}}});
  assert.equal(missingKey.statusCode,503);assert.equal(missingKey.json().code,'PRIVATE_FIELD_ENCRYPTION_UNAVAILABLE');
  const unicode=await f.app.inject({...request,payload:{...body,input:{...body.input,summary:'Invalid lone surrogate \ud800'}}});assert.equal(unicode.statusCode,422);
  const foreign=await f.app.inject({method:'GET',url:root.replace(org,issue)});assert.equal(foreign.statusCode,403);
  assert.equal(f.connections,0);
 }finally{await f.app.close();}
});
