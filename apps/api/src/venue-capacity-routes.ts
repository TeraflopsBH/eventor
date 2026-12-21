import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import type {PoolClient} from 'pg';
import type {ApiDependencies} from './server.js';
import type {StaffPrincipal} from './session-auth.js';
import type {VenueCapacityReviewBody,VenueCapacityConfirmBody,VenueCapacityDocument,VenueCapacityWorkspace} from '../../../packages/contracts/venue-capacity.js';
import {InvalidVenueCapacity,validateVenueCapacity} from './venue-capacity.js';
import {isUuid} from './uuid.js';
import type {components} from './generated/openapi.js';
type Assert<T extends true>=T;
type Same<A,B>=A extends B?B extends A?true:false:false;
type _CapacityDocument=Assert<Same<VenueCapacityDocument,components['schemas']['VenueCapacityDocument']>>;
type _CapacityWorkspace=Assert<Same<VenueCapacityWorkspace,components['schemas']['VenueCapacityWorkspace']>>;
type _CapacityConfirm=Assert<Same<VenueCapacityConfirmBody,components['schemas']['VenueCapacityConfirmBody']>>;

type Operation=(client:PoolClient)=>Promise<Record<string,unknown>>;
type Runner=(request:FastifyRequest,reply:FastifyReply,operation:string,body:unknown,command:Operation,
 authorizeReplay:(client:PoolClient)=>Promise<void>,status?:number,authorizeCommit?:(client:PoolClient)=>Promise<void>)=>Promise<unknown>;
type Fail=(status:number,code:string,title:string)=>Error;
type Scope={organizationId:string;revisionId:string};
const uuid={type:'string',pattern:'^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$'};
const optionalId={anyOf:[uuid,{type:'null'}]};
const params={type:'object',required:['organizationId','revisionId'],properties:{organizationId:uuid,revisionId:uuid},additionalProperties:false};
const emptyQuery={type:'object',additionalProperties:false};
const reviewFields={expectedConfirmationId:optionalId,document:{type:'object'}};
const body=(properties:Record<string,unknown>)=>({type:'object',required:Object.keys(properties),properties,additionalProperties:false});

export function registerVenueCapacityRoutes(server:FastifyInstance,deps:ApiDependencies,fail:Fail,command:Runner,translate:(error:unknown)=>Error):void {
 const args=(p:StaffPrincipal)=>[p.organizationId,p.membershipId,p.sessionId];
 function principal(request:FastifyRequest,org:string):StaffPrincipal{
  const p=request.staffPrincipal;if(!p?.sessionId||!isUuid(p.sessionId))throw fail(401,'UNAUTHENTICATED','Sign in again.');
  if(p.organizationId.toLowerCase()!==org.toLowerCase())throw fail(403,'ORGANIZATION_SCOPE_MISMATCH','This workspace is unavailable.');return p;
 }
 function boundary(keys?:string[],queryKeys:string[]=[]){return async(request:FastifyRequest):Promise<void>=>{
  const exact=(value:unknown,allowed:string[])=>{
   if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.includes(key)))throw fail(400,'VALIDATION_FAILED','Only documented capacity fields are accepted.');
  };
  exact(request.query,queryKeys);
  if(keys){exact(request.body,keys);try{const input=request.body as Record<string,unknown>;input.document=validateVenueCapacity(input.document);}
   catch(error){if(error instanceof InvalidVenueCapacity)throw fail(400,'VENUE_CAPACITY_INVALID',error.message);throw error;}}
  else if(request.body!==undefined)throw fail(400,'VALIDATION_FAILED','This read has no request body.');
 };}
 async function sql(c:PoolClient,query:string,values:unknown[]):Promise<Record<string,unknown>>{
  const result=(await c.query<{result:Record<string,unknown>}>(query,values)).rows[0]?.result;
  if(!result||typeof result!=='object'||Array.isArray(result))throw fail(500,'VENUE_CAPACITY_FAILED','The capacity result is unavailable. Retry the original submission if its outcome is uncertain.');return result;
 }
 async function transaction(p:StaffPrincipal,operation:Operation):Promise<Record<string,unknown>>{
  const c=await deps.pool.connect();try{
   await c.query('BEGIN');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[p.organizationId,p.membershipId]);
   const result=await operation(c);await c.query('COMMIT');return result;
  }catch(error){await c.query('ROLLBACK');throw translate(error);}finally{c.release();}
 }
 function document(value:unknown):unknown{
  try{return validateVenueCapacity(value);}catch(error){if(error instanceof InvalidVenueCapacity)throw fail(409,'VENUE_CAPACITY_FORMAT_CHANGED','This capacity format cannot be used here. Reload before continuing.');throw error;}
 }
 const root='/organizations/:organizationId/layouts/:revisionId/capacity';
 server.get<{Params:Scope;Querystring:{confirmationId?:string;offset?:number}}>(root,{
  preValidation:boundary(undefined,['confirmationId','offset']),schema:{params,querystring:{type:'object',properties:{confirmationId:uuid,offset:{type:'integer',minimum:0,maximum:100000}},additionalProperties:false}},
 },async(request,reply)=>{
  reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId);
  const result=await transaction(p,c=>sql(c,'SELECT eogp.read_venue_capacity($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::integer) AS result',
   [...args(p),request.params.revisionId,request.query.confirmationId??null,request.query.offset??0]));
  if(result.selected&&typeof result.selected==='object'&&!Array.isArray(result.selected)){
   const selected=result.selected as Record<string,unknown>;result.selected={...selected,document:document(selected.document)};
  }
  return {data:result};
 });
 server.post<{Params:Scope;Body:VenueCapacityReviewBody}>(root+'/review',{
  preValidation:boundary(['expectedConfirmationId','document']),schema:{params,querystring:emptyQuery,body:body(reviewFields)},
 },async(request,reply)=>{
  reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),b=request.body;
  const result=await transaction(p,c=>sql(c,'SELECT eogp.review_venue_capacity($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::jsonb) AS result',
   [...args(p),request.params.revisionId,b.expectedConfirmationId,b.document]));return {data:{...result,document:document(result.document)}};
 });
 server.post<{Params:Scope;Body:VenueCapacityConfirmBody}>(root+'/confirm',{
  preValidation:boundary(['expectedConfirmationId','document','commandId','reviewId','fingerprint','confirmed']),
  schema:{params,querystring:emptyQuery,body:body({...reviewFields,commandId:uuid,reviewId:uuid,fingerprint:{type:'string',pattern:'^[a-f0-9]{64}$'},confirmed:{type:'boolean',const:true}})},
 },async(request,reply)=>{
  reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),b=request.body;
  const final=(fresh:boolean)=>async(c:PoolClient)=>{await c.query('SELECT eogp.assert_venue_capacity_command_final($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::boolean)',[...args(p),b.commandId,fresh]);};
  let createdNow=false;
  return command(request,reply,'venue.capacity.confirm',{revisionId:request.params.revisionId,...b},async c=>{
   const result=await sql(c,'SELECT eogp.confirm_venue_capacity($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::text,$9::jsonb,$10::boolean) AS result',
    [...args(p),request.params.revisionId,b.commandId,b.expectedConfirmationId,b.reviewId,b.fingerprint,b.document,b.confirmed]);
   if(typeof result.createdNow!=='boolean'||!result.receipt||typeof result.receipt!=='object'||Array.isArray(result.receipt))throw fail(500,'VENUE_CAPACITY_FAILED','The capacity command result is unavailable. Retry the original submission.');
   createdNow=result.createdNow;return result.receipt as Record<string,unknown>;
  },final(false),200,async c=>final(createdNow)(c));
 });
}
