import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import type {PoolClient} from 'pg';
import type {ApiDependencies} from './server.js';
import type {StaffPrincipal} from './session-auth.js';
import type {EventPlanChoices,EventPlanAdoptBody,EventPlanWithdrawBody} from '../../../packages/contracts/event-plan.js';
import {isUuid} from './uuid.js';

type Operation=(client:PoolClient)=>Promise<Record<string,unknown>>;
type Runner=(request:FastifyRequest,reply:FastifyReply,operation:string,body:unknown,command:Operation,
  authorizeReplay:(client:PoolClient)=>Promise<void>,status?:number,authorizeCommit?:(client:PoolClient)=>Promise<void>)=>Promise<unknown>;
type Fail=(status:number,code:string,title:string)=>Error;
type Target={organizationId:string;eventId:string;sessionId:string};
const uuid={type:'string',pattern:'^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$'};
const optionalId={anyOf:[uuid,{type:'null'}]};
const emptyQuery={type:'object',additionalProperties:false};
const object=(properties:Record<string,unknown>)=>({type:'object',required:Object.keys(properties),properties,additionalProperties:false});
const choices={revisionId:uuid,capacityConfirmationId:uuid,
  layerIds:{type:'array',maxItems:16,uniqueItems:true,items:uuid},
  allocationMode:{type:'string',enum:['zone','precise_position','capacity_pool']},expectedApprovalId:optionalId};

