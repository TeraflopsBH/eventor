import type {FastifyInstance,FastifyRequest} from 'fastify';
import type {ApiDependencies} from './server.js';
import type {StaffPrincipal} from './session-auth.js';
import {isUuid} from './uuid.js';
type Fail=(status:number,code:string,title:string)=>Error;
type Scope={organizationId:string;eventId:string;sessionId:string};
const id={type:'string',format:'uuid'};
const params={type:'object',required:['organizationId','eventId','sessionId'],properties:{organizationId:id,eventId:id,sessionId:id},additionalProperties:false};
const headers={'Cache-Control':'no-store, private','Pragma':'no-cache','Referrer-Policy':'no-referrer'};
function wait(ms:number,signal:AbortSignal){return new Promise<void>(resolve=>{const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve();};const timer=setTimeout(done,ms);signal.addEventListener('abort',done,{once:true});if(signal.aborted)done();});}
export function registerAdmissionMonitorRoutes(server:FastifyInstance,deps:ApiDependencies,fail:Fail,translate:(e:unknown)=>Error):void{
 const streams=new Map<string,Set<AbortController>>();
 server.addHook('preClose',async()=>{for(const group of streams.values())for(const c of group)c.abort();streams.clear();});
 const root='/organizations/:organizationId/events/:eventId/sessions/:sessionId/admission/monitor';
 function actor(request:FastifyRequest):StaffPrincipal{const p=request.staffPrincipal,scope=request.params as Scope;
  if(!p?.sessionId||!isUuid(p.sessionId))throw fail(401,'UNAUTHENTICATED','Sign in again.');
  if(p.organizationId.toLowerCase()!==scope.organizationId.toLowerCase())throw fail(403,'ORGANIZATION_SCOPE_MISMATCH','This workspace is unavailable.');return p;}
 const boundary=(stream:boolean)=>async(request:FastifyRequest)=>{if(request.body!==undefined||!request.query||typeof request.query!=='object'||Array.isArray(request.query)||Object.keys(request.query).some(k=>!stream||k!=='cursor'))throw fail(400,'VALIDATION_FAILED','Only documented monitor fields are accepted.');};
 async function read(p:StaffPrincipal,scope:Scope,cursor:string|null,summary:boolean){const c=await deps.pool.connect();try{
  await c.query('BEGIN');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[p.organizationId,p.membershipId]);
  await c.query("SET LOCAL statement_timeout='15s'");
  const value=(await c.query<{result:Record<string,unknown>}>('SELECT eogp.read_admission_monitor($1,$2,$3,$4,$5,$6::bigint,$7) result',[p.organizationId,p.membershipId,p.sessionId,scope.eventId,scope.sessionId,cursor,summary])).rows[0]?.result;
  if(!value||typeof value.cursor!=='string'||!/^\d+$/.test(value.cursor))throw fail(500,'MONITOR_FAILED','The monitor is temporarily unavailable.');
  await c.query('COMMIT');return value;
 }catch(e){await c.query('ROLLBACK');throw translate(e);}finally{c.release();}}
 server.get<{Params:Scope}>(root,{preValidation:boundary(false),schema:{params,querystring:{type:'object',additionalProperties:false}}},async(request,reply)=>{reply.headers(headers);return{data:await read(actor(request),request.params,null,true)};});
 server.get<{Params:Scope;Querystring:{cursor?:string}}>(root+'/stream',{preValidation:boundary(true),schema:{params,querystring:{type:'object',properties:{cursor:{type:'string',pattern:'^(0|[1-9][0-9]{0,18})$'}},additionalProperties:false}}},async(request,reply)=>{
  reply.headers(headers);const p=actor(request);let cursor=request.query.cursor??'0';if(BigInt(cursor)>9223372036854775807n)throw fail(400,'VALIDATION_FAILED','The delivery cursor is out of range.');
  const key=p.sessionId!,group=streams.get(key)??new Set<AbortController>();if(group.size>=2)throw fail(429,'MONITOR_STREAM_LIMIT','This session already has two open monitor streams.');
  const control=new AbortController();group.add(control);streams.set(key,group);
  let lifetime:ReturnType<typeof setTimeout>|undefined;let streaming=false;const stop=()=>control.abort(),end=()=>{if(streaming&&!reply.raw.writableEnded)reply.raw.end();};
  reply.raw.once('close',stop);control.signal.addEventListener('abort',end,{once:true});
  try{
   let state=await read(p,request.params,cursor,false);if(control.signal.aborted)return;
   reply.hijack();streaming=true;reply.raw.writeHead(200,{...headers,'Content-Type':'text/event-stream; charset=utf-8','X-Accel-Buffering':'no'});reply.raw.flushHeaders();
   const send=(event:string,data:Record<string,unknown>)=>{if(control.signal.aborted||reply.raw.destroyed)return false;const ok=reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);if(!ok)control.abort();return ok;};
   lifetime=setTimeout(()=>{send('renew',{});control.abort();},60000);
   const started=performance.now();let heartbeat=started;
   while(!control.signal.aborted&&performance.now()-started<60000){
    if(state.changed||state.resetRequired){if(!send('invalidate',{cursor:state.cursor,asOf:state.asOf,resetRequired:state.resetRequired}))break;}
    else if(heartbeat===started||performance.now()-heartbeat>=10000){if(!send('ready',{cursor:state.cursor,asOf:state.asOf}))break;heartbeat=performance.now();}
    cursor=String(state.cursor);await wait(2000,control.signal);if(control.signal.aborted)break;
    state=await read(p,request.params,cursor,false);
   }
   if(!control.signal.aborted)send('renew',{});
  }catch(e){if(!streaming)throw e;
   if(!control.signal.aborted&&!reply.raw.destroyed){const status=typeof e==='object'&&e!==null&&'status' in e?Number(e.status):500;request.log.info({event:'admission_monitor_stream_unavailable',status,reason:[401,403,409].includes(status)?'context_unavailable':'temporary_failure'},'Admission monitor stream ended');reply.raw.write('event: unavailable\ndata: '+JSON.stringify({retryable:![401,403,409].includes(status)})+'\n\n');}
  }finally{if(lifetime)clearTimeout(lifetime);reply.raw.removeListener('close',stop);control.signal.removeEventListener('abort',end);control.abort();end();group.delete(control);if(!group.size)streams.delete(key);}
 });
}
