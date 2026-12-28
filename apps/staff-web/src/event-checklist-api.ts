import type {ChecklistCommand,ChecklistReceipt,ChecklistWorkspace,ChecklistTaskDetails,ChecklistEvent,ChecklistMember} from '../../../packages/contracts/event-checklist.js';
type Envelope<T>={data:T};
type Request=<T>(path:string,options?:{method?:'GET'|'POST'|'PUT'|'PATCH'|'DELETE';body?:unknown;idempotent?:boolean;idempotencyKey?:string})=>Promise<T>;
const part=encodeURIComponent;
export function createEventChecklistApi(request:Request){
 const root=(org:string,event:string)=>`/organizations/${part(org)}/events/${part(event)}/checklist`;
 return{
  getChecklistEvents:(org:string,offset=0)=>request<Envelope<{events:ChecklistEvent[];nextOffset:number|null}>>(`/organizations/${part(org)}/checklist/events?offset=${offset}`),
  getChecklist:(org:string,event:string,offset=0)=>request<Envelope<ChecklistWorkspace>>(root(org,event)+`?offset=${offset}`),
  getChecklistTask:(org:string,event:string,task:string,offset=0)=>request<Envelope<ChecklistTaskDetails>>(root(org,event)+`/tasks/${part(task)}?offset=${offset}`),
  getChecklistMembers:(org:string,event:string,task:string|null,query='',offset=0)=>request<Envelope<{members:ChecklistMember[];nextOffset:number|null}>>(root(org,event)+`/members?q=${part(query)}&offset=${offset}`+(task?'&taskId='+part(task):'')),
  executeChecklist:(org:string,event:string,body:ChecklistCommand,key:string)=>request<Envelope<ChecklistReceipt>>(root(org,event)+'/commands',{method:'POST',body,idempotent:true,idempotencyKey:key}),
 };
}