/** ADR0084: current scoped authority is independently enforced in each database operation. */
export function registerEventPlanRoutes(server:FastifyInstance,deps:ApiDependencies,fail:Fail,command:Runner,translate:(error:unknown)=>Error):void {
  const args=(p:StaffPrincipal)=>[p.organizationId,p.membershipId,p.sessionId];
  function principal(request:FastifyRequest,org:string):StaffPrincipal {
    const p=request.staffPrincipal;
    if(!p?.sessionId||!isUuid(p.sessionId))throw fail(401,'UNAUTHENTICATED','Sign in again.');
    if(p.organizationId.toLowerCase()!==org.toLowerCase())throw fail(403,'ORGANIZATION_SCOPE_MISMATCH','This workspace is unavailable.');
    return p;
  }
  function boundary(keys?:string[],queryKeys:string[]=[]) {
    return async(request:FastifyRequest):Promise<void>=>{
      function exact(value:unknown,allowed:string[]):void {
        if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.includes(key)))
          throw fail(400,'VALIDATION_FAILED','Only documented planning fields are accepted.');
      }
      exact(request.query,queryKeys);
      if(keys)exact(request.body,keys);
      else if(request.body!==undefined)throw fail(400,'VALIDATION_FAILED','This read has no request body.');
      if(keys?.includes('layerIds')){
        const layers=(request.body as Record<string,unknown>).layerIds;
        if(Array.isArray(layers)&&layers.every(x=>typeof x==='string')&&new Set(layers.map(x=>x.toLowerCase())).size!==layers.length)
          throw fail(400,'VALIDATION_FAILED','Select each layer once.');
      }
    };
  }
  async function sql(c:PoolClient,query:string,values:unknown[]):Promise<Record<string,unknown>> {
    const result=(await c.query<{result:Record<string,unknown>}>(query,values)).rows[0]?.result;
    if(!result||typeof result!=='object'||Array.isArray(result))throw fail(500,'EVENT_PLAN_FAILED','The planning result is unavailable. Retry the original submission if its outcome is uncertain.');
    return result;
  }
  async function transaction(p:StaffPrincipal,operation:Operation):Promise<Record<string,unknown>> {
    const c=await deps.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[p.organizationId,p.membershipId]);
      const result=await operation(c);await c.query('COMMIT');return result;
    }catch(error){await c.query('ROLLBACK');throw translate(error);}finally{c.release();}
  }
  const targetParams=object({organizationId:uuid,eventId:uuid,sessionId:uuid});
  const root='/organizations/:organizationId/events/:eventId/sessions/:sessionId/plan';
  server.get<{Params:Target;Querystring:{approvalId?:string;offset?:number}}>(root,{
    preValidation:boundary(undefined,['approvalId','offset']),schema:{params:targetParams,
      querystring:{type:'object',properties:{approvalId:uuid,offset:{type:'integer',minimum:0,maximum:100000}},additionalProperties:false}},
  },async(request,reply)=>{
    reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId);
    const t=request.params;
    return {data:await transaction(p,c=>sql(c,'SELECT eogp.read_native_event_plan($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::integer) AS result',
      [...args(p),t.eventId,t.sessionId,request.query.approvalId??null,request.query.offset??0]))};
  });
  server.post<{Params:Target;Body:EventPlanChoices}>(root+'/review',{
    preValidation:boundary(Object.keys(choices)),schema:{params:targetParams,querystring:emptyQuery,body:object(choices)},
  },async(request,reply)=>{
    reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),b=request.body,t=request.params;
    return {data:await transaction(p,c=>sql(c,'SELECT eogp.review_native_event_plan($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::uuid[],$9::text,$10::uuid) AS result',
      [...args(p),t.eventId,t.sessionId,b.revisionId,b.capacityConfirmationId,b.layerIds,b.allocationMode,b.expectedApprovalId]))};
  });
  const adoptFields={...choices,commandId:uuid,reviewId:uuid,fingerprint:{type:'string',pattern:'^[a-f0-9]{64}$'},confirmed:{type:'boolean',const:true}};
  server.post<{Params:Target;Body:EventPlanAdoptBody}>(root+'/adopt',{
    preValidation:boundary(Object.keys(adoptFields)),schema:{params:targetParams,querystring:emptyQuery,body:object(adoptFields)},
  },async(request,reply)=>{
    reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),b=request.body,t=request.params;
    let createdNow=false;
    const final=(fresh:boolean)=>async(c:PoolClient)=>{await c.query('SELECT eogp.assert_native_event_plan_command_final($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::boolean)',[...args(p),b.commandId,fresh]);};
    return command(request,reply,'event.native_plan.adopt',{eventId:t.eventId,sessionId:t.sessionId,...b},async c=>{
      const result=await sql(c,'SELECT eogp.adopt_native_event_plan($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::uuid[],$9::text,$10::uuid,$11::uuid,$12::text,$13::uuid,$14::boolean) AS result',
        [...args(p),t.eventId,t.sessionId,b.revisionId,b.capacityConfirmationId,b.layerIds,b.allocationMode,b.expectedApprovalId,b.reviewId,b.fingerprint,b.commandId,b.confirmed]);
      if(typeof result.createdNow!=='boolean'||!result.receipt||typeof result.receipt!=='object'||Array.isArray(result.receipt))throw fail(500,'EVENT_PLAN_FAILED','The planning receipt is unavailable. Retry the original submission.');
      createdNow=result.createdNow;return result.receipt as Record<string,unknown>;
    },final(false),200,async c=>final(createdNow)(c));
  });
  const uses='/organizations/:organizationId/layouts/:revisionId/plan-approvals';
  server.get<{Params:{organizationId:string;revisionId:string};Querystring:{offset?:number}}>(uses,{
    preValidation:boundary(undefined,['offset']),schema:{params:object({organizationId:uuid,revisionId:uuid}),
      querystring:{type:'object',properties:{offset:{type:'integer',minimum:0,maximum:100000}},additionalProperties:false}},
  },async(request,reply)=>{
    reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId);
    return {data:await transaction(p,c=>sql(c,'SELECT eogp.list_native_event_plan_source_approvals($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer) AS result',[...args(p),request.params.revisionId,request.query.offset??0]))};
  });
  const withdrawFields={commandId:uuid,reason:{type:'string',minLength:2,maxLength:2000},confirmed:{type:'boolean',const:true}};
  server.post<{Params:{organizationId:string;approvalId:string};Body:EventPlanWithdrawBody}>('/organizations/:organizationId/plan-approvals/:approvalId/withdraw',{
    preValidation:boundary(Object.keys(withdrawFields)),schema:{params:object({organizationId:uuid,approvalId:uuid}),querystring:emptyQuery,body:object(withdrawFields)},
  },async(request,reply)=>{
    reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),b=request.body;
    const final=async(c:PoolClient)=>{await c.query('SELECT eogp.assert_native_event_plan_withdrawal_final($1::uuid,$2::uuid,$3::uuid,$4::uuid)',[...args(p),b.commandId]);};
    return command(request,reply,'venue.native_plan.withdraw',{approvalId:request.params.approvalId,...b},async c=>{
      const result=await sql(c,'SELECT eogp.withdraw_native_event_plan($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::text,$7::boolean) AS result',
        [...args(p),request.params.approvalId,b.commandId,b.reason,b.confirmed]);
      if(typeof result.createdNow!=='boolean'||!result.receipt||typeof result.receipt!=='object'||Array.isArray(result.receipt))throw fail(500,'EVENT_PLAN_FAILED','The withdrawal receipt is unavailable. Retry the original submission.');
      return result.receipt as Record<string,unknown>;
    },final,200,final);
  });
}

