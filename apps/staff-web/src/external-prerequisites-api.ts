import type {ExternalCommand,ExternalModuleCommand,ExternalModule,ExternalWorkspace,ExternalDetail,ExternalReceipt,ExternalEvents} from '../../../packages/contracts/external-prerequisites.js';
type Request=<T>(path:string,options?:{method?:'GET'|'POST'|'PUT'|'PATCH'|'DELETE';body?:unknown;idempotent?:boolean;idempotencyKey?:string})=>Promise<T>;
export function createExternalPrerequisitesApi(request:Request){
 const root=(org:string,event:string)=>'/organizations/'+encodeURIComponent(org)+'/events/'+encodeURIComponent(event)+'/external-prerequisites';
 return {
  listExternalEvents:(org:string,offset=0)=>request<{data:ExternalEvents}>('/organizations/'+encodeURIComponent(org)+'/external-prerequisites/events?offset='+offset),
  getExternalModule:(org:string,event:string,offset=0)=>request<{data:ExternalModule}>(root(org,event)+'/module?offset='+offset),
  getExternalWorkspace:(org:string,event:string,retired=false,offset=0,legacyOffset=0)=>request<{data:ExternalWorkspace}>(root(org,event)+'?includeRetired='+retired+'&offset='+offset+'&legacyOffset='+legacyOffset),
  getExternalDetail:(org:string,event:string,id:string,offset=0)=>request<{data:ExternalDetail}>(root(org,event)+'/'+encodeURIComponent(id)+'?offset='+offset),
  configureExternalModule:(org:string,event:string,body:ExternalModuleCommand,key:string)=>request<{data:ExternalReceipt}>(root(org,event)+'/module/commands',{method:'POST',body,idempotent:true,idempotencyKey:key}),
  executeExternal:(org:string,event:string,id:string,body:ExternalCommand,key:string)=>request<{data:ExternalReceipt}>(root(org,event)+'/'+encodeURIComponent(id)+'/commands',{method:'POST',body,idempotent:true,idempotencyKey:key}),
 };
}
