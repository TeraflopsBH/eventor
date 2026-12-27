import type {AdmissionWorkspace,AdmissionAction,AdmissionCommandDetails,AdmissionCommandResponse,AdmissionValidation,AdmissionMonitor} from '../../../packages/contracts/online-admission.js';
type Request=<T>(path:string,options?:{method?:'GET'|'POST'|'PUT'|'PATCH'|'DELETE';body?:unknown;idempotent?:boolean;idempotencyKey?:string;signal?:AbortSignal})=>Promise<T>;
export function createOnlineAdmissionApi(request:Request,streamBase="/api"){
 const eventRoot=(org:string,event:string)=>`/organizations/${encodeURIComponent(org)}/events/${encodeURIComponent(event)}`;
 const root=(org:string,event:string,session:string)=>eventRoot(org,event)+`/sessions/${encodeURIComponent(session)}/admission`;
 return{
  admissionMonitor:(org:string,event:string,session:string,signal?:AbortSignal)=>request<{data:AdmissionMonitor}>(root(org,event,session)+"/monitor",{signal}),
  admissionMonitorStream:(org:string,event:string,session:string,cursor:string)=>streamBase+root(org,event,session)+"/monitor/stream?cursor="+encodeURIComponent(cursor),
  admissionEvents:(org:string,offset=0)=>request<{data:{events:{eventId:string;title:string;status:string}[];nextOffset:number|null}}>(`/organizations/${encodeURIComponent(org)}/admission/events?offset=${offset}`),
  admissionSessions:(org:string,event:string,offset=0)=>request<{data:{sessions:{sessionId:string;title:string;status:string;startsAt:string;endsAt:string}[];nextOffset:number|null}}>(eventRoot(org,event)+`/admission/sessions?offset=${offset}`),
  admissionWorkspace:(org:string,event:string,session:string,gate=false,offset=0)=>request<{data:AdmissionWorkspace}>(root(org,event,session)+(gate?'/gate':'')+`?offset=${offset}`),
  admissionCommand:<A extends AdmissionAction>(org:string,event:string,session:string,action:A,details:AdmissionCommandDetails[A],commandId:string,key:string)=>request<AdmissionCommandResponse>(root(org,event,session)+'/'+action,{method:'POST',body:{commandId,details},idempotent:true,idempotencyKey:key}),
  validateAdmission:(org:string,event:string,session:string,leaseId:string,credential:string,requestId:string)=>request<{data:AdmissionValidation}>(root(org,event,session)+'/validate',{method:'POST',body:{leaseId,credential,requestId}}),
 };
}
