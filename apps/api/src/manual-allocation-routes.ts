import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import type {PoolClient} from 'pg';
import type {ApiDependencies} from './server.js';
import type {StaffPrincipal} from './session-auth.js';
import type {ManualAllocationSaveBody,ManualAllocationReviewBody,ManualAllocationPublishBody,ManualAllocationStateBody,ManualAllocationLockBody,EventSeatingEnableBody} from '../../../packages/contracts/manual-allocation.js';
import {isUuid} from './uuid.js';

type Operation=(client:PoolClient)=>Promise<Record<string,unknown>>;
type Runner=(request:FastifyRequest,reply:FastifyReply,operation:string,body:unknown,command:Operation,
 authorizeReplay:(client:PoolClient)=>Promise<void>,status?:number,authorizeCommit?:(client:PoolClient)=>Promise<void>)=>Promise<unknown>;
type Fail=(status:number,code:string,title:string)=>Error;
type EventScope={organizationId:string;eventId:string};
type Target=EventScope&{sessionId:string};
const uuid={type:'string',pattern:'^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$'};
const nullableId={anyOf:[uuid,{type:'null'}]};
const hash={type:'string',pattern:'^[a-f0-9]{64}$'};
const targetId={type:'string',pattern:'^(?:room|[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12})$'};
const object=(properties:Record<string,unknown>)=>({type:'object',required:Object.keys(properties),properties,additionalProperties:false});
const emptyQuery={type:'object',additionalProperties:false};
const pageQuery={type:'object',properties:{offset:{type:'integer',minimum:0,maximum:100000}},additionalProperties:false};
const heads={expectedHeadRevisionId:nullableId,expectedPublishedRevisionId:nullableId};
const reviewFields={...heads,expectedContextHash:hash};
const assignments={type:'array',maxItems:5000,items:object({participationId:uuid,targetId})};
const saveFields={...reviewFields,assignments};
const stateFields={...heads,reason:{type:'string',minLength:2,maxLength:2000,pattern:'^[^\\u0000-\\u001f\\u007f]+$'},confirmed:{type:'boolean',const:true}};
const commandFields={commandId:uuid};
const reasonField={type:'string',minLength:2,maxLength:2000,pattern:'^[^\\u0000-\\u001f\\u007f]+$'};
const bodyLimit=1024*1024;

