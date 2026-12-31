import assert from 'node:assert/strict';
import test from 'node:test';
import type {Pool} from 'pg';
import {buildApi} from '../src/server.js';

const org='10000000-0000-4000-8000-000000000001',member='10000000-0000-4000-8000-000000000002',session='10000000-0000-4000-8000-000000000003',event='10000000-0000-4000-8000-000000000004';
const root=`/organizations/${org}/events/${event}/production-approvals`;
const stages=[{stageId:'B0000000-0000-4000-8000-000000000001',name:'Synthetic first review',reviewerMembershipIds:['F0000000-0000-4000-8000-000000000001','D0000000-0000-4000-8000-000000000001'],quorum:1},{stageId:'A0000000-0000-4000-8000-000000000001',name:'Synthetic second review',reviewerMembershipIds:['D0000000-0000-4000-8000-000000000001'],quorum:1}];
const input={expectedVersion:0,enabled:true,format:2,stages};
function fixture(){
 const calls:{sql:string;values:unknown[]}[]=[];let connections=0;
 const client={async query(sql:string,values:unknown[]=[]){calls.push({sql,values});if(sql.includes('preview_production_approval_policy'))return{rows:[{result:{eventId:event,version:0,document:{format:2},reviewFingerprint:'a'.repeat(64)}}]};return{rows:[]};},release(){}};
 const app=buildApi({pool:{connect:async()=>{connections++;return client;}} as unknown as Pool,authenticateStaff:async()=>({organizationId:org,membershipId:member,userId:member,sessionId:session}),verifyMutationOrigin:async()=>true});
 return{app,calls,get connections(){return connections;}};
}

test('ordered policy validation preserves the explicit format and stage order while normalizing identity casing',async()=>{
 const f=fixture();try{
  const response=await f.app.inject({method:'POST',url:root+'/policy/preview',payload:input});assert.equal(response.statusCode,200,response.body);
  const query=f.calls.find(call=>call.sql.includes('preview_production_approval_policy'));assert.ok(query);assert.deepEqual(query.values.slice(0,4),[org,member,session,event]);
  const normalized=JSON.parse(String(query.values[4]));assert.equal(normalized.format,2);assert.deepEqual(normalized.stages.map((stage:{stageId:string})=>stage.stageId),stages.map(stage=>stage.stageId.toLowerCase()));
  assert.deepEqual(normalized.stages[0].reviewerMembershipIds,[...stages[0]!.reviewerMembershipIds].map(id=>id.toLowerCase()).sort());assert.equal(f.connections,1);
 }finally{await f.app.close();}
});

test('ordered policy boundary rejects nested coercion, mixed formats and caller-supplied authority before SQL',async()=>{
 const f=fixture();try{
  const invalid=[{...input,format:'2'},{...input,format:3},{...input,reviewerMembershipIds:[],quorum:1},{...input,actorMembershipId:member},{...input,stages:null},{...input,stages:[{...stages[0],quorum:'1'}]},{...input,stages:[{...stages[0],name:42}]},{...input,stages:[{...stages[0],reviewerMembershipIds:[42]}]},{...input,stages:[{...stages[0],condition:{script:'forbidden'}}]},{...input,stages:[{...stages[0],stageId:0}]}];
  for(const payload of invalid){const response=await f.app.inject({method:'POST',url:root+'/policy/preview',payload});assert.equal(response.statusCode,400,response.body);}
  assert.equal(f.connections,0);
 }finally{await f.app.close();}
});

test('stage decisions require a complete identity/basis pair with exact JSON types',async()=>{
 const f=fixture();try{
  const reviewed={expectedVersion:1,reviewed:true,reason:'Synthetic explicit stage review',decision:'approve'};
  for(const value of [{...reviewed,stageId:stages[0]!.stageId},{...reviewed,stageFingerprint:'a'.repeat(64)},{...reviewed,stageId:stages[0]!.stageId,stageFingerprint:42},{...reviewed,stageId:true,stageFingerprint:'a'.repeat(64)},{...reviewed,stageId:stages[0]!.stageId,stageFingerprint:'a'.repeat(64),priorApprovalId:member},{...reviewed,reviewed:'true'}]){
   const response=await f.app.inject({method:'POST',url:root+'/'+event+'/commands',headers:{'idempotency-key':'synthetic-stage-boundary'},payload:{commandId:event,action:'decide',input:value}});assert.equal(response.statusCode,400,response.body);
  }
  assert.equal(f.connections,0);
 }finally{await f.app.close();}
});

test('approval GET framing and malformed page filters are rejected before any database connection',async()=>{
 const f=fixture();try{
  for(const suffix of ['?offset=01','?offset=0&offset=1','?offset=-1','?offset=100001','?actorMembershipId='+member])assert.equal((await f.app.inject({method:'GET',url:root+suffix})).statusCode,400,suffix);
  assert.equal((await f.app.inject({method:'GET',url:root,payload:{forbidden:true},headers:{'content-type':'application/json'}})).statusCode,400);
  assert.equal(f.connections,0);
 }finally{await f.app.close();}
});
