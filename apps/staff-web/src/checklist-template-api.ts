import type {ChecklistTemplateList,ChecklistTemplateDetail,ChecklistTemplateCommand,ChecklistTemplateReceipt,EventChecklistTemplateList,ChecklistTemplateApplicationPreview,ChecklistTemplateApplicationCommand,ChecklistTemplateApplicationReceipt,ChecklistTemplateApplicationList,ChecklistTemplateApplicationDetail} from '../../../packages/contracts/checklist-templates.js';
type Request=<T>(path:string,options?:{method?:'GET'|'POST'|'PUT'|'PATCH'|'DELETE';body?:unknown;idempotent?:boolean;idempotencyKey?:string})=>Promise<T>;
export function createChecklistTemplateApi(request:Request){
 const root=(org:string)=>'/organizations/'+encodeURIComponent(org)+'/checklist-templates',target=(org:string,event:string)=>'/organizations/'+encodeURIComponent(org)+'/events/'+encodeURIComponent(event)+'/checklist-template-applications';
 return{
  getChecklistTemplateContext:(org:string)=>request<{data:{canManage:boolean}}>(root(org)+'/context'),
  listChecklistTemplates:(org:string,offset=0)=>request<{data:ChecklistTemplateList}>(root(org)+'?offset='+offset),
  getChecklistTemplate:(org:string,id:string,offset=0)=>request<{data:ChecklistTemplateDetail}>(root(org)+'/'+encodeURIComponent(id)+'?offset='+offset),
  executeChecklistTemplate:(org:string,id:string,body:ChecklistTemplateCommand,key:string)=>request<{data:ChecklistTemplateReceipt}>(root(org)+'/'+encodeURIComponent(id)+'/commands',{method:'POST',body,idempotent:true,idempotencyKey:key}),
  listChecklistTemplateEvents:(org:string,offset=0)=>request<{data:{events:{eventId:string;title:string;status:string}[];nextOffset:number|null}}>('/organizations/'+encodeURIComponent(org)+'/checklist-template-events?offset='+offset),
  listEventChecklistTemplates:(org:string,event:string,offset=0)=>request<{data:EventChecklistTemplateList}>(target(org,event)+'/templates?offset='+offset),
  previewChecklistTemplateApplication:(org:string,event:string,templateId:string,publicationVersion:number)=>request<{data:ChecklistTemplateApplicationPreview}>(target(org,event)+'/preview',{method:'POST',body:{templateId,publicationVersion}}),
  executeChecklistTemplateApplication:(org:string,event:string,id:string,body:ChecklistTemplateApplicationCommand,key:string)=>request<{data:ChecklistTemplateApplicationReceipt}>(target(org,event)+'/templates/'+encodeURIComponent(id)+'/commands',{method:'POST',body,idempotent:true,idempotencyKey:key}),
  listChecklistTemplateApplications:(org:string,event:string,offset=0)=>request<{data:ChecklistTemplateApplicationList}>(target(org,event)+'?offset='+offset),
  getChecklistTemplateApplication:(org:string,event:string,id:string)=>request<{data:ChecklistTemplateApplicationDetail}>(target(org,event)+'/'+encodeURIComponent(id)),
 };
}
