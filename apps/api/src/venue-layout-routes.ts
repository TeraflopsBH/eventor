import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import type {PoolClient} from 'pg';
import type {ApiDependencies} from './server.js';
import type {StaffPrincipal} from './session-auth.js';
import type {VenueCreateBody,VenueSpaceCreateBody,VenueLayoutStartBody,VenueLayoutSaveBody,VenueLayoutPublishBody,VenueLayoutDocument} from '../../../packages/contracts/venue-layout.js';
import type {components} from './generated/openapi.js';
import {InvalidVenueLayout,validateVenueLayout} from './venue-layout.js';
import {isUuid} from './uuid.js';

type Operation=(client:PoolClient)=>Promise<Record<string,unknown>>;
type Runner=(request:FastifyRequest,reply:FastifyReply,operation:string,body:unknown,command:Operation,
 authorizeReplay:(client:PoolClient)=>Promise<void>,status?:number,authorizeCommit?:(client:PoolClient)=>Promise<void>)=>Promise<unknown>;
type Fail=(status:number,code:string,title:string)=>Error;
type Scope={organizationId:string;venueId:string;spaceId:string;revisionId:string};
type Assert<T extends true>=T;
type Same<A,B>=A extends B?B extends A?true:false:false;
type _NativeDocument=Assert<Same<VenueLayoutDocument,components['schemas']['NativeVenueDocument']>>;
type _NativeCreate=Assert<Same<VenueCreateBody,components['schemas']['NativeVenueCreateBody']>>;
type _NativeSave=Assert<Same<VenueLayoutSaveBody,components['schemas']['NativeVenueSaveBody']>>;
type _NativePublish=Assert<Same<VenueLayoutPublishBody,components['schemas']['NativeVenuePublishBody']>>;
const uuid={type:'string',pattern:'^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$'};
const version={type:'integer',minimum:1,maximum:2147483647};
const emptyQuery={type:'object',additionalProperties:false};
const pageQuery={type:'object',properties:{offset:{type:'integer',minimum:0,maximum:100000}},additionalProperties:false};
const params=(target?:string)=>({type:'object',required:['organizationId',...(target?[target]:[])],
 properties:{organizationId:uuid,...(target?{[target]:uuid}:{})},additionalProperties:false});
const body=(properties:Record<string,unknown>)=>({type:'object',required:Object.keys(properties),properties,additionalProperties:false});
const name={type:'string',minLength:2,maxLength:200};

