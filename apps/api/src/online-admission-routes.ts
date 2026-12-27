import {createHash,randomBytes} from 'node:crypto';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import type {PoolClient} from 'pg';
import type {ApiDependencies} from './server.js';
import type {StaffPrincipal} from './session-auth.js';
import type {AdmissionAction} from '../../../packages/contracts/online-admission.js';
import {admissionCredentialDigest,createAdmissionCredential} from './admission-credential.js';
import {isUuid} from './uuid.js';

type Operation=(client:PoolClient)=>Promise<Record<string,unknown>>;
type Run=(request:FastifyRequest,operation:string,body:unknown,command:Operation,replay:(c:PoolClient)=>Promise<void>,commit:(c:PoolClient)=>Promise<void>)=>Promise<{status:number;body:Record<string,unknown>}>;
type Fail=(status:number,code:string,title:string)=>Error;
const cookie='__Host-eventor_gate_device';
const id={type:'string',pattern:'^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$'};
const nullableId={anyOf:[id,{type:'null'}]};
const date={type:'string',format:'date-time'};
const reason={type:'string',minLength:2,maxLength:2000,pattern:'^[^\\u0000-\\u001f\\u007f]+$'};
const name={type:'string',minLength:2,maxLength:120,pattern:'^[^\\u0000-\\u001f\\u007f]+$'};
const confirmed={type:'boolean',const:true};
const ids={type:'array',maxItems:100,uniqueItems:true,items:id};
const object=(properties:Record<string,unknown>)=>({type:'object',required:Object.keys(properties),properties,additionalProperties:false});
export const admissionActionProperties:Record<AdmissionAction,Record<string,unknown>>={
 'purpose.assign':{membershipId:id,purpose:{type:'string',enum:['pass_issuer','gate_operator']},actions:{type:'array',minItems:1,maxItems:3,uniqueItems:true,items:{type:'string',enum:['issue','revoke','replace','validate','arrive']}},expiresAt:date},
 'purpose.revoke':{purposeId:id,reason},
 'station.configure':{stationId:nullableId,expectedRevision:{type:'integer',minimum:0},name,opensAt:date,closesAt:date,operatorPurposeIds:ids,acknowledgedLeaseIds:ids,validationLimitPerMinute:{type:'integer',minimum:1,maximum:2147483647},reason,enabled:{type:'boolean'},confirmed},
 'device.enroll':{stationId:id,expectedRevision:{type:'integer',minimum:1},label:name,expiresAt:date,confirmed},
 'device.revoke':{deviceId:id,reason,confirmed},
 'lease.open':{stationId:id,deviceId:id,purposeId:id,expectedPreviousLeaseId:nullableId,durationSeconds:{type:'integer',minimum:1,maximum:900}},
 'lease.end':{leaseId:id},
 'pass.issue':{purposeId:id,participationId:id,expectedCredentialId:{type:'null'},validFrom:date,expiresAt:date,reason,confirmed},
 'pass.replace':{purposeId:id,participationId:id,expectedCredentialId:id,validFrom:date,expiresAt:date,reason,confirmed},
 'pass.revoke':{purposeId:id,participationId:id,expectedCredentialId:id,reason,confirmed},
 'gate.arrive':{leaseId:id,reviewId:id,confirmed},
};
function deviceDigest(request:FastifyRequest):string|null{
 const values=(request.headers.cookie??'').split(';').map(part=>part.trim()).filter(part=>part.startsWith(cookie+'='));
 if(values.length!==1)return null;
 const token=values[0]?.slice(cookie.length+1)??'';
 if(!/^[A-Za-z0-9_-]{43}$/.test(token)||Buffer.from(token,'base64url').toString('base64url')!==token)return null;
 return createHash('sha256').update(token).digest('hex');
}
export function registerOnlineAdmissionRoutes(server:FastifyInstance,deps:ApiDependencies,fail:Fail,run:Run,translate:(error:unknown)=>Error):void{
 type Scope={organizationId:string;eventId:string;sessionId:string};
 const args=(p:StaffPrincipal)=>[p.organizationId,p.membershipId,p.sessionId];
 const root='/organizations/:organizationId/events/:eventId/sessions/:sessionId/admission';
 function principal(request:FastifyRequest):StaffPrincipal{
  const p=request.staffPrincipal,org=(request.params as {organizationId:string}).organizationId;
  if(!p?.sessionId||!isUuid(p.sessionId))throw fail(401,'UNAUTHENTICATED','Sign in again.');
  if(p.organizationId.toLowerCase()!==org.toLowerCase())throw fail(403,'ORGANIZATION_SCOPE_MISMATCH','This workspace is unavailable.');return p;
 }
 function exact(value:unknown,keys:string[]):void{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))throw fail(400,'VALIDATION_FAILED','Only documented admission fields are accepted.');
 }
 const boundary=(keys?:string[],details?:string[],queryKeys:string[]=[])=>async(request:FastifyRequest)=>{
  exact(request.query,queryKeys);
  if(keys){exact(request.body,keys);if(details)exact((request.body as {details?:unknown}).details,details);}
  else if(request.body!==undefined)throw fail(400,'VALIDATION_FAILED','This read has no body.');
 };
 async function sql(c:PoolClient,query:string,values:unknown[]):Promise<Record<string,unknown>>{
  const value=(await c.query<{result:Record<string,unknown>}>(query,values)).rows[0]?.result;
  if(!value||typeof value!=='object'||Array.isArray(value))throw fail(500,'ADMISSION_FAILED','The admission result is unavailable. Recover the original command if its outcome is uncertain.');return value;
 }
 async function transaction(p:StaffPrincipal,fn:Operation){const c=await deps.pool.connect();try{
  await c.query('BEGIN');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[p.organizationId,p.membershipId]);
  await c.query("SET LOCAL statement_timeout='15s'");const result=await fn(c);await c.query('COMMIT');return result;
 }catch(error){await c.query('ROLLBACK');throw translate(error);}finally{c.release();}}
 const cacheHeaders={'Cache-Control':'no-store, private','Pragma':'no-cache','Referrer-Policy':'no-referrer'};
 const pageQuery={type:'object',properties:{offset:{type:'integer',minimum:0,maximum:100000}},additionalProperties:false};
 for(const route of [
  {path:'/organizations/:organizationId/admission/events',params:object({organizationId:id})},
  {path:'/organizations/:organizationId/events/:eventId/admission/sessions',params:object({organizationId:id,eventId:id})},
  {path:root,params:object({organizationId:id,eventId:id,sessionId:id}),gate:false},
  {path:root+'/gate',params:object({organizationId:id,eventId:id,sessionId:id}),gate:true},
 ])server.get<{Params:Partial<Scope>&{organizationId:string};Querystring:{offset?:number}}>(route.path,{preValidation:boundary(undefined,undefined,['offset']),schema:{params:route.params,querystring:pageQuery}},async(request,reply)=>{
  const p=principal(request);reply.headers(cacheHeaders);return{data:await transaction(p,c=>sql(c,'SELECT eogp.online_admission_workspace($1,$2,$3,$4,$5,$6,$7,$8) result',[...args(p),request.params.eventId??null,request.params.sessionId??null,deviceDigest(request),request.query.offset??0,'gate' in route&&route.gate===true]))};
 });
 for(const action of Object.keys(admissionActionProperties) as AdmissionAction[])server.post<{Params:Scope;Body:{commandId:string;details:Record<string,unknown>}}>(root+'/'+action,{
  bodyLimit:32768,preValidation:boundary(['commandId','details'],Object.keys(admissionActionProperties[action])),schema:{params:object({organizationId:id,eventId:id,sessionId:id}),querystring:object({}),body:object({commandId:id,details:object(admissionActionProperties[action])})},
 },async(request,reply)=>{
  const p=principal(request),eventId=request.params.eventId.toLowerCase(),sessionId=request.params.sessionId.toLowerCase(),commandId=request.body.commandId.toLowerCase();
  const details={...request.body.details};
  for(const field of Object.keys(details)){
   const value=details[field];
   if(field.endsWith('Id')&&typeof value==='string')details[field]=value.toLowerCase();
   else if(field.endsWith('Ids')&&Array.isArray(value))details[field]=value.map(v=>typeof v==='string'?v.toLowerCase():v);
  }
  const key=request.headers['idempotency-key'];if(typeof key!=='string'||key.length<8||key.length>200)throw fail(400,'IDEMPOTENCY_KEY_REQUIRED','A valid Idempotency-Key is required.');
  const digest=deviceDigest(request);let created=false,oneShot:string|null=null;
  const operation='event.online_admission.'+action;
  const verify=async(c:PoolClient,fresh:boolean)=>{
   await c.query("SET LOCAL statement_timeout='15s'");
   const receipt=await sql(c,'SELECT eogp.recover_online_admission($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10) result',[...args(p),eventId,sessionId,commandId,action,JSON.stringify(details),digest,fresh]);
   const checked=(await c.query<{matches:boolean}>("SELECT response_status=200 AND response_body=jsonb_build_object('data',$5::jsonb) matches FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id=$3 AND idempotency_key=$4",[p.organizationId,p.membershipId,operation,key,JSON.stringify(receipt)])).rows[0];
   if(checked?.matches!==true)throw fail(409,'ADMISSION_RECOVERY_CONFLICT','The cached reply differs from the recorded admission command.');
  };
  const response=await run(request,operation,{eventId,sessionId,commandId,details},async c=>{
   await c.query("SET LOCAL statement_timeout='15s'");let generated:string|null=null;
   if(action==='device.enroll'){oneShot=randomBytes(32).toString('base64url');generated=createHash('sha256').update(oneShot).digest('hex');}
   if(action==='pass.issue'||action==='pass.replace'){const output=createAdmissionCredential();oneShot=output.credential;generated=output.tokenSha256;}
   let result:Record<string,unknown>;
   if(action==='purpose.assign')result=await sql(c,'SELECT eogp.assign_admission_purpose($1,$2,$3,$4,$5,$6,$7,$8,$9::text[],$10) result',[...args(p),eventId,sessionId,commandId,details.membershipId,details.purpose,details.actions,details.expiresAt]);
   else if(action==='purpose.revoke')result=await sql(c,'SELECT eogp.revoke_admission_purpose($1,$2,$3,$4,$5,$6,$7) result',[...args(p),eventId,commandId,details.purposeId,details.reason]);
   else result=await sql(c,'SELECT eogp.execute_online_admission($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10) result',[...args(p),eventId,sessionId,commandId,action,JSON.stringify(details),digest,generated]);
   if(typeof result.createdNow!=='boolean'||!result.receipt||typeof result.receipt!=='object'||Array.isArray(result.receipt))throw fail(500,'ADMISSION_FAILED','The command receipt is unavailable.');
   created=result.createdNow;if(!created)oneShot=null;return result.receipt as Record<string,unknown>;
  },c=>verify(c,false),c=>verify(c,created));
  reply.headers(cacheHeaders);
  if(action==='device.enroll'&&created&&oneShot){
   const receipt=response.body.data as {expiresAt?:string};const age=Math.max(0,Math.floor((Date.parse(receipt.expiresAt??'')-Date.now())/1000));
   reply.header('Set-Cookie',`${cookie}=${oneShot}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Strict`);
  }
  // run() has committed a metadata-only cached response. Raw pass output is
  // attached only here and is never passed to cache, journal, audit or outbox.
  return reply.code(response.status).send({...response.body,oneShotCredential:created&&(action==='pass.issue'||action==='pass.replace')?oneShot:null,
   oneShotUnavailable:!created&&['device.enroll','pass.issue','pass.replace'].includes(action)});
 });
 server.post<{Params:Scope;Body:{requestId:string;leaseId:string;credential:string}}>(root+'/validate',{
  bodyLimit:2048,preValidation:boundary(['requestId','leaseId','credential']),schema:{params:object({organizationId:id,eventId:id,sessionId:id}),querystring:object({}),body:object({requestId:id,leaseId:id,credential:{type:'string',maxLength:256}})},
 },async(request,reply)=>{
  const p=principal(request),{eventId,sessionId}=request.params;reply.headers(cacheHeaders);
  const digest=admissionCredentialDigest(request.body.credential);
  try{return{data:await transaction(p,c=>sql(c,'SELECT eogp.validate_online_admission($1,$2,$3,$4,$5,$6,$7,$8,$9) result',[...args(p),eventId,sessionId,request.body.leaseId,deviceDigest(request),request.body.requestId,digest]))};}
  catch(error){if(typeof error==='object'&&error!==null&&'status' in error&&error.status===429)reply.header('Retry-After','60');throw error;}
 });
}
