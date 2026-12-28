import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import type {PoolClient} from 'pg';
import type {ApiDependencies} from './server.js';
import type {StaffPrincipal} from './session-auth.js';
import type {ChecklistAction,ChecklistCommand} from '../../../packages/contracts/event-checklist.js';
type Operation=(client:PoolClient)=>Promise<Record<string,unknown>>;
type Runner=(request:FastifyRequest,reply:FastifyReply,operationId:string,body:unknown,operation:Operation,
 authorizeReplay:(client:PoolClient)=>Promise<void>,status?:number,authorizeCommit?:(client:PoolClient)=>Promise<void>)=>Promise<unknown>;
type Fail=(status:number,code:string,title:string)=>Error;
type Scope={organizationId:string;eventId:string};
const uuid={type:'string',pattern:'^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$'};
const nullableId={anyOf:[uuid,{type:'null'}]};
const object=(properties:Record<string,unknown>)=>({type:'object',required:Object.keys(properties),properties,additionalProperties:false});
const revision={type:'integer',minimum:1,maximum:999999999};
const reason={type:'string',minLength:2,maxLength:2000,pattern:'^[^\\u0000-\\u001f\\u007f]+$'};
const edit={label:{type:'string',minLength:1,maxLength:250,pattern:'^[^\\u0000-\\u001f\\u007f]+$'},dueAt:{anyOf:[{type:'string',format:'date-time'},{type:'null'}]},assigneeMembershipId:nullableId,reason};
const version={expectedRevision:revision,reason};
const progress={...version,evidenceNote:{anyOf:[{type:'string',maxLength:4000,pattern:'^[^\\u0000-\\u001f\\u007f]*$'},{type:'null'}]}};
const details:Record<ChecklistAction,Record<string,unknown>>={create:edit,update:{...edit,...version,acknowledgedReassignment:{type:'boolean'}},cancel:version,acknowledge:version,start:progress,block:progress,resume:progress,complete:progress};
const scopeParams=object({organizationId:uuid,eventId:uuid}),taskParams=object({organizationId:uuid,eventId:uuid,taskId:uuid});
const offset={type:'integer',minimum:0,maximum:100000};
const page={type:'object',properties:{offset},additionalProperties:false};
// Conditional branches avoid oneOf validators stripping a different action's
// fields while trying the create branch. The pre-validation boundary rejects
// unknown fields before any normal AJV coercion/removal.
const commandSchema={...object({commandId:uuid,action:{type:'string',enum:Object.keys(details)},taskId:nullableId,details:{type:'object'}}),
 allOf:Object.entries(details).map(([action,fields])=>({if:{properties:{action:{const:action}}},then:{properties:{taskId:action==='create'?{type:'null'}:uuid,details:object(fields)}}}))};