import type {components} from './generated/openapi.js';
type Assert<T extends true>=T;
type Same<A,B>=A extends B?B extends A?true:false:false;
type _EventPlanTarget=Assert<Same<import('../../../packages/contracts/event-plan.js').EventPlanTarget,components['schemas']['EventPlanTarget']>>;
type _EventPlanChoices=Assert<Same<import('../../../packages/contracts/event-plan.js').EventPlanChoices,components['schemas']['EventPlanChoices']>>;
type _EventPlanProposal=Assert<Same<import('../../../packages/contracts/event-plan.js').EventPlanProposal,components['schemas']['EventPlanProposal']>>;
type _EventPlanReview=Assert<Same<import('../../../packages/contracts/event-plan.js').EventPlanReview,components['schemas']['EventPlanReview']>>;
type _EventPlanAdoptBody=Assert<Same<import('../../../packages/contracts/event-plan.js').EventPlanAdoptBody,components['schemas']['EventPlanAdoptBody']>>;
type _EventPlanReceipt=Assert<Same<import('../../../packages/contracts/event-plan.js').EventPlanReceipt,components['schemas']['EventPlanReceipt']>>;
type _EventPlanWithdrawal=Assert<Same<import('../../../packages/contracts/event-plan.js').EventPlanWithdrawal,components['schemas']['EventPlanWithdrawal']>>;
type _EventPlanWithdrawBody=Assert<Same<import('../../../packages/contracts/event-plan.js').EventPlanWithdrawBody,components['schemas']['EventPlanWithdrawBody']>>;
type _EventPlanHistoryItem=Assert<Same<import('../../../packages/contracts/event-plan.js').EventPlanHistoryItem,components['schemas']['EventPlanHistoryItem']>>;
type _EventPlanSelection=Assert<Same<import('../../../packages/contracts/event-plan.js').EventPlanSelection,components['schemas']['EventPlanSelection']>>;
type _EventPlanWorkspace=Assert<Same<import('../../../packages/contracts/event-plan.js').EventPlanWorkspace,components['schemas']['EventPlanWorkspace']>>;
type _EventPlanSourceApproval=Assert<Same<import('../../../packages/contracts/event-plan.js').EventPlanSourceApproval,components['schemas']['EventPlanSourceApproval']>>;
type _EventPlanSourceUses=Assert<Same<import('../../../packages/contracts/event-plan.js').EventPlanSourceUses,components['schemas']['EventPlanSourceUses']>>;
type _Projection=Assert<Same<import('../../../packages/contracts/event-plan-projection.js').EventPlanProjection,components['schemas']['EventPlanProjection']>>;
