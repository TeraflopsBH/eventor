import type {RunSheetCommand,RunSheetContext,ProductionCueReceipt,CueActualHistory} from '../../../packages/contracts/production-cues.js';
type Request=<T>(path:string,options?:{method?:'GET'|'POST'|'PUT'|'PATCH'|'DELETE';body?:unknown;idempotent?:boolean;idempotencyKey?:string})=>Promise<T>;
export function createProductionCueApi(request:Request){
 const root=(org:string,event:string)=>'/organizations/'+encodeURIComponent(org)+'/events/'+encodeURIComponent(event)+'/run-sheet';
 return{
  getRunSheet:(org:string,event:string,version:number|null=null,offset=0)=>request<{data:RunSheetContext}>(root(org,event)+'?offset='+offset+(version===null?'':'&version='+version)),
  getCueHistory:(org:string,event:string,task:string,offset=0)=>request<{data:CueActualHistory}>(root(org,event)+'/cues/'+encodeURIComponent(task)+'/history?offset='+offset),
  executeRunSheet:(org:string,event:string,body:RunSheetCommand,key:string)=>request<{data:ProductionCueReceipt}>(root(org,event)+'/commands',{method:'POST',body,idempotent:true,idempotencyKey:key}),
 };
}
