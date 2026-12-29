import type {StaffingCommand,StaffingContext,StaffingPreview,StaffingPreviewInput,StaffingReceipt,TaskStaffing} from '../../../packages/contracts/internal-staffing.js';
type Request=<T>(path:string,options?:{method?:'GET'|'POST'|'PUT'|'PATCH'|'DELETE';body?:unknown;idempotent?:boolean;idempotencyKey?:string})=>Promise<T>;
export function createInternalStaffingApi(request:Request){
 const root=(org:string,event:string)=>'/organizations/'+encodeURIComponent(org)+'/events/'+encodeURIComponent(event);
 return{
  getStaffing:(org:string,event:string,version:number|null=null,offset=0)=>request<{data:StaffingContext}>(root(org,event)+'/staffing-plan?offset='+offset+(version===null?'':'&version='+version)),
  previewStaffing:(org:string,event:string,body:StaffingPreviewInput)=>request<{data:StaffingPreview}>(root(org,event)+'/staffing-plan/preview',{method:'POST',body}),
  executeStaffing:(org:string,event:string,body:StaffingCommand,key:string)=>request<{data:StaffingReceipt}>(root(org,event)+'/staffing-plan/commands',{method:'POST',body,idempotent:true,idempotencyKey:key}),
  getOwnShift:(org:string,event:string,task:string,offset=0)=>request<{data:TaskStaffing}>(root(org,event)+'/checklist/tasks/'+encodeURIComponent(task)+'/staffing?offset='+offset),
 };
}
