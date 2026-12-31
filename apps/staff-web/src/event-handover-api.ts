import type {HandoverEvents,HandoverWorkspace,HandoverMemberPage,HandoverDraft,HandoverPreview,HandoverDetail,HandoverCommand,HandoverReceipt,HandoverSection} from '../../../packages/contracts/event-handover.js';
type Request=<T>(path:string,options?:{method?:'GET'|'POST'|'PUT'|'PATCH'|'DELETE';body?:unknown;idempotent?:boolean;idempotencyKey?:string})=>Promise<T>;
export function createEventHandoverApi(request:Request){
 const root=(org:string,event:string)=>'/organizations/'+encodeURIComponent(org)+'/events/'+encodeURIComponent(event)+'/handovers';
 return{
  listHandoverEvents:(org:string,offset=0)=>request<{data:HandoverEvents}>('/organizations/'+encodeURIComponent(org)+'/event-handovers/events?offset='+offset),
  getHandovers:(org:string,event:string,offset=0)=>request<{data:HandoverWorkspace}>(root(org,event)+'?offset='+offset),
  listHandoverMembers:(org:string,event:string,q='',offset=0)=>request<{data:HandoverMemberPage}>(root(org,event)+'/members?q='+encodeURIComponent(q)+'&offset='+offset),
  previewHandover:(org:string,event:string,body:HandoverDraft,section:HandoverSection='tasks',offset=0)=>request<{data:HandoverPreview}>(root(org,event)+'/preview?section='+section+'&offset='+offset,{method:'POST',body}),
  getHandover:(org:string,event:string,id:string,section:HandoverSection='tasks',offset=0)=>request<{data:HandoverDetail}>(root(org,event)+'/'+encodeURIComponent(id)+'?section='+section+'&offset='+offset),
  executeHandover:(org:string,event:string,id:string,body:HandoverCommand,key:string)=>request<{data:HandoverReceipt}>(root(org,event)+'/'+encodeURIComponent(id)+'/commands',{method:'POST',body,idempotent:true,idempotencyKey:key}),
 };
}
