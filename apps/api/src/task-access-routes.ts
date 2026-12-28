import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import type {PoolClient} from 'pg';
import type {ApiDependencies} from './server.js';
import type {StaffPrincipal} from './session-auth.js';
import type {TaskAccessRequest,TaskAccessCommand} from '../../../packages/contracts/task-access.js';
type Operation=(client:PoolClient)=>Promise<Record<string,unknown>>;
type Runner=(request:FastifyRequest,reply:FastifyReply,operationId:string,body:unknown,operation:Operation,
 authorizeReplay:(client:PoolClient)=>Promise<void>,status?:number,authorizeCommit?:(client:PoolClient)=>Promise<void>)=>Promise<unknown>;
type Fail=(status:number,code:string,title:string)=>Error;
const uuid={type:'string',pattern:'^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$'};
const reason={type:'string',minLength:2,maxLength:2000,pattern:'^[^\\u0000-\\u001f\\u007f]+$'};
const expectedRevision={type:'integer',minimum:1,maximum:999999999};
const fields={grant:{membershipId:uuid,expectedRevision,expiresAt:{anyOf:[{type:'string',format:'date-time'},{type:'null'}]},reason},
 revoke:{grantId:uuid,expectedRevision,reason}};
const object=(properties:Record<string,unknown>)=>({type:'object',required:Object.keys(properties),properties,additionalProperties:false});
const fingerprint={type:'string',pattern:'^[a-f0-9]{64}$'};
const schema=(command:boolean)=>({...object({action:{type:'string',enum:['grant','revoke']},input:{type:'object'},...(command?{commandId:uuid,reviewFingerprint:fingerprint}:{})}),
 allOf:Object.entries(fields).map(([action,properties])=>({if:{properties:{action:{const:action}}},then:{properties:{input:object(properties)}}}))});
