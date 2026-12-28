import type {TaskAccessCommand,TaskAccessContext,TaskAccessRequest,TaskAccessReview,TaskAccessReceipt} from '../../../packages/contracts/task-access.js';
type Request=<T>(path:string,options?:{method?:'GET'|'POST'|'PUT'|'PATCH'|'DELETE';body?:unknown;idempotent?:boolean;idempotencyKey?:string})=>Promise<T>;
export function createTaskAccessApi(request:Request){
 const root=(org:string,event:string,task:string)=>'/organizations/'+encodeURIComponent(org)+'/events/'+encodeURIComponent(event)+'/checklist/tasks/'+encodeURIComponent(task)+'/access';
 return {
  getTaskAccess:(org:string,event:string,task:string,q='',memberOffset=0,sourceOffset=0)=>request<{data:TaskAccessContext}>(root(org,event,task)+'?q='+encodeURIComponent(q)+'&memberOffset='+memberOffset+'&sourceOffset='+sourceOffset),
  reviewTaskAccess:(org:string,event:string,task:string,body:TaskAccessRequest)=>request<{data:TaskAccessReview}>(root(org,event,task)+'/review',{method:'POST',body}),
  executeTaskAccess:(org:string,event:string,task:string,body:TaskAccessCommand,key:string)=>request<{data:TaskAccessReceipt}>(root(org,event,task)+'/commands',{method:'POST',body,idempotent:true,idempotencyKey:key}),
 };
}
