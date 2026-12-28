import type {ProductionPlanCommand,ProductionPlanContext,ProductionPlanPreview,ProductionPlanPreviewInput} from '../../../packages/contracts/production-dependencies.js';
import type {TimetableReceipt} from '../../../packages/contracts/production-timetable.js';
type Request=<T>(path:string,options?:{method?:'GET'|'POST'|'PUT'|'PATCH'|'DELETE';body?:unknown;idempotent?:boolean;idempotencyKey?:string})=>Promise<T>;
export function createProductionDependencyApi(request:Request){
 const root=(org:string,event:string)=>'/organizations/'+encodeURIComponent(org)+'/events/'+encodeURIComponent(event)+'/production-plan';
 return{
  getProductionPlan:(org:string,event:string,version:number|null=null,taskOffset=0,historyOffset=0)=>request<{data:ProductionPlanContext}>(root(org,event)+'?taskOffset='+taskOffset+'&historyOffset='+historyOffset+(version===null?'':'&version='+version)),
  previewProductionPlan:(org:string,event:string,body:ProductionPlanPreviewInput)=>request<{data:ProductionPlanPreview}>(root(org,event)+'/preview',{method:'POST',body}),
  executeProductionPlan:(org:string,event:string,body:ProductionPlanCommand,key:string)=>request<{data:TimetableReceipt}>(root(org,event)+'/commands',{method:'POST',body,idempotent:true,idempotencyKey:key}),
 };
}
