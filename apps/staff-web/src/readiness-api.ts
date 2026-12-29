import type {ReadinessCommand,ReadinessWorkspace,ReadinessEvents,ReadinessDetails,ReadinessReceipt} from '../../../packages/contracts/readiness.js';
type Request=<T>(path:string,options?:{method?:'GET'|'POST'|'PUT'|'PATCH'|'DELETE';body?:unknown;idempotent?:boolean;idempotencyKey?:string})=>Promise<T>;
export function createReadinessApi(request:Request){
 const root=(org:string,event:string)=>'/organizations/'+encodeURIComponent(org)+'/events/'+encodeURIComponent(event)+'/readiness';
 return{
  listReadinessEvents:(org:string,offset=0)=>request<{data:ReadinessEvents}>('/organizations/'+encodeURIComponent(org)+'/readiness/events?offset='+offset),
  getReadiness:(org:string,event:string,includeRetired=false,offset=0)=>request<{data:ReadinessWorkspace}>(root(org,event)+'?offset='+offset+'&includeRetired='+includeRetired),
  getReadinessCheck:(org:string,event:string,id:string,offset=0)=>request<{data:ReadinessDetails}>(root(org,event)+'/'+encodeURIComponent(id)+'?offset='+offset),
  executeReadiness:(org:string,event:string,id:string,body:ReadinessCommand,key:string)=>request<{data:ReadinessReceipt}>(root(org,event)+'/'+encodeURIComponent(id)+'/commands',{method:'POST',body,idempotent:true,idempotencyKey:key}),
 };
}