export function registerVenueLayoutRoutes(server:FastifyInstance,deps:ApiDependencies,fail:Fail,command:Runner,translate:(error:unknown)=>Error):void {
 function boundary(keys?:string[],queryKeys:string[]=[]){
  return async(request:FastifyRequest):Promise<void>=>{
   const exact=(value:unknown,allowed:string[])=>{
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.includes(key)))
     throw fail(400,'VALIDATION_FAILED','Only documented venue fields are accepted.');
   };
   exact(request.query,queryKeys);
   if(keys){exact(request.body,keys);const value=request.body as Record<string,unknown>;
    if(Object.values(value).some(v=>typeof v==='string'&&/[\p{Cc}\p{Cs}]/u.test(v)))throw fail(400,'VALIDATION_FAILED','Venue text cannot contain control or invalid Unicode characters.');
    if(keys.includes('document')){
     try{value.document=validateVenueLayout(value.document);}catch(error){
      if(error instanceof InvalidVenueLayout)throw fail(400,'VENUE_LAYOUT_INVALID',error.message);throw error;
     }
    }
   }else if(request.body!==undefined)throw fail(400,'VALIDATION_FAILED','This read has no request body.');
  };
 }
 function principal(request:FastifyRequest,organization:string):StaffPrincipal {
  const p=request.staffPrincipal;
  if(!p?.sessionId||!isUuid(p.sessionId))throw fail(401,'UNAUTHENTICATED','Sign in again.');
  if(p.organizationId.toLowerCase()!==organization.toLowerCase())throw fail(403,'ORGANIZATION_SCOPE_MISMATCH','This workspace is unavailable.');
  return p;
 }
 const args=(p:StaffPrincipal)=>[p.organizationId,p.membershipId,p.sessionId];
 async function sql(client:PoolClient,statement:string,values:unknown[]):Promise<Record<string,unknown>>{
  const result=(await client.query<{result:Record<string,unknown>}>(statement,values)).rows[0]?.result;
  if(!result||typeof result!=='object'||Array.isArray(result))throw fail(500,'VENUE_LAYOUT_FAILED','The venue result is unavailable. Retry the same submission if its outcome is uncertain.');
  return result;
 }
 async function transaction(p:StaffPrincipal,operation:Operation):Promise<Record<string,unknown>>{
  const c=await deps.pool.connect();try{
   await c.query('BEGIN');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[p.organizationId,p.membershipId]);
   const result=await operation(c);await c.query('COMMIT');return result;
  }catch(error){await c.query('ROLLBACK');throw translate(error);}finally{c.release();}
 }
 function documentResult(result:Record<string,unknown>):Record<string,unknown>{
  try{return {...result,document:validateVenueLayout(result.document)};}catch(error){
   if(error instanceof InvalidVenueLayout)throw fail(409,'VENUE_LAYOUT_FORMAT_CHANGED','This native layout is unsupported or changed. Reload it before continuing.');throw error;
  }
 }
 const root='/organizations/:organizationId';
 server.get<{Params:Scope;Querystring:{offset?:number}}>(root+'/venues',{preValidation:boundary(undefined,['offset']),schema:{params:params(),querystring:pageQuery}},async(request,reply)=>{
  reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId);
  return {data:await transaction(p,c=>sql(c,'SELECT eogp.read_venue_editor_workspace($1::uuid,$2::uuid,$3::uuid,$4::integer) AS result',[...args(p),request.query.offset??0]))};
 });
 server.post<{Params:Scope;Body:VenueCreateBody}>(root+'/venues',{
  preValidation:boundary(['commandId','name','timezoneName']),schema:{params:params(),querystring:emptyQuery,body:body({commandId:uuid,name,timezoneName:{type:'string',minLength:2,maxLength:80}})},
 },async(request,reply)=>{
  reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),b=request.body;
  const final=async(c:PoolClient)=>{await c.query('SELECT eogp.assert_venue_editor_command_final($1::uuid,$2::uuid,$3::uuid,$4::uuid)',[...args(p),b.commandId]);};
  return command(request,reply,'venue.create',b,c=>sql(c,'SELECT eogp.create_editor_venue($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text) AS result',
   [...args(p),b.commandId,b.name,b.timezoneName]),final,201,final);
 });
 server.get<{Params:Scope;Querystring:{offset?:number}}>(root+'/venues/:venueId/spaces',{
  preValidation:boundary(undefined,['offset']),schema:{params:params('venueId'),querystring:pageQuery},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId);
  return {data:await transaction(p,c=>sql(c,'SELECT eogp.read_venue_editor_spaces($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer) AS result',
   [...args(p),request.params.venueId,request.query.offset??0]))};
 });
 server.post<{Params:Scope;Body:VenueSpaceCreateBody}>(root+'/venues/:venueId/spaces',{
  preValidation:boundary(['commandId','name']),schema:{params:params('venueId'),querystring:emptyQuery,body:body({commandId:uuid,name})},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),b=request.body,id=request.params.venueId;
  const final=async(c:PoolClient)=>{await c.query('SELECT eogp.assert_venue_editor_command_final($1::uuid,$2::uuid,$3::uuid,$4::uuid)',[...args(p),b.commandId]);};
  return command(request,reply,'venue.space.create',{venueId:id,...b},c=>sql(c,'SELECT eogp.create_editor_space($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::text) AS result',
   [...args(p),b.commandId,id,b.name]),final,201,final);
 });
 server.get<{Params:Scope;Querystring:{offset?:number}}>(root+'/spaces/:spaceId/layouts',{
  preValidation:boundary(undefined,['offset']),schema:{params:params('spaceId'),querystring:pageQuery},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId);
  return {data:await transaction(p,c=>sql(c,'SELECT eogp.read_editor_layouts($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer) AS result',
   [...args(p),request.params.spaceId,request.query.offset??0]))};
 });
 server.post<{Params:Scope;Body:VenueLayoutStartBody}>(root+'/spaces/:spaceId/layouts',{
  preValidation:boundary(['commandId','sourceRevisionId','expectedSourceVersion']),schema:{params:params('spaceId'),querystring:emptyQuery,
   body:body({commandId:uuid,sourceRevisionId:{anyOf:[uuid,{type:'null'}]},expectedSourceVersion:{anyOf:[version,{type:'null'}]}})},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),b=request.body,id=request.params.spaceId;
  const final=async(c:PoolClient)=>{await c.query('SELECT eogp.assert_venue_editor_command_final($1::uuid,$2::uuid,$3::uuid,$4::uuid)',[...args(p),b.commandId]);};
  return command(request,reply,'venue.layout.start',{spaceId:id,...b},c=>sql(c,'SELECT eogp.start_editor_layout($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::integer) AS result',
   [...args(p),b.commandId,id,b.sourceRevisionId,b.expectedSourceVersion]),final,201,final);
 });
 server.get<{Params:Scope}>(root+'/layouts/:revisionId',{preValidation:boundary(),schema:{params:params('revisionId'),querystring:emptyQuery}},async(request,reply)=>{
  reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId);
  return {data:documentResult(await transaction(p,c=>sql(c,'SELECT eogp.read_editor_layout($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result',[...args(p),request.params.revisionId])))};
 });
 server.put<{Params:Scope;Body:VenueLayoutSaveBody}>(root+'/layouts/:revisionId',{
  preValidation:boundary(['commandId','expectedVersion','document']),schema:{params:params('revisionId'),querystring:emptyQuery,
   body:body({commandId:uuid,expectedVersion:version,document:{type:'object'}})},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),b=request.body,id=request.params.revisionId;
  const final=async(c:PoolClient)=>{await c.query('SELECT eogp.assert_venue_editor_command_final($1::uuid,$2::uuid,$3::uuid,$4::uuid)',[...args(p),b.commandId]);};
  return command(request,reply,'venue.layout.save',{revisionId:id,...b},c=>sql(c,'SELECT eogp.save_editor_layout($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::integer,$7::jsonb) AS result',
   [...args(p),b.commandId,id,b.expectedVersion,JSON.stringify(b.document)]),final,200,final);
 });
 server.post<{Params:Scope;Body:{expectedVersion:number}}>(root+'/layouts/:revisionId/review',{
  preValidation:boundary(['expectedVersion']),schema:{params:params('revisionId'),querystring:emptyQuery,body:body({expectedVersion:version})},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId);
  return {data:documentResult(await transaction(p,c=>sql(c,'SELECT eogp.review_editor_layout($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer) AS result',
   [...args(p),request.params.revisionId,request.body.expectedVersion])))};
 });
 server.post<{Params:Scope;Body:VenueLayoutPublishBody}>(root+'/layouts/:revisionId/publish',{
  preValidation:boundary(['commandId','expectedVersion','reviewId','fingerprint','confirmed']),schema:{params:params('revisionId'),querystring:emptyQuery,
   body:body({commandId:uuid,expectedVersion:version,reviewId:uuid,fingerprint:{type:'string',pattern:'^[a-f0-9]{64}$'},confirmed:{type:'boolean',const:true}})},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=principal(request,request.params.organizationId),b=request.body,id=request.params.revisionId;
  const final=async(c:PoolClient)=>{await c.query('SELECT eogp.assert_venue_editor_command_final($1::uuid,$2::uuid,$3::uuid,$4::uuid)',[...args(p),b.commandId]);};
  return command(request,reply,'venue.layout.publish',{revisionId:id,...b},c=>sql(c,'SELECT eogp.publish_editor_layout($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::integer,$7::uuid,$8::text,$9::boolean) AS result',
   [...args(p),b.commandId,id,b.expectedVersion,b.reviewId,b.fingerprint,b.confirmed]),final,200,final);
 });
}