export function registerEventChecklistRoutes(server:FastifyInstance,deps:ApiDependencies,fail:Fail,command:Runner,translate:(error:unknown)=>Error):void{
 const actor=(request:FastifyRequest,org:string):StaffPrincipal=>{const p=request.staffPrincipal;
  if(!p?.sessionId)throw fail(401,'UNAUTHENTICATED','Sign in again.');
  if(p.organizationId.toLowerCase()!==org.toLowerCase())throw fail(403,'ORGANIZATION_SCOPE_MISMATCH','This workspace is unavailable.');return p;};
 const args=(p:StaffPrincipal)=>[p.organizationId,p.membershipId,p.sessionId];
 function boundary(allowed:string[],body=false){return async(request:FastifyRequest)=>{
  if(!request.query||typeof request.query!=='object'||Array.isArray(request.query)||Object.keys(request.query).some(k=>!allowed.includes(k)))
   throw fail(400,'VALIDATION_FAILED','Only documented checklist fields are accepted.');
  if(!body&&request.body!==undefined)throw fail(400,'VALIDATION_FAILED','This read has no request body.');
  if(body){const value=request.body as ChecklistCommand;
   if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['commandId','action','taskId','details'].includes(k))
    ||!Object.hasOwn(details,value.action)||!value.details||typeof value.details!=='object'||Array.isArray(value.details)
    ||Object.keys(value.details).some(k=>!Object.hasOwn(details[value.action],k)))throw fail(400,'VALIDATION_FAILED','Only documented checklist command fields are accepted.');
  }
 };}
 async function sql(c:PoolClient,query:string,values:unknown[]):Promise<Record<string,unknown>>{
  const result=(await c.query<{result:Record<string,unknown>}>(query,values)).rows[0]?.result;
  if(!result||typeof result!=='object'||Array.isArray(result))throw fail(500,'CHECKLIST_FAILED','The checklist is temporarily unavailable.');return result;
 }
 async function read(p:StaffPrincipal,operation:Operation){const c=await deps.pool.connect();try{
  await c.query('BEGIN');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[p.organizationId,p.membershipId]);
  await c.query("SET LOCAL statement_timeout='15s'");const value=await operation(c);await c.query('COMMIT');return value;
 }catch(e){await c.query('ROLLBACK');throw translate(e);}finally{c.release();}}
 const root='/organizations/:organizationId/events/:eventId/checklist';
 server.get<{Params:{organizationId:string};Querystring:{offset?:number}}>('/organizations/:organizationId/checklist/events',{
  preValidation:boundary(['offset']),schema:{params:object({organizationId:uuid}),querystring:page},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);
  return{data:await read(p,c=>sql(c,'SELECT eogp.list_event_checklist_events($1,$2,$3,$4) result',[...args(p),request.query.offset??0]))};});
 server.get<{Params:Scope;Querystring:{offset?:number}}>(root,{
  preValidation:boundary(['offset']),schema:{params:scopeParams,querystring:page},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);
  return{data:await read(p,c=>sql(c,'SELECT eogp.read_event_checklist($1,$2,$3,$4,$5) result',[...args(p),request.params.eventId,request.query.offset??0]))};});
 server.get<{Params:Scope&{taskId:string};Querystring:{offset?:number}}>(root+'/tasks/:taskId',{
  preValidation:boundary(['offset']),schema:{params:taskParams,querystring:page},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);
  return{data:await read(p,c=>sql(c,'SELECT eogp.read_event_checklist_task($1,$2,$3,$4,$5,$6) result',[...args(p),request.params.eventId,request.params.taskId,request.query.offset??0]))};});
 server.get<{Params:Scope;Querystring:{taskId?:string;q?:string;offset?:number}}>(root+'/members',{
  preValidation:boundary(['taskId','q','offset']),schema:{params:scopeParams,querystring:{type:'object',properties:{taskId:uuid,q:{type:'string',maxLength:100,pattern:'^[^\\u0000-\\u001f\\u007f]*$'},offset},additionalProperties:false}},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);
  return{data:await read(p,c=>sql(c,'SELECT eogp.list_event_checklist_members($1,$2,$3,$4,$5,$6,$7) result',[...args(p),request.params.eventId,request.query.taskId??null,request.query.q??'',request.query.offset??0]))};});
 server.post<{Params:Scope;Body:ChecklistCommand}>(root+'/commands',{
  bodyLimit:64*1024,preValidation:boundary([],true),schema:{params:scopeParams,querystring:{type:'object',additionalProperties:false},body:commandSchema},
 },async(request,reply)=>{
  reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId),event=request.params.eventId.toLowerCase(),body={...request.body};
  body.taskId=body.taskId?.toLowerCase()??null;body.commandId=body.commandId.toLowerCase();
  body.details={...body.details};if('assigneeMembershipId'in body.details&&body.details.assigneeMembershipId)body.details.assigneeMembershipId=body.details.assigneeMembershipId.toLowerCase();
  const values=[...args(p),event,body.taskId,body.commandId,body.action,JSON.stringify(body.details)];
  const operationId='event.checklist.'+body.action,key=typeof request.headers['idempotency-key']==='string'?request.headers['idempotency-key']:'';
  let fresh=false;
  const verify=async(c:PoolClient,current:boolean)=>{
   await c.query("SET LOCAL statement_timeout='15s'");const receipt=await sql(c,'SELECT eogp.recover_event_checklist($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9) result',[...values,current]);
   const match=(await c.query<{matches:boolean}>("SELECT response_status=200 AND response_body=jsonb_build_object('data',$5::jsonb) matches FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id=$3 AND idempotency_key=$4",[p.organizationId,p.membershipId,operationId,key,JSON.stringify(receipt)])).rows[0]?.matches;
   if(match!==true)throw fail(409,'CHECKLIST_RECOVERY_CONFLICT','The cached reply does not match the recorded task command.');
  };
  return command(request,reply,operationId,{eventId:event,...body},async c=>{
   await c.query("SET LOCAL statement_timeout='15s'");const value=await sql(c,'SELECT eogp.execute_event_checklist($1,$2,$3,$4,$5,$6,$7,$8::jsonb) result',values);
   if(typeof value.createdNow!=='boolean'||!value.receipt||typeof value.receipt!=='object'||Array.isArray(value.receipt))throw fail(500,'CHECKLIST_FAILED','The recorded task reply is unavailable. Retry the original submission.');
   fresh=value.createdNow;return value.receipt as Record<string,unknown>;
  },c=>verify(c,false),200,c=>verify(c,fresh));
 });
}
