import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import type {Pool} from 'pg';
import {registerEventPlanRoutes} from '../src/event-plan-routes.js';
const org='10000000-0000-4000-8000-000000000001',actor='10000000-0000-4000-8000-000000000002';
const session='10000000-0000-4000-8000-000000000003',event='10000000-0000-4000-8000-000000000004';
const eventSession='10000000-0000-4000-8000-000000000005',revision='10000000-0000-4000-8000-000000000006';
const commandId='10000000-0000-4000-8000-000000000007',reviewId='10000000-0000-4000-8000-000000000008';
const path=`/organizations/${org}/events/${event}/sessions/${eventSession}/plan`;
const choices={revisionId:revision,capacityConfirmationId:reviewId,layerIds:[],allocationMode:'zone',expectedApprovalId:null};
function fixture(){
  const calls:{sql:string;values:unknown[]}[]=[];let connections=0,createdNow=true,malformed=false;
  const client={async query(sql:string,values:unknown[]=[]){
    calls.push({sql,values});
    if(sql.includes('eogp.')){
      assert.deepEqual(values.slice(0,3),[org,actor,session]);
      if(sql.includes('adopt_native_event_plan')||sql.includes('withdraw_native_event_plan'))return {rows:[{result:malformed?{receipt:{approvalId:commandId}}:{receipt:{approvalId:commandId},createdNow}}]};
      return {rows:[{result:{synthetic:true}}]};
    }
    return {rows:[]};
  },release(){}};
  const app=Fastify();
  app.decorateRequest('staffPrincipal',null);
  app.addHook('onRequest',async request=>{request.staffPrincipal={organizationId:org,membershipId:actor,userId:actor,sessionId:session};});
  const fail=(statusCode:number,code:string,title:string)=>Object.assign(new Error(title),{statusCode,code});
  const pool={connect:async()=>{connections++;return client;}} as unknown as Pool;
  // Exercise route wiring only. Full canonical idempotency/CSRF runs in HTTP acceptance.
  registerEventPlanRoutes(app,{pool,authenticateStaff:async()=>({organizationId:org,membershipId:actor,userId:actor,sessionId:session}),verifyMutationOrigin:async()=>true},fail,async(_req,_reply,_operation,_body,operation,_replay,_status,final)=>{
    const c=await pool.connect();try{const result=await operation(c);await final?.(c);return {data:result};}finally{c.release();}
  },error=>error as Error);
  return {app,calls,get connections(){return connections;},recover(){createdNow=false;},malform(){malformed=true;}};
}
test('planning boundary rejects caller authority, implicit confirmation and duplicate normalized layers before connecting',async()=>{
  const f=fixture();try{
    for(const payload of [{...choices,sessionId:session},{...choices,sourceLinks:{}},{...choices,layerIds:[revision,revision.toUpperCase()]},{...choices,allocationMode:'automatic'}]){
      const response=await f.app.inject({method:'POST',url:path+'/review',payload});assert.equal(response.statusCode,400,response.body);
    }
    assert.equal((await f.app.inject({method:'GET',url:path+'?actorId='+actor})).statusCode,400);
    assert.equal((await f.app.inject({method:'GET',url:path.replace(org,reviewId)})).statusCode,403);
    const payload={...choices,commandId,reviewId,fingerprint:'a'.repeat(64),confirmed:false};
    assert.equal((await f.app.inject({method:'POST',url:path+'/adopt',payload})).statusCode,400);
    assert.equal(f.connections,0);
  }finally{await f.app.close();}
});
test('planning reads/reviews bind actual session and target without invoking a durable command',async()=>{
  const f=fixture();try{
    for(const request of [{method:'GET' as const,url:path},{method:'POST' as const,url:path+'/review',payload:choices}]){
      const response=await f.app.inject(request);assert.equal(response.statusCode,200,response.body);assert.match(String(response.headers['cache-control']),/no-store/);
    }
    assert.deepEqual(f.calls.find(x=>x.sql.includes('review_native_event_plan'))?.values,[org,actor,session,event,eventSession,revision,reviewId,[],'zone',null]);
    assert.ok(!f.calls.some(x=>x.sql.includes('adopt_native_event_plan')));
    const uses=await f.app.inject({method:'GET',url:`/organizations/${org}/layouts/${revision}/plan-approvals`});assert.equal(uses.statusCode,200);
  }finally{await f.app.close();}
});
test('adoption strips trusted outcome metadata and selects strict fresh versus retained final checks',async()=>{
  const f=fixture();try{
    const request={method:'POST' as const,url:path+'/adopt',payload:{...choices,commandId,reviewId,fingerprint:'a'.repeat(64),confirmed:true}};
    const first=await f.app.inject(request);assert.equal(first.statusCode,200,first.body);assert.deepEqual(first.json(),{data:{approvalId:commandId}});
    assert.equal(f.calls.at(-1)?.values.at(-1),true);
    f.recover();assert.equal((await f.app.inject(request)).statusCode,200);assert.equal(f.calls.at(-1)?.values.at(-1),false);
    f.malform();assert.equal((await f.app.inject(request)).statusCode,500,'Missing database outcome metadata was accepted');
  }finally{await f.app.close();}
});
test('withdrawal uses source-only command with exact original reason and final authority callback',async()=>{
  const f=fixture();try{
    const response=await f.app.inject({method:'POST',url:`/organizations/${org}/plan-approvals/${reviewId}/withdraw`,payload:{commandId,reason:'Synthetic source withdrawal',confirmed:true}});
    assert.equal(response.statusCode,200,response.body);assert.deepEqual(response.json(),{data:{approvalId:commandId}});
    assert.deepEqual(f.calls.find(x=>x.sql.includes('withdraw_native_event_plan'))?.values,[org,actor,session,reviewId,commandId,'Synthetic source withdrawal',true]);
    assert.ok(f.calls.at(-1)?.sql.includes('assert_native_event_plan_withdrawal_final'));
  }finally{await f.app.close();}
});