export function registerManualAllocationRoutes(server:FastifyInstance,deps:ApiDependencies,fail:Fail,command:Runner,translate:(error:unknown)=>Error):void{
 const args=(p:StaffPrincipal)=>[p.organizationId,p.membershipId,p.sessionId];
 function principal(request:FastifyRequest,org:string):StaffPrincipal{
  const p=request.staffPrincipal;
  if(!p?.sessionId||!isUuid(p.sessionId))throw fail(401,'UNAUTHENTICATED','Sign in again.');
  if(p.organizationId.toLowerCase()!==org.toLowerCase())throw fail(403,'ORGANIZATION_SCOPE_MISMATCH','This workspace is unavailable.');return p;
 }
 function boundary(keys?:string[],queryKeys:string[]=[]){return async(request:FastifyRequest):Promise<void>=>{
  function exact(value:unknown,allowed:string[]):void{
   if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.includes(key)))
    throw fail(400,'VALIDATION_FAILED','Only documented allocation fields are accepted.');
  }
  exact(request.query,queryKeys);
  if(keys){exact(request.body,keys);const body=request.body as Record<string,unknown>;
   if(Array.isArray(body.assignments))for(const row of body.assignments)exact(row,['participationId','targetId']);
  }else if(request.body!==undefined)throw fail(400,'VALIDATION_FAILED','This read has no request body.');
 };}
 async function sql(c:PoolClient,query:string,values:unknown[]):Promise<Record<string,unknown>>{
  const result=(await c.query<{result:Record<string,unknown>}>(query,values)).rows[0]?.result;
  if(!result||typeof result!=='object'||Array.isArray(result))throw fail(500,'MANUAL_ALLOCATION_FAILED','The allocation result is unavailable. Retry the original submission if its outcome is uncertain.');return result;
 }
 async function transaction(p:StaffPrincipal,operation:Operation):Promise<Record<string,unknown>>{
  const c=await deps.pool.connect();try{
   await c.query('BEGIN');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[p.organizationId,p.membershipId]);
   await c.query("SET LOCAL statement_timeout='15s'");const result=await operation(c);await c.query('COMMIT');return result;
  }catch(error){await c.query('ROLLBACK');throw translate(error);}finally{c.release();}
 }
 async function write(request:FastifyRequest,reply:FastifyReply,p:StaffPrincipal,event:string,session:string|null,action:string,
  body:{commandId:string},meaning:Record<string,unknown>,operation:Operation):Promise<unknown>{
  let createdNow=false;const operationId='event.manual_allocation.'+action;
  // Match the canonical SQL uuid parameters without rewriting JSON arrays or
  // textual targets: those retain the original command's exact meaning.
  meaning={...meaning};
  for(const field of ['expectedHeadRevisionId','expectedPublishedRevisionId','reviewId','participationId','expectedLockId'])
   if(typeof meaning[field]==='string')meaning[field]=meaning[field].toLowerCase();
  const key=typeof request.headers['idempotency-key']==='string'?request.headers['idempotency-key']:'';
  const verify=async(c:PoolClient,fresh:boolean):Promise<void>=>{
   await c.query("SET LOCAL statement_timeout='15s'");
   const receipt=await sql(c,'SELECT eogp.recover_manual_allocation_command($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::text,$8::jsonb,$9::boolean) result',
    [...args(p),event,session,body.commandId,action,JSON.stringify(meaning),fresh]);
   const checked=await c.query<{matches:boolean}>("SELECT response_status=200 AND response_body=jsonb_build_object('data',$5::jsonb) matches FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id=$3 AND idempotency_key=$4",[p.organizationId,p.membershipId,operationId,key,JSON.stringify(receipt)]);
   if(checked.rows[0]?.matches!==true)throw fail(409,'MANUAL_ALLOCATION_RECOVERY_CONFLICT','The cached reply does not match the recorded allocation command.');
  };
  return command(request,reply,operationId,{eventId:event,sessionId:session,...body},async c=>{
   await c.query("SET LOCAL statement_timeout='15s'");const result=await operation(c);
   if(typeof result.createdNow!=='boolean'||!result.receipt||typeof result.receipt!=='object'||Array.isArray(result.receipt))throw fail(500,'MANUAL_ALLOCATION_FAILED','The recorded allocation reply is unavailable. Retry the original submission.');
   createdNow=result.createdNow;return result.receipt as Record<string,unknown>;
  },c=>verify(c,false),200,c=>verify(c,createdNow));
 }
 const eventParams=object({organizationId:uuid,eventId:uuid}),targetParams=object({organizationId:uuid,eventId:uuid,sessionId:uuid});
 const eventRoot='/organizations/:organizationId/events/:eventId';
 const root=eventRoot+'/sessions/:sessionId/manual-allocation';
 server.get<{Params:{organizationId:string};Querystring:{offset?:number}}>('/organizations/:organizationId/allocation/events',{
  preValidation:boundary(undefined,['offset']),schema:{params:object({organizationId:uuid}),querystring:pageQuery},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId);return{data:await transaction(p,c=>sql(c,'SELECT eogp.list_manual_allocation_events($1::uuid,$2::uuid,$3::uuid,$4::integer) result',[...args(p),request.query.offset??0]))};});
 server.get<{Params:EventScope;Querystring:{offset?:number}}>(eventRoot+'/allocation/sessions',{
  preValidation:boundary(undefined,['offset']),schema:{params:eventParams,querystring:pageQuery},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId);return{data:await transaction(p,c=>sql(c,'SELECT eogp.list_manual_allocation_sessions($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer) result',[...args(p),request.params.eventId,request.query.offset??0]))};});
 server.get<{Params:Target;Querystring:{offset?:number}}>(root,{
  preValidation:boundary(undefined,['offset']),schema:{params:targetParams,querystring:pageQuery},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),t=request.params;return{data:await transaction(p,c=>sql(c,'SELECT eogp.read_manual_allocation_workspace($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::integer) result',[...args(p),t.eventId,t.sessionId,request.query.offset??0]))};});
 server.get<{Params:Target&{revisionId:string}}>(root+'/revisions/:revisionId',{
  preValidation:boundary(),schema:{params:object({organizationId:uuid,eventId:uuid,sessionId:uuid,revisionId:uuid}),querystring:emptyQuery},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),t=request.params;return{data:await transaction(p,c=>sql(c,'SELECT eogp.read_manual_allocation_revision($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid) result',[...args(p),t.eventId,t.sessionId,t.revisionId]))};});
 server.post<{Params:Target;Body:Omit<ManualAllocationSaveBody,'commandId'|'reason'>}>(root+'/preview',{
  bodyLimit,preValidation:boundary(Object.keys(saveFields)),schema:{params:targetParams,querystring:emptyQuery,body:object(saveFields)},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),t=request.params,b=request.body;return{data:await transaction(p,c=>sql(c,'SELECT eogp.preview_manual_allocation($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::text,$9::jsonb) result',[...args(p),t.eventId,t.sessionId,b.expectedHeadRevisionId,b.expectedPublishedRevisionId,b.expectedContextHash,JSON.stringify(b.assignments)]))};});
 server.post<{Params:Target;Body:ManualAllocationSaveBody}>(root+'/draft',{
  bodyLimit,preValidation:boundary([...Object.keys(saveFields),'commandId','reason']),schema:{params:targetParams,querystring:emptyQuery,body:object({...saveFields,...commandFields,reason:reasonField})},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),t=request.params,b=request.body;const{commandId,...meaning}=b;return write(request,reply,p,t.eventId,t.sessionId,'draft.save',b,meaning,c=>sql(c,'SELECT eogp.save_manual_allocation($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::uuid,$9::text,$10::jsonb,$11::text) result',[...args(p),t.eventId,t.sessionId,commandId,b.expectedHeadRevisionId,b.expectedPublishedRevisionId,b.expectedContextHash,JSON.stringify(b.assignments),b.reason]));});
 server.post<{Params:Target;Body:ManualAllocationReviewBody}>(root+'/review',{
  preValidation:boundary(Object.keys(reviewFields)),schema:{params:targetParams,querystring:emptyQuery,body:object(reviewFields)},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),t=request.params,b=request.body;return{data:await transaction(p,c=>sql(c,'SELECT eogp.review_manual_allocation($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::text) result',[...args(p),t.eventId,t.sessionId,b.expectedHeadRevisionId,b.expectedPublishedRevisionId,b.expectedContextHash]))};});
 const publishFields={...reviewFields,...commandFields,reviewId:uuid,fingerprint:hash,acknowledgedUnassignedIds:{type:'array',maxItems:5000,uniqueItems:true,items:uuid},confirmed:{type:'boolean',const:true}};
 server.post<{Params:Target;Body:ManualAllocationPublishBody}>(root+'/publish',{
  bodyLimit,preValidation:boundary(Object.keys(publishFields)),schema:{params:targetParams,querystring:emptyQuery,body:object(publishFields)},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),t=request.params,b=request.body;const{commandId,...meaning}=b;return write(request,reply,p,t.eventId,t.sessionId,'plan.publish',b,meaning,c=>sql(c,'SELECT eogp.publish_manual_allocation($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::uuid,$9::text,$10::uuid,$11::text,$12::jsonb,$13::boolean) result',[...args(p),t.eventId,t.sessionId,commandId,b.expectedHeadRevisionId,b.expectedPublishedRevisionId,b.expectedContextHash,b.reviewId,b.fingerprint,JSON.stringify(b.acknowledgedUnassignedIds),b.confirmed]));});
 for(const[action,suffix]of[['draft.discard','/draft/discard'],['plan.withdraw','/publication/withdraw']]as const)server.post<{Params:Target;Body:ManualAllocationStateBody}>(root+suffix,{
  preValidation:boundary([...Object.keys(stateFields),'commandId']),schema:{params:targetParams,querystring:emptyQuery,body:object({...stateFields,...commandFields})},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),t=request.params,b=request.body;const{commandId,...meaning}=b;return write(request,reply,p,t.eventId,t.sessionId,action,b,meaning,c=>sql(c,'SELECT eogp.change_manual_allocation_state($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::uuid,$9::text,$10::text,$11::boolean) result',[...args(p),t.eventId,t.sessionId,commandId,b.expectedHeadRevisionId,b.expectedPublishedRevisionId,action,b.reason,b.confirmed]));});
 const lockFields={...stateFields,...commandFields,participationId:uuid,targetId,expectedLockId:nullableId};
 for(const[action,suffix]of[['placement.lock','/placements/lock'],['placement.unlock','/placements/unlock']]as const)server.post<{Params:Target;Body:ManualAllocationLockBody}>(root+suffix,{
  preValidation:boundary(Object.keys(lockFields)),schema:{params:targetParams,querystring:emptyQuery,body:object(lockFields)},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),t=request.params,b=request.body;const{commandId,...meaning}=b;return write(request,reply,p,t.eventId,t.sessionId,action,b,meaning,c=>sql(c,'SELECT eogp.change_manual_allocation_lock($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::uuid,$9::text,$10::uuid,$11::text,$12::uuid,$13::text,$14::boolean) result',[...args(p),t.eventId,t.sessionId,commandId,b.expectedHeadRevisionId,b.expectedPublishedRevisionId,action,b.participationId,b.targetId,b.expectedLockId,b.reason,b.confirmed]));});
 server.get<{Params:EventScope}>(eventRoot+'/seating',{
  preValidation:boundary(),schema:{params:eventParams,querystring:emptyQuery},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId);return{data:await transaction(p,c=>sql(c,'SELECT eogp.read_event_seating_state($1::uuid,$2::uuid,$3::uuid,$4::uuid) result',[...args(p),request.params.eventId]))};});
 server.post<{Params:EventScope;Body:EventSeatingEnableBody}>(eventRoot+'/seating/enable',{
  preValidation:boundary(['commandId','confirmed']),schema:{params:eventParams,querystring:emptyQuery,body:object({...commandFields,confirmed:{type:'boolean',const:true}})},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),b=request.body;return write(request,reply,p,request.params.eventId,null,'seating.enable',b,{confirmed:b.confirmed},c=>sql(c,'SELECT eogp.enable_event_seating($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::boolean) result',[...args(p),request.params.eventId,b.commandId,b.confirmed]));});
}
