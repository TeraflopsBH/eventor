import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import type {PoolClient} from 'pg';
import type {ApiDependencies} from './server.js';
import type {StaffPrincipal} from './session-auth.js';
import type {EventSetupSaveBody,EventSetupApplyBody,EventSetupMode} from '../../../packages/contracts/event-setup.js';
import type {components} from './generated/openapi.js';
import {isUuid} from './uuid.js';

type Operation=(client:PoolClient)=>Promise<Record<string,unknown>>;
export type EventSetupCommandRunner=(request:FastifyRequest,reply:FastifyReply,operation:string,body:unknown,
 command:Operation,authorizeReplay:(client:PoolClient)=>Promise<void>,status?:number,authorizeCommit?:(client:PoolClient)=>Promise<void>)=>Promise<unknown>;
type Scope={organizationId:string;draftId:string};
type Fail=(status:number,code:string,title:string)=>Error;
const uuid={type:'string',pattern:'^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$'};
// Keep the shared request shapes aligned with generated OpenAPI declarations.
type Assert<T extends true>=T;
type _SaveContract=Assert<EventSetupSaveBody extends components['schemas']['EventSetupSaveBody']?components['schemas']['EventSetupSaveBody'] extends EventSetupSaveBody?true:false:false>;
type _ApplyContract=Assert<EventSetupApplyBody extends components['schemas']['EventSetupApplyBody']?components['schemas']['EventSetupApplyBody'] extends EventSetupApplyBody?true:false:false>;
const revision={type:'integer',minimum:1,maximum:2147483647};
const modes={type:'string',enum:['quick','guided','advanced']};
const scope={type:'object',required:['organizationId'],properties:{organizationId:uuid},additionalProperties:false};
const draftScope={type:'object',required:['organizationId','draftId'],properties:{organizationId:uuid,draftId:uuid},additionalProperties:false};
const emptyQuery={type:'object',additionalProperties:false};
const instant={anyOf:[{type:'string',format:'date-time',maxLength:40},{type:'null'}]};
const inputSchema={type:'object',additionalProperties:false,
 required:['title','eventCode','timezoneName','startsAtLocal','endsAtLocal','startsAt','endsAt','guestRegistryEnabled'],properties:{
  title:{type:'string',maxLength:250},eventCode:{type:'string',maxLength:80},timezoneName:{type:'string',minLength:2,maxLength:80},
  startsAtLocal:{type:'string',maxLength:16},endsAtLocal:{type:'string',maxLength:16},startsAt:instant,endsAt:instant,guestRegistryEnabled:{type:'boolean'},
 }};

