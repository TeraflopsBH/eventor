import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import type {PoolClient} from 'pg';
import type {ApiDependencies} from './server.js';
import type {StaffPrincipal} from './session-auth.js';
import type {ProductionApprovalAction,ProductionApprovalCommand,ProductionApprovalPolicyInput,ProductionApprovalPolicyCommand,ProductionApprovalSyntheticInput} from '../../../packages/contracts/production-approvals.js';
type Operation=(client:PoolClient)=>Promise<Record<string,unknown>>;
type Runner=(request:FastifyRequest,reply:FastifyReply,operationId:string,body:unknown,operation:Operation,authorizeReplay:(client:PoolClient)=>Promise<void>,status?:number,authorizeCommit?:(client:PoolClient)=>Promise<void>)=>Promise<unknown>;
type Fail=(status:number,code:string,title:string)=>Error;
const uuid={type:'string',pattern:'^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$'},version={type:'integer',minimum:0,maximum:999999998},positive={type:'integer',minimum:1,maximum:999999999},offset={type:'integer',minimum:0,maximum:100000};
const object=(properties:Record<string,unknown>)=>({type:'object',required:Object.keys(properties),properties,additionalProperties:false}),query=(properties:Record<string,unknown>)=>({type:'object',properties,additionalProperties:false});
const text=(minLength:number,maxLength:number)=>({type:'string',minLength,maxLength,pattern:'^[^\\u0000-\\u001f\\u007f]*$'}),reason=text(2,2000),fingerprint={type:'string',pattern:'^[a-f0-9]{64}$'};
const reviewed={expectedVersion:version,reviewed:{type:'boolean',const:true},reason},policyFields={expectedVersion:version,enabled:{type:'boolean'},reviewerMembershipIds:{type:'array',maxItems:20,uniqueItems:true,items:uuid},quorum:{type:'integer',minimum:1,maximum:20}};
const policyCommandExtra={reviewFingerprint:fingerprint,reviewed:{type:'boolean',const:true},reason};
const policyCommandFields={...policyFields,...policyCommandExtra};
const stageFields={stageId:uuid,name:text(1,80),reviewerMembershipIds:{type:'array',minItems:1,maxItems:20,uniqueItems:true,items:uuid},quorum:{type:'integer',minimum:1,maximum:20}};
const orderedPolicyFields={expectedVersion:version,enabled:{type:'boolean',const:true},format:{type:'integer',const:2},stages:{type:'array',minItems:1,maxItems:20,items:object(stageFields)}};
const stageDecisionFields={stageId:uuid,stageFingerprint:fingerprint};
// Keep all permitted properties on the enclosing object: Fastify's installed
// validator removes additional properties, including while evaluating branches.
const conditionFields={conditionId:uuid,fact:{type:'string',enum:['windowCount','unplannedTaskCount']},operator:{type:'string',enum:['at_least','at_most']},threshold:{type:'integer',minimum:0,maximum:999999999}};
const conditionFactFields={windowCount:{type:'integer',minimum:0,maximum:999999999},unplannedTaskCount:{type:'integer',minimum:0,maximum:999999999}};
const conditionalPolicyFields={...orderedPolicyFields,format:{type:'integer',const:3},conditions:{type:'array',minItems:1,maxItems:10,items:object(conditionFields)}};
const policySchema=(extra:Record<string,unknown>={})=>({type:'object',properties:{...policyFields,...orderedPolicyFields,format:{type:'integer',enum:[2,3]},conditions:conditionalPolicyFields.conditions,enabled:{type:'boolean'},...extra},required:['expectedVersion','enabled',...Object.keys(extra)],additionalProperties:false,allOf:[{
 if:{required:['format']},
 then:{required:['format','stages'],properties:{enabled:{const:true}},not:{anyOf:[{required:['reviewerMembershipIds']},{required:['quorum']}]}},
 else:{required:['reviewerMembershipIds','quorum'],not:{anyOf:[{required:['format']},{required:['stages']},{required:['conditions']}]}}
},{if:{required:['format'],properties:{format:{const:3}}},then:{required:['conditions']},else:{not:{required:['conditions']}}}]});
const conditionalSchema=()=>{const schema=policySchema();return{...schema,properties:{...schema.properties,format:{type:'integer',const:3}},required:[...schema.required,'format','stages','conditions']};};
const normalizePolicy=<T extends ProductionApprovalPolicyInput>(input:T):T=>{
 if(input.format===2||input.format===3)return{...input,stages:input.stages.map(stage=>({...stage,stageId:stage.stageId.toLowerCase(),name:stage.name.trim(),reviewerMembershipIds:stage.reviewerMembershipIds.map(id=>id.toLowerCase()).sort()})),...(input.format===3?{conditions:input.conditions.map(condition=>({...condition,conditionId:condition.conditionId.toLowerCase()}))}:{})} as T;
 return{...input,reviewerMembershipIds:input.reviewerMembershipIds.map(id=>id.toLowerCase()).sort()};
};
const fields:Record<ProductionApprovalAction,Record<string,unknown>>={submit:{...reviewed,expectedPolicyVersion:positive,expectedPlanVersion:positive,sourceFingerprint:fingerprint,validUntil:{type:'string',format:'date-time'}},decide:{...reviewed,decision:{type:'string',enum:['approve','reject','return','withdraw']}},withdraw:reviewed,execute:reviewed};
const commandSchema={...object({commandId:uuid,action:{type:'string',enum:Object.keys(fields)},input:{type:'object'}}),allOf:Object.entries(fields).map(([action,properties])=>({if:{properties:{action:{const:action}}},then:{properties:{input:action==='decide'?{...object(properties),properties:{...properties,...stageDecisionFields},allOf:[{if:{anyOf:[{required:['stageId'],properties:{stageId:uuid}},{required:['stageFingerprint'],properties:{stageFingerprint:fingerprint}}]},then:{required:['stageId','stageFingerprint'],properties:stageDecisionFields}}]}:object(properties)}}}))};
type Scope={organizationId:string;eventId:string;approvalId:string};
export function registerProductionApprovalRoutes(server:FastifyInstance,deps:ApiDependencies,fail:Fail,command:Runner,translate:(error:unknown)=>Error):void{
 const root='/organizations/:organizationId/events/:eventId/production-approvals';
 const actor=(request:FastifyRequest,org:string):StaffPrincipal=>{const p=request.staffPrincipal;if(!p?.sessionId)throw fail(401,'UNAUTHENTICATED','Sign in again.');if(p.organizationId.toLowerCase()!==org.toLowerCase())throw fail(403,'ORGANIZATION_SCOPE_MISMATCH','Production approvals are unavailable.');return p;};
 const args=(p:StaffPrincipal,s:Scope)=>[p.organizationId,p.membershipId,p.sessionId,s.eventId.toLowerCase()];
 async function sql(c:PoolClient,queryText:string,values:unknown[]):Promise<Record<string,unknown>>{const r=(await c.query<{result:Record<string,unknown>}>(queryText,values)).rows[0]?.result;if(!r||typeof r!=='object'||Array.isArray(r))throw fail(500,'PRODUCTION_APPROVAL_FAILED','Production approvals are temporarily unavailable.');return r;}
 async function read(p:StaffPrincipal,operation:Operation){const c=await deps.pool.connect();try{await c.query('BEGIN');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[p.organizationId,p.membershipId]);await c.query("SET LOCAL statement_timeout='15s'");const r=await operation(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw translate(e);}finally{c.release();}}
 function boundary(allowed:string[],mode:'read'|'preview'|'policy'|'request'|'synthetic'='read'){return async(request:FastifyRequest)=>{
  const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
  if(!obj(request.query)||Object.keys(request.query).some(k=>!allowed.includes(k))||Object.values(request.query).some(v=>typeof v!=='string'))throw fail(400,'VALIDATION_FAILED','Use documented approval query fields.');
  if(request.query.offset!==undefined&&!/^(0|[1-9][0-9]{0,5})$/.test(String(request.query.offset)))throw fail(400,'VALIDATION_FAILED','Use a whole bounded approval page offset.');
  if(mode==='read'){if(request.body!==undefined||request.headers['transfer-encoding']!==undefined||request.headers['content-length']!==undefined&&request.headers['content-length']!=='0')throw fail(400,'VALIDATION_FAILED','This read has no body.');return;}
  const b=request.body;if(!obj(b))throw fail(400,'VALIDATION_FAILED','Use explicit approval JSON.');
  let input:Record<string,unknown>,shape:Record<string,unknown>;
  if(mode==='synthetic'){input=b;shape={policy:object(conditionalPolicyFields),facts:object(conditionFactFields)};}else if(mode==='preview'){input=b;shape=b.format===3?conditionalPolicyFields:b.format===2?orderedPolicyFields:policyFields;}else{
   const top=mode==='policy'?['commandId','input']:['commandId','action','input'];
   if(Object.keys(b).some(k=>!top.includes(k))||typeof b.commandId!=='string'||!obj(b.input)||mode==='request'&&(typeof b.action!=='string'||!Object.hasOwn(fields,b.action)))throw fail(400,'VALIDATION_FAILED','Use a documented approval command.');
   input=b.input;shape=mode==='policy'?(input.format===3?{...conditionalPolicyFields,...policyCommandExtra}:input.format===2?{...orderedPolicyFields,...policyCommandExtra}:policyCommandFields):b.action==='decide'&&(Object.hasOwn(input,'stageId')||Object.hasOwn(input,'stageFingerprint'))?{...fields.decide,...stageDecisionFields}:fields[b.action as ProductionApprovalAction];
  }
  const strict=(value:unknown,schema:Record<string,unknown>):boolean=>{
   if(schema.type==='integer')return typeof value==='number'&&Number.isInteger(value);
   if(schema.type==='array')return Array.isArray(value)&&value.every(item=>strict(item,schema.items as Record<string,unknown>));
   if(schema.type==='object'){
    if(!obj(value))return false;const properties=schema.properties as Record<string,Record<string,unknown>>;
    return Object.keys(properties).every(key=>Object.hasOwn(value,key)&&strict(value[key],properties[key]!))&&Object.keys(value).every(key=>Object.hasOwn(properties,key));
   }
   return typeof value===schema.type;
  };
  if(!strict(input,object(shape)))throw fail(400,'VALIDATION_FAILED','Use exactly the documented approval fields and JSON types.');
  const duplicates=request.raw.rawHeaders.filter((_,index)=>index%2===0&&request.raw.rawHeaders[index]?.toLowerCase()==='idempotency-key').length;
  if(duplicates>1)throw fail(400,'VALIDATION_FAILED','Use one idempotency key.');
 };}
 const params=object({organizationId:uuid,eventId:uuid}),detailParams=object({organizationId:uuid,eventId:uuid,approvalId:uuid});
 server.get<{Params:{organizationId:string};Querystring:{offset?:number}}>('/organizations/:organizationId/production-approvals/events',{preValidation:boundary(['offset']),schema:{params:object({organizationId:uuid}),querystring:query({offset})}},async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);return{data:await read(p,c=>sql(c,'SELECT eogp.list_production_approval_events($1,$2,$3,$4) result',[p.organizationId,p.membershipId,p.sessionId,request.query.offset??0]))};});
 server.get<{Params:Scope;Querystring:{offset?:number}}>(root+'/policy',{preValidation:boundary(['offset']),schema:{params,querystring:query({offset})}},async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);return{data:await read(p,c=>sql(c,'SELECT eogp.read_production_approval_policy($1,$2,$3,$4,$5) result',[...args(p,request.params),request.query.offset??0]))};});
 server.post<{Params:Scope;Body:ProductionApprovalPolicyInput}>(root+'/policy/preview',{bodyLimit:32*1024,preValidation:boundary([],'preview'),schema:{params,querystring:query({}),body:policySchema()}},async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId),input=normalizePolicy(request.body);return{data:await read(p,c=>sql(c,'SELECT eogp.preview_production_approval_policy($1,$2,$3,$4,$5::jsonb) result',[...args(p,request.params),JSON.stringify(input)]))};});
 server.post<{Params:Scope;Body:ProductionApprovalSyntheticInput}>(root+'/policy/conditions/preview',{bodyLimit:32*1024,preValidation:boundary([],'synthetic'),schema:{params,querystring:query({}),body:object({policy:conditionalSchema(),facts:object(conditionFactFields)})}},async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId),input={policy:normalizePolicy(request.body.policy),facts:request.body.facts};return{data:await read(p,c=>sql(c,'SELECT eogp.preview_production_approval_conditions($1,$2,$3,$4,$5::jsonb) result',[...args(p,request.params),JSON.stringify(input)]))};});
 server.get<{Params:Scope;Querystring:{q?:string;offset?:number}}>(root+'/reviewers',{preValidation:boundary(['q','offset']),schema:{params,querystring:query({q:text(0,100),offset})}},async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);return{data:await read(p,c=>sql(c,'SELECT eogp.list_production_approval_reviewers($1,$2,$3,$4,$5,$6) result',[...args(p,request.params),request.query.q??'',request.query.offset??0]))};});
 server.get<{Params:Scope;Querystring:{offset?:number}}>(root,{preValidation:boundary(['offset']),schema:{params,querystring:query({offset})}},async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);return{data:await read(p,c=>sql(c,'SELECT eogp.read_production_approvals($1,$2,$3,$4,$5) result',[...args(p,request.params),request.query.offset??0]))};});
 server.get<{Params:Scope;Querystring:{offset?:number}}>(root+'/:approvalId',{preValidation:boundary(['offset']),schema:{params:detailParams,querystring:query({offset})}},async(request,reply)=>{reply.header('Cache-Control','no-store, private');const p=actor(request,request.params.organizationId);return{data:await read(p,c=>sql(c,'SELECT eogp.read_production_approval($1,$2,$3,$4,$5,$6) result',[...args(p,request.params),request.params.approvalId.toLowerCase(),request.query.offset??0]))};});
 async function write(request:FastifyRequest,reply:FastifyReply,s:Scope,raw:ProductionApprovalPolicyCommand|ProductionApprovalCommand,policy:boolean){
  reply.header('Cache-Control','no-store, private');const p=actor(request,s.organizationId),id=s.approvalId?.toLowerCase();
  let body=raw;if(policy){const b=raw as ProductionApprovalPolicyCommand;body={...b,input:normalizePolicy(b.input)};}
  if(!policy){const b=body as ProductionApprovalCommand;if(b.action==='decide'&&b.input.stageId!==undefined)body={...b,input:{...b.input,stageId:b.input.stageId.toLowerCase()}};}
  body={...body,commandId:body.commandId.toLowerCase()};const action=policy?'policy':(body as ProductionApprovalCommand).action,values=policy?[...args(p,s),body.commandId,JSON.stringify(body.input)]:[...args(p,s),id,body.commandId,action,JSON.stringify(body.input)],name=policy?'production_approval_policy':'production_approval',slots=policy?'$1,$2,$3,$4,$5,$6::jsonb':'$1,$2,$3,$4,$5,$6,$7,$8::jsonb',last=policy?'$7':'$9',operationId='event.production_approval.'+action,key=typeof request.headers['idempotency-key']==='string'?request.headers['idempotency-key']:'';let fresh=false;
  const verify=async(c:PoolClient,current:boolean)=>{await c.query('SET CONSTRAINTS ALL IMMEDIATE');await c.query("SET LOCAL statement_timeout='15s'");const receipt=await sql(c,'SELECT eogp.recover_'+name+'('+slots+','+last+') result',[...values,current]);const match=(await c.query<{matches:boolean}>("SELECT response_status=200 AND response_body=jsonb_build_object('data',$5::jsonb) matches FROM eogp.idempotency_records WHERE organization_id=$1 AND principal_kind='membership' AND principal_id=$2 AND operation_id=$3 AND idempotency_key=$4",[p.organizationId,p.membershipId,operationId,key,JSON.stringify(receipt)])).rows[0]?.matches;if(match!==true)throw fail(409,'PRODUCTION_APPROVAL_RECOVERY_CONFLICT','The cached response differs from this recorded approval command.');};
  return command(request,reply,operationId,{eventId:s.eventId.toLowerCase(),...(policy?{}:{approvalId:id}),...body},async c=>{await c.query("SET LOCAL statement_timeout='15s'");const r=await sql(c,'SELECT eogp.execute_'+name+'('+slots+') result',values);if(typeof r.createdNow!=='boolean'||!r.receipt||typeof r.receipt!=='object'||Array.isArray(r.receipt))throw fail(500,'PRODUCTION_APPROVAL_FAILED','Retry the original submission.');fresh=r.createdNow;return r.receipt as Record<string,unknown>;},c=>verify(c,false),200,c=>verify(c,fresh));
 }
 server.post<{Params:Scope;Body:ProductionApprovalPolicyCommand}>(root+'/policy/commands',{bodyLimit:32*1024,preValidation:boundary([],'policy'),schema:{params,querystring:query({}),body:object({commandId:uuid,input:policySchema(policyCommandExtra)})}},(request,reply)=>write(request,reply,request.params,request.body,true));
 server.post<{Params:Scope;Body:ProductionApprovalCommand}>(root+'/:approvalId/commands',{bodyLimit:32*1024,preValidation:boundary([],'request'),schema:{params:detailParams,querystring:query({}),body:commandSchema}},(request,reply)=>write(request,reply,request.params,request.body,false));
}