type Scope={organizationId:string;eventId:string;taskId:string};
const params=object({organizationId:uuid,eventId:uuid,taskId:uuid});
const offset={type:'integer',minimum:0,maximum:100000};
export function registerTaskAccessRoutes(server:FastifyInstance,deps:ApiDependencies,fail:Fail,command:Runner,translate:(error:unknown)=>Error):void {
 const root='/organizations/:organizationId/events/:eventId/checklist/tasks/:taskId/access';
 function boundary(commandBody:boolean|null){return async(request:FastifyRequest)=>{
  const allowed=commandBody===null?['q','memberOffset','sourceOffset']:[];
  if(!request.query||typeof request.query!=='object'||Array.isArray(request.query)||Object.keys(request.query).some(k=>!allowed.includes(k)))throw fail(400,'VALIDATION_FAILED','Only documented task access fields are accepted.');
  if(commandBody===null){if(request.body!==undefined)throw fail(400,'VALIDATION_FAILED','This read has no body.');return;}
  const value=request.body as TaskAccessCommand,keys=commandBody?['action','input','commandId','reviewFingerprint']:['action','input'];
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k))||typeof value.action!=='string'||!Object.hasOwn(fields,value.action)
   ||!value.input||typeof value.input!=='object'||Array.isArray(value.input)||Object.keys(value.input).some(k=>!Object.hasOwn(fields[value.action],k)))throw fail(400,'VALIDATION_FAILED','Only documented task access fields are accepted.');
  const input=value.input;
  if(typeof input.reason!=='string'||typeof input.expectedRevision!=='number'||!Number.isInteger(input.expectedRevision)
   ||(value.action==='grant'&&(typeof value.input.membershipId!=='string'||!(value.input.expiresAt===null||typeof value.input.expiresAt==='string')))
   ||(value.action==='revoke'&&typeof value.input.grantId!=='string')
   ||(commandBody&&(typeof value.commandId!=='string'||typeof value.reviewFingerprint!=='string')))throw fail(400,'VALIDATION_FAILED','Task access values must use their documented JSON types.');
 };}
 const actor=(request:FastifyRequest,org:string):StaffPrincipal=>{const p=request.staffPrincipal;
  if(!p?.sessionId)throw fail(401,'UNAUTHENTICATED','Sign in again.');
  if(p.organizationId.toLowerCase()!==org.toLowerCase())throw fail(403,'ORGANIZATION_SCOPE_MISMATCH','Task access is unavailable.');return p;};
 const args=(p:StaffPrincipal,scope:Scope)=>[p.organizationId,p.membershipId,p.sessionId,scope.eventId.toLowerCase(),scope.taskId.toLowerCase()];
 async function sql(c:PoolClient,query:string,values:unknown[]):Promise<Record<string,unknown>>{
  const value=(await c.query<{result:Record<string,unknown>}>(query,values)).rows[0]?.result;
  if(!value||typeof value!=='object'||Array.isArray(value))throw fail(500,'TASK_ACCESS_FAILED','Task access is temporarily unavailable.');return value;}
 async function read(p:StaffPrincipal,operation:Operation){const c=await deps.pool.connect();try{
  await c.query('BEGIN');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[p.organizationId,p.membershipId]);
  await c.query("SET LOCAL statement_timeout='15s'");const value=await operation(c);await c.query('COMMIT');return value;
 }catch(e){await c.query('ROLLBACK');throw translate(e);}finally{c.release();}}
 function normalize<T extends TaskAccessRequest>(body:T):T{const value={...body,input:{...body.input}};
  if('membershipId'in value.input)value.input.membershipId=value.input.membershipId.toLowerCase();
  if('grantId'in value.input)value.input.grantId=value.input.grantId.toLowerCase();return value as T;}
 server.get<{Params:Scope;Querystring:{q?:string;memberOffset?:number;sourceOffset?:number}}>(root,{
  preValidation:boundary(null),schema:{params,querystring:{type:'object',properties:{q:{type:'string',maxLength:100,pattern:'^[^\\u0000-\\u001f\\u007f]*$'},memberOffset:offset,sourceOffset:offset},additionalProperties:false}},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);
  return{data:await read(p,c=>sql(c,'SELECT eogp.read_task_access($1,$2,$3,$4,$5,$6,$7,$8) result',[...args(p,request.params),request.query.q??'',request.query.memberOffset??0,request.query.sourceOffset??0]))};});
 server.post<{Params:Scope;Body:TaskAccessRequest}>(root+'/review',{
  bodyLimit:16*1024,preValidation:boundary(false),schema:{params,querystring:{type:'object',additionalProperties:false},body:schema(false)},
 },async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId),body=normalize(request.body);
  return{data:await read(p,c=>sql(c,'SELECT eogp.review_task_access($1,$2,$3,$4,$5,$6,$7::jsonb) result',[...args(p,request.params),body.action,JSON.stringify(body.input)]))};});
 server.post<{Params:Scope;Body:TaskAccessCommand}>(root+'/commands',{
  bodyLimit:16*1024,preValidation:boundary(true),schema:{params,querystring:{type:'object',additionalProperties:false},body:schema(true)},
 },async(request,reply)=>{
  reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId),body=normalize(request.body);body.commandId=body.commandId.toLowerCase();
  const values=[...args(p,request.params),body.commandId,body.action,JSON.stringify(body.input),body.reviewFingerprint];
  const operationId='event.task_access.'+body.action,key=typeof request.headers['idempotency-key']==='string'?request.headers['idempotency-key']:'';
  let fresh=false;
  const verify=async(c:PoolClient,current:boolean)=>{await c.query("SET LOCAL statement_timeout='15s'");
   const receipt=await sql(c,'SELECT eogp.recover_task_access($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10) result',[...values,current]);
   const match=(await c.query<{matches:boolean}>("SELECT response_status=200 AND response_body=jsonb_build_object('data',$5::jsonb) matches FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id=$3 AND idempotency_key=$4",[p.organizationId,p.membershipId,operationId,key,JSON.stringify(receipt)])).rows[0]?.matches;
   if(match!==true)throw fail(409,'TASK_ACCESS_RECOVERY_CONFLICT','The cached reply differs from the recorded access command.');};
  return command(request,reply,operationId,{eventId:request.params.eventId.toLowerCase(),taskId:request.params.taskId.toLowerCase(),...body},async c=>{
   await c.query("SET LOCAL statement_timeout='15s'");const result=await sql(c,'SELECT eogp.execute_task_access($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9) result',values);
   if(typeof result.createdNow!=='boolean'||!result.receipt||typeof result.receipt!=='object'||Array.isArray(result.receipt))throw fail(500,'TASK_ACCESS_FAILED','Retry the original access submission.');
   fresh=result.createdNow;return result.receipt as Record<string,unknown>;
  },c=>verify(c,false),200,c=>verify(c,fresh));
 });
}
