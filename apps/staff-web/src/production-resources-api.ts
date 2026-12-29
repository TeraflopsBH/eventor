import type {ResourcePlanCommand,ResourcePlanContext,ResourcePlanBookings,ResourcePlanReceipt,ResourcePreview,ResourcePreviewInput} from '../../../packages/contracts/production-resources.js';
type Request=<T>(path:string,options?:{method?:'GET'|'POST'|'PUT'|'PATCH'|'DELETE';body?:unknown;idempotent?:boolean;idempotencyKey?:string})=>Promise<T>;
export function createProductionResourcesApi(request:Request){
 const root=(org:string,event:string)=>'/organizations/'+encodeURIComponent(org)+'/events/'+encodeURIComponent(event)+'/resource-plan';
 return{
  getResourcePlan:(org:string,event:string,version:number|null=null,bookingId:string|null=null,offset=0)=>request<{data:ResourcePlanContext}>(root(org,event)+'?offset='+offset+(version===null?'':'&version='+version)+(bookingId===null?'':'&bookingId='+encodeURIComponent(bookingId))),
  getResourceBookings:(org:string,event:string,offset=0)=>request<{data:ResourcePlanBookings}>(root(org,event)+'/bookings?offset='+offset),
  previewResourcePlan:(org:string,event:string,body:ResourcePreviewInput)=>request<{data:ResourcePreview}>(root(org,event)+'/preview',{method:'POST',body}),
  executeResourcePlan:(org:string,event:string,body:ResourcePlanCommand,key:string)=>request<{data:ResourcePlanReceipt}>(root(org,event)+'/commands',{method:'POST',body,idempotent:true,idempotencyKey:key}),
 };
}
