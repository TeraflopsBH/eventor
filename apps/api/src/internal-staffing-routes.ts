import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import type {PoolClient} from 'pg';
import type {ApiDependencies} from './server.js';
import type {StaffPrincipal} from './session-auth.js';
import type {StaffingAction,StaffingCommand,StaffingPreviewInput} from '../../../packages/contracts/internal-staffing.js';
type Operation=(client:PoolClient)=>Promise<Record<string,unknown>>;
type Runner=(request:FastifyRequest,reply:FastifyReply,operationId:string,body:unknown,operation:Operation,authorizeReplay:(client:PoolClient)=>Promise<void>,status?:number,authorizeCommit?:(client:PoolClient)=>Promise<void>)=>Promise<unknown>;
type Fail=(status:number,code:string,title:string)=>Error;
const uuid={type:'string',pattern:'^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$'};
const object=(properties:Record<string,unknown>)=>({type:'object',required:Object.keys(properties),properties,additionalProperties:false});
const version={type:'integer',minimum:0,maximum:999999998},positive={type:'integer',minimum:1,maximum:999999999},reason={type:'string',minLength:2,maxLength:2000,pattern:'^[^\\u0000-\\u001f\\u007f]+$'},fingerprint={type:'string',pattern:'^[a-f0-9]{64}$'};
const instant={type:'string',format:'date-time'};
const slot=object({taskId:uuid,startsAt:instant,endsAt:instant,breaks:{type:'array',maxItems:8,items:object({startsAt:instant,endsAt:instant})}});
const actual={publicationVersion:positive,taskId:uuid,expectedResponseRevision:version,reason};
const fields:Record<StaffingAction,Record<string,unknown>>={save:{expectedVersion:version,timetableVersion:positive,slots:{type:'array',maxItems:200,items:slot},reason},review:{expectedVersion:version,sourceFingerprint:fingerprint,acknowledgedUnplanned:{type:'boolean'},reason},publish:{expectedVersion:version,sourceFingerprint:fingerprint,reason},acknowledge:actual,unavailable:actual};
const commandSchema={...object({commandId:uuid,action:{type:'string',enum:Object.keys(fields)},input:{type:'object'}}),allOf:Object.entries(fields).map(([action,properties])=>({if:{properties:{action:{const:action}}},then:{properties:{input:object(properties)}}}))};
type Scope={organizationId:string;eventId:string;taskId?:string};
export function registerInternalStaffingRoutes(server:FastifyInstance,deps:ApiDependencies,fail:Fail,command:Runner,translate:(error:unknown)=>Error):void{
 const root='/organizations/:organizationId/events/:eventId/staffing-plan';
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
 function boundary(allowed:string[],mode:'read'|'command'|'preview'='read'){return async(request:FastifyRequest)=>{
  const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
  if(!obj(request.query)||Object.keys(request.query).some(k=>!allowed.includes(k)))throw fail(400,'VALIDATION_FAILED','Use documented staffing query fields.');
  if(mode==='read'){if(request.body!==undefined)throw fail(400,'VALIDATION_FAILED','This read has no body.');return;}
  const b=request.body;
  if(!obj(b))throw fail(400,'VALIDATION_FAILED','Use an explicit staffing object.');
  const action=mode==='preview'?'save':b.action;
  if(typeof action!=='string'||!Object.hasOwn(fields,action)||(mode==='command'&&(Object.keys(b).some(k=>!['commandId','action','input'].includes(k))||typeof b.commandId!=='string'||!obj(b.input))))throw fail(400,'VALIDATION_FAILED','Use a documented staffing command.');
  const input=mode==='preview'?b:b.input;
  if(!obj(input)||Object.keys(input).some(k=>!(mode==='preview'?['expectedVersion','timetableVersion','slots']:Object.keys(fields[action as StaffingAction])).includes(k))||(mode==='command'&&typeof input.reason!=='string'))throw fail(400,'VALIDATION_FAILED','Use documented staffing fields.');
  for(const name of ['expectedVersion','timetableVersion','publicationVersion','expectedResponseRevision'])if(name in fields[action as StaffingAction]&&(typeof input[name]!=='number'||!Number.isInteger(input[name])))throw fail(400,'VALIDATION_FAILED','Use whole JSON version numbers.');
  if(action==='save'){
   if(!Array.isArray(input.slots)||input.slots.some(s=>!obj(s)||Object.keys(s).some(k=>!['taskId','startsAt','endsAt','breaks'].includes(k))||typeof s.taskId!=='string'||typeof s.startsAt!=='string'||typeof s.endsAt!=='string'||!Array.isArray(s.breaks)||s.breaks.some(b=>!obj(b)||Object.keys(b).some(k=>!['startsAt','endsAt'].includes(k))||typeof b.startsAt!=='string'||typeof b.endsAt!=='string')))throw fail(400,'VALIDATION_FAILED','Use strict shift and break windows.');
  }else if(['review','publish'].includes(action)?typeof input.sourceFingerprint!=='string':typeof input.taskId!=='string')throw fail(400,'VALIDATION_FAILED','Use an exact review digest or task identity.');
  if(action==='review'&&typeof input.acknowledgedUnplanned!=='boolean')throw fail(400,'VALIDATION_FAILED','Use an explicit JSON acknowledgement.');
 };}
 const params=object({organizationId:uuid,eventId:uuid}),offset={type:'integer',minimum:0,maximum:100000};
 server.get<{Params:Scope;Querystring:{version?:number;offset?:number}}>(root,{preValidation:boundary(['version','offset']),schema:{params,querystring:{type:'object',additionalProperties:false,properties:{version:positive,offset}}}},async(request,reply)=>{
  reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);
  return{data:await read(p,c=>sql(c,'SELECT eogp.read_event_staffing($1,$2,$3,$4,$5,$6) result',[...args(p,request.params),request.query.version??null,request.query.offset??0]))};
 });
 server.get<{Params:Scope&{taskId:string};Querystring:{offset?:number}}>('/organizations/:organizationId/events/:eventId/checklist/tasks/:taskId/staffing',{preValidation:boundary(['offset']),schema:{params:object({organizationId:uuid,eventId:uuid,taskId:uuid}),querystring:{type:'object',additionalProperties:false,properties:{offset}}}},async(request,reply)=>{
  reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);
  return{data:await read(p,c=>sql(c,'SELECT eogp.read_task_staffing($1,$2,$3,$4,$5,$6) result',[...args(p,request.params),request.params.taskId.toLowerCase(),request.query.offset??0]))};
 });
 server.post<{Params:Scope;Body:StaffingPreviewInput}>(root+'/preview',{bodyLimit:512*1024,preValidation:boundary([],'preview'),schema:{params,querystring:{type:'object',additionalProperties:false},body:object({expectedVersion:version,timetableVersion:positive,slots:fields.save.slots})}},async(request,reply)=>{
  reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);
  return{data:await read(p,c=>sql(c,'SELECT eogp.preview_event_staffing($1,$2,$3,$4,$5::jsonb) result',[...args(p,request.params),JSON.stringify(request.body)]))};
 });
 server.post<{Params:Scope;Body:StaffingCommand}>(root+'/commands',{
  bodyLimit:512*1024,preValidation:boundary([],'command'),schema:{params:object({organizationId:uuid,eventId:uuid}),querystring:{type:'object',additionalProperties:false},body:commandSchema},
 },async(request,reply)=>{
  reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);
  const body:StaffingCommand={...request.body,commandId:request.body.commandId.toLowerCase()};
  if(body.action==='save')body.input={...body.input,slots:body.input.slots.map(s=>({...s,taskId:s.taskId.toLowerCase()}))};
  else if('taskId' in body.input)body.input={...body.input,taskId:body.input.taskId.toLowerCase()};
  const values=[...args(p,request.params),body.commandId,body.action,JSON.stringify(body.input)];
  const operationId='event.staffing.'+body.action,key=typeof request.headers['idempotency-key']==='string'?request.headers['idempotency-key']:'';let fresh=false;
  const verify=async(c:PoolClient,current:boolean)=>{await c.query("SET LOCAL statement_timeout='15s'");
   const receipt=await sql(c,'SELECT eogp.recover_event_staffing($1,$2,$3,$4,$5,$6,$7::jsonb,$8) result',[...values,current]);
   const match=(await c.query<{matches:boolean}>("SELECT response_status=200 AND response_body=jsonb_build_object('data',$5::jsonb) matches FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id=$3 AND idempotency_key=$4",[p.organizationId,p.membershipId,operationId,key,JSON.stringify(receipt)])).rows[0]?.matches;
   if(match!==true)throw fail(409,'STAFFING_RECOVERY_CONFLICT','The cached reply differs from the recorded run sheet command.');};
  return command(request,reply,operationId,{eventId:request.params.eventId.toLowerCase(),...body},async c=>{
   await c.query("SET LOCAL statement_timeout='15s'");const result=await sql(c,'SELECT eogp.execute_event_staffing($1,$2,$3,$4,$5,$6,$7::jsonb) result',values);
   if(typeof result.createdNow!=='boolean'||!result.receipt||typeof result.receipt!=='object'||Array.isArray(result.receipt))throw fail(500,'STAFFING_FAILED','Retry the original run sheet submission.');
   fresh=result.createdNow;return result.receipt as Record<string,unknown>;
  },c=>verify(c,false),200,c=>verify(c,fresh));
 });
}