export function registerEventSetupRoutes(server:FastifyInstance,deps:ApiDependencies,fail:Fail,command:EventSetupCommandRunner,translate:(error:unknown)=>Error):void {
 function boundary(bodyKeys?:string[],queryKeys:string[]=[]){
  return async(request:FastifyRequest):Promise<void>=>{
   const exact=(value:unknown,allowed:string[])=>{
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.includes(key)))
     throw fail(400,'VALIDATION_FAILED','Only the documented setup fields are accepted.');
   };
   exact(request.query,queryKeys);
   if(bodyKeys){exact(request.body,bodyKeys);
    if(bodyKeys.includes('input')){
     const input=(request.body as {input?:unknown}).input;exact(input,Object.keys(inputSchema.properties));
     if(Object.values(input as Record<string,unknown>).some(value=>typeof value==='string'&&/[\p{Cc}\p{Cs}]/u.test(value)))
      throw fail(400,'VALIDATION_FAILED','Setup text cannot contain control or invalid Unicode characters.');
    }
   }
  };
 }
 function principal(request:FastifyRequest,organization:string):StaffPrincipal {
  const p=request.staffPrincipal;
  if(!p?.sessionId||!isUuid(p.sessionId))throw fail(401,'UNAUTHENTICATED','Sign in again.');
  if(p.organizationId.toLowerCase()!==organization.toLowerCase())throw fail(403,'ORGANIZATION_SCOPE_MISMATCH','This workspace is unavailable.');
  return p;
 }
 const args=(p:StaffPrincipal)=>[p.organizationId,p.membershipId,p.sessionId];
 async function sql(client:PoolClient,statement:string,values:unknown[]):Promise<Record<string,unknown>> {
  const result=(await client.query<{result:Record<string,unknown>}>(statement,values)).rows[0]?.result;
  if(!result||typeof result!=='object'||Array.isArray(result))throw fail(500,'EVENT_SETUP_FAILED','Setup could not be completed. Retry the same submission if its result is uncertain.');
  return result;
 }
 async function transaction(p:StaffPrincipal,operation:Operation):Promise<Record<string,unknown>> {
  const client=await deps.pool.connect();
  try {
   await client.query('BEGIN');
   await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[p.organizationId,p.membershipId]);
   const result=await operation(client);await client.query('COMMIT');return result;
  } catch(error){await client.query('ROLLBACK');throw translate(error);}finally{client.release();}
 }
 const read=(c:PoolClient,p:StaffPrincipal,id:string|null,offset=0)=>sql(c,'SELECT eogp.read_event_setup($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer) AS result',[...args(p),id,offset]);
 async function currentDraft(c:PoolClient,p:StaffPrincipal,id:string):Promise<void>{await read(c,p,id);}
 async function currentPreference(c:PoolClient,p:StaffPrincipal):Promise<void>{await c.query('SELECT eogp.assert_event_setup_final($1::uuid,$2::uuid,$3::uuid,NULL::uuid,false)',args(p));}
 const root='/organizations/:organizationId/event-setup';
 server.get<{Params:{organizationId:string};Querystring:{offset?:number}}>(root,
  {preValidation:boundary(undefined,['offset']),schema:{params:scope,querystring:{type:'object',properties:{offset:{type:'integer',minimum:0,maximum:100000}},additionalProperties:false}}},
  async(request,reply)=>{const p=principal(request,request.params.organizationId);reply.header('Cache-Control','no-store');
   return {data:await transaction(p,c=>read(c,p,null,request.query.offset??0))};});
 server.get<{Params:Scope}>(root+'/drafts/:draftId',{preValidation:boundary(),schema:{params:draftScope,querystring:emptyQuery}},async(request,reply)=>{
  const p=principal(request,request.params.organizationId);reply.header('Cache-Control','no-store');return {data:await transaction(p,c=>read(c,p,request.params.draftId))};
 });
 server.put<{Params:Scope;Body:EventSetupSaveBody}>(root+'/drafts/:draftId',{
  preValidation:boundary(['expectedRevision','input','mode','step']),
  schema:{params:draftScope,querystring:emptyQuery,body:{type:'object',additionalProperties:false,required:['expectedRevision','input','mode','step'],properties:{
   expectedRevision:{type:'integer',minimum:0,maximum:2147483647},input:inputSchema,mode:modes,step:{type:'string',enum:['basics','schedule','needs','review']},
  }}},
 },async(request,reply)=>{
  const p=principal(request,request.params.organizationId),id=request.params.draftId,b=request.body;reply.header('Cache-Control','no-store');
  const authorize=(c:PoolClient)=>currentDraft(c,p,id);
  return command(request,reply,'event.setup.save',{draftId:id,...b},c=>sql(c,
   'SELECT eogp.save_event_setup($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::jsonb,$7::text,$8::text) AS result',
   [...args(p),id,b.expectedRevision,JSON.stringify(b.input),b.mode,b.step]),authorize,200,authorize);
 });
 server.put<{Params:{organizationId:string};Body:{expectedRevision:number;mode:EventSetupMode}}>(root+'/preference',{
  preValidation:boundary(['expectedRevision','mode']),
  schema:{params:scope,querystring:emptyQuery,body:{type:'object',additionalProperties:false,required:['expectedRevision','mode'],properties:{expectedRevision:{type:'integer',minimum:0,maximum:2147483647},mode:modes}}},
 },async(request,reply)=>{
  const p=principal(request,request.params.organizationId),b=request.body;reply.header('Cache-Control','no-store');const authorize=(c:PoolClient)=>currentPreference(c,p);
  return command(request,reply,'event.setup.preference',b,c=>sql(c,'SELECT eogp.set_event_setup_preference($1::uuid,$2::uuid,$3::uuid,$4::integer,$5::text) AS result',[...args(p),b.expectedRevision,b.mode]),authorize,200,authorize);
 });
 server.post<{Params:Scope;Body:{expectedRevision:number}}>(root+'/drafts/:draftId/review',{
  preValidation:boundary(['expectedRevision']),
  schema:{params:draftScope,querystring:emptyQuery,body:{type:'object',additionalProperties:false,required:['expectedRevision'],properties:{expectedRevision:revision}}},
 },async(request,reply)=>{
  const p=principal(request,request.params.organizationId);reply.header('Cache-Control','no-store');
  return {data:await transaction(p,c=>sql(c,'SELECT eogp.review_event_setup($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer) AS result',[...args(p),request.params.draftId,request.body.expectedRevision]))};
 });
 server.post<{Params:Scope;Body:EventSetupApplyBody}>(root+'/drafts/:draftId/apply',{
  preValidation:boundary(['expectedRevision','reviewId','reviewFingerprint','confirmed']),
  schema:{params:draftScope,querystring:emptyQuery,body:{type:'object',additionalProperties:false,required:['expectedRevision','reviewId','reviewFingerprint','confirmed'],properties:{
   expectedRevision:revision,reviewId:uuid,reviewFingerprint:{type:'string',pattern:'^[a-f0-9]{64}$'},confirmed:{type:'boolean',const:true},
  }}},
 },async(request,reply)=>{
  const p=principal(request,request.params.organizationId),id=request.params.draftId,b=request.body;reply.header('Cache-Control','no-store');let createdNow=false;
  const invoke=(c:PoolClient,recover:boolean)=>sql(c,'SELECT eogp.apply_event_setup($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::uuid,$7::text,$8::boolean,$9::boolean) AS result',
   [...args(p),id,b.expectedRevision,b.reviewId,b.reviewFingerprint,b.confirmed,recover]);
  const recover=async(c:PoolClient)=>{await invoke(c,true);};
  return command(request,reply,'event.setup.apply',{draftId:id,...b},async c=>{
   const result=await invoke(c,false);createdNow=result.createdNow===true;const receipt=result.receipt;
   if(!receipt||typeof receipt!=='object'||Array.isArray(receipt))throw fail(500,'EVENT_SETUP_FAILED','Setup receipt is unavailable. Retry this submission.');
   return receipt as Record<string,unknown>;
  },recover,201,async c=>{
   await recover(c);
   await c.query('SELECT eogp.assert_event_setup_final($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::boolean)',[...args(p),id,createdNow]);
  });
 });
 server.post<{Params:Scope;Body:{expectedRevision:number}}>(root+'/drafts/:draftId/discard',{
  preValidation:boundary(['expectedRevision']),
  schema:{params:draftScope,querystring:emptyQuery,body:{type:'object',additionalProperties:false,required:['expectedRevision'],properties:{expectedRevision:revision}}},
 },async(request,reply)=>{
  const p=principal(request,request.params.organizationId),id=request.params.draftId,b=request.body;reply.header('Cache-Control','no-store');
  const authorize=async(c:PoolClient)=>{const state=await read(c,p,id);if(state.state!=='discarded')throw fail(409,'EVENT_SETUP_CHANGED','Reload this setup before continuing.');};
  return command(request,reply,'event.setup.discard',{draftId:id,...b},c=>sql(c,'SELECT eogp.discard_event_setup($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer) AS result',
   [...args(p),id,b.expectedRevision]),authorize,200,authorize);
 });
}
