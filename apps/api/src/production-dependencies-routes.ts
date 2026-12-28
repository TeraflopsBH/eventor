import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import type {PoolClient} from 'pg';
import type {ApiDependencies} from './server.js';
import type {StaffPrincipal} from './session-auth.js';
import type {ProductionPlanCommand,ProductionPlanPreviewInput} from '../../../packages/contracts/production-dependencies.js';
type Operation=(client:PoolClient)=>Promise<Record<string,unknown>>;
type Runner=(request:FastifyRequest,reply:FastifyReply,operationId:string,body:unknown,operation:Operation,
 authorizeReplay:(client:PoolClient)=>Promise<void>,status?:number,authorizeCommit?:(client:PoolClient)=>Promise<void>)=>Promise<unknown>;
type Fail=(status:number,code:string,title:string)=>Error;
const uuid={type:'string',pattern:'^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$'};
const object=(properties:Record<string,unknown>)=>({type:'object',required:Object.keys(properties),properties,additionalProperties:false});
const version={type:'integer',minimum:0,maximum:999999998};
const fingerprint={type:'string',pattern:'^[a-f0-9]{64}$'};
const reason={type:'string',minLength:2,maxLength:2000,pattern:'^[^\\u0000-\\u001f\\u007f]+$'};
const link=object({id:uuid,predecessorTaskId:uuid,successorTaskId:uuid,kind:{type:'string',enum:['finish_start','start_start','finish_finish']},lagSeconds:{type:'integer',minimum:-2678400,maximum:2678400}});
const dependencyDocument=object({schemaVersion:{type:'integer',const:1},links:{type:'array',maxItems:600,items:link}});
const fields={save:{dependencyDocument,expectedVersion:version,windows:{type:'array',maxItems:200,items:object({taskId:uuid,startsAt:{type:'string',format:'date-time'},endsAt:{type:'string',format:'date-time'}})},reason},
 review:{expectedVersion:version,reviewFingerprint:fingerprint,acknowledgedUnplanned:{type:'boolean'},reason},publish:{expectedVersion:version,sourceFingerprint:fingerprint,reason}};
const commandSchema={...object({commandId:uuid,action:{type:'string',enum:['save','review','publish']},input:{type:'object'}}),
 allOf:Object.entries(fields).map(([action,properties])=>({if:{properties:{action:{const:action}}},then:{properties:{input:object(properties)}}}))};
type Scope={organizationId:string;eventId:string;taskId?:string};
export function registerProductionDependencyRoutes(server:FastifyInstance,deps:ApiDependencies,fail:Fail,command:Runner,translate:(error:unknown)=>Error):void{
 const root='/organizations/:organizationId/events/:eventId';
 const actor=(request:FastifyRequest,org:string):StaffPrincipal=>{const p=request.staffPrincipal;
  if(!p?.sessionId)throw fail(401,'UNAUTHENTICATED','Sign in again.');
  if(p.organizationId.toLowerCase()!==org.toLowerCase())throw fail(403,'ORGANIZATION_SCOPE_MISMATCH','The timetable is unavailable.');return p;};
 const args=(p:StaffPrincipal,s:Scope)=>[p.organizationId,p.membershipId,p.sessionId,s.eventId.toLowerCase()];
 async function sql(c:PoolClient,query:string,values:unknown[]):Promise<Record<string,unknown>>{
  const value=(await c.query<{result:Record<string,unknown>}>(query,values)).rows[0]?.result;
  if(!value||typeof value!=='object'||Array.isArray(value))throw fail(500,'TIMETABLE_FAILED','The timetable is temporarily unavailable.');return value;
 }
 async function read(p:StaffPrincipal,operation:Operation){const c=await deps.pool.connect();try{
  await c.query('BEGIN');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[p.organizationId,p.membershipId]);
  await c.query("SET LOCAL statement_timeout='15s'");const value=await operation(c);await c.query('COMMIT');return value;
 }catch(e){await c.query('ROLLBACK');throw translate(e);}finally{c.release();}}
 function boundary(mode:'read'|'command'|'preview'){return async(request:FastifyRequest)=>{
  const allowed=mode==='read'?['version','taskOffset','historyOffset']:[];
  if(!request.query||typeof request.query!=='object'||Array.isArray(request.query)||Object.keys(request.query).some(k=>!allowed.includes(k)))throw fail(400,'VALIDATION_FAILED','Only documented production-plan fields are accepted.');
  if(mode==='read'){if(request.body!==undefined)throw fail(400,'VALIDATION_FAILED','This read has no body.');return;}
  const b=request.body as Record<string,unknown>;
  const isObject=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
  if(!isObject(b))throw fail(400,'VALIDATION_FAILED','Use a documented production-plan object.');
  const action=mode==='preview'?'save':b.action;
  if(typeof action!=='string'||!Object.hasOwn(fields,action)
   ||(mode==='command'&&(Object.keys(b).some(k=>!['commandId','action','input'].includes(k))||typeof b.commandId!=='string')))
   throw fail(400,'VALIDATION_FAILED','Use the documented production-plan command.');
  const input=mode==='preview'?b:b.input;
  if(!isObject(input)||Object.keys(input).some(k=>!(mode==='preview'?['expectedVersion','windows','dependencyDocument']:Object.keys(fields[action as keyof typeof fields])).includes(k))
   ||typeof input.expectedVersion!=='number'||!Number.isInteger(input.expectedVersion)||(mode==='command'&&typeof input.reason!=='string'))
   throw fail(400,'VALIDATION_FAILED','Use documented production-plan JSON types.');
  if(action==='save'){
   const doc=input.dependencyDocument;
   if(!Array.isArray(input.windows)||input.windows.some(w=>!isObject(w)||Object.keys(w).some(k=>!['taskId','startsAt','endsAt'].includes(k))||typeof w.taskId!=='string'||typeof w.startsAt!=='string'||typeof w.endsAt!=='string')
    ||!isObject(doc)||Object.keys(doc).some(k=>!['schemaVersion','links'].includes(k))||doc.schemaVersion!==1||!Array.isArray(doc.links)
    ||doc.links.some(e=>!isObject(e)||Object.keys(e).some(k=>!['id','predecessorTaskId','successorTaskId','kind','lagSeconds'].includes(k))||typeof e.id!=='string'||typeof e.predecessorTaskId!=='string'||typeof e.successorTaskId!=='string'||typeof e.kind!=='string'||typeof e.lagSeconds!=='number'||!Number.isInteger(e.lagSeconds)))throw fail(400,'VALIDATION_FAILED','Use strict explicit production windows and typed dependencies.');
  }else if(action==='review'&&(typeof input.reviewFingerprint!=='string'||typeof input.acknowledgedUnplanned!=='boolean')||action==='publish'&&typeof input.sourceFingerprint!=='string')
   throw fail(400,'VALIDATION_FAILED','Use strict explicit review facts.');
 };}
 server.get<{Params:Scope;Querystring:{version?:number;taskOffset?:number;historyOffset?:number}}>(root+'/production-plan',{
  preValidation:boundary('read'),schema:{params:object({organizationId:uuid,eventId:uuid}),querystring:{type:'object',additionalProperties:false,properties:{version:{type:'integer',minimum:1,maximum:999999999},taskOffset:{type:'integer',minimum:0,maximum:100000},historyOffset:{type:'integer',minimum:0,maximum:100000}}}},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);
  return{data:await read(p,c=>sql(c,'SELECT eogp.read_production_plan($1,$2,$3,$4,$5,$6,$7) result',[...args(p,request.params),request.query.version??null,request.query.taskOffset??0,request.query.historyOffset??0]))};});
 server.post<{Params:Scope;Body:ProductionPlanPreviewInput}>(root+'/production-plan/preview',{
  bodyLimit:512*1024,preValidation:boundary('preview'),schema:{params:object({organizationId:uuid,eventId:uuid}),querystring:{type:'object',additionalProperties:false},body:object({expectedVersion:version,windows:fields.save.windows,dependencyDocument})},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);
  return{data:await read(p,c=>sql(c,'SELECT eogp.preview_production_plan($1,$2,$3,$4,$5::jsonb) result',[...args(p,request.params),JSON.stringify(request.body)]))};});
 server.post<{Params:Scope;Body:ProductionPlanCommand}>(root+'/production-plan/commands',{
  bodyLimit:512*1024,preValidation:boundary('command'),schema:{params:object({organizationId:uuid,eventId:uuid}),querystring:{type:'object',additionalProperties:false},body:commandSchema},
 },async(request,reply)=>{
  reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);
  const body:ProductionPlanCommand={...request.body,commandId:request.body.commandId.toLowerCase()};
  if(body.action==='save')body.input={...body.input,windows:body.input.windows.map(w=>({...w,taskId:w.taskId.toLowerCase()})),dependencyDocument:{schemaVersion:1,links:body.input.dependencyDocument.links.map(e=>({...e,id:e.id.toLowerCase(),predecessorTaskId:e.predecessorTaskId.toLowerCase(),successorTaskId:e.successorTaskId.toLowerCase()}))}};
  const values=[...args(p,request.params),body.commandId,body.action,JSON.stringify(body.input)];
  const operationId='event.production_plan.'+body.action,key=typeof request.headers['idempotency-key']==='string'?request.headers['idempotency-key']:'';let fresh=false;
  const verify=async(c:PoolClient,current:boolean)=>{await c.query("SET LOCAL statement_timeout='15s'");
   const receipt=await sql(c,'SELECT eogp.recover_event_timetable($1,$2,$3,$4,$5,$6,$7::jsonb,$8) result',[...values,current]);
   const match=(await c.query<{matches:boolean}>("SELECT response_status=200 AND response_body=jsonb_build_object('data',$5::jsonb) matches FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id=$3 AND idempotency_key=$4",[p.organizationId,p.membershipId,operationId,key,JSON.stringify(receipt)])).rows[0]?.matches;
   if(match!==true)throw fail(409,'TIMETABLE_RECOVERY_CONFLICT','The cached reply differs from the recorded timetable command.');};
  return command(request,reply,operationId,{eventId:request.params.eventId.toLowerCase(),...body},async c=>{
   await c.query("SET LOCAL statement_timeout='15s'");const result=await sql(c,'SELECT eogp.execute_production_plan($1,$2,$3,$4,$5,$6,$7::jsonb) result',values);
   if(typeof result.createdNow!=='boolean'||!result.receipt||typeof result.receipt!=='object'||Array.isArray(result.receipt))throw fail(500,'TIMETABLE_FAILED','Retry the original timetable submission.');
   fresh=result.createdNow;return result.receipt as Record<string,unknown>;
  },c=>verify(c,false),200,c=>verify(c,fresh));
 });
}
